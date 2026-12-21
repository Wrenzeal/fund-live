package crawler

import (
	"net/url"
	"regexp"
	"strings"
	"testing"
)

func TestBuildHoldingsURLUsesCurrentEastmoneyContract(t *testing.T) {
	for _, tc := range []struct {
		year     int
		wantYear string
	}{{0, ""}, {2026, "2026"}} {
		u := buildHoldingsURL("029367", tc.year)
		parsed, err := url.Parse(u)
		if err != nil {
			t.Fatal(err)
		}
		if parsed.Scheme != "https" || parsed.Host != "fundf10.eastmoney.com" {
			t.Fatalf("url = %s", u)
		}
		q := parsed.Query()
		if q.Get("type") != "jjcc" || q.Get("code") != "029367" || q.Get("topline") != "10" || !q.Has("year") || q.Get("year") != tc.wantYear || !q.Has("month") || q.Get("month") != "" {
			t.Fatalf("query = %v", q)
		}
		if !regexp.MustCompile(`^[0-9]+$`).MatchString(q.Get("rt")) {
			t.Fatalf("rt = %q", q.Get("rt"))
		}
		if !strings.Contains(u, "&rt=") {
			t.Fatalf("missing cache buster: %s", u)
		}
	}
}
