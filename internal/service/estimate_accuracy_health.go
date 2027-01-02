package service

import (
	"context"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/RomaticDOG/fund/internal/trading"
)

// EstimateAccuracyHealth describes local capture evidence, not official returns
// or server liveness. Never include sample payloads or filesystem errors here.
type EstimateAccuracyHealth struct {
	Status       string               `json:"status"`
	AsOf         time.Time            `json:"as_of"`
	ExpectedDate string               `json:"expected_date,omitempty"`
	InWindow     bool                 `json:"in_window"`
	EntryLimit   int                  `json:"entry_limit"`
	Funds        []accuracyFundHealth `json:"funds"`
}

type accuracyFundHealth struct {
	FundID       string `json:"fund_id"`
	Status       string `json:"status"`
	WindowStatus string `json:"window_status,omitempty"`
	LastValid    string `json:"last_valid_date,omitempty"`
	Entries      *int   `json:"entries"`
	Remaining    *int   `json:"remaining"`
}

// CaptureHealth uses only the configured allowlist and the on-disk parser.
// In particular, it must not call Report: that would query the official feed.
func (s *EstimateAccuracyService) CaptureHealth(ctx context.Context, at time.Time) EstimateAccuracyHealth {
	now := at.In(trading.TradingLocation())
	r := EstimateAccuracyHealth{
		AsOf: now, Status: "disabled", InWindow: accuracyWindow(now),
		EntryLimit: accuracyFileLimit, Funds: []accuracyFundHealth{},
	}
	if len(s.funds) == 0 {
		return r
	}
	// The calendar otherwise falls back to weekdays outside its coverage.
	// A v1 sample also requires a known trading day for its NAV baseline.
	due := now
	if trading.GetCurrentSession(now) != trading.SessionAfterHours {
		due = trading.GetPreviousTradingDay(now)
	}
	if !slices.Contains(trading.CalendarCoverage(), now.Year()) ||
		!accuracyTradingDay(due) || !accuracyTradingDay(trading.GetPreviousTradingDay(due)) {
		r.Status = "calendar_unknown"
		return r
	}
	r.ExpectedDate = due.Format(time.DateOnly)
	r.Status = "ok"
	for _, id := range slices.Sorted(maps.Keys(s.funds)) {
		fund := s.captureFundHealth(ctx, id, now, r.ExpectedDate)
		r.Funds = append(r.Funds, fund)
		if fund.Status == "read_error" || fund.Remaining == nil {
			r.Status = "read_error"
		} else if r.Status == "ok" && (fund.Status != "captured" || fund.WindowStatus == "invalid" || *fund.Remaining == 0) {
			r.Status = "unhealthy"
		}
	}
	return r
}

func (s *EstimateAccuracyService) captureFundHealth(ctx context.Context, id string, now time.Time, due string) accuracyFundHealth {
	fund := accuracyFundHealth{FundID: id, Status: "read_error"}
	count, err := accuracyEntryCount(filepath.Join(s.dir, id))
	if err != nil {
		return fund
	}
	if count > accuracyFileLimit {
		fund.Status = "over_limit"
		fund.Remaining = new(int)
		return fund
	}
	// samples reports only a full bit, not the number of non-sample entries.
	// Fail closed if a concurrent append crosses the limit between reads.
	samples, full, err := s.samples(ctx, id, now)
	if err != nil || full != (count == accuracyFileLimit) {
		return fund
	}
	fund.Entries = &count
	fund.Remaining = new(accuracyFileLimit - count)
	for date, sample := range samples {
		if sample != nil && date > fund.LastValid {
			fund.LastValid = date
		}
	}
	fund.Status = accuracySampleStatus(samples, due, "missing")
	if accuracyWindow(now) {
		fund.WindowStatus = accuracySampleStatus(samples, now.Format(time.DateOnly), "pending")
	}
	return fund
}

func accuracySampleStatus(samples map[string]*accuracySample, date, absent string) string {
	sample, found := samples[date]
	if !found {
		return absent
	}
	if sample == nil {
		return "invalid"
	}
	return "captured"
}

// Count all directory entries, even unrelated files. Stop at the first entry
// beyond the cap; an overfull directory must not be parsed or scanned in full.
func accuracyEntryCount(path string) (int, error) {
	info, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	if !info.IsDir() {
		return 0, os.ErrInvalid
	}
	dir, err := os.Open(path)
	if err != nil {
		return 0, err
	}
	defer dir.Close()
	names, err := dir.Readdirnames(accuracyFileLimit + 1)
	if err != nil && !errors.Is(err, io.EOF) {
		return 0, err
	}
	return len(names), nil
}
