package service

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/shopspring/decimal"
)

func TestDisclosureMatrixRealReports(t *testing.T) {
	a, err := LoadDisclosureArchive(os.DirFS("../../docs/contracts/fund-disclosures"))
	if err != nil {
		t.Fatal(err)
	}
	at := time.Date(2027, 2, 1, 0, 0, 0, 0, time.UTC)
	ids := []string{"005827", "009342", "110022", "003096", "003095", "029367", "005827"}
	m, err := a.Matrix(ids, quarterEnd, at)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Nodes) != 5 || len(m.Pairs) != 10 || m.Ready != 6 || m.Nodes[3].Fund != "003095" || !reflect.DeepEqual(m.Nodes[3].Shares, []string{"003095", "003096"}) || m.Nodes[4].Status != "unverified" {
		t.Fatalf("bad groups %+v", m.Nodes)
	}
	want := []string{"36.56", "13.84", "0", "", "15.6", "0", "", "0", "", ""}
	priorWeights := map[int]string{0: "34.27", 1: "12.95", 2: "0", 4: "23.01", 5: "0", 7: "0"}
	for i, p := range m.Pairs {
		if p.Left >= p.Right || m.Nodes[p.Left].Fund != p.Current.Left.Fund || m.Nodes[p.Right].Fund != p.Current.Right.Fund {
			t.Fatal(i, p)
		}
		if want[i] == "" {
			if p.Current.Weight != nil || p.Change != nil || p.Previous != nil || p.Current.Status != "unverified" {
				t.Fatal(i, p)
			}
			continue
		}
		if p.Current.Weight == nil || p.Current.Weight.String() != want[i] {
			t.Fatal(i, p.Current.Weight)
		}
		if prior, ok := priorWeights[i]; ok {
			if p.Previous == nil || p.Previous.Weight == nil || p.Previous.Weight.String() != prior || p.Previous.Period != "2026-06-30" || p.Change == nil || !p.Change.Equal(p.Current.Weight.Sub(*p.Previous.Weight)) {
				t.Fatal("missing comparable previous quarter")
			}
			var total decimal.Decimal
			for _, row := range p.Changes {
				total = total.Add(row.Change)
			}
			if !total.Equal(*p.Change) {
				t.Fatalf("changes %s do not reconcile to %s", total, p.Change)
			}
		} else if p.Change != nil || p.Previous != nil || len(p.Changes) > 0 {
			t.Fatal("fabricated prior pair", i)
		}
	}
	reversed, err := a.Matrix([]string{"009342", "005827"}, quarterEnd, at)
	if err != nil {
		t.Fatal(err)
	}
	if !reversed.Pairs[0].Change.Equal(*m.Pairs[0].Change) || reversed.Pairs[0].Current.Left.Fund != "009342" {
		t.Fatal("not symmetric")
	}
	m.Nodes[3].Shares[0] = "999999"
	if ids[4] != "003095" {
		t.Fatal("input mutation")
	}
}

