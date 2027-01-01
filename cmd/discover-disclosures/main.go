// Command discover-disclosures lists unverified quarterly notice leads, not archive records.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/service"
)

type candidate struct {
	domain.FundObservationNotice
	Period       string `json:"period"`
	RevisionHint bool   `json:"revision_hint"`
	Review       string `json:"review"`
}

type result struct {
	Code               string      `json:"code"`
	Status             string      `json:"status"`
	Requests           int         `json:"requests"`
	SuccessfulRequests int         `json:"successful_requests"`
	Error              string      `json:"error,omitempty"`
	Candidates         []candidate `json:"candidates"`
}

type report struct {
	AsOf    string   `json:"as_of"`
	Period  string   `json:"period,omitempty"`
	Results []result `json:"results"`
}

func main() {
	if err := run(os.Args[1:], os.Stdout, service.NewFundNoticeSource().LoadDisclosureNotices); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return
		}
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, out io.Writer, load func(context.Context, string) service.ObservationNoticeBatch) error {
	f := flag.NewFlagSet("discover-disclosures", flag.ContinueOnError)
	var doc report
	f.StringVar(&doc.AsOf, "as-of", "", "required inclusive publication date YYYY-MM-DD")
	f.StringVar(&doc.Period, "period", "", "optional quarter end YYYY-MM-DD")
	if err := f.Parse(args); err != nil {
		return err
	}
	if _, err := time.Parse(time.DateOnly, doc.AsOf); err != nil || f.NArg() < 1 || f.NArg() > 8 {
		return errors.New("usage: discover-disclosures -as-of YYYY-MM-DD [-period YYYY-MM-DD] CODE [up to 8 codes]")
	}
	if doc.Period != "" && (!regexp.MustCompile(`^[0-9]{4}-(03-31|06-30|09-30|12-31)$`).MatchString(doc.Period) || doc.Period > doc.AsOf) {
		return errors.New("expected a quarter end on or before -as-of")
	}
	codePattern := regexp.MustCompile(`^[0-9]{6}$`)
	for _, code := range f.Args() {
		if !codePattern.MatchString(code) {
			return errors.New("expected a six-digit fund code")
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	seen := map[string]bool{}
	incomplete := false
	for _, code := range f.Args() {
		if seen[code] {
			continue
		}
		seen[code] = true
		b := load(ctx, code)
		r := result{
			Code: code, Requests: b.Requests, SuccessfulRequests: b.SuccessfulRequests,
			Candidates: selectCandidates(b.Notices, doc.AsOf, doc.Period),
		}
		switch {
		case b.Err != nil:
			incomplete = true
			r.Status = "failed"
			if b.SuccessfulRequests > 0 {
				r.Status = "partial"
			}
			r.Error = b.Err.Error()
		case len(r.Candidates) == 0:
			r.Status = "empty"
		default:
			r.Status = "found"
		}
		doc.Results = append(doc.Results, r)
	}
	enc := json.NewEncoder(out)
	enc.SetIndent("", "  ")
	if err := enc.Encode(doc); err != nil {
		return err
	}
	if incomplete {
		return errors.New("incomplete disclosure discovery; see per-code errors in JSON")
	}
	return nil
}

var quarter = regexp.MustCompile(`((?:19|20)[0-9]{2})年第?([一二三四1-4])季(?:度报告|报)`)
var revision = regexp.MustCompile(`更正|修订|修正|勘误|补充|更新|重述`)
var excluded = regexp.MustCompile(`提示性?公告|摘要`)
var quarterEnd = map[string]string{
	"一": "-03-31", "二": "-06-30", "三": "-09-30", "四": "-12-31",
	"1": "-03-31", "2": "-06-30", "3": "-09-30", "4": "-12-31",
}

func selectCandidates(notices []domain.FundObservationNotice, asOf, period string) []candidate {
	candidates := []candidate{}
	seen := map[string]bool{}
	for _, n := range notices {
		title := strings.Join(strings.Fields(n.Title), "")
		matches := quarter.FindAllStringSubmatch(title, 2)
		if len(matches) != 1 || n.PublishedAt > asOf || excluded.MatchString(title) {
			continue
		}
		end := matches[0][1] + quarterEnd[matches[0][2]]
		if end > n.PublishedAt || (period != "" && end != period) {
			continue
		}
		key := "id:" + n.ID
		if n.ID == "" {
			key = n.PublishedAt + ":" + title
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		candidates = append(candidates, candidate{
			FundObservationNotice: n, Period: end, RevisionHint: revision.MatchString(title), Review: "pending",
		})
	}
	return candidates
}
