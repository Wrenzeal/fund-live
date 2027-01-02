package service

import (
	"os"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/trading"
)

// A staging-only transport and parser check, not a capture. Fixed public share
// codes only. No application config, database, account or sample directory.
func TestAccuracyPreviewFeeds(t *testing.T) {
	if os.Getenv("FUNDLIVE_PREVIEW_FEEDS") != "1" {
		t.Skip("requires explicit public-feed check")
	}
	a, err := LoadDisclosureArchive(os.DirFS("../../docs/contracts/fund-disclosures"))
	if err != nil {
		t.Fatal(err)
	}
	s := &EstimateAccuracyService{fetch: fetchAccuracySource}
	now := time.Now().In(trading.TradingLocation())
	for _, id := range []string{"003095", "110022"} {
		t.Run(id, func(t *testing.T) {
			doc, status := a.lookup(id, quarterEnd, now)
			if status != "verified" || len(doc.holdings) != 10 {
				t.Fatal("missing approved top ten")
			}
			symbols, _, err := accuracySymbols(doc.holdings, now)
			if err != nil {
				t.Fatal(err)
			}
			history, err := s.official(t.Context(), id)
			if err != nil {
				t.Fatal(err)
			}
			if !history.ByDate[history.Latest].NAV.IsPositive() || history.Latest < trading.GetPreviousTradingDay(now).Format(time.DateOnly) || history.Latest > trading.GetLastTradingDay(now).Format(time.DateOnly) {
				t.Fatalf("unexpected baseline date: %s", history.Latest)
			}
			quotes, err := s.liveQuotes(t.Context(), symbols)
			if err != nil {
				t.Fatal(err)
			}
			for _, q := range quotes {
				if q.UpdatedAt.Format(time.DateOnly) != trading.GetLastTradingDay(now).Format(time.DateOnly) {
					t.Fatal("quote date differs from market date")
				}
			}
			t.Logf("NAV %s; %d quotes; no capture", history.Latest, len(quotes))
		})
	}
}