func TestDisclosureMatrixNoInventedData(t *testing.T) {
	a, err := LoadDisclosureArchive(testDocuments(t, readReview(t, "003095-2026Q3"), readReview(t, "007639-add-c")))
	if err != nil {
		t.Fatal(err)
	}
	at := time.Date(2027, 2, 1, 0, 0, 0, 0, time.UTC)
	for _, ids := range [][]string{{"003095"}, {"003095", "003095"}, {"003095", "3096"}, make([]string, 13)} {
		if _, err := a.Matrix(ids, quarterEnd, at); err == nil {
			t.Fatal("accepted invalid input", ids)
		}
	}
	for _, date := range []string{"2026Q3", "2026-09-29", "2027-03-31"} {
		if _, err := a.Matrix([]string{"003095", "003096"}, date, at); err == nil {
			t.Fatal(date)
		}
	}
	m, err := a.Matrix([]string{"003096", "003095"}, quarterEnd, at)
	if err != nil || len(m.Nodes) != 1 || len(m.Pairs) != 0 || m.Ready != 0 {
		t.Fatal(m, err)
	}
	m, err = a.Matrix([]string{"029367", "007639", "003095"}, "2026-12-31", at)
	if err != nil || len(m.Nodes) != 2 || m.Nodes[0].Status != "missing-report" || m.Ready != 0 || m.Pairs[0].Current.Weight != nil {
		t.Fatal(m, err)
	}
	early, err := a.Matrix([]string{"003095", "003096", "000001"}, quarterEnd, time.Date(2026, 10, 28, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	data, _ := json.Marshal(early)
	if len(early.Nodes) != 3 || early.Ready != 0 || strings.Contains(string(data), "zofund") || strings.Contains(string(data), "overlap_percent") {
		t.Fatal(string(data))
	}
}

func TestDisclosureMatrixChangeBreakdown(t *testing.T) {
	row := func(key string, value int64) DisclosureMatch {
		return DisclosureMatch{Security: key, Name: key, Minimum: decimal.NewFromInt(value)}
	}
	previous := []DisclosureMatch{row("SH:600001", 4), row("HK:00700", 3), row("SZ:000003", 2)}
	current := []DisclosureMatch{row("SZ:000001", 4), row("HK:00700", 2), row("SZ:000003", 2)}
	got := weightChanges(current, previous)
	if len(got) != 3 || got[0].Security != "SH:600001" || got[0].Current != nil || got[0].Change.String() != "-4" || got[1].Previous != nil || got[1].Change.String() != "4" || got[2].Change.String() != "-1" {
		t.Fatal(got)
	}
}

func TestDisclosureMatrixWithholdsChangedIdentityOrSupersededReport(t *testing.T) {
	x, y := readReview(t, "005827-2026Q3"), readReview(t, "009342-2026Q3")
	prevX, prevY := readReview(t, "005827-2026Q2"), readReview(t, "009342-2026Q2")
	prevX.Portfolio = "123456"
	prevX.Shares = append(prevX.Shares, "123456")
	prevX.NetAssets["123456"] = decimal.NewFromInt(1)
	prevX.NetAssets["005827"] = prevX.NetAssets["005827"].Sub(decimal.NewFromInt(1))
	correction := x
	correction.Revision = 2
	correction.Review = "pending"
	correction.RecordedAt = time.Date(2027, 1, 5, 0, 0, 0, 0, time.UTC)
	a, err := LoadDisclosureArchive(testDocuments(t, x, y, prevX, prevY, correction))
	if err != nil {
		t.Fatal(err)
	}
	for _, at := range []time.Time{correction.RecordedAt.Add(-time.Second), correction.RecordedAt} {
		m, err := a.Matrix([]string{"005827", "009342"}, quarterEnd, at)
		if err != nil {
			t.Fatal(err)
		}
		p := m.Pairs[0]
		if p.Change != nil || p.Previous != nil || len(p.Changes) != 0 {
			t.Fatal("changed identity cannot be compared over time")
		}
		if !reflect.DeepEqual(p.Current, a.Compare("005827", "009342", quarterEnd, at)) {
			t.Fatal("pair and matrix differ")
		}
		if at.Equal(correction.RecordedAt) && (m.Nodes[0].Status != "pending" || m.Nodes[0].Coverage != nil || p.Current.Weight != nil || m.Ready != 0) {
			t.Fatal("superseded report leaked")
		}
	}
}

func TestDisclosureMatrixExpandedReports(t *testing.T) {
	a, err := LoadDisclosureArchive(os.DirFS("../../docs/contracts/fund-disclosures"))
	if err != nil {
		t.Fatal(err)
	}
	added := readReview(t, "003095-2026Q2").RecordedAt
	ids := []string{"005827", "009342", "110022", "003095", "003096", "007639", "029367"}
	m, err := a.Matrix(ids, quarterEnd, added)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Nodes) != 6 || m.Ready != 10 || m.Nodes[4].Coverage == nil || m.Nodes[4].Coverage.String() != "78.81" || m.Nodes[5].Status != "unverified" {
		t.Fatal("C class cannot inherit the older A-class report")
	}
	for _, p := range m.Pairs {
		if p.Right == 5 {
			if p.Change != nil || p.Current.Weight != nil {
				t.Fatal("unverified quarter")
			}
			continue
		}
		if p.Previous == nil || p.Change == nil {
			t.Fatalf("missing prior for %d/%d", p.Left, p.Right)
		}
		if p.Right == 4 && p.Previous.Right.Coverage.String() != "73.7" {
			t.Fatal(p.Previous.Right)
		}
	}
	before, err := a.Matrix([]string{"003096", "110022"}, quarterEnd, added.Add(-time.Second))
	if err != nil || before.Pairs[0].Current.Weight == nil || before.Pairs[0].Previous != nil || before.Pairs[0].Change != nil {
		t.Fatal("a later transcription must not change earlier results")
	}
}
