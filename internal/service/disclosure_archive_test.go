package service

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/shopspring/decimal"
)

const quarterEnd = "2026-09-30"

func readReview(t *testing.T, id string) reviewDocument {
	t.Helper()
	data, err := os.ReadFile("../../docs/contracts/fund-disclosures/" + id + ".v1.json")
	if err != nil {
		t.Fatal(err)
	}
	var d reviewDocument
	if err := json.Unmarshal(data, &d); err != nil {
		t.Fatal(err)
	}
	return d
}

func TestDisclosureArchiveRealReports(t *testing.T) {
	a, err := LoadDisclosureArchive(os.DirFS("../../docs/contracts/fund-disclosures"))
	if err != nil {
		t.Fatal(err)
	}
	asOf := time.Date(2027, 2, 1, 0, 0, 0, 0, time.UTC)
	got := a.Compare("005827", "009342", quarterEnd, asOf)
	if got.Status != "ready" || got.Weight == nil || got.Weight.String() != "36.56" || len(got.Common) != 8 || got.Common[0].Security != "HK:00883" || got.Left.Coverage.String() != "42.62" || got.Right.Coverage.String() != "59.48" {
		t.Fatalf("unexpected: %+v", got)
	}
	if got.Left.Evidence.ID != "005827-2026Q3" || got.Right.Evidence.Revision != 1 || len(got.Left.Only) != 2 || len(got.Right.Only) != 2 {
		t.Fatal(got)
	}
	other := a.Compare("003096", "005827", quarterEnd, asOf)
	if other.Status != "ready" || other.Weight == nil || !other.Weight.IsZero() || other.Left.Coverage.String() != "74.79" || other.Left.Fund != "003096" || other.Left.Portfolio != "003095" {
		t.Fatal(other)
	}
	for _, tc := range []struct{ a, b, period, status string }{
		{"003095", "003096", quarterEnd, "same-portfolio"},
		{"029367", "007639", quarterEnd, "unverified"},
		{"029367", "007639", "2026-12-31", "same-portfolio"},
		{"029367", "005827", "2026-12-31", "unverified"},
		{"005827", "009342", "2026-06-30", "unverified"},
		{"005827", "009342", "2026-09-31", "invalid-period"},
		{"005827", "009342", "2026-09-29", "invalid-period"},
		{"005827", "009342", "2027-03-31", "invalid-period"},
	} {
		r := a.Compare(tc.a, tc.b, tc.period, asOf)
		if r.Status != tc.status || r.Weight != nil || r.Left.Coverage != nil || r.Right.Coverage != nil {
			t.Fatal(tc, r)
		}
	}
	for _, at := range []time.Time{time.Time{}, got.Left.Evidence.RecordedAt.Add(-time.Second)} {
		r := a.Compare("005827", "009342", quarterEnd, at)
		if r.Weight != nil || r.Left.Evidence != nil {
			t.Fatal("future document leaked", r)
		}
	}
	got.Left.Evidence.ID = "mutated"
	if a.Compare("005827", "009342", quarterEnd, asOf).Left.Evidence.ID != "005827-2026Q3" {
		t.Fatal("mutated archive")
	}
}

func testDocuments(t *testing.T, docs ...reviewDocument) fstest.MapFS {
	t.Helper()
	files := fstest.MapFS{}
	for _, d := range docs {
		data, err := json.Marshal(d)
		if err != nil {
			t.Fatal(err)
		}
		files[d.filename()] = &fstest.MapFile{Data: data}
	}
	return files
}

