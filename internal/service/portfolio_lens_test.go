package service

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
)

// Only these two read operations are implemented. No account writes, warmup,
// transaction reads or fallback requests should be required for a projection.
type lensSource struct {
	lots  []domain.UserFundHolding
	nav   map[string]*domain.FundHistory
	user  string
	calls int
}

func (s *lensSource) ListFundHoldings(_ context.Context, id string) ([]domain.UserFundHolding, error) {
	s.user = id
	return s.lots, nil
}

func (s *lensSource) GetLatestFundHistoriesByFundIDs(_ context.Context, ids []string) (map[string]*domain.FundHistory, error) {
	s.calls++
	return s.nav, nil
}

func newLensSample(t *testing.T) (*DisclosureArchive, *lensSource, time.Time) {
	t.Helper()
	a, err := LoadDisclosureArchive(os.DirFS("../../docs/contracts/fund-disclosures"))
	if err != nil {
		t.Fatal(err)
	}
	src := &lensSource{nav: map[string]*domain.FundHistory{}}
	for _, r := range []struct{ code, shares, nav string }{{"005827", "2000", "1"}, {"005827", "1000", "1"}, {"009342", "1000", "2"}, {"003095", "500", "2"}, {"003096", "1000", "1"}, {"029367", "3000", "1"}} {
		src.lots = append(src.lots, domain.UserFundHolding{FundID: r.code, UserID: "owner", EntryType: "opening", Amount: decimal.NewFromInt(123), Shares: decimal.RequireFromString(r.shares), AsOfDate: "2026-11-10", Note: "private-note"})
		src.nav[r.code] = &domain.FundHistory{FundID: r.code, Date: "2027-01-05", NetAssetVal: decimal.RequireFromString(r.nav)}
	}
	return a, src, time.Date(2027, 1, 5, 17, 0, 0, 0, observationLocation)
}

func TestPortfolioLensWeightsAndUncovered(t *testing.T) {
	a, s, at := newLensSample(t)
	r, err := NewPortfolioLens(a, s, s).Read(t.Context(), "owner", "", at)
	if err != nil || r.Status != "ready" || r.Period != "2026-09-30" || r.NAVDate != "2027-01-05" || s.user != "owner" || s.calls != 1 || len(r.Funds) != 5 || r.Lots != 6 || r.Matched != 4 || len(r.Stocks) != 22 {
		t.Fatal(err, r)
	}
	// NAV denominator = 10,000, not cost, not 7,000 in matched funds.
	if r.Covered.String() != "39.64" || r.Uncovered.String() != "60.36" || r.Unmatched.String() != "30" {
		t.Fatal(r.Covered, r.Uncovered, r.Unmatched)
	}
	if r.Funds[0].ID != "005827" || r.Funds[0].Weight.String() != "30" || r.Funds[1].ID != "029367" || r.Funds[1].Status != "unverified" || r.Funds[1].Coverage != nil {
		t.Fatal(r.Funds)
	}
	var sum decimal.Decimal
	var found int
	for i, x := range r.Stocks {
		if i > 0 && x.Weight.GreaterThan(r.Stocks[i-1].Weight) {
			t.Fatal("ordering")
		}
		sum = sum.Add(x.Weight)
		switch x.Security {
		case "HK:00700":
			found++
			if x.Weight.String() != "3.222" || x.Portfolios != 2 || len(x.Sources) != 2 || x.Sources[0].Disclosed.String() != "6.06" || x.Sources[0].Contribution.String() != "1.818" {
				t.Fatal(x)
			}
		case "SH:603259":
			found++
			if x.Weight.String() != "2.03" || x.Portfolios != 1 || len(x.Sources) != 2 {
				t.Fatal(x)
			}
		}
	}
	if found != 2 || !sum.Equal(*r.Covered) {
		t.Fatal(found, sum)
	}
	data, _ := json.Marshal(r)
	for _, bad := range []string{"owner", "private-note", "current_market_value", "\"shares\"", "\"amount\"", "\"principal\""} {
		if strings.Contains(string(data), bad) {
			t.Fatal(bad)
		}
	}
	prior, err := NewPortfolioLens(a, s, s).Read(t.Context(), "owner", "2026-06-30", at)
	if err != nil || prior.Matched != 4 || prior.NAVDate != r.NAVDate || prior.Unmatched.String() != "30" || prior.Covered.String() != "42.283" {
		t.Fatal(err, prior)
	}
}

