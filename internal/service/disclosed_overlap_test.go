package service

import (
	"fmt"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
)

func sampleDisclosure(id string) portfolioDisclosure {
	return portfolioDisclosure{
		fundID: id, portfolioID: "portfolio-" + id, identityEvidence: "https://example.test/identity/" + id,
		reportEvidence: "https://example.test/report/" + id, completeTop: true,
		published: time.Date(2026, 10, 21, 0, 0, 0, 0, time.UTC),
		resolution: HoldingsResolution{SourceKind: HoldingsSourceDirect, SourceFundID: id, Holdings: []domain.StockHolding{
			{Exchange: domain.ExchangeSH, StockCode: "600001", HoldingRatio: decimal.RequireFromString("8.56"), ReportingPeriod: "2026Q3"},
			{Exchange: domain.ExchangeSZ, StockCode: "000002", HoldingRatio: decimal.RequireFromString("2.15"), ReportingPeriod: "2026-09-30"},
			{Exchange: domain.ExchangeHK, StockCode: "00700", HoldingRatio: decimal.RequireFromString("3.11"), ReportingPeriod: "2026-Q3"},
		}},
	}
}

func TestDisclosedOverlapSymmetricOriginalWeights(t *testing.T) {
	left, right := sampleDisclosure("000001"), sampleDisclosure("000002")
	rows := right.resolution.Holdings
	rows[0].HoldingRatio = decimal.RequireFromString("6.2")
	rows[1].HoldingRatio = decimal.RequireFromString("5.01")
	rows[2].StockCode = "00941"
	right.resolution.Holdings = append(rows, rows[0])
	asOf := right.published.Add(time.Hour)
	a := compareDisclosures(left, right, asOf)
	b := compareDisclosures(right, left, asOf)
	for _, got := range []disclosedOverlap{a, b} {
		if got.status != "ready" || got.period != "2026-09-30" || got.weight == nil || got.weight.String() != "8.35" || len(got.common) != 2 || got.common[0].security != "SH:600001" || got.common[0].minimum.String() != "6.2" {
			t.Fatalf("bad overlap: %+v", got)
		}
	}
	if a.leftCoverage.String() != "13.82" || a.rightCoverage.String() != "14.32" || a.leftOnly[0] != "HK:00700" || b.rightOnly[0] != a.leftOnly[0] || a.rightOnly[0] != "HK:00941" || !a.common[0].left.Equal(b.common[0].right) {
		t.Fatal(a, b)
	}
	if rows[0].HoldingRatio.String() != "6.2" || rows[1].StockCode != "000002" {
		t.Fatal("mutated inputs")
	}
}