func TestDisclosureArchiveRevisions(t *testing.T) {
	x := readReview(t, "005827-2026Q3")
	y := readReview(t, "009342-2026Q3")
	correction := readReview(t, x.ID)
	correction.Revision = 2
	correction.SHA256 = strings.Repeat("e", 64)
	correction.RecordedAt = x.RecordedAt.Add(time.Hour)
	correction.Stocks[0].Value = decimal.RequireFromString("984498514.66")
	correction.Stocks[0].Weight = decimal.RequireFromString("5.20")
	// Preserve the original ranking after the correction.
	first := correction.Stocks[0]
	copy(correction.Stocks[:3], correction.Stocks[1:4])
	correction.Stocks[3] = first
	pending := correction
	pending.Revision = 3
	pending.SHA256 = strings.Repeat("d", 64)
	pending.RecordedAt = correction.RecordedAt.Add(time.Hour)
	pending.Review = "pending"
	pending.Stocks = nil
	a, err := LoadDisclosureArchive(testDocuments(t, pending, correction, y, x))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		at      time.Time
		version int
		weight  string
	}{
		{correction.RecordedAt.Add(-time.Nanosecond), 1, "36.56"}, {correction.RecordedAt, 2, "36.29"}, {pending.RecordedAt, 3, ""},
	} {
		got := a.Compare(x.Portfolio, y.Portfolio, quarterEnd, tc.at)
		if got.Left.Evidence == nil || got.Left.Evidence.Revision != tc.version {
			t.Fatal(got)
		}
		if tc.weight == "" {
			if got.Weight != nil || got.Status != "pending" {
				t.Fatal(got)
			}
		} else if got.Weight == nil || got.Weight.String() != tc.weight {
			t.Fatal(got)
		}
	}
}

func TestDisclosureArchiveRejectsInvalidDocuments(t *testing.T) {
	for _, tc := range []struct {
		name   string
		mutate func(*reviewDocument)
	}{
		{"untrusted host", func(d *reviewDocument) { d.URL = "https://cdn.efunds.com.cn.example.test/report.pdf" }},
		{"no digest", func(d *reviewDocument) { d.SHA256 = "" }},
		{"missing evidence pages", func(d *reviewDocument) { d.Pages = "" }},
		{"unknown review", func(d *reviewDocument) { d.Review = "unchecked" }},
		{"missing revision", func(d *reviewDocument) { d.Revision = 2 }},
		{"invalid publication", func(d *reviewDocument) { d.PublishedOn = "2026-08-01" }},
		{"backdated ingestion", func(d *reviewDocument) { d.RecordedAt = time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC) }},
		{"wrong coverage", func(d *reviewDocument) { d.Stocks = d.Stocks[:9] }},
		{"duplicate stock", func(d *reviewDocument) { d.Stocks[1] = d.Stocks[0] }},
		{"wrong denominator", func(d *reviewDocument) { delete(d.NetAssets, "003096") }},
		{"wrong percentage", func(d *reviewDocument) { d.Stocks[0].Weight = decimal.NewFromInt(8) }},
		{"mixed issuer", func(d *reviewDocument) { d.Portfolio = "123456" }},
		{"overextended period", func(d *reviewDocument) { d.Until = "" }},
		{"duplicate share", func(d *reviewDocument) { d.Shares = append(d.Shares, d.Shares[0]) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d := readReview(t, "003095-2026Q3")
			tc.mutate(&d)
			if _, err := LoadDisclosureArchive(testDocuments(t, d)); err == nil {
				t.Fatal("invalid evidence accepted")
			}
		})
	}
}

func TestDisclosureArchiveBoundariesAndConflicts(t *testing.T) {
	d := readReview(t, "007639-add-c")
	d.Until = "2027-01-01"
	a, err := LoadDisclosureArchive(testDocuments(t, d))
	if err != nil {
		t.Fatal(err)
	}
	for day, want := range map[string]string{"2026-10-11": "unverified", "2026-10-12": "verified", "2026-12-31": "verified", "2027-01-01": "unverified"} {
		_, status := a.lookup("029367", day, d.RecordedAt)
		if status != want {
			t.Fatal(day, status)
		}
	}
	other := d
	other.ID = "other"
	other.SHA256 = strings.Repeat("e", 64)
	other.Portfolio = "123456"
	other.Shares = []string{"123456", "029367"}
	other.From = "2026-12-31"
	other.Until = ""
	if _, err := LoadDisclosureArchive(testDocuments(t, d, other)); err == nil {
		t.Fatal("ambiguous membership accepted")
	}
	other.From = d.Until
	if _, err := LoadDisclosureArchive(testDocuments(t, d, other)); err != nil {
		t.Fatal(err)
	}
}

