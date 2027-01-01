package service

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
)

// DisclosureEvidence is the provenance of a reviewed local transcription. The
// date printed on the PDF is not an intraday timestamp or an ingestion time.
type DisclosureEvidence struct {
	ID          string    `json:"id"`
	Revision    int       `json:"revision"`
	URL         string    `json:"url"`
	SHA256      string    `json:"sha256"`
	Pages       string    `json:"pages"`
	PublishedOn string    `json:"published_on"`
	RecordedAt  time.Time `json:"recorded_at"`
	Review      string    `json:"review"`
}

type reviewStock struct {
	Market domain.Exchange `json:"market"`
	Code   string          `json:"code"`
	Name   string          `json:"name"`
	Value  decimal.Decimal `json:"value"`
	Weight decimal.Decimal `json:"weight"`
}

// A report identifies the listed classes only at period end. A separate
// class announcement may establish a longer interval, but never supplies stocks.
type reviewDocument struct {
	DisclosureEvidence
	Name         string                     `json:"name"`
	Portfolio    string                     `json:"portfolio"`
	Shares       []string                   `json:"shares"`
	From         string                     `json:"valid_from"`
	Until        string                     `json:"valid_until,omitempty"`
	Period       string                     `json:"period,omitempty"`
	NetAssets    map[string]decimal.Decimal `json:"net_assets,omitempty"`
	ExpectedRows int                        `json:"expected_rows,omitempty"`
	Stocks       []reviewStock              `json:"stocks,omitempty"`
	available    time.Time
	holdings     []domain.StockHolding
}

func (d reviewDocument) filename() string { return fmt.Sprintf("%s.v%d.json", d.ID, d.Revision) }

// DisclosureArchive is read-only after loading. Never accept unreviewed paths
// or submitted JSON from an HTTP request. No network calls or account lookups.
type DisclosureArchive struct{ series map[string][]reviewDocument }

