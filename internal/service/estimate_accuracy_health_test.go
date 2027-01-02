package service

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestEstimateAccuracyHealthDates(t *testing.T) {
	s, _, _ := accuracyFixture(t)
	for _, tc := range []struct {
		asOf, due, window string
	}{
		{"2026-12-14T14:54:59+08:00", "2026-12-11", ""},
		{"2026-12-14T14:55:00+08:00", "2026-12-11", "pending"},
		{"2026-12-14T06:59:59Z", "2026-12-11", "pending"},
		{"2026-12-14T07:00:00Z", "2026-12-14", ""},
		{"2026-12-12T17:00:00+08:00", "2026-12-11", ""},
		{"2026-10-08T14:58:00+08:00", "2026-09-30", "pending"},
		{"2027-01-01T16:00:00+08:00", "2026-12-31", ""},
		{"2027-01-02T16:00:00+08:00", "2026-12-31", ""},
		{"2099-01-05T15:00:00+08:00", "", ""},
		{"2024-01-02T15:00:00+08:00", "", ""}, // baseline outside coverage
	} {
		t.Run(tc.asOf, func(t *testing.T) {
			at, err := time.Parse(time.RFC3339, tc.asOf)
			if err != nil {
				t.Fatal(err)
			}
			r := s.CaptureHealth(t.Context(), at)
			if tc.due == "" {
				if r.Status != "calendar_unknown" || r.ExpectedDate != "" || len(r.Funds) != 0 {
					t.Fatalf("%+v", r)
				}
				return
			}
			if r.Status != "unhealthy" || r.ExpectedDate != tc.due || r.InWindow != (tc.window != "") || len(r.Funds) != 1 {
				t.Fatalf("%+v", r)
			}
			f := r.Funds[0]
			if f.Status != "missing" || f.WindowStatus != tc.window || *f.Entries != 0 || *f.Remaining != accuracyFileLimit {
				t.Fatalf("%+v", f)
			}
		})
	}
	if entries, err := os.ReadDir(s.dir); err != nil || len(entries) != 0 {
		t.Fatal("check modified empty directory")
	}
}

func TestEstimateAccuracyHealthEvidence(t *testing.T) {
	// Use the existing fake feeds to freeze a real v1 fixture in t.TempDir.
	s, now, _ := accuracyFixture(t)
	if err := s.capture(t.Context(), "000001"); err != nil {
		t.Fatal(err)
	}
	s.repo = nil
	s.fetch = func(context.Context, string) ([]byte, error) { t.Fatal("unexpected feed request"); return nil, nil }
	check := func(at time.Time, status, dueStatus, window, last string) {
		t.Helper()
		r := s.CaptureHealth(t.Context(), at)
		f := r.Funds[0]
		if r.Status != status || f.Status != dueStatus || f.WindowStatus != window || f.LastValid != last {
			t.Fatalf("%+v", r)
		}
	}
	check(now.Add(-time.Second), "unhealthy", "missing", "invalid", "") // record from the future
	check(*now, "unhealthy", "missing", "captured", "2026-12-14")
	closeAt := accuracyAt("2026-12-14", 15, 0, 0)
	check(closeAt, "ok", "captured", "", "2026-12-14")
	check(accuracyAt("2026-12-15", 14, 58, 0), "ok", "captured", "pending", "2026-12-14")
	check(accuracyAt("2026-12-15", 15, 0, 0), "unhealthy", "missing", "", "2026-12-14")

	if err := os.WriteFile(filepath.Join(s.dir, "000001", "2026-12-15.json"), []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	check(accuracyAt("2026-12-15", 14, 58, 0), "unhealthy", "captured", "invalid", "2026-12-14")
	check(accuracyAt("2026-12-15", 15, 0, 0), "unhealthy", "invalid", "", "2026-12-14")
	check(closeAt, "ok", "captured", "", "2026-12-14") // later dates do not change the earlier verdict

	path := filepath.Join(s.dir, "000001", "2026-12-14.json")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"", "{}", string(data) + "\n", strings.Replace(string(data), "000001", "000002", 1), strings.Repeat("x", accuracyFileBytes+1)} {
		if err := os.WriteFile(path, []byte(bad), 0600); err != nil {
			t.Fatal(err)
		}
		check(closeAt, "unhealthy", "invalid", "", "")
		if got, err := os.ReadFile(path); err != nil || string(got) != bad {
			t.Fatal("damaged sample was changed")
		}
	}
}

func TestEstimateAccuracyHealthCapacity(t *testing.T) {
	s, _, _ := accuracyFixture(t)
	if err := s.capture(t.Context(), "000001"); err != nil {
		t.Fatal(err)
	}
	at := accuracyAt("2026-12-14", 15, 0, 0)
	for i := 1; i <= accuracyFileLimit; i++ {
		if err := os.WriteFile(filepath.Join(s.dir, "000001", fmt.Sprint(i)), nil, 0600); err != nil {
			t.Fatal(err)
		}
		if i < accuracyFileLimit-2 {
			continue
		}
		r := s.CaptureHealth(t.Context(), at)
		f := r.Funds[0]
		switch i + 1 {
		case accuracyFileLimit - 1:
			if r.Status != "ok" || *f.Remaining != 1 {
				t.Fatalf("%+v", r)
			}
		case accuracyFileLimit:
			if r.Status != "unhealthy" || f.Status != "captured" || *f.Entries != accuracyFileLimit || *f.Remaining != 0 {
				t.Fatalf("%+v", r)
			}
		case accuracyFileLimit + 1:
			if r.Status != "unhealthy" || f.Status != "over_limit" || f.Entries != nil || *f.Remaining != 0 {
				t.Fatalf("%+v", r)
			}
		}
	}
}
