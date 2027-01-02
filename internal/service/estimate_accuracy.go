package service

import (
	"context"
	"errors"
	"time"

	"github.com/RomaticDOG/fund/internal/trading"
	"github.com/shopspring/decimal"
)

const accuracyTarget = 30

type EstimateAccuracyReport struct {
	FundID            string           `json:"fund_id"`
	FundName          string           `json:"fund_name"`
	AsOf              time.Time        `json:"as_of"`
	Status            string           `json:"status"`
	Method            string           `json:"method"`
	EstimateSource    string           `json:"estimate_source"`
	OfficialSource    string           `json:"official_source"`
	OfficialChecked   *time.Time       `json:"official_checked_at,omitempty"`
	Target            int              `json:"target"`
	SampleCount       int              `json:"sample_count"`
	Insufficient      bool             `json:"insufficient"`
	MeanAbsoluteError *decimal.Decimal `json:"mean_absolute_error_pp"`
	MaxAbsoluteError  *decimal.Decimal `json:"max_absolute_error_pp"`
	DirectionRate     *decimal.Decimal `json:"direction_match_percent"`
	Missing           map[string]int   `json:"missing"`
	Rows              []accuracyRow    `json:"rows"`
}

type accuracyRow struct {
	Date     string           `json:"date"`
	Sample   *accuracySample  `json:"sample,omitempty"`
	Official *decimal.Decimal `json:"official_percent,omitempty"`
	Error    *decimal.Decimal `json:"error_pp,omitempty"`
	Match    *bool            `json:"direction_match,omitempty"`
	Reason   string           `json:"reason,omitempty"`
}

// Report makes no writes or quote requests. The source cache is bounded by
// the allowlist and is never reused for the pre-close baseline check.
func (s *EstimateAccuracyService) Report(ctx context.Context, id string) (*EstimateAccuracyReport, error) {
	if !isObservationFundCode(id) {
		return nil, errors.New("invalid share code")
	}
	fund, err := s.repo.GetFundByID(ctx, id)
	if err != nil || fund == nil {
		return nil, err
	}
	if fund.ID != id {
		return nil, errors.New("unexpected share code")
	}
	now := s.now().In(trading.TradingLocation())
	r := &EstimateAccuracyReport{
		FundID: id, FundName: fund.Name, AsOf: now, Method: accuracyMethod,
		EstimateSource: "腾讯行情 · 直接披露持仓归一化", OfficialSource: "天天基金 · 单位净值日涨跌幅（equityReturn）",
		Target: accuracyTarget, Insufficient: true, Missing: map[string]int{}, Rows: []accuracyRow{},
	}
	if len(s.funds) == 0 {
		r.Status = "disabled"
		return r, nil
	}
	feed := s.funds[id]
	if feed == nil {
		r.Status = "not_tracked"
		return r, nil
	}
	samples, full, err := s.samples(ctx, id, now)
	if err != nil {
		return nil, err
	}
	if len(samples) == 0 && !full {
		r.Status = "no_sample"
		return r, nil
	}
	r.Status = "active"
	if full {
		r.Status = "full"
	}
	last := trading.GetPreviousTradingDay(now)
	if trading.IsTradingDay(now) && now.Hour() >= 15 {
		last = now
	}
	earliest := now.Format(time.DateOnly)
	needOfficial := false
	for date, sample := range samples {
		if date < earliest {
			earliest = date
		}
		if date <= last.Format(time.DateOnly) && sample != nil {
			needOfficial = true
		}
	}
	var history accuracyHistory
	if needOfficial {
		history, r.OfficialChecked = s.reportHistory(ctx, id, now, last.Format(time.DateOnly))
		if err := ctx.Err(); err != nil {
			return nil, err
		}
	}
	if sample, ok := samples[now.Format(time.DateOnly)]; ok && now.Hour() < 15 && accuracyTradingDay(now) {
		reason := "pending_close"
		if sample == nil {
			reason = "invalid_sample"
		}
		r.addGap(accuracyRow{Date: now.Format(time.DateOnly), Sample: sample, Reason: reason})
	}
	// Stop on the thirtieth MATCH, not the thirtieth calendar or source row.
	var total, maxError decimal.Decimal
	var matches int64
	for day := last; accuracyTradingDay(day) && day.Format(time.DateOnly) >= earliest && r.SampleCount < accuracyTarget; day = trading.GetPreviousTradingDay(day) {
		date := day.Format(time.DateOnly)
		sample, found := samples[date]
		row := accuracyRow{Date: date, Sample: sample}
		official, exists := history.ByDate[date]
		switch {
		case !found:
			row.Reason = "no_sample"
		case sample == nil:
			row.Reason = "invalid_sample"
		case history.ByDate == nil:
			row.Reason = "official_unavailable"
		case !exists:
			row.Reason = "missing_official"
		case official.Return == nil:
			row.Reason = "incomparable_return"
		case official.PreviousDate != sample.BaseDate || !history.ByDate[sample.BaseDate].NAV.Equal(sample.BaseNAV):
			row.Reason = "base_mismatch"
		}
		if row.Reason != "" {
			r.addGap(row)
			continue
		}
		diff := sample.Estimate.Sub(*official.Return)
		same := sample.Estimate.Sign() == official.Return.Sign()
		row.Official, row.Error, row.Match = official.Return, &diff, &same
		r.Rows = append(r.Rows, row)
		r.SampleCount++
		total = total.Add(diff.Abs())
		maxError = decimal.Max(maxError, diff.Abs())
		if same {
			matches++
		}
	}
	r.Insufficient = r.SampleCount < accuracyTarget
	if r.SampleCount > 0 {
		n := decimal.NewFromInt(int64(r.SampleCount))
		mean := total.DivRound(n, 4)
		rate := decimal.NewFromInt(matches*100).DivRound(n, 2)
		r.MeanAbsoluteError, r.MaxAbsoluteError, r.DirectionRate = &mean, &maxError, &rate
	}
	return r, nil
}

func (r *EstimateAccuracyReport) addGap(row accuracyRow) {
	r.Rows = append(r.Rows, row)
	r.Missing[row.Reason]++
}

func (s *EstimateAccuracyService) reportHistory(ctx context.Context, id string, now time.Time, cutoff string) (accuracyHistory, *time.Time) {
	feed := s.funds[id]
	feed.Lock()
	defer feed.Unlock()
	ttl := 5 * time.Minute
	if feed.history.ByDate == nil {
		ttl = 30 * time.Second
	}
	age := now.Sub(feed.checked)
	if age < 0 || age >= ttl || feed.cutoff != cutoff {
		history, err := s.official(ctx, id)
		if ctx.Err() != nil {
			return accuracyHistory{}, nil
		}
		if err != nil || history.Latest > cutoff {
			history = accuracyHistory{}
		}
		feed.history, feed.checked, feed.cutoff = history, now, cutoff
	}
	checked := feed.checked
	return feed.history, &checked
}
