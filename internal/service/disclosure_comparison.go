package service

import (
	"slices"
	"time"

	"github.com/shopspring/decimal"
)

// Values are percentages of each portfolio's NAV, not normalized to the
// disclosed subset. Missing numbers are omitted; a measured zero is retained.
type DisclosureComparison struct {
	Status string            `json:"status"`
	Period string            `json:"period"`
	AsOf   time.Time         `json:"as_of"`
	Left   DisclosureSide    `json:"left"`
	Right  DisclosureSide    `json:"right"`
	Weight *decimal.Decimal  `json:"overlap_percent,omitempty"`
	Common []DisclosureMatch `json:"common,omitempty"`
}

type DisclosureSide struct {
	Name      string               `json:"name,omitempty"`
	Count     int                  `json:"count,omitempty"`
	Fund      string               `json:"fund"`
	Portfolio string               `json:"portfolio,omitempty"`
	Evidence  *DisclosureEvidence  `json:"evidence,omitempty"`
	Coverage  *decimal.Decimal     `json:"coverage_percent,omitempty"`
	Only      []DisclosurePosition `json:"only,omitempty"`
}

type DisclosurePosition struct {
	Security string          `json:"security"`
	Name     string          `json:"name"`
	Weight   decimal.Decimal `json:"weight_percent"`
}

type DisclosureMatch struct {
	Security string          `json:"security"`
	Name     string          `json:"name"`
	Left     decimal.Decimal `json:"left_percent"`
	Right    decimal.Decimal `json:"right_percent"`
	Minimum  decimal.Decimal `json:"minimum_percent"`
}

// Choose the newest revision that existed at asOf *before* checking review
// status. A correction awaiting review must suppress the old result.
func (a *DisclosureArchive) lookup(share, day string, asOf time.Time) (reviewDocument, string) {
	var selected reviewDocument
	var pending reviewDocument
	for _, series := range a.series {
		first := series[0]
		if day < first.From || (first.Until != "" && day >= first.Until) || !slices.Contains(first.Shares, share) {
			continue
		}
		for i := len(series) - 1; i >= 0; i-- {
			d := series[i]
			if d.RecordedAt.After(asOf) {
				continue
			}
			// If a new revision is already known, never fall back to a superseded
			// version while waiting for the date-only publication cutoff.
			if d.available.After(asOf) {
				if i > 0 {
					return reviewDocument{}, "pending"
				}
				break
			}
			if d.Review != "verified" {
				if pending.ID == "" || d.Period != "" {
					pending = d
				}
				break
			}
			if selected.ID == "" || d.Period != "" {
				selected = d
			}
			break
		}
	}
	if pending.ID != "" {
		return pending, "pending"
	}
	if selected.ID == "" {
		return reviewDocument{}, "unverified"
	}
	return selected, "verified"
}

func (d reviewDocument) side(fund string) DisclosureSide {
	side := DisclosureSide{Fund: fund}
	if d.ID != "" {
		side.Evidence = &d.DisclosureEvidence
	}
	if d.Review == "verified" {
		side.Portfolio = d.Portfolio
		side.Name = d.Name
	}
	return side
}

func (d reviewDocument) positions() map[string]DisclosurePosition {
	positions := make(map[string]DisclosurePosition, len(d.holdings))
	for _, h := range d.holdings {
		key := disclosedSecurity(h)
		positions[key] = DisclosurePosition{key, h.StockName, h.HoldingRatio}
	}
	return positions
}

func (d reviewDocument) input(share string) portfolioDisclosure {
	// Only a class explicitly named in this report can reach this path. No
	// resolution by similar name, sibling mapping, or underlying ETF.
	return portfolioDisclosure{
		fundID: share, portfolioID: d.Portfolio, identityEvidence: d.URL,
		reportEvidence: d.URL, published: d.available, completeTop: true,
		resolution: HoldingsResolution{SourceKind: HoldingsSourceDirect, SourceFundID: share, Holdings: d.holdings},
	}
}

// Compare requires an explicit quarter end. Never fall back to the most
// recent quarter if either document is missing for the requested date.
func (a *DisclosureArchive) Compare(left, right, period string, asOf time.Time) DisclosureComparison {
	result := DisclosureComparison{Period: period, AsOf: asOf, Left: DisclosureSide{Fund: left}, Right: DisclosureSide{Fund: right}}
	day, err := reviewDay(period)
	if err != nil || !disclosedPeriod.MatchString(period) || day.After(asOf) {
		result.Status = "invalid-period"
		return result
	}
	l, ls := a.lookup(left, period, asOf)
	r, rs := a.lookup(right, period, asOf)
	result.Left = l.side(left)
	result.Right = r.side(right)
	switch {
	case ls == "pending" || rs == "pending":
		result.Status = "pending"
	case ls != "verified" || rs != "verified":
		result.Status = "unverified"
	case l.Portfolio == r.Portfolio:
		result.Status = "same-portfolio"
	case l.Period == "" || r.Period == "":
		result.Status = "missing-report"
	default:
		overlap := compareDisclosures(l.input(left), r.input(right), asOf)
		result.Status = overlap.status
		if overlap.weight == nil {
			return result
		}
		result.Weight = overlap.weight
		result.Left.Count, result.Right.Count = len(l.holdings), len(r.holdings)
		result.Left.Coverage = &overlap.leftCoverage
		result.Right.Coverage = &overlap.rightCoverage
		leftRows, rightRows := l.positions(), r.positions()
		for _, key := range overlap.leftOnly {
			result.Left.Only = append(result.Left.Only, leftRows[key])
		}
		for _, key := range overlap.rightOnly {
			result.Right.Only = append(result.Right.Only, rightRows[key])
		}
		for _, match := range overlap.common {
			result.Common = append(result.Common, DisclosureMatch{match.security, leftRows[match.security].Name, match.left, match.right, match.minimum})
		}
	}
	return result
}
