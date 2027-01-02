package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/RomaticDOG/fund/internal/service"
)

func checkCLI(t *testing.T, dir, ids string, exit int, status string) service.EstimateAccuracyHealth {
	t.Helper()
	t.Setenv("ESTIMATE_ACCURACY_DIR", dir)
	t.Setenv("ESTIMATE_ACCURACY_FUNDS", ids)
	var out, stderr bytes.Buffer
	code := run([]string{"-as-of", "2026-12-14T07:00:00Z"}, &out, &stderr)
	var r service.EstimateAccuracyHealth
	if err := json.Unmarshal(out.Bytes(), &r); err != nil || r.Status != status || code != exit {
		t.Fatalf("exit=%d, output=%s, stderr=%s", code, out.String(), stderr.String())
	}
	for _, private := range []string{"private-marker", "base_nav", "estimate_percent", "captured_at", "stock_count", "reporting_period"} {
		if strings.Contains(out.String()+stderr.String(), private) {
			t.Fatal("private input or sample payload leaked")
		}
	}
	return r
}

func TestConfigAndArguments(t *testing.T) {
	dir := t.TempDir()
	checkCLI(t, "", "", 2, "disabled")
	checkCLI(t, dir, "", 2, "invalid_config")
	checkCLI(t, dir, "000001,../private-marker", 2, "invalid_config")
	checkCLI(t, dir, "000001,000002,000003,000004,000005,000006,000007,000008,000009,000010,000011,000012,000013", 2, "invalid_config")
	checkCLI(t, `\\private-marker\share`, "000001", 2, "invalid_directory")
	checkCLI(t, "https://private-marker", "000001", 2, "invalid_directory")
	for _, args := range [][]string{{"-as-of", "private-marker"}, {"-as-of="}, {"-private-marker"}, {"private-marker"}} {
		var out, stderr bytes.Buffer
		if run(args, &out, &stderr) != 2 || out.Len() != 0 || strings.Contains(stderr.String(), "private-marker") || stderr.Len() == 0 {
			t.Fatal("bad arguments should return only safe usage text")
		}
	}
}

func TestReadOnlyCLI(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "private-marker")
	checkCLI(t, dir, "000001", 1, "unhealthy")
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("created root directory")
	}
	share := filepath.Join(dir, "000001")
	if err := os.MkdirAll(share, 0700); err != nil {
		t.Fatal(err)
	}
	const sample = `{"fund_id":"000001","method":"cn-direct-weighted-v1","source":"tencent","captured_at":"2026-12-14T14:56:00+08:00","oldest_quote_at":"2026-12-14T14:55:59+08:00","latest_quote_at":"2026-12-14T14:55:59+08:00","base_date":"2026-12-11","base_nav":"1.1","reporting_period":"2026-09-30","stock_count":1,"coverage_percent":"8","estimate_percent":"2"}`
	path := filepath.Join(share, "2026-12-14.json")
	if err := os.WriteFile(path, []byte(sample), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "000003"), []byte("private-marker"), 0600); err != nil {
		t.Fatal(err)
	}
	checkCLI(t, dir, "000001", 0, "ok")
	r := checkCLI(t, dir, "000002, 000001,000002", 1, "unhealthy")
	if len(r.Funds) != 2 || r.Funds[0].FundID != "000001" || r.Funds[0].Status != "captured" || r.Funds[1].Status != "missing" {
		t.Fatalf("%+v", r)
	}
	r = checkCLI(t, dir, "000003,000002,000001,000004", 2, "read_error")
	if len(r.Funds) != 4 || r.Funds[2].Status != "read_error" || r.Funds[2].Remaining != nil || r.Funds[3].Status != "missing" {
		t.Fatalf("%+v", r)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != sample {
		t.Fatal("sample was changed")
	}
}

func TestHelpAndUnknownCalendar(t *testing.T) {
	t.Setenv("ESTIMATE_ACCURACY_DIR", t.TempDir())
	t.Setenv("ESTIMATE_ACCURACY_FUNDS", "000001")
	var out, stderr bytes.Buffer
	if run([]string{"-h"}, &out, &stderr) != 0 || !strings.Contains(out.String(), "-as-of") || stderr.Len() != 0 {
		t.Fatal("missing usage")
	}
	out.Reset()
	if run([]string{"-as-of", "2099-01-05T07:00:00Z"}, &out, &stderr) != 2 || !strings.Contains(out.String(), "calendar_unknown") {
		t.Fatal("unsupported calendar must not be healthy")
	}
}
