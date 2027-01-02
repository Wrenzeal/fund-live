package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/trading"
	"github.com/shopspring/decimal"
	"golang.org/x/sync/errgroup"
)

const (
	accuracyMethod     = "cn-direct-weighted-v1"
	accuracySource     = string(domain.QuoteSourceTencent)
	accuracyFileLimit  = 512
	accuracyFileBytes  = 2048
	accuracyFundsLimit = 12
	accuracyStockLimit = 50
	accuracyQuoteAge   = 90 * time.Second
)

type EstimateAccuracyService struct {
	repo  domain.FundRepository
	dir   string
	funds map[string]*accuracyFeed
	now   func() time.Time
	fetch func(context.Context, string) ([]byte, error)
	once  sync.Once
}

type accuracyFeed struct {
	sync.Mutex
	cutoff  string
	checked time.Time
	history accuracyHistory
}

// Only the explicit server allowlist can consume disk or external feed requests.
func NewEstimateAccuracyService(repo domain.FundRepository) *EstimateAccuracyService {
	s := &EstimateAccuracyService{repo: repo, now: time.Now, fetch: fetchAccuracySource}
	dir := strings.TrimSpace(os.Getenv("ESTIMATE_ACCURACY_DIR"))
	ids := strings.TrimSpace(os.Getenv("ESTIMATE_ACCURACY_FUNDS"))
	if dir == "" || ids == "" {
		return s
	}
	feeds := make(map[string]*accuracyFeed)
	for _, raw := range strings.Split(ids, ",") {
		id := strings.TrimSpace(raw)
		if !isObservationFundCode(id) || len(feeds) >= accuracyFundsLimit {
			log.Print("estimate accuracy disabled: invalid or oversized allowlist")
			return s
		}
		feeds[id] = &accuracyFeed{}
	}
	s.dir, s.funds = dir, feeds
	return s
}

func accuracyTradingDay(t time.Time) bool {
	return slices.Contains(trading.CalendarCoverage(), t.Year()) && trading.IsTradingDay(t)
}

func accuracyWindow(t time.Time) bool {
	local := t.In(trading.TradingLocation())
	return local.Hour() == 14 && local.Minute() >= 55 && accuracyTradingDay(local)
}

func (s *EstimateAccuracyService) Start(ctx context.Context) {
	if len(s.funds) == 0 {
		return
	}
	s.once.Do(func() { go s.run(ctx) })
}