func TestPortfolioLensMissingAndMixedDates(t *testing.T) {
	for _, tc := range []struct {
		name, status string
		change       func(*lensSource)
	}{
		{"empty", "empty", func(s *lensSource) { s.lots = nil }},
		{"unpriced", "unpriced", func(s *lensSource) { delete(s.nav, "003096") }},
		{"invalid", "unpriced", func(s *lensSource) { s.nav["005827"].Date = "not-a-date" }},
		{"mismatch", "unpriced", func(s *lensSource) { s.nav["005827"].FundID = "003095" }},
		{"future", "unpriced", func(s *lensSource) { s.nav["009342"].Date = "2027-01-06" }},
		{"pending", "unpriced", func(s *lensSource) { s.lots[0].EntryType = "buy" }},
		{"mixed", "mixed-dates", func(s *lensSource) { s.nav["005827"].Date = "2027-01-04" }},
		{"stale", "stale", func(s *lensSource) {
			for _, n := range s.nav {
				n.Date = "2026-12-01"
			}
		}},
		{"unmatched", "no-reports", func(s *lensSource) { s.lots = s.lots[5:] }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, s, at := newLensSample(t)
			tc.change(s)
			r, err := NewPortfolioLens(a, s, s).Read(t.Context(), "owner", "", at)
			if err != nil || r.Status != tc.status || r.Covered != nil || r.Uncovered != nil || len(r.Stocks) != 0 {
				t.Fatal(err, r)
			}
			if tc.status == "empty" && s.calls != 0 {
				t.Fatal("unexpected NAV load")
			}
		})
	}
}

func TestPortfolioLensPeriodAndIdentity(t *testing.T) {
	a, s, at := newLensSample(t)
	lens := NewPortfolioLens(a, s, s)
	for _, period := range []string{"2026-09-31", "2026-06-29", "2027-03-31", "2025-09-30"} {
		if _, err := lens.Read(t.Context(), "owner", period, at); !errors.Is(err, ErrLensPeriod) {
			t.Fatal(period, err)
		}
	}
	if s.user != "" || s.calls != 0 {
		t.Fatal("read before validating period")
	}
	before, err := lens.Read(t.Context(), "owner", "", time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC))
	if err != nil || before.Status != "no-archive" || len(before.Periods) > 0 || s.calls != 0 {
		t.Fatal(err, before)
	}
	if _, err := lens.Read(t.Context(), "other", "", at); err == nil || s.calls != 0 {
		t.Fatal("wrong account must not proceed")
	}
}

func TestPortfolioLensUIContract(t *testing.T) {
	a, s, at := newLensSample(t)
	lens := NewPortfolioLens(a, s, s)
	raw, err := os.ReadFile("../../web/tests/fixtures/portfolio-lens.json")
	if err != nil {
		t.Fatal(err)
	}
	var samples map[string]PortfolioLensResult
	if err := json.Unmarshal(raw, &samples); err != nil {
		t.Fatal(err)
	}
	if len(samples) != 2 {
		t.Fatal("expected two report periods")
	}
	for period, sample := range samples {
		got, err := lens.Read(t.Context(), "owner", period, at)
		if err != nil {
			t.Fatal(err)
		}
		actual, _ := json.Marshal(got)
		expected, _ := json.Marshal(sample)
		if string(actual) != string(expected) {
			t.Fatalf("UI fixture differs from Go projection for %s", period)
		}
	}
}