func TestDisclosureArchiveDateOnlyAndPDFChecks(t *testing.T) {
	d := readReview(t, "005827-2026Q3")
	d.RecordedAt = time.Date(2026, 10, 27, 8, 0, 0, 0, time.UTC)
	d.SHA256 = fmt.Sprintf("%x", sha256.Sum256([]byte("original")))
	files := testDocuments(t, d)
	a, err := LoadDisclosureArchive(files)
	if err != nil {
		t.Fatal(err)
	}
	midnight := time.Date(2026, 10, 27, 16, 0, 0, 0, time.UTC)
	if _, status := a.lookup(d.Portfolio, quarterEnd, midnight.Add(-time.Nanosecond)); status != "unverified" {
		t.Fatal(status)
	}
	if _, status := a.lookup(d.Portfolio, quarterEnd, midnight); status != "verified" {
		t.Fatal(status)
	}
	pdfs := fstest.MapFS{"005827-2026Q3.v1.pdf": &fstest.MapFile{Data: []byte("original")}}
	if err := a.VerifyPDFs(pdfs); err != nil {
		t.Fatal(err)
	}
	pdfs["005827-2026Q3.v1.pdf"].Data = []byte("changed")
	if a.VerifyPDFs(pdfs) == nil || a.VerifyPDFs(fstest.MapFS{}) == nil {
		t.Fatal("missing or changed original accepted")
	}
	files[d.filename()].Data = append(files[d.filename()].Data, []byte(` {}`)...)
	if _, err := LoadDisclosureArchive(files); err == nil {
		t.Fatal("trailing JSON accepted")
	}
}

func TestDisclosureArchiveRequiresReportForEachClass(t *testing.T) {
	x := readReview(t, "005827-2026Q3")
	notice := readReview(t, "007639-add-c")
	notice.From = "2026-09-30"
	a, err := LoadDisclosureArchive(testDocuments(t, x, notice))
	if err != nil {
		t.Fatal(err)
	}
	got := a.Compare("029367", "005827", quarterEnd, x.RecordedAt.Add(time.Hour))
	if got.Status != "missing-report" || got.Weight != nil {
		t.Fatal(got)
	}
}

func TestDisclosureArchiveKnownCorrectionStopsStaleResultImmediately(t *testing.T) {
	x, y := readReview(t, "005827-2026Q3"), readReview(t, "009342-2026Q3")
	correction := x
	correction.Revision = 2
	correction.SHA256 = strings.Repeat("f", 64)
	correction.PublishedOn = "2027-01-04"
	correction.RecordedAt = time.Date(2027, 1, 4, 6, 0, 0, 0, time.UTC)
	a, err := LoadDisclosureArchive(testDocuments(t, x, y, correction))
	if err != nil {
		t.Fatal(err)
	}
	got := a.Compare(x.Portfolio, y.Portfolio, quarterEnd, correction.RecordedAt)
	if got.Status != "pending" || got.Weight != nil {
		t.Fatalf("known correction still returned %s", got.Status)
	}
	after := a.Compare(x.Portfolio, y.Portfolio, quarterEnd, correction.RecordedAt.Add(24*time.Hour))
	if after.Status != "ready" || after.Left.Evidence.Revision != 2 {
		t.Fatal(after)
	}
}

func TestDisclosureArchiveRejectsConflictingOrInvalidWeights(t *testing.T) {
	x := readReview(t, "005827-2026Q3")
	for i := range x.Stocks {
		x.Stocks[i].Value = decimal.NewFromInt(2000000000)
		x.Stocks[i].Weight = decimal.RequireFromString("10.56")
	}
	if _, err := LoadDisclosureArchive(testDocuments(t, x)); err == nil {
		t.Fatal("sum above 100% must fail import")
	}
}