func (s *EstimateAccuracyService) run(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for ctx.Err() == nil {
		if accuracyWindow(s.now()) {
			var group errgroup.Group
			group.SetLimit(4)
			for id := range s.funds {
				group.Go(func() error {
					attempt, cancel := context.WithTimeout(ctx, 10*time.Second)
					defer cancel()
					if err := s.capture(attempt, id); err != nil {
						log.Printf("estimate accuracy skipped %s: %v", id, err)
					}
					return nil
				})
			}
			_ = group.Wait()
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

type accuracySample struct {
	FundID   string           `json:"fund_id"`
	Method   string           `json:"method"`
	Source   string           `json:"source"`
	Captured time.Time        `json:"captured_at"`
	Oldest   time.Time        `json:"oldest_quote_at"`
	Latest   time.Time        `json:"latest_quote_at"`
	BaseDate string           `json:"base_date"`
	BaseNAV  decimal.Decimal  `json:"base_nav"`
	Period   string           `json:"reporting_period"`
	Count    int              `json:"stock_count"`
	Coverage decimal.Decimal  `json:"coverage_percent"`
	Estimate *decimal.Decimal `json:"estimate_percent"`
}

func accuracyPeriod(raw string, at time.Time) string {
	d, ok := parseReportingPeriod(raw)
	if !ok || !disclosedPeriod.MatchString(raw) {
		return ""
	}
	day := d.Format(time.DateOnly)
	if day >= at.Format(time.DateOnly) || day < at.AddDate(0, 0, -150).Format(time.DateOnly) {
		return ""
	}
	return day
}

func (a accuracySample) valid(id, date string, now time.Time) bool {
	at := a.Captured.In(trading.TradingLocation())
	prev := trading.GetPreviousTradingDay(at)
	if a.Estimate == nil || !boundedAccuracyDecimal(*a.Estimate) || !boundedAccuracyDecimal(a.BaseNAV) || !boundedAccuracyDecimal(a.Coverage) {
		return false
	}
	return a.FundID == id && a.Method == accuracyMethod && a.Source == accuracySource && at.Format(time.DateOnly) == date &&
		accuracyWindow(at) && !at.After(now) && accuracyTradingDay(prev) && a.BaseDate == prev.Format(time.DateOnly) && a.BaseNAV.IsPositive() &&
		accuracyWindow(a.Oldest) && !a.Latest.Before(a.Oldest) && !a.Latest.After(at) && at.Sub(a.Oldest) <= accuracyQuoteAge &&
		a.Period != "" && accuracyPeriod(a.Period, at) == a.Period && a.Count > 0 && a.Count <= accuracyStockLimit && a.Coverage.IsPositive() && a.Coverage.LessThanOrEqual(decimal.NewFromInt(100)) &&
		a.Estimate.Abs().LessThanOrEqual(decimal.NewFromInt(100))
}

// Constrain exponents before decimal comparisons or serializing disk input.
func boundedAccuracyDecimal(d decimal.Decimal) bool { return d.Exponent() >= -16 && d.Exponent() <= 9 }

func accuracySymbols(holdings []domain.StockHolding, now time.Time) ([]string, string, error) {
	if len(holdings) == 0 || len(holdings) > accuracyStockLimit {
		return nil, "", errors.New("missing or oversized direct holdings")
	}
	period := accuracyPeriod(holdings[0].ReportingPeriod, now)
	symbols := make([]string, 0, len(holdings))
	seen := map[string]bool{}
	var total decimal.Decimal
	for _, h := range holdings {
		code := h.StockCode
		if period == "" || period != accuracyPeriod(h.ReportingPeriod, now) || !h.HoldingRatio.IsPositive() || seen[code] || !mainlandCode.MatchString(code) {
			return nil, "", errors.New("invalid holdings or disclosure date")
		}
		validSH := h.Exchange == domain.ExchangeSH && code[0] == '6'
		validSZ := h.Exchange == domain.ExchangeSZ && (code[0] == '0' || code[0] == '3')
		validBJ := h.Exchange == domain.ExchangeBJ && (code[0] == '4' || code[0] == '8' || strings.HasPrefix(code, "92"))
		if !validSH && !validSZ && !validBJ {
			return nil, "", errors.New("unsupported market")
		}
		seen[code] = true
		total = total.Add(h.HoldingRatio)
		symbols = append(symbols, strings.ToLower(string(h.Exchange))+code)
	}
	if total.GreaterThan(decimal.NewFromInt(100)) {
		return nil, "", errors.New("invalid holding coverage")
	}
	return symbols, period, nil
}

func (s *EstimateAccuracyService) capture(ctx context.Context, id string) error {
	start := s.now().In(trading.TradingLocation())
	date := start.Format(time.DateOnly)
	if s.funds[id] == nil || !accuracyWindow(start) {
		return nil
	}
	dir := filepath.Join(s.dir, id)
	name := date + ".json"
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	if _, err = root.Lstat(name); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	entries, err := accuracyEntries(root)
	if err != nil {
		return err
	}
	if len(entries) >= accuracyFileLimit {
		return errors.New("sample directory full")
	}
	fund, err := s.repo.GetFundByID(ctx, id)
	if err != nil {
		return err
	}
	if fund == nil || fund.ID != id || isQDIIFundType(fund) || IsFeederFund(fund.Name) || strings.Contains(strings.ToLower(fund.CategoryName), "qdii") {
		return errors.New("unsupported share")
	}
	holdings, err := s.repo.GetFundHoldings(ctx, id)
	if err != nil {
		return err
	}
	symbols, period, err := accuracySymbols(holdings, start)
	if err != nil {
		return err
	}
	// Check the source BEFORE quotes. Never use an undated fund NAV, a cached
	// chart, or a day for which today's official return was already available.
	history, err := s.official(ctx, id)
	if err != nil {
		return err
	}
	prev := trading.GetPreviousTradingDay(start).Format(time.DateOnly)
	nav := history.ByDate[prev].NAV
	if history.Latest != prev || !nav.IsPositive() {
		return errors.New("previous trading day NAV not current")
	}
	quotes, err := s.liveQuotes(ctx, symbols)
	if err != nil {
		return err
	}
	input := *fund
	input.NetAssetVal = nav
	estimate := buildEstimateSnapshotFromQuotes(&input, holdings, quotes, domain.QuoteSourceTencent, start)
	a := accuracySample{
		FundID: id, Source: accuracySource, Method: accuracyMethod,
		BaseDate: prev, BaseNAV: nav, Period: period, Count: len(quotes),
		Coverage: estimate.TotalHoldRatio, Estimate: &estimate.ChangePercent,
	}
	for _, q := range quotes {
		if a.Oldest.IsZero() || q.UpdatedAt.Before(a.Oldest) {
			a.Oldest = q.UpdatedAt
		}
		if q.UpdatedAt.After(a.Latest) {
			a.Latest = q.UpdatedAt
		}
	}
	a.Captured = s.now().In(trading.TradingLocation())
	if a.Captured.Before(start) || !a.valid(id, date, a.Captured) {
		return errors.New("invalid capture time or stale quotes")
	}
	return s.freeze(ctx, root, name, a)
}

func (s *EstimateAccuracyService) freeze(ctx context.Context, root *os.Root, name string, a accuracySample) error {
	data, err := json.Marshal(a)
	if err != nil || len(data) > accuracyFileBytes {
		return errors.New("invalid sample payload")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	// Exclusive creation is the write-once boundary even across restarts. A torn
	// record is a gap, never repaired with a later observation.
	f, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if errors.Is(err, os.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	now := s.now().In(trading.TradingLocation())
	if !accuracyWindow(now) || now.Before(a.Captured) || now.Sub(a.Oldest) > accuracyQuoteAge {
		return errors.New("window expired before write")
	}
	if _, err = f.Write(data); err != nil {
		return err
	}
	return f.Sync()
}

func accuracyEntries(root *os.Root) ([]os.DirEntry, error) {
	dir, err := root.Open(".")
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	entries, err := dir.ReadDir(accuracyFileLimit + 1)
	if err != nil && !errors.Is(err, io.EOF) {
		return nil, err
	}
	if len(entries) > accuracyFileLimit {
		return nil, fmt.Errorf("more than %d sample entries", accuracyFileLimit)
	}
	return entries, nil
}

func (s *EstimateAccuracyService) samples(ctx context.Context, id string, now time.Time) (map[string]*accuracySample, bool, error) {
	result := map[string]*accuracySample{}
	root, err := os.OpenRoot(filepath.Join(s.dir, id))
	if errors.Is(err, os.ErrNotExist) {
		return result, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	defer root.Close()
	entries, err := accuracyEntries(root)
	if err != nil {
		return nil, false, err
	}
	for _, entry := range entries {
		if err := ctx.Err(); err != nil {
			return nil, false, err
		}
		date, ok := strings.CutSuffix(entry.Name(), ".json")
		if !ok || date > now.Format(time.DateOnly) {
			continue
		}
		if _, err := time.Parse(time.DateOnly, date); err != nil {
			continue
		}
		result[date] = nil
		if !entry.Type().IsRegular() {
			continue
		}
		f, err := root.Open(entry.Name())
		if err != nil {
			return nil, false, err
		}
		data, err := io.ReadAll(io.LimitReader(f, accuracyFileBytes+1))
		f.Close()
		if err != nil {
			return nil, false, err
		}
		var sample accuracySample
		if len(data) <= accuracyFileBytes && json.Unmarshal(data, &sample) == nil && sample.valid(id, date, now) {
			// Only accept our exact v1 encoding. Never silently drop extra fields
			// (e.g. backfill markers), duplicate keys, or trailing fragments.
			encoded, err := json.Marshal(sample)
			if err == nil && bytes.Equal(data, encoded) {
				result[date] = &sample
			}
		}
	}
	return result, len(entries) >= accuracyFileLimit, nil
}
