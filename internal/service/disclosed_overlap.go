package service

import (
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
)

// Offline 3.1 contract. A trusted importer must verify portfolio membership for
// the report date and the complete top-stock section against the source documents.
// A positive count or matching fund name is not evidence. Never pass client input.
type portfolioDisclosure struct {
	fundID, portfolioID              string
	identityEvidence, reportEvidence string
	published                        time.Time
	completeTop                      bool // all disclosed top rows captured, not the whole portfolio
	resolution                       HoldingsResolution
}

type sharedSecurity struct {
	security             string
	left, right, minimum decimal.Decimal
}

type disclosedOverlap struct {
	status, period              string
	weight                      *decimal.Decimal // nil means not comparable; never substitute zero
	leftCoverage, rightCoverage decimal.Decimal
	common                      []sharedSecurity
	leftOnly, rightOnly         []string
}

type stockSample struct {
	period   string
	weights  map[string]decimal.Decimal
	keys     []string
	coverage decimal.Decimal
}

var disclosedPeriod = regexp.MustCompile(`^\d{4}(?:-?[Qq][1-4]|-(?:03-31|06-30|09-30|12-31))$`)
var mainlandCode = regexp.MustCompile(`^[0-9]{6}$`)
var hongKongCode = regexp.MustCompile(`^[0-9]{5}$`)
var disclosedTicker = regexp.MustCompile(`^[A-Z][A-Z0-9]*(?:[.-][A-Z0-9]+)*$`)

func disclosedSecurity(h domain.StockHolding) string {
	market := domain.Exchange(strings.ToUpper(strings.TrimSpace(string(h.Exchange))))
	code := strings.ToUpper(strings.TrimSpace(h.StockCode))
	switch market {
	case domain.ExchangeSH, domain.ExchangeSZ, domain.ExchangeBJ:
		if !mainlandCode.MatchString(code) {
			return ""
		}
	case domain.ExchangeHK:
		if !hongKongCode.MatchString(code) {
			return ""
		}
	case domain.ExchangeUS:
		if len(code) > 16 || !disclosedTicker.MatchString(code) {
			return ""
		}
	default:
		return ""
	}
	return string(market) + ":" + code
}

func sampleTopStocks(d portfolioDisclosure) (stockSample, string) {
	sample := stockSample{weights: make(map[string]decimal.Decimal)}
	publicationDay := observationCalendarDay(d.published).Format(time.DateOnly)
	// Check every row before deduplication and ranking. A low-weight old row
	// must not disappear just because it falls outside the displayed sample.
	var total decimal.Decimal
	maximum := decimal.NewFromInt(100)
	for _, h := range d.resolution.Holdings {
		raw := strings.TrimSpace(h.ReportingPeriod)
		period, ok := parseReportingPeriod(raw)
		day := period.Format(time.DateOnly)
		if !ok || !disclosedPeriod.MatchString(raw) || period.Year() < 1900 || day > publicationDay {
			return stockSample{}, "invalid-period"
		}
		if sample.period != "" && sample.period != day {
			return stockSample{}, "mixed-period"
		}
		sample.period = day
		key := disclosedSecurity(h)
		if key == "" || !h.HoldingRatio.IsPositive() {
			return stockSample{}, "invalid-holding"
		}
		if previous, exists := sample.weights[key]; exists {
			if !previous.Equal(h.HoldingRatio) {
				return stockSample{}, "invalid-holding"
			}
			continue
		}
		total = total.Add(h.HoldingRatio)
		if total.GreaterThan(maximum) {
			return stockSample{}, "invalid-holding"
		}
		sample.weights[key] = h.HoldingRatio
		sample.keys = append(sample.keys, key)
	}
	sort.Slice(sample.keys, func(i, j int) bool {
		a, b := sample.keys[i], sample.keys[j]
		if cmp := sample.weights[a].Cmp(sample.weights[b]); cmp != 0 {
			return cmp > 0
		}
		return a < b
	})
	if len(sample.keys) > 10 {
		for _, key := range sample.keys[10:] {
			delete(sample.weights, key)
		}
		sample.keys = sample.keys[:10]
	}
	for _, key := range sample.keys {
		sample.coverage = sample.coverage.Add(sample.weights[key])
	}
	return sample, ""
}

// compareDisclosures is deliberately not wired to an API. Inputs contain no
// NAVs or account data. All weights are in original percentage units (8.56 = 8.56%).
func compareDisclosures(left, right portfolioDisclosure, asOf time.Time) disclosedOverlap {
	pair := [2]portfolioDisclosure{left, right}
	for _, d := range pair {
		if !isObservationFundCode(d.fundID) || strings.TrimSpace(d.portfolioID) == "" || !observationURLValid(d.identityEvidence) {
			return disclosedOverlap{status: "unverified"}
		}
	}
	if left.fundID == right.fundID || strings.TrimSpace(left.portfolioID) == strings.TrimSpace(right.portfolioID) {
		return disclosedOverlap{status: "same-portfolio"}
	}
	// Resolve any competing reasons for withholding in stable fund-code order.
	if pair[1].fundID < pair[0].fundID {
		pair[0], pair[1] = pair[1], pair[0]
	}
	var a, b stockSample
	for _, d := range pair {
		if d.resolution.SourceKind != HoldingsSourceDirect || d.resolution.SourceFundID != d.fundID {
			return disclosedOverlap{status: "indirect"}
		}
		if !observationURLValid(d.reportEvidence) {
			return disclosedOverlap{status: "unverified"}
		}
		if d.published.IsZero() || d.published.After(asOf) {
			return disclosedOverlap{status: "unavailable"}
		}
		if !d.completeTop || d.resolution.WarmupScheduled || len(d.resolution.Holdings) == 0 {
			return disclosedOverlap{status: "incomplete"}
		}
		sample, status := sampleTopStocks(d)
		if status != "" {
			return disclosedOverlap{status: status}
		}
		if d.fundID == left.fundID {
			a = sample
		} else {
			b = sample
		}
	}
	if a.period != b.period {
		return disclosedOverlap{status: "mixed-period"}
	}
	result := disclosedOverlap{status: "ready", period: a.period, leftCoverage: a.coverage, rightCoverage: b.coverage}
	sum := decimal.Zero
	for _, key := range a.keys {
		other, found := b.weights[key]
		if !found {
			result.leftOnly = append(result.leftOnly, key)
			continue
		}
		weight := decimal.Min(a.weights[key], other)
		sum = sum.Add(weight)
		result.common = append(result.common, sharedSecurity{key, a.weights[key], other, weight})
	}
	for _, key := range b.keys {
		if _, found := a.weights[key]; !found {
			result.rightOnly = append(result.rightOnly, key)
		}
	}
	sort.Slice(result.common, func(i, j int) bool {
		x, y := result.common[i], result.common[j]
		if cmp := x.minimum.Cmp(y.minimum); cmp != 0 {
			return cmp > 0
		}
		return x.security < y.security
	})
	result.weight = &sum
	return result
}
