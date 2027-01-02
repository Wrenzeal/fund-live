package service

import (
	"slices"
	"strings"

	"github.com/shopspring/decimal"
)

// Use the same static instrument labels on both surfaces. These are FundLive
// classifications, not the fund manager's industry table or issuer domicile.
type DisclosureLabels struct {
	Sector string   `json:"sector,omitempty"`
	Region string   `json:"listing_region,omitempty"`
	Themes []string `json:"themes,omitempty"`
}

func classifySecurity(security string) DisclosureLabels {
	market, code, _ := strings.Cut(security, ":")
	key := sectorInstrumentKey(code, market)
	var labels DisclosureLabels
	switch market {
	case "SH", "SZ", "BJ":
		labels.Region = "中国内地"
	case "HK":
		labels.Region = "中国香港"
	case "US":
		labels.Region = "美国"
	}
	for _, sector := range defaultFundSectors {
		if sector.IsEnabled && sector.Code != "other_equity" && sector.Code == defaultInstrumentSectorMapByKey[key] {
			labels.Sector = sector.Name
			break
		}
	}
	// Tags may overlap. Relevance scores are not percentages of a position.
	for _, tag := range defaultInstrumentThemeMapByKey[key] {
		for _, theme := range defaultFundThemes {
			if theme.IsEnabled && theme.Code == tag.ThemeCode && !slices.Contains(labels.Themes, theme.Name) {
				labels.Themes = append(labels.Themes, theme.Name)
				break
			}
		}
	}
	return labels
}

type SectorMatch struct {
	Name    string          `json:"name"`
	Left    decimal.Decimal `json:"left_percent"`
	Right   decimal.Decimal `json:"right_percent"`
	Minimum decimal.Decimal `json:"minimum_percent"`
}

// Aggregate each side before taking minima. Unclassified securities on two
// sides never match and a wholly unclassified sample has no numeric result.
func (p *DisclosurePair) compareSectors(left, right map[string]decimal.Decimal) {
	if len(left) == 0 || len(right) == 0 {
		return
	}
	var total decimal.Decimal
	for name, l := range left {
		if r, ok := right[name]; ok {
			min := decimal.Min(l, r)
			total = total.Add(min)
			p.Sectors = append(p.Sectors, SectorMatch{name, l, r, min})
		}
	}
	slices.SortFunc(p.Sectors, func(a, b SectorMatch) int {
		if n := b.Minimum.Cmp(a.Minimum); n != 0 {
			return n
		}
		return strings.Compare(a.Name, b.Name)
	})
	p.SectorOverlap = &total
}
