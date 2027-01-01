// Command review-disclosures replays reviewed pairs or a portfolio matrix without a database or network.
package main

import (
	_ "embed"
	"encoding/json"
	"flag"
	"fmt"
	"html/template"
	"io"
	"os"
	"regexp"
	"time"

	"github.com/RomaticDOG/fund/internal/service"
	"github.com/shopspring/decimal"
)

//go:embed review.html
var page string

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, out io.Writer) error {
	f := flag.NewFlagSet("review-disclosures", flag.ContinueOnError)
	dir := f.String("dir", "docs/contracts/fund-disclosures", "directory of reviewed disclosure JSON files")
	pdfs := f.String("pdf-dir", "", "verify original <id>.v<revision>.pdf files in this directory")
	period := f.String("period", "", "required quarter end YYYY-MM-DD")
	at := f.String("as-of", "", "RFC3339 observation time; defaults to now")
	matrix := f.Bool("matrix", false, "group 2 to 12 share codes and compare portfolios")
	format := f.String("format", "json", "json or standalone html")
	if err := f.Parse(args); err != nil {
		return err
	}
	code := regexp.MustCompile(`^[0-9]{6}$`)
	if (!*matrix && f.NArg() != 2) || *period == "" || (*format != "json" && *format != "html") {
		return fmt.Errorf("usage: review-disclosures -period YYYY-MM-DD [-as-of RFC3339] [-format json|html] [-matrix] 005827 009342 ...")
	}
	for _, id := range f.Args() {
		if !code.MatchString(id) {
			return fmt.Errorf("expected a six-digit share code")
		}
	}
	asOf := time.Now()
	if *at != "" {
		var err error
		asOf, err = time.Parse(time.RFC3339, *at)
		if err != nil {
			return err
		}
	}
	a, err := service.LoadDisclosureArchive(os.DirFS(*dir))
	if err != nil {
		return err
	}
	if *pdfs != "" {
		if err := a.VerifyPDFs(os.DirFS(*pdfs)); err != nil {
			return err
		}
	}
	enc := json.NewEncoder(out)
	enc.SetIndent("", "  ")
	if *matrix {
		m, err := a.Matrix(f.Args(), *period, asOf)
		if err != nil {
			return err
		}
		if *format == "json" {
			return enc.Encode(m)
		}
		return renderMatrix(out, m)
	}
	result := a.Compare(f.Arg(0), f.Arg(1), *period, asOf)
	if result.Status == "invalid-period" {
		return fmt.Errorf("expected a quarter end on or before the observation date")
	}
	if *format == "json" {
		return enc.Encode(result)
	}
	maxWeight := decimal.NewFromInt(1)
	for _, row := range result.Common {
		maxWeight = decimal.Max(maxWeight, row.Left, row.Right)
	}
	t, err := template.New("report").Funcs(template.FuncMap{
		"maxLabel":  func() string { return maxWeight.StringFixed(2) + "%" },
		"bar":       func(v decimal.Decimal) float64 { return v.Shift(2).DivRound(maxWeight, 2).InexactFloat64() },
		"pct":       pct,
		"sides":     func() []service.DisclosureSide { return []service.DisclosureSide{result.Left, result.Right} },
		"timeLabel": timeLabel,
	}).Parse(page)
	if err != nil {
		return err
	}
	return t.Execute(out, result)
}
