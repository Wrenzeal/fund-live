// Portfolio lens projects reviewed historical stock weights onto current lots.
// It does not estimate NAVs, confirm transactions, or mutate any repositories.
package service

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
)

var ErrLensPeriod = errors.New("report period is not available")

type lensHoldings interface {
	ListFundHoldings(context.Context, string) ([]domain.UserFundHolding, error)
}

type lensNAVs interface {
	GetLatestFundHistoriesByFundIDs(context.Context, []string) (map[string]*domain.FundHistory, error)
}

type PortfolioLens struct {
	archive  *DisclosureArchive
	holdings lensHoldings
	navs     lensNAVs
}

func NewPortfolioLens(a *DisclosureArchive, h lensHoldings, n lensNAVs) *PortfolioLens {
	return &PortfolioLens{a, h, n}
}

type PortfolioLensResult struct {
	Status    string           `json:"status"`
	Period    string           `json:"period,omitempty"`
	Periods   []string         `json:"periods"`
	NAVDate   string           `json:"nav_date,omitempty"`
	Lots      int              `json:"lots"`
	Priced    int              `json:"priced"`
	Matched   int              `json:"matched"`
	Covered   *decimal.Decimal `json:"covered_percent,omitempty"`
	Uncovered *decimal.Decimal `json:"uncovered_percent,omitempty"`
	Unmatched *decimal.Decimal `json:"unmatched_percent,omitempty"`
	Funds     []LensFund       `json:"funds"`
	Stocks    []LensStock      `json:"stocks"`
}

type LensFund struct {
	ID       string              `json:"id"`
	Name     string              `json:"name,omitempty"`
	Status   string              `json:"status"`
	Weight   decimal.Decimal     `json:"weight_percent"`
	Coverage *decimal.Decimal    `json:"coverage_percent,omitempty"`
	Evidence *DisclosureEvidence `json:"evidence,omitempty"`
}

type LensStock struct {
	DisclosureLabels
	Security   string          `json:"security"`
	Name       string          `json:"name"`
	Weight     decimal.Decimal `json:"weight_percent"`
	Portfolios int             `json:"portfolios"`
	Sources    []LensSource    `json:"sources"`
}

type LensSource struct {
	Fund         string          `json:"fund"`
	Portfolio    string          `json:"portfolio"`
	Disclosed    decimal.Decimal `json:"disclosed_percent"`
	Contribution decimal.Decimal `json:"contribution_percent"`
}

func (a *DisclosureArchive) ReportPeriods(at time.Time) []string {
	seen := map[string]bool{}
	periods := []string{}
	for _, versions := range a.series {
		first := versions[0]
		if first.Period != "" && !first.available.After(at) && !seen[first.Period] {
			seen[first.Period] = true
			periods = append(periods, first.Period)
		}
	}
	slices.Sort(periods)
	slices.Reverse(periods)
	return periods
}

func (l *PortfolioLens) Read(ctx context.Context, userID, period string, now time.Time) (PortfolioLensResult, error) {
	r := PortfolioLensResult{Periods: l.archive.ReportPeriods(now), Funds: []LensFund{}, Stocks: []LensStock{}}
	if strings.TrimSpace(userID) == "" {
		return r, errors.New("missing viewer")
	}
	if period != "" && !slices.Contains(r.Periods, period) {
		return r, ErrLensPeriod
	}
	if len(r.Periods) == 0 {
		r.Status = "no-archive"
		return r, nil
	}
	if period == "" {
		period = r.Periods[0]
	}
	r.Period = period
	// ListFundHoldings on the preference service can confirm lots and schedule
	// backfills. Use only the two narrow repository reads and the shared NAV math.
	lots, err := l.holdings.ListFundHoldings(ctx, userID)
	if err != nil {
		return r, err
	}
	r.Lots = len(lots)
	if len(lots) == 0 {
		r.Status = "empty"
		return r, nil
	}
	for _, lot := range lots {
		if lot.UserID != userID || !isObservationFundCode(lot.FundID) {
			return r, errors.New("invalid holding identity")
		}
	}
	ids := collectHoldingFundIDs(lots)
	histories, err := l.navs.GetLatestFundHistoriesByFundIDs(ctx, ids)
	if err != nil {
		return r, err
	}
	latest := expectedOfficialHistoryDate(now)
	values := map[string]decimal.Decimal{}
	var total decimal.Decimal
	mixed := false
	for _, lot := range lots {
		h := histories[lot.FundID]
		if h == nil || h.FundID != lot.FundID || needsHoldingConfirmationData(lot) || lot.ConfirmedNavDate > h.Date || lot.AsOfDate > h.Date {
			continue
		}
		if _, err := reviewDay(h.Date); err != nil {
			continue
		}
		metrics, ready, _ := calculateHoldingRealMetrics(lot, h, latest)
		if !ready {
			continue
		}
		// Match the per-lot official amounts used on the holdings screen.
		value := metrics.currentMarketValue.RoundBank(2)
		if !value.IsPositive() {
			continue
		}
		r.Priced++
		if r.NAVDate == "" {
			r.NAVDate = h.Date
		} else if r.NAVDate != h.Date {
			mixed = true
		}
		total = total.Add(value)
		values[lot.FundID] = values[lot.FundID].Add(value)
	}
	if mixed {
		r.NAVDate = ""
	}
	switch {
	case r.Priced != r.Lots:
		r.Status = "unpriced"
	case mixed:
		r.Status = "mixed-dates"
	case r.NAVDate < ExpectedNAVDate(now):
		r.Status = "stale"
	case period > r.NAVDate:
		r.Status = "period-after-nav"
	default:
		l.project(&r, values, total, now)
	}
	return r, nil
}

