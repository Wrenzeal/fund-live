package service

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/shopspring/decimal"
)

func TestDisclosureMatrixClassification(t *testing.T) {
	a, s, at := newLensSample(t)
	r, err := NewPortfolioLens(a, s, s).Read(t.Context(), "owner", "", at)
	if err != nil {
		t.Fatal(err)
	}
	if r.Stocks[0].Sector != "互联网平台" || r.Stocks[0].Region != "中国香港" || classifySecurity("SH:00700").Sector != "" || len(classifySecurity("SZ:300502").Themes) < 2 {
		t.Fatal(r.Stocks[0])
	}
	m, err := a.Matrix([]string{"005827", "009342", "003095", "029367"}, "2026-09-30", at)
	if err != nil {
		t.Fatal(err)
	}
	var sum decimal.Decimal
	for _, v := range m.Pairs[0].Sectors {
		if v.Name == "" || !v.Minimum.Equal(decimal.Min(v.Left, v.Right)) {
			t.Fatal(v)
		}
		sum = sum.Add(v.Minimum)
	}
	if !sum.IsPositive() || !sum.Equal(*m.Pairs[0].SectorOverlap) || m.Pairs[1].SectorOverlap != nil || m.Pairs[2].SectorOverlap != nil {
		t.Fatal(m.Pairs[0].Sectors, m.Pairs[1].SectorOverlap)
	}
}

// The explicit offline example ships only fields rendered in the browser.
// Check every number, grouping and source against the real archive replay.
func TestDisclosureMatrixExample(t *testing.T) {
	a, _, at := newLensSample(t)
	expected, err := a.Matrix([]string{"005827", "009342", "110022", "003095", "003096", "029367"}, "2026-09-30", at)
	if err != nil {
		t.Fatal(err)
	}
	for i := range expected.Pairs {
		p := &expected.Pairs[i]
		p.Current.Left = DisclosureSide{Only: p.Current.Left.Only}
		p.Current.Right = DisclosureSide{Only: p.Current.Right.Only}
		if p.Previous != nil {
			p.Previous = &DisclosureComparison{Period: p.Previous.Period, Weight: p.Previous.Weight}
		}
	}
	raw, err := os.ReadFile("../../web/src/app/compare/example.json")
	if err != nil {
		t.Fatal(err)
	}
	var actual DisclosureMatrix
	if err := json.Unmarshal(raw, &actual); err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(actual)
	want, _ := json.Marshal(expected)
	if string(b) != string(want) {
		t.Fatal("comparison example differs from the audited replay")
	}
}
