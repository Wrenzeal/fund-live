package service

import (
	"context"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/trading"
)

// NeedsChartDateCheck is a trigger, not a rule for discarding weekend or overseas NAVs.
// One-point lookups used by the opening balance form keep their existing contract.
func NeedsChartDateCheck(series domain.FundHistorySeries) bool {
	if series.Days < 2 {
		return false
	}
	for _, row := range series.Points {
		day, err := time.ParseInLocation(time.DateOnly, row.Date, trading.TradingLocation())
		if err != nil || !trading.IsTradingDay(day) {
			return true
		}
	}
	return false
}

func sameChartPoint(a, b domain.FundHistory) bool {
	return a.FundID == b.FundID && a.NetAssetVal.Equal(b.NetAssetVal) && a.DailyReturn.Equal(b.DailyReturn)
}

// CheckChartDates validates the historical UTC/Shanghai off-by-one signature.
// Only project a corrected chart when every discrepancy matches a real next-day
// point from the same share class. No write, date shifting or ledger repair.
func (s *HoldingNAVRefresher) CheckChartDates(ctx context.Context, series domain.FundHistorySeries) domain.FundHistorySeries {
	if !NeedsChartDateCheck(series) {
		return series
	}
	series.DateCheck = "unverified"
	rows, err := s.fetch(ctx, series.FundID)
	if err != nil || len(rows) < len(series.Points) {
		return series
	}
	end := rows[len(rows)-1].Date
	if end > time.Now().In(trading.TradingLocation()).Format(time.DateOnly) || end < series.Points[len(series.Points)-1].Date || rows[0].Date > series.Points[0].Date {
		return series
	}
	byDay := make(map[string]domain.FundHistory, len(rows))
	for _, row := range rows {
		byDay[row.Date] = row
	}
	shifted := false
	for _, point := range series.Points {
		if current, ok := byDay[point.Date]; ok && sameChartPoint(current, point) {
			continue
		}
		day, err := time.Parse(time.DateOnly, point.Date)
		if err != nil {
			return series
		}
		next, ok := byDay[day.AddDate(0, 0, 1).Format(time.DateOnly)]
		if !ok || !sameChartPoint(next, point) {
			return series
		}
		shifted = true
	}
	series.DateCheck = ""
	if shifted {
		series.Points = append([]domain.FundHistory(nil), rows[max(0, len(rows)-series.Days):]...)
		series.DateCheck = "aligned"
	}
	return series
}