func (l *PortfolioLens) project(r *PortfolioLensResult, values map[string]decimal.Decimal, total decimal.Decimal, at time.Time) {
	ids := make([]string, 0, len(values))
	for id := range values {
		ids = append(ids, id)
	}
	slices.SortFunc(ids, func(a, b string) int {
		if n := values[b].Cmp(values[a]); n != 0 {
			return n
		}
		return strings.Compare(a, b)
	})
	// Accumulate exact value × percentage numerators before dividing. Unmatched
	// funds remain in the denominator and are never reallocated to known stocks.
	stocks := map[string]*LensStock{}
	portfolios := map[string]map[string]bool{}
	var covered, unmatched decimal.Decimal
	for _, id := range ids {
		doc, status := l.archive.lookup(id, r.Period, at)
		fund := LensFund{ID: id, Weight: values[id].Shift(2).DivRound(total, 8), Status: status}
		if status == "verified" {
			fund.Name = doc.Name
			fund.Evidence = &doc.DisclosureEvidence
			if doc.Period == "" {
				fund.Status = "missing-report"
			} else {
				fund.Status = "ready"
			}
		}
		if fund.Status != "ready" {
			unmatched = unmatched.Add(values[id])
			r.Funds = append(r.Funds, fund)
			continue
		}
		r.Matched++
		var coverage decimal.Decimal
		for _, h := range doc.holdings {
			key := disclosedSecurity(h)
			stock := stocks[key]
			if stock == nil {
				stock = &LensStock{DisclosureLabels: classifySecurity(key), Security: key, Name: h.StockName}
				stocks[key] = stock
				portfolios[key] = map[string]bool{}
			}
			// A/C classes contribute their actual money separately but represent one portfolio.
			portfolios[key][doc.Portfolio] = true
			amount := values[id].Mul(h.HoldingRatio)
			coverage = coverage.Add(h.HoldingRatio)
			covered = covered.Add(amount)
			stock.Weight = stock.Weight.Add(amount)
			stock.Sources = append(stock.Sources, LensSource{id, doc.Portfolio, h.HoldingRatio, amount.DivRound(total, 8)})
		}
		fund.Coverage = &coverage
		r.Funds = append(r.Funds, fund)
	}
	if r.Matched == 0 {
		r.Status = "no-reports"
		return
	}
	r.Status = "ready"
	ratio := covered.DivRound(total, 8)
	remaining := decimal.NewFromInt(100).Sub(ratio)
	unknown := unmatched.Shift(2).DivRound(total, 8)
	r.Covered, r.Uncovered, r.Unmatched = &ratio, &remaining, &unknown
	for key, s := range stocks {
		s.Portfolios = len(portfolios[key])
		s.Weight = s.Weight.DivRound(total, 8)
		r.Stocks = append(r.Stocks, *s)
	}
	slices.SortFunc(r.Stocks, func(a, b LensStock) int {
		if n := b.Weight.Cmp(a.Weight); n != 0 {
			return n
		}
		return strings.Compare(a.Security, b.Security)
	})
}
