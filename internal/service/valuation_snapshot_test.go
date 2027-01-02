package service

import (
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
)

func TestContributionSnapshotPreservesRawBasis(t *testing.T) {
	at := time.Date(2026, 11, 3, 2, 24, 30, 0, time.UTC)
	holdings := []domain.StockHolding{{StockCode: "600001", Exchange: domain.ExchangeSH, HoldingRatio: decimal.NewFromInt(8), ReportingPeriod: "2026-09-30"}}
	quote := domain.StockQuote{StockCode: "600001", CurrentPrice: decimal.NewFromInt(102), PrevClose: decimal.NewFromInt(100), ChangePercent: decimal.NewFromInt(2), Observation: &domain.QuoteObservation{Exchange: domain.ExchangeSH, QuotedAt: at}}
	snapshot := func() *domain.FundEstimate {
		return buildEstimateSnapshotFromQuotes(&domain.Fund{ID: "005827"}, holdings, map[string]domain.StockQuote{"600001": quote}, domain.QuoteSourceSina, at.Add(time.Minute))
	}
	got := snapshot()
	row := got.HoldingDetails[0]
	if !row.Contribution.Equal(decimal.RequireFromString("0.16")) || !got.ChangePercent.Equal(decimal.NewFromInt(2)) || row.ReportingPeriod != "2026-09-30" || row.Observation == nil || !row.Observation.QuotedAt.Equal(at) {
		t.Fatalf("expected raw 0.16 pp, normalized 2%% and original basis; got %+v / %+v", got, row)
	}
	quote.Observation.Exchange = domain.ExchangeSZ
	if snapshot().HoldingDetails[0].Observation != nil {
		t.Fatal("market mismatch")
	}
	quote.Observation = nil
	if snapshot().HoldingDetails[0].Observation != nil {
		t.Fatal("must not fabricate observation from calculation time")
	}
}
