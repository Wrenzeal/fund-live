package service

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type disclosureTransport func(*http.Request) (*http.Response, error)

func (f disclosureTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestDisclosureNoticeSource(t *testing.T) {
	const notice = `jQuery({"ErrCode":0,"Data":[{"FUNDCODE":"005827","TITLE":"基金2026年第3季度报告","PUBLISHDATEDesc":"2026-10-27","ID":"AN123"}]})`
	for _, tc := range []struct {
		name, body                 string
		status, successes, notices int
	}{
		{"report", notice, 200, 2, 1},
		{"unsafe ID", strings.ReplaceAll(notice, "AN123", "AN../url"), 200, 2, 1},
		{"empty", `{"Data":[],"ErrCode":0}`, 200, 2, 0},
		{"http error", `{"Data":[]}`, 503, 1, 0},
		{"redirect", `{"Data":[]}`, 302, 1, 0},
		{"api error", `jQuery({"Data":[],"ErrCode":1})`, 200, 1, 0},
		{"null", `{"Data":null}`, 200, 1, 0},
		{"missing", `{}`, 200, 1, 0},
		{"truncated", notice[:40], 200, 1, 0},
		{"oversized", strings.Repeat(" ", 1<<20) + notice, 200, 1, 0},
		{"wrong fund", strings.ReplaceAll(notice, "005827", "000001"), 200, 1, 0},
		{"bad date", strings.ReplaceAll(notice, "10-27", "02-30"), 200, 1, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := NewFundNoticeSource()
			var categories []string
			s.client.SetTransport(disclosureTransport(func(r *http.Request) (*http.Response, error) {
				q := r.URL.Query()
				if r.Method != "GET" || r.URL.Scheme != "https" || r.URL.Host != "api.fund.eastmoney.com" || r.URL.Path != "/f10/JJGG" || q.Get("fundcode") != "005827" || q.Get("pageIndex") != "1" || q.Get("pageSize") != "8" {
					t.Fatalf("unexpected request: %s", r.URL)
				}
				categories = append(categories, q.Get("type"))
				status, body := tc.status, tc.body
				if q.Get("type") == "6" {
					status, body = 200, `{"Data":[]}`
				}
				return &http.Response{StatusCode: status, Header: http.Header{"Location": {"https://untrusted.invalid/"}}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
			}))
			b := s.LoadDisclosureNotices(context.Background(), "005827")
			if strings.Join(categories, ",") != "3,6" || b.Requests != 2 || b.SuccessfulRequests != tc.successes || (b.Err == nil) != (tc.successes == 2) || len(b.Notices) != tc.notices {
				t.Fatalf("categories=%v batch=%+v", categories, b)
			}
			if tc.name == "unsafe ID" && b.Notices[0].SourceURL != "https://fundf10.eastmoney.com/jjgg_005827.html" {
				t.Fatal(b.Notices)
			}
			if tc.name == "report" && (b.Notices[0].SourceURL != "https://fund.eastmoney.com/gonggao/005827,AN123.html" || b.Notices[0].SourceName == "" || b.Notices[0].ID != "AN123") {
				t.Fatal(b.Notices)
			}
		})
	}
}

func TestDisclosureNoticeNoRequest(t *testing.T) {
	s := NewFundNoticeSource()
	s.client.SetTransport(disclosureTransport(func(*http.Request) (*http.Response, error) { t.Fatal("unexpected request"); return nil, nil }))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if s.LoadDisclosureNotices(ctx, "005827").Err == nil || s.LoadDisclosureNotices(context.Background(), "../foo").Err == nil {
		t.Fatal("expected explicit failures")
	}
}