func TestDisclosedOverlapWithholdsUnsubstantiatedWeights(t *testing.T) {
	left := sampleDisclosure("000001")
	asOf := left.published.Add(time.Hour)
	for _, tc := range []struct {
		name, want string
		change     func(*portfolioDisclosure)
	}{
		{"same share", "same-portfolio", func(d *portfolioDisclosure) { *d = left }},
		{"another share", "same-portfolio", func(d *portfolioDisclosure) { d.portfolioID = left.portfolioID }},
		{"no verified relation", "unverified", func(d *portfolioDisclosure) { d.identityEvidence = "" }},
		{"no document", "unverified", func(d *portfolioDisclosure) { d.reportEvidence = "not a URL" }},
		{"missing portfolio", "unverified", func(d *portfolioDisclosure) { d.portfolioID = " " }},
		{"not yet published", "unavailable", func(d *portfolioDisclosure) { d.published = asOf.Add(time.Hour) }},
		{"unknown publication", "unavailable", func(d *portfolioDisclosure) { d.published = time.Time{} }},
		{"incomplete sample", "incomplete", func(d *portfolioDisclosure) { d.completeTop = false }},
		{"no records", "incomplete", func(d *portfolioDisclosure) { d.resolution.Holdings = nil }},
		{"warming", "incomplete", func(d *portfolioDisclosure) { d.resolution.WarmupScheduled = true }},
		{"different fund", "indirect", func(d *portfolioDisclosure) { d.resolution.SourceFundID = "000003" }},
		{"sibling", "indirect", func(d *portfolioDisclosure) { d.resolution.SourceKind = HoldingsSourcePortfolioShare }},
		{"target ETF", "indirect", func(d *portfolioDisclosure) { d.resolution.SourceKind = HoldingsSourceTargetETF }},
		{"prior quarter", "mixed-period", func(d *portfolioDisclosure) {
			for i := range d.resolution.Holdings {
				d.resolution.Holdings[i].ReportingPeriod = "2026Q2"
			}
		}},
		{"missing period", "invalid-period", func(d *portfolioDisclosure) { d.resolution.Holdings[0].ReportingPeriod = "" }},
		{"report before period end", "invalid-period", func(d *portfolioDisclosure) { d.resolution.Holdings[0].ReportingPeriod = "2026Q4" }},
		{"unknown market", "invalid-holding", func(d *portfolioDisclosure) { d.resolution.Holdings[0].Exchange = "" }},
		{"nonpositive", "invalid-holding", func(d *portfolioDisclosure) { d.resolution.Holdings[0].HoldingRatio = decimal.Zero }},
		{"inconsistent weights", "invalid-holding", func(d *portfolioDisclosure) { d.resolution.Holdings[0].HoldingRatio = decimal.NewFromInt(99) }},
		{"conflicting duplicate", "invalid-holding", func(d *portfolioDisclosure) {
			row := d.resolution.Holdings[0]
			row.HoldingRatio = decimal.NewFromInt(4)
			d.resolution.Holdings = append(d.resolution.Holdings, row)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			right := sampleDisclosure("000002")
			tc.change(&right)
			for _, got := range []disclosedOverlap{compareDisclosures(left, right, asOf), compareDisclosures(right, left, asOf)} {
				if got.status != tc.want || got.weight != nil || len(got.common) > 0 {
					t.Fatal(got)
				}
			}
		})
	}
}

func TestDisclosedOverlapChecksAllPeriodsBeforeCapping(t *testing.T) {
	left, right := sampleDisclosure("000001"), sampleDisclosure("000002")
	asOf := left.published.Add(time.Hour)
	left.resolution.Holdings = nil
	for i := 10; i >= 0; i-- {
		left.resolution.Holdings = append(left.resolution.Holdings, domain.StockHolding{Exchange: domain.ExchangeSH, StockCode: fmt.Sprintf("%06d", 600000+i), ReportingPeriod: "2026Q3", HoldingRatio: decimal.NewFromInt(1)})
	}
	right.resolution.Holdings[0].Exchange = domain.ExchangeSZ
	right.resolution.Holdings[1].Exchange = domain.ExchangeSH
	right.resolution.Holdings[1].StockCode = "600010"
	got := compareDisclosures(left, right, asOf)
	if got.status != "ready" || got.weight == nil || !got.weight.IsZero() || len(got.leftOnly) != 10 || got.leftOnly[0] != "SH:600000" || got.leftOnly[9] != "SH:600009" {
		t.Fatal(got)
	}
	left.resolution.Holdings[0].ReportingPeriod = "2026Q2"
	if got := compareDisclosures(left, right, asOf); got.status != "mixed-period" || got.weight != nil {
		t.Fatal(got)
	}
}

func TestDisclosedOverlapDoesNotDependOnOrderForTwoBadInputs(t *testing.T) {
	a, b := sampleDisclosure("000001"), sampleDisclosure("000002")
	a.completeTop = false
	b.resolution.SourceKind = HoldingsSourcePortfolioShare
	if compareDisclosures(a, b, a.published).status != compareDisclosures(b, a, a.published).status {
		t.Fatal("failure changes on swap")
	}
}

func TestDisclosedOverlapSymbolIdentity(t *testing.T) {
	for _, tc := range []struct {
		market     domain.Exchange
		code, want string
	}{
		{" hk ", "00700", "HK:00700"}, {"HK", "700", ""}, {"HK", "abcd1", ""}, {"SZ", "000001", "SZ:000001"},
		{"US", " brk.b ", "US:BRK.B"}, {"US", "A:", ""}, {"US", "A-", ""}, {"SH", "600000x", ""},
	} {
		if got := disclosedSecurity(domain.StockHolding{Exchange: tc.market, StockCode: tc.code}); got != tc.want {
			t.Errorf("%s %s got %q", tc.market, tc.code, got)
		}
	}
}
