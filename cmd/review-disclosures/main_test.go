package main

import (
	"bytes"
	"strings"
	"testing"
)

func TestOfflineReview(t *testing.T) {
	for _, tc := range []struct{ left, right, format, want, forbid string }{
		{"005827", "009342", "json", `"overlap_percent": "36.56"`, "same-portfolio"},
		{"005827", "009342", "html", "36.56%", "ZgotmplZ"},
		{"005827", "009342", "html", "川投能源", "ZgotmplZ"},
		{"005827", "003095", "html", "未发现共同股票", "两只基金完全不同"},
		{"003096", "003095", "html", "属于同一组合", "100.00%"},
		{"029367", "007639", "json", `"status": "unverified"`, "overlap_percent"},
		{"029367", "007639", "html", "无法确认", "0.00%"},
	} {
		var out bytes.Buffer
		err := run([]string{"-dir", "../../docs/contracts/fund-disclosures", "-period", "2026-09-30", "-as-of", "2027-02-01T00:00:00+08:00", "-format", tc.format, tc.left, tc.right}, &out)
		if err != nil || !strings.Contains(out.String(), tc.want) || strings.Contains(out.String(), tc.forbid) {
			t.Fatalf("%+v: %v, content mismatch", tc, err)
		}
	}
	for _, args := range [][]string{{"005827", "009342"}, {"-period", "2026-09-30", "005827", "9342"}, {"-period", "2026-09-30", "-as-of", "yesterday", "005827", "009342"}} {
		var out bytes.Buffer
		if run(args, &out) == nil || out.Len() != 0 {
			t.Fatal(args)
		}
	}
}
