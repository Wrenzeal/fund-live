package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/service"
)

func TestDiscoverValidateBeforeLoading(t *testing.T) {
	for _, args := range []string{
		"", "000001", "-as-of 2026-10-31", "-as-of 2026-02-29 000001",
		"-as-of 2026-10-31 000001 12345", "-as-of 2026-10-31 １２３４５６",
		"-as-of 2026-10-31 https://other.invalid",
		"-as-of 2026-10-31 -period 2026-09-29 000001",
		"-as-of 2026-10-31 -period 2026-12-31 000001",
		"-as-of 2026-10-31 000001 000002 000003 000004 000005 000006 000007 000008 000009",
	} {
		var out bytes.Buffer
		err := run(strings.Fields(args), &out, func(context.Context, string) service.ObservationNoticeBatch {
			t.Fatal("loaded with invalid arguments", args)
			return service.ObservationNoticeBatch{}
		})
		if err == nil || out.Len() != 0 {
			t.Errorf("accepted %q", args)
		}
	}
}

func TestDiscoverQuarterlyCandidates(t *testing.T) {
	const url = "https://fundf10.eastmoney.com/jjgg_005827.html"
	original := domain.FundObservationNotice{ID: "AN1", Title: "基金2026年第3季度报告", PublishedAt: "2026-10-27", SourceName: "东方财富基金公告", SourceURL: url}
	revision := original
	revision.ID, revision.Title, revision.PublishedAt = "AN2", "基金 2026 年第三季度报告（修订版）", "2026-10-28"
	correction := original
	correction.ID, correction.Title = "", "关于基金2026年三季报的更正公告"
	duplicate := original
	duplicate.Title = "基金2026年第三季度报告"
	notices := []domain.FundObservationNotice{original, duplicate, revision, correction, correction}
	for _, title := range []string{"基金2026年中期报告", "基金2025年年度报告", "基金2026年第2季度报告", "基金2026年第3季度报告提示性公告", "基金2026年第3季度报告摘要", "基金季度报告"} {
		n := original
		n.ID = ""
		n.Title = title
		notices = append(notices, n)
	}
	future := original
	future.ID = "AN3"
	future.PublishedAt = "2026-10-29"
	notices = append(notices, future)
	var out bytes.Buffer
	calls := 0
	err := run(strings.Fields("-as-of 2026-10-28 -period 2026-09-30 005827 005827"), &out, func(ctx context.Context, code string) service.ObservationNoticeBatch {
		calls++
		if _, ok := ctx.Deadline(); !ok || code != "005827" {
			t.Fatal("missing bound or wrong code", code)
		}
		return service.ObservationNoticeBatch{Requests: 2, SuccessfulRequests: 2, Notices: notices}
	})
	var doc report
	if err != nil || calls != 1 || json.Unmarshal(out.Bytes(), &doc) != nil || doc.AsOf != "2026-10-28" || len(doc.Results) != 1 || doc.Results[0].Status != "found" || len(doc.Results[0].Candidates) != 3 {
		t.Fatalf("calls=%d err=%v output=%s", calls, err, out.String())
	}
	for _, c := range doc.Results[0].Candidates {
		if c.Period != "2026-09-30" || c.Review != "pending" || c.RevisionHint != (c.ID != "AN1") || c.SourceURL != url || c.SourceName != original.SourceName || c.Title == "" || c.PublishedAt == "" {
			t.Errorf("bad candidate %+v", c)
		}
	}
}

func TestDiscoverPartialFailureAndEmpty(t *testing.T) {
	var out bytes.Buffer
	err := run(strings.Fields("-as-of 2026-10-31 000001 000002 000003 000004"), &out, func(_ context.Context, code string) service.ObservationNoticeBatch {
		b := service.ObservationNoticeBatch{Requests: 2, SuccessfulRequests: 2}
		switch code {
		case "000001":
			b.Err = errors.New("failed")
			b.SuccessfulRequests = 0
		case "000002":
			b.Err = errors.New("one failed")
			b.SuccessfulRequests = 1
			b.Notices = []domain.FundObservationNotice{{Title: "基金2025年第4季度报告", PublishedAt: "2026-01-22"}}
		case "000003":
			b.Notices = []domain.FundObservationNotice{{Title: "基金2026年第4季度报告", PublishedAt: "2026-10-30"}}
		}
		return b
	})
	var doc report
	if err == nil || json.Unmarshal(out.Bytes(), &doc) != nil || len(doc.Results) != 4 {
		t.Fatalf("err=%v output=%s", err, out.String())
	}
	for i, status := range []string{"failed", "partial", "empty", "empty"} {
		r := doc.Results[i]
		if r.Status != status || r.Candidates == nil || (i < 2) != (r.Error != "") {
			t.Errorf("bad result %+v", r)
		}
	}
	if c := doc.Results[1].Candidates; len(c) != 1 || c[0].Period != "2025-12-31" {
		t.Fatal(c)
	}
}

func TestDiscoverQuarterTitles(t *testing.T) {
	for title, want := range map[string]string{
		"甲基金2026年第一季度报告":         "2026-03-31",
		"乙基金2026年二季报":            "2026-06-30",
		"丙基金2026年第3季度报告的提示公告":    "",
		"关于2026年一季报和2026年二季报的说明": "",
	} {
		got := selectCandidates([]domain.FundObservationNotice{{Title: title, PublishedAt: "2026-10-31"}}, "2026-10-31", "")
		if want == "" && len(got) != 0 || want != "" && (len(got) != 1 || got[0].Period != want) {
			t.Errorf("%s: got %v, want %q", title, got, want)
		}
	}
}
