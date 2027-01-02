package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/trading"
	"github.com/shopspring/decimal"
)

// Both normal quote adapters stamp receipt time, and the history parser computes
// missing returns. Neither fallback is evidence for a prospective comparison.
var accuracyHTTP = &http.Client{Timeout: 7 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func fetchAccuracySource(ctx context.Context, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Cache-Control", "no-cache")
	limit := int64(6 << 20)
	if req.URL.Host == "qt.gtimg.cn" {
		req.Header.Set("Referer", "https://gu.qq.com/")
		limit = 128 << 10
	}
	resp, err := accuracyHTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("accuracy source HTTP %d", resp.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, errors.New("oversized accuracy response")
	}
	return b, nil
}

var (
	accuracyShare  = regexp.MustCompile(`\bvar\s+fS_code\s*=\s*"([0-9]{6})"\s*;`)
	accuracyTrend  = regexp.MustCompile(`\bvar\s+Data_netWorthTrend\s*=\s*`)
	accuracyNumber = regexp.MustCompile(`^-?[0-9]{1,9}(?:\.[0-9]{1,10})?$`)
)

type accuracyNAV struct {
	PreviousDate string
	NAV          decimal.Decimal
	Return       *decimal.Decimal
}
type accuracyHistory struct {
	Latest string
	ByDate map[string]accuracyNAV
}

func accuracyDecimal(raw string) *decimal.Decimal {
	if !accuracyNumber.MatchString(raw) {
		return nil
	}
	d, err := decimal.NewFromString(raw)
	if err != nil {
		return nil
	}
	return &d
}

// Only explicit, numeric equityReturn values. Never derive a return from NAVs
// or align on publication date. Repeated or shifted dates invalidate the feed.
func (s *EstimateAccuracyService) official(ctx context.Context, id string) (accuracyHistory, error) {
	data, err := s.fetch(ctx, "https://fund.eastmoney.com/pingzhongdata/"+id+".js")
	if err != nil {
		return accuracyHistory{}, err
	}
	share := accuracyShare.FindAllSubmatch(data, 2)
	trend := accuracyTrend.FindAllIndex(data, 2)
	if len(share) != 1 || string(share[0][1]) != id || len(trend) != 1 {
		return accuracyHistory{}, errors.New("unverified NAV share or series")
	}
	raw, _, ok := strings.Cut(string(data[trend[0][1]:]), ";")
	var rows []struct {
		X      int64           `json:"x"`
		Y      json.RawMessage `json:"y"`
		Return json.RawMessage `json:"equityReturn"`
		Event  string          `json:"unitMoney"`
	}
	if !ok || json.Unmarshal([]byte(raw), &rows) != nil || len(rows) == 0 || len(rows) > 20000 {
		return accuracyHistory{}, errors.New("invalid NAV series")
	}
	history := accuracyHistory{ByDate: make(map[string]accuracyNAV, len(rows))}
	for _, row := range rows {
		ts := time.UnixMilli(row.X).In(trading.TradingLocation())
		date := ts.Format(time.DateOnly)
		if row.X <= 0 || ts.Hour() != 0 || ts.Minute() != 0 || ts.Second() != 0 || ts.Nanosecond() != 0 || date <= history.Latest {
			return accuracyHistory{}, errors.New("ambiguous NAV dates")
		}
		previous := history.Latest
		history.Latest = date
		nav := accuracyDecimal(string(row.Y))
		if nav == nil || !nav.IsPositive() {
			continue
		}
		ret := accuracyDecimal(string(row.Return))
		if row.Event != "" || ret != nil && ret.Abs().GreaterThan(decimal.NewFromInt(100)) {
			ret = nil
		}
		history.ByDate[date] = accuracyNAV{PreviousDate: previous, NAV: *nav, Return: ret}
	}
	return history, nil
}

// Tencent mainland quote fields 3, 4, 30 are current, previous close and
// exchange-local timestamp. Delimiters and the fields used here are ASCII.
func (s *EstimateAccuracyService) liveQuotes(ctx context.Context, symbols []string) (map[string]domain.StockQuote, error) {
	data, err := s.fetch(ctx, "https://qt.gtimg.cn/?q="+strings.Join(symbols, ","))
	if err != nil {
		return nil, err
	}
	quotes := make(map[string]domain.StockQuote, len(symbols))
	for _, record := range strings.Split(string(data), ";") {
		record = strings.TrimSpace(record)
		if record == "" {
			continue
		}
		key, body, ok := strings.Cut(record, `="`)
		fields := strings.Split(strings.TrimSuffix(body, `"`), "~")
		if !ok || !strings.HasSuffix(body, `"`) || len(fields) <= 30 || len(key) != 10 || !strings.HasPrefix(key, "v_") || key[4:] != fields[2] {
			return nil, errors.New("invalid quote identity")
		}
		price, prev := accuracyDecimal(fields[3]), accuracyDecimal(fields[4])
		ts, err := time.ParseInLocation("20060102150405", fields[30], trading.TradingLocation())
		if err != nil || price == nil || prev == nil || !price.IsPositive() || !prev.IsPositive() {
			return nil, errors.New("invalid quote price or time")
		}
		change := price.Sub(*prev).Div(*prev).Mul(decimal.NewFromInt(100)).Round(4)
		if _, exists := quotes[fields[2]]; exists || change.Abs().GreaterThan(decimal.NewFromInt(100)) {
			return nil, errors.New("invalid or duplicate stock return")
		}
		quotes[fields[2]] = domain.StockQuote{StockCode: fields[2], CurrentPrice: *price, PrevClose: *prev, ChangePercent: change, UpdatedAt: ts}
		// Verify the exchange as well as the six-digit code before using a quote.
		if !slices.Contains(symbols, key[2:]) {
			return nil, errors.New("unexpected stock exchange or code")
		}
	}
	if len(quotes) != len(symbols) {
		return nil, errors.New("incomplete stock quotes")
	}
	return quotes, nil
}
