package service

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/shopspring/decimal"
)

// A node represents one verified portfolio, or a single unresolved code. The
// representative code is one of the inputs, never an inferred sibling.
type DisclosureNode struct {
	Classified *decimal.Decimal `json:"classified_percent,omitempty"`
	DisclosureSide
	Shares []string `json:"shares"`
	Status string   `json:"status"`
}

// A nil side means the security did not appear in that quarter's common
// sample. Its contribution to the sum is zero, not its actual position.
type DisclosureChange struct {
	Security string           `json:"security"`
	Name     string           `json:"name"`
	Current  *decimal.Decimal `json:"current_percent,omitempty"`
	Previous *decimal.Decimal `json:"previous_percent,omitempty"`
	Change   decimal.Decimal  `json:"change_pp"`
}

type DisclosurePair struct {
	SectorOverlap *decimal.Decimal      `json:"sector_overlap_percent,omitempty"`
	Sectors       []SectorMatch         `json:"sectors,omitempty"`
	Changes       []DisclosureChange    `json:"changes,omitempty"`
	Left          int                   `json:"left_index"`
	Right         int                   `json:"right_index"`
	Current       DisclosureComparison  `json:"current"`
	Previous      *DisclosureComparison `json:"previous,omitempty"`
	Change        *decimal.Decimal      `json:"change_pp,omitempty"`
}

type DisclosureMatrix struct {
	Period string           `json:"period"`
	AsOf   time.Time        `json:"as_of"`
	Nodes  []DisclosureNode `json:"nodes"`
	Pairs  []DisclosurePair `json:"pairs"`
	Ready  int              `json:"ready_pairs"`
}

// Matrix groups only verified identities at the requested quarter end. Each
// unordered pair is calculated once. A missing prior never becomes a zero delta.
func (a *DisclosureArchive) Matrix(codes []string, period string, asOf time.Time) (DisclosureMatrix, error) {
	var empty DisclosureMatrix
	if len(codes) < 2 || len(codes) > 12 {
		return empty, fmt.Errorf("expected 2 to 12 share codes")
	}
	if !validComparisonPeriod(period, asOf) {
		return empty, fmt.Errorf("expected a quarter end on or before the observation date")
	}
	m := DisclosureMatrix{Period: period, AsOf: asOf, Pairs: []DisclosurePair{}}
	current := make(map[string]reviewedShare)
	groups := make(map[string]int)
	for _, code := range codes {
		if !isObservationFundCode(code) {
			return empty, fmt.Errorf("expected a six-digit share code")
		}
		if _, seen := current[code]; seen {
			continue
		}
		review := a.reviewAt(code, period, asOf)
		current[code] = review
		doc, status := review.doc, review.status
		side := doc.side(code)
		if status == "verified" {
			if doc.Period == "" {
				status = "missing-report"
			} else {
				status = "ready"
				side.Count = len(doc.holdings)
				var coverage decimal.Decimal
				for _, h := range doc.holdings {
					coverage = coverage.Add(h.HoldingRatio)
				}
				side.Coverage = &coverage
			}
			if index, found := groups[side.Portfolio]; found {
				existing := &m.Nodes[index]
				existing.Shares = append(existing.Shares, code)
				// Prefer the listed class with a report over a notice-only identity.
				if (status == "ready" && existing.Status != "ready") || (status == existing.Status && code < existing.Fund) {
					existing.DisclosureSide = side
					existing.Status = status
				}
				continue
			}
			groups[side.Portfolio] = len(m.Nodes)
		}
		m.Nodes = append(m.Nodes, DisclosureNode{DisclosureSide: side, Shares: []string{code}, Status: status})
	}
	if len(current) < 2 {
		return empty, fmt.Errorf("expected at least two distinct share codes")
	}
	previous, _ := previousReportingPeriod(period)
	// Resolve each code at most once per quarter, regardless of matrix size.
	previousShares := make(map[string]reviewedShare)
	sectors := make([]map[string]decimal.Decimal, len(m.Nodes))
	for i, n := range m.Nodes {
		slices.Sort(n.Shares)
		if n.Status == "ready" {
			sectors[i] = map[string]decimal.Decimal{}
			var classified decimal.Decimal
			for _, h := range current[n.Fund].doc.holdings {
				if sector := classifySecurity(disclosedSecurity(h)).Sector; sector != "" {
					sectors[i][sector] = sectors[i][sector].Add(h.HoldingRatio)
					classified = classified.Add(h.HoldingRatio)
				}
			}
			m.Nodes[i].Classified = &classified
			previousShares[n.Fund] = a.reviewAt(n.Fund, previous, asOf)
		}
	}
	for i, l := range m.Nodes {
		for j := i + 1; j < len(m.Nodes); j++ {
			r := m.Nodes[j]
			p := DisclosurePair{Left: i, Right: j, Current: compareReviewed(current[l.Fund], current[r.Fund], period, asOf)}
			if p.Current.Weight != nil {
				m.Ready++
				p.compareSectors(sectors[i], sectors[j])
				prior := compareReviewed(previousShares[l.Fund], previousShares[r.Fund], previous, asOf)
				if prior.Weight != nil && prior.Left.Portfolio == l.Portfolio && prior.Right.Portfolio == r.Portfolio {
					change := p.Current.Weight.Sub(*prior.Weight)
					p.Previous = &prior
					p.Change = &change
					p.Changes = weightChanges(p.Current.Common, prior.Common)
				}
			}
			m.Pairs = append(m.Pairs, p)
		}
	}
	return m, nil
}

func weightChanges(current, previous []DisclosureMatch) []DisclosureChange {
	rows := make(map[string]DisclosureChange)
	for _, old := range previous {
		rows[old.Security] = DisclosureChange{Security: old.Security, Name: old.Name, Previous: &old.Minimum, Change: old.Minimum.Neg()}
	}
	for _, now := range current {
		row := rows[now.Security]
		row.Security, row.Name, row.Current = now.Security, now.Name, &now.Minimum
		row.Change = row.Change.Add(now.Minimum)
		rows[now.Security] = row
	}
	var changes []DisclosureChange
	for _, row := range rows {
		if !row.Change.IsZero() {
			changes = append(changes, row)
		}
	}
	slices.SortFunc(changes, func(a, b DisclosureChange) int {
		if cmp := b.Change.Abs().Cmp(a.Change.Abs()); cmp != 0 {
			return cmp
		}
		return strings.Compare(a.Security, b.Security)
	})
	return changes
}
