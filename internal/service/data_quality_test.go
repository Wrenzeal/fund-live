package service

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/trading"
)

func TestQualitySnapshotKeepsCountsSeparateAndSearchStable(t *testing.T) {
	now := time.Date(2026, 11, 2, 15, 0, 0, 0, time.UTC) // 23:00 Beijing
	syncTime := now.Add(-35 * time.Hour)
	rows := []QualityFund{
		{FundID: "005827", Name: "蓝筹精选", LatestNAVDate: "2026-11-02", SuspectCount: 2, LastSuspectDate: "2026-11-01"},
		{FundID: "000002", Name: "海外 QDII", LatestNAVDate: "2026-10-30"},
		{FundID: "000003", Name: "未收录"},
		{FundID: "000004", Name: "异常样本", SuspectCount: 1, LastSuspectDate: "2026-11-04"},
	}
	snapshot := buildQualitySnapshot(now, qualityScan{Funds: rows, CatalogSyncedAt: &syncTime, CatalogCount: 31000})
	page := snapshot.page("all", "", 1)
	if page.ExpectedNAVDate != "2026-11-02" || page.HistoryFrom != "2026-05-07" || page.ActiveCount != 4 || page.CurrentCount != 1 || page.UnrecordedCount != 2 || page.LateCount != 1 || page.SuspectCount != 2 || page.CatalogStatus != "ok" || page.CatalogCount != 31000 {
		t.Fatalf("summary: %+v", page)
	}
	if page.Items[0].FundID != "005827" || page.Items[1].FundID != "000004" || page.Items[2].FundID != "000002" {
		t.Fatalf("order: %+v", page.Items)
	}
	for _, tc := range []struct {
		filter, query string
		want          int
	}{
		{"late", "qdii", 1}, {"suspect", "", 2}, {"current", "0058", 1}, {"all", "海外", 1}, {"unrecorded", "样本", 1}, {"current", "不存在", 0},
	} {
		got := snapshot.page(tc.filter, tc.query, 1)
		if got.Total != tc.want || len(got.Items) != tc.want || got.Items == nil || got.ActiveCount != 4 || got.SuspectCount != 2 {
			t.Fatalf("%v: %+v", tc, got)
		}
	}
	before := buildQualitySnapshot(now.Add(-time.Second), qualityScan{Funds: rows}).page("late", "", 1)
	if before.ExpectedNAVDate != "2026-10-30" || before.LateCount != 0 || before.CatalogStatus != "unknown" || before.CatalogSyncedAt != nil {
		t.Fatal(before)
	}
}

func TestQualityPageAndCatalogBoundaries(t *testing.T) {
	now := time.Date(2026, 11, 2, 14, 59, 0, 0, trading.TradingLocation())
	synced := now.Add(-36*time.Hour - time.Second)
	var rows []QualityFund
	for i := 44; i > 0; i-- {
		rows = append(rows, QualityFund{FundID: fmt.Sprintf("%06d", i), Name: "测试"})
	}
	s := buildQualitySnapshot(now, qualityScan{Funds: rows, CatalogSyncedAt: &synced, CatalogCount: 20000})
	p := s.page("all", "", 2)
	if p.Total != 44 || len(p.Items) != 20 || p.Items[0].FundID != "000021" || p.Items[19].FundID != "000040" || p.CatalogStatus != "late" {
		t.Fatal(p)
	}
	if len(s.page("all", "", 3).Items) != 4 || len(s.page("all", "", 4).Items) != 0 {
		t.Fatal("wrong page")
	}
	p.Items[0].FundID = "changed"
	if s.page("all", "", 2).Items[0].FundID != "000021" {
		t.Fatal("page aliases cached data")
	}
}

func TestQualityMonitorPreservesPreviousResultOnFailure(t *testing.T) {
	fail := true
	now := time.Date(2026, 11, 2, 15, 0, 0, 0, trading.TradingLocation())
	m := &QualityMonitor{scan: func(ctx context.Context, at time.Time) (qualityScan, error) {
		if _, ok := ctx.Deadline(); !ok {
			t.Fatal("query needs deadline")
		}
		if fail {
			return qualityScan{}, errors.New("simulated database failure")
		}
		return qualityScan{Funds: []QualityFund{{FundID: "005827", Name: "蓝筹"}}}, nil
	}}
	if m.refresh(t.Context(), now) == nil {
		t.Fatal("expected first scan failure")
	}
	if m.ScanStatus(now) != "unavailable" {
		t.Fatal("no snapshot")
	}
	if _, ok := m.Page("all", "", 1); ok {
		t.Fatal("never present a failed startup as an empty catalog")
	}
	fail = false
	if err := m.refresh(t.Context(), now); err != nil {
		t.Fatal(err)
	}
	if m.ScanStatus(now) != "fresh" || m.ScanStatus(now.Add(36*time.Minute)) != "stale" {
		t.Fatal("bad freshness")
	}
	fail = true
	if m.refresh(t.Context(), now.Add(time.Hour)) == nil {
		t.Fatal("expected retry failure")
	}
	p, ok := m.Page("all", "", 1)
	if m.ScanStatus(now) != "stale" || !ok || !p.Stale || !p.CheckedAt.Equal(now) || p.ActiveCount != 1 {
		t.Fatal(p)
	}
	fail = false
	if err := m.refresh(t.Context(), now.Add(2*time.Hour)); err != nil {
		t.Fatal(err)
	}
	p, _ = m.Page("all", "", 1)
	if p.Stale || !p.CheckedAt.Equal(now.Add(2*time.Hour)) {
		t.Fatal(p)
	}
}