var reportID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,80}$`)
var pdfDigest = regexp.MustCompile(`^[0-9a-f]{64}$`)

func managerPDF(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || !strings.HasSuffix(u.Path, ".pdf") {
		return false
	}
	switch u.Host {
	case "www.zofund.com", "cdn.efunds.com.cn", "www.99fund.com":
		return true
	}
	return false
}

func reviewDay(day string) (time.Time, error) {
	return time.ParseInLocation(time.DateOnly, day, observationLocation)
}

func (d *reviewDocument) validate() error {
	if !reportID.MatchString(d.ID) || d.Revision < 1 || !pdfDigest.MatchString(d.SHA256) || !managerPDF(d.URL) || strings.TrimSpace(d.Pages) == "" {
		return fmt.Errorf("missing or invalid evidence")
	}
	if d.Review != "verified" && d.Review != "pending" {
		return fmt.Errorf("invalid review state")
	}
	published, err := reviewDay(d.PublishedOn)
	if err != nil || d.RecordedAt.IsZero() || d.RecordedAt.Before(published) {
		return fmt.Errorf("invalid publication or recording time")
	}
	// Do not assume a report was public at midnight on the date printed on it.
	d.available = published.AddDate(0, 0, 1)
	if d.RecordedAt.After(d.available) {
		d.available = d.RecordedAt
	}
	start, err := reviewDay(d.From)
	if err != nil {
		return fmt.Errorf("invalid membership start")
	}
	if d.Until != "" {
		if end, err := reviewDay(d.Until); err != nil || !end.After(start) {
			return fmt.Errorf("invalid membership end")
		}
	}
	if strings.TrimSpace(d.Name) == "" || !slices.Contains(d.Shares, d.Portfolio) {
		return fmt.Errorf("missing main class")
	}
	slices.Sort(d.Shares)
	for i, code := range d.Shares {
		if !isObservationFundCode(code) || (i > 0 && d.Shares[i-1] == code) {
			return fmt.Errorf("invalid or duplicate class %q", code)
		}
	}
	if d.Period == "" {
		if len(d.Stocks) != 0 || len(d.NetAssets) != 0 || d.ExpectedRows != 0 {
			return fmt.Errorf("membership notice cannot supply holdings")
		}
		return nil
	}
	if !disclosedPeriod.MatchString(d.Period) || d.Period != d.From || d.Until != start.AddDate(0, 0, 1).Format(time.DateOnly) || start.After(published) {
		return fmt.Errorf("report must attest only its quarter end")
	}
	if d.Review == "pending" {
		return nil
	}
	if d.ExpectedRows < 1 || d.ExpectedRows > 10 || d.ExpectedRows != len(d.Stocks) || len(d.NetAssets) != len(d.Shares) {
		return fmt.Errorf("incomplete top section or class net assets")
	}
	var nav decimal.Decimal
	for _, code := range d.Shares {
		value := d.NetAssets[code]
		if !value.IsPositive() {
			return fmt.Errorf("missing positive net assets for %s", code)
		}
		nav = nav.Add(value)
	}
	// Verify every transcribed percentage independently against the combined
	// assets of all classes. Keep the original percentages, not the recomputed values.
	var total decimal.Decimal
	seen := make(map[string]bool)
	for i, row := range d.Stocks {
		holding := domain.StockHolding{Exchange: row.Market, StockCode: row.Code, StockName: row.Name, MarketValue: row.Value, HoldingRatio: row.Weight, ReportingPeriod: d.Period}
		key := disclosedSecurity(holding)
		if key == "" || seen[key] || strings.TrimSpace(row.Name) == "" || !row.Value.IsPositive() || !row.Weight.IsPositive() || (i > 0 && d.Stocks[i-1].Value.LessThan(row.Value)) {
			return fmt.Errorf("invalid or out-of-order stock at row %d", i+1)
		}
		if !row.Value.Shift(2).DivRound(nav, 2).Equal(row.Weight) {
			return fmt.Errorf("row %d weight inconsistent with portfolio net assets", i+1)
		}
		total = total.Add(row.Weight)
		seen[key] = true
		d.holdings = append(d.holdings, holding)
	}
	if total.GreaterThan(decimal.NewFromInt(100)) {
		return fmt.Errorf("top weights exceed 100 percent")
	}
	return nil
}

// LoadDisclosureArchive accepts a directory of versioned JSON reviews. One
// malformed file rejects the batch instead of producing a partial comparison.
func LoadDisclosureArchive(dir fs.FS) (*DisclosureArchive, error) {
	files, err := fs.ReadDir(dir, ".")
	if err != nil {
		return nil, err
	}
	a := &DisclosureArchive{series: make(map[string][]reviewDocument)}
	for _, file := range files {
		if file.IsDir() || !strings.HasSuffix(file.Name(), ".json") {
			continue
		}
		data, err := fs.ReadFile(dir, file.Name())
		if err != nil {
			return nil, err
		}
		var d reviewDocument
		dec := json.NewDecoder(bytes.NewReader(data))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&d); err != nil {
			return nil, fmt.Errorf("%s: %w", file.Name(), err)
		}
		if dec.Decode(new(any)) != io.EOF || d.filename() != file.Name() {
			return nil, fmt.Errorf("%s: unexpected content or version filename", file.Name())
		}
		if err := d.validate(); err != nil {
			return nil, fmt.Errorf("%s: %w", file.Name(), err)
		}
		a.series[d.ID] = append(a.series[d.ID], d)
	}
	if len(a.series) == 0 {
		return nil, fmt.Errorf("no disclosure reviews")
	}
	if err := a.validateSeries(); err != nil {
		return nil, err
	}
	return a, nil
}

func (a *DisclosureArchive) validateSeries() error {
	byShare := map[string][]reviewDocument{}
	for _, series := range a.series {
		slices.SortFunc(series, func(x, y reviewDocument) int { return x.Revision - y.Revision })
		first := series[0]
		for i, d := range series {
			if d.Revision != i+1 || (i > 0 && (!d.RecordedAt.After(series[i-1].RecordedAt) || d.PublishedOn < series[i-1].PublishedOn)) {
				return fmt.Errorf("%s: missing or backdated revision", d.filename())
			}
			if d.Portfolio != first.Portfolio || d.Period != first.Period || d.From != first.From || d.Until != first.Until || !slices.Equal(d.Shares, first.Shares) {
				return fmt.Errorf("%s: changed identity or interval", d.filename())
			}
		}
		for _, share := range first.Shares {
			for _, other := range byShare[share] {
				if (other.Until != "" && other.Until <= first.From) || (first.Until != "" && first.Until <= other.From) {
					continue
				}
				// A notice and its matching report may coexist. Never use two
				// independent reports or conflicting portfolio IDs for the same day.
				bothReportsOrBothNotices := (first.Period == "") == (other.Period == "")
				if first.Portfolio != other.Portfolio || bothReportsOrBothNotices {
					return fmt.Errorf("ambiguous evidence for %s: %s / %s", share, first.ID, other.ID)
				}
			}
			byShare[share] = append(byShare[share], first)
		}
	}
	return nil
}

// VerifyPDFs checks local originals against the reviewed fingerprints. The
// original files stay outside the repository; a matching digest is not a review.
func (a *DisclosureArchive) VerifyPDFs(dir fs.FS) error {
	for _, series := range a.series {
		for _, d := range series {
			if err := d.DisclosureEvidence.VerifyPDF(dir); err != nil {
				return err
			}
		}
	}
	return nil
}

// VerifyPDF compares a local original to one validated review record.
func (e DisclosureEvidence) VerifyPDF(dir fs.FS) error {
	if !reportID.MatchString(e.ID) || e.Revision < 1 {
		return fmt.Errorf("invalid report identity")
	}
	name := fmt.Sprintf("%s.v%d.pdf", e.ID, e.Revision)
	f, err := dir.Open(name)
	if err != nil {
		return err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return err
	}
	if fmt.Sprintf("%x", h.Sum(nil)) != e.SHA256 {
		return fmt.Errorf("%s: PDF digest mismatch", name)
	}
	return nil
}
