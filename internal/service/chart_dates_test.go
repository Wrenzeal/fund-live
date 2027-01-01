package service

import (
	"context"
	"testing"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
)

func testChartPoint(day string, value int64) domain.FundHistory {
	return domain.FundHistory{FundID: "005827", Date: day, NetAssetVal: decimal.NewFromInt(value), DailyReturn: decimal.NewFromInt(-value)}
}

func TestChartDatesVerifyShiftWithoutChangingStoredRows(t *testing.T) {
	// Two consecutive stale values: a stray Sunday and Monday carrying Tuesday's value.
	source := []domain.FundHistory{testChartPoint("2026-09-11", 1), testChartPoint("2026-09-14", 2), testChartPoint("2026-09-15", 3), testChartPoint("2026-09-16", 4)}
	ref := NewHoldingNAVRefresher(nil, stubOfficialNAVHistoryCrawler{histories: map[string][]domain.FundHistory{"005827": source}})
	series := domain.FundHistorySeries{FundID: "005827", Days: 4, Points: []domain.FundHistory{testChartPoint("2026-09-13", 2), testChartPoint("2026-09-14", 3), source[2], source[3]}}
	result := ref.CheckChartDates(t.Context(), series)
	if result.DateCheck != "aligned" || len(result.Points) != 4 {
		t.Fatalf("result: %+v", result)
	}
	for i, point := range source {
		if point.Date != result.Points[i].Date || !point.NetAssetVal.Equal(result.Points[i].NetAssetVal) {
			t.Fatalf("wrong row %d: %+v", i, result)
		}
	}
	if series.Points[0].Date != "2026-09-13" || !series.Points[1].NetAssetVal.Equal(decimal.NewFromInt(3)) {
		t.Fatal("mutated stored series")
	}
}

func TestChartDatesKeepGenuineWeekendAndRejectUnprovenShift(t *testing.T) {
	original := []domain.FundHistory{testChartPoint("2026-09-13", 2), testChartPoint("2026-09-14", 2)}
	changedReturn := testChartPoint("2026-09-14", 2)
	changedReturn.DailyReturn = decimal.NewFromInt(9)
	for _, tc := range []struct {
		name string
		rows []domain.FundHistory
		want string
	}{
		{"confirmed weekend", original, ""},
		{"no data", nil, "unverified"},
		{"older source", []domain.FundHistory{original[0]}, "unverified"},
		{"different daily return", []domain.FundHistory{testChartPoint("2026-09-11", 1), changedReturn}, "unverified"},
		{"insufficient source", []domain.FundHistory{original[1]}, "unverified"},
		{"wrong identity", []domain.FundHistory{{FundID: "000001", Date: "2026-09-14", NetAssetVal: decimal.NewFromInt(2)}}, "unverified"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ref := NewHoldingNAVRefresher(nil, stubOfficialNAVHistoryCrawler{histories: map[string][]domain.FundHistory{"005827": tc.rows}})
			result := ref.CheckChartDates(t.Context(), domain.FundHistorySeries{FundID: "005827", Days: 2, Points: original})
			if result.DateCheck != tc.want || len(result.Points) != 2 || result.Points[0].Date != "2026-09-13" {
				t.Fatalf("result: %+v", result)
			}
		})
	}
}

func TestChartDatesSkipNormalWindowsAndSingleNAVLookups(t *testing.T) {
	cached := NewHoldingNAVRefresher(nil, nil)
	for _, series := range []domain.FundHistorySeries{
		{FundID: "005827", Days: 1, Points: []domain.FundHistory{testChartPoint("2026-09-13", 1)}},
		{FundID: "005827", Days: 30, Points: []domain.FundHistory{testChartPoint("2026-09-14", 1), testChartPoint("2026-09-15", 2)}},
	} {
		if got := cached.CheckChartDates(context.Background(), series); got.DateCheck != "" {
			t.Fatal(got)
		}
	}
}
