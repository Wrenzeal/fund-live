// Read-only monitoring of the public fund catalog and recorded NAVs. No account
// tables, upstream requests or corrections are involved in a scan.
package service

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"sort"
	"strings"
	"sync/atomic"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/trading"
	"gorm.io/gorm"
)

const (
	qualityInterval = 30 * time.Minute
	qualityPageSize = 20
	historyLookback = 180
)

type QualityFund struct {
	FundID          string `json:"fund_id"`
	Name            string `json:"name"`
	LatestNAVDate   string `gorm:"column:latest_nav_date" json:"latest_nav_date"`
	Status          string `gorm:"-" json:"status"`
	SuspectCount    int    `json:"suspect_count"`
	LastSuspectDate string `json:"last_suspect_date"`
}

type QualitySummary struct {
	CheckedAt       time.Time  `json:"checked_at"`
	ExpectedNAVDate string     `json:"expected_nav_date"`
	HistoryFrom     string     `json:"history_from"`
	CatalogSyncedAt *time.Time `json:"catalog_synced_at"`
	CatalogStatus   string     `json:"catalog_status"`
	CatalogCount    int        `json:"catalog_count"`
	ActiveCount     int        `json:"active_count"`
	CurrentCount    int        `json:"current_count"`
	LateCount       int        `json:"late_count"`
	UnrecordedCount int        `json:"unrecorded_count"`
	SuspectCount    int        `json:"suspect_count"`
	Stale           bool       `json:"stale"`
}

type QualityPage struct {
	QualitySummary
	Items    []QualityFund `json:"items"`
	Page     int           `json:"page"`
	PageSize int           `json:"page_size"`
	Total    int           `json:"total"`
}

type qualityScan struct {
	Funds           []QualityFund `gorm:"-"`
	CatalogSyncedAt *time.Time
	CatalogCount    int
}

type qualitySnapshot struct {
	QualitySummary
	funds []QualityFund
}

// The scheduler is the only writer. HTTP requests only read the last complete
// immutable snapshot, even during a scan or after a transient database error.
type QualityMonitor struct {
	scan   func(context.Context, time.Time) (qualityScan, error)
	latest atomic.Pointer[qualitySnapshot]
}

func NewQualityMonitor(db *gorm.DB) *QualityMonitor {
	return &QualityMonitor{scan: func(ctx context.Context, now time.Time) (qualityScan, error) {
		return scanDataQuality(ctx, db, now)
	}}
}

func (m *QualityMonitor) Run(ctx context.Context) {
	timer := time.NewTimer(0)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-timer.C:
			if err := m.refresh(ctx, now); err != nil {
				if ctx.Err() != nil {
					return
				}
				log.Printf("[data-quality] alert=scan_failed error=%v", err)
				timer.Reset(5 * time.Minute)
			} else {
				timer.Reset(qualityInterval)
			}
		}
	}
}

func (m *QualityMonitor) refresh(ctx context.Context, now time.Time) error {
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	data, err := m.scan(ctx, now.In(trading.TradingLocation()))
	if err == nil && len(data.Funds) == 0 {
		err = errors.New("no searchable funds in catalog")
	}
	previous := m.latest.Load()
	if err != nil {
		if previous != nil && !previous.Stale {
			stale := *previous
			stale.Stale = true
			m.latest.Store(&stale)
		}
		return err
	}
	next := buildQualitySnapshot(now, data)
	m.latest.Store(next)
	log.Printf("[data-quality] expected=%s active=%d current=%d late=%d unrecorded=%d suspect=%d catalog=%s batch_size=%d",
		next.ExpectedNAVDate, next.ActiveCount, next.CurrentCount, next.LateCount, next.UnrecordedCount, next.SuspectCount, next.CatalogStatus, next.CatalogCount)
	if previous != nil && previous.Stale {
		log.Print("[data-quality] recovered=scan")
	}
	if previous == nil || previous.CatalogStatus != next.CatalogStatus {
		if next.CatalogStatus != "ok" {
			log.Printf("[data-quality] alert=catalog_%s", next.CatalogStatus)
		} else if previous != nil {
			log.Print("[data-quality] recovered=catalog")
		}
	}
	// Delayed local data is a review signal, not a provider failure. Notify once
	// per reference date, not on every scheduled scan of the same lagging funds.
	if next.LateCount > 0 && (previous == nil || previous.LateCount == 0 || previous.ExpectedNAVDate != next.ExpectedNAVDate) {
		log.Printf("[data-quality] alert=nav_lag expected=%s funds=%d recorded=%d", next.ExpectedNAVDate, next.LateCount, next.LateCount+next.CurrentCount)
	} else if next.LateCount == 0 && previous != nil && previous.LateCount > 0 {
		log.Print("[data-quality] recovered=nav_lag")
	}
	if next.SuspectCount > 0 && (previous == nil || next.SuspectCount > previous.SuspectCount) {
		log.Printf("[data-quality] alert=suspect_dates funds=%d", next.SuspectCount)
	} else if next.SuspectCount == 0 && previous != nil && previous.SuspectCount > 0 {
		log.Print("[data-quality] recovered=suspect_dates")
	}
	return nil
}

// ScanStatus reports scheduler freshness, not whether the catalog or NAVs are current.
// Read only the atomic snapshot; never query the database on a health check.
func (m *QualityMonitor) ScanStatus(now time.Time) string {
	if m == nil {
		return "disabled"
	}
	snapshot := m.latest.Load()
	if snapshot == nil {
		return "unavailable"
	}
	if snapshot.Stale || now.Before(snapshot.CheckedAt) || now.Sub(snapshot.CheckedAt) > qualityInterval+5*time.Minute {
		return "stale"
	}
	return "fresh"
}

func (m *QualityMonitor) Page(filter, query string, page int) (QualityPage, bool) {
	if m == nil {
		return QualityPage{}, false
	}
	snapshot := m.latest.Load()
	if snapshot == nil {
		return QualityPage{}, false
	}
	return snapshot.page(filter, query, page), true
}

func buildQualitySnapshot(now time.Time, data qualityScan) *qualitySnapshot {
	local := now.In(trading.TradingLocation())
	snapshot := &qualitySnapshot{funds: data.Funds, QualitySummary: QualitySummary{
		CheckedAt:       local,
		ExpectedNAVDate: ExpectedNAVDate(local),
		HistoryFrom:     local.AddDate(0, 0, 1-historyLookback).Format(time.DateOnly),
		CatalogStatus:   "unknown", ActiveCount: len(data.Funds),
	}}
	if synced := data.CatalogSyncedAt; synced != nil && !synced.After(now) && data.CatalogCount >= domain.MinFullCatalogSize {
		snapshot.CatalogStatus = "ok"
		if now.Sub(*synced) > 36*time.Hour {
			snapshot.CatalogStatus = "late"
		}
		snapshot.CatalogSyncedAt = synced
		snapshot.CatalogCount = data.CatalogCount
	}
	for i := range snapshot.funds {
		row := &snapshot.funds[i]
		switch {
		case row.LatestNAVDate == "":
			row.Status = "unrecorded"
			snapshot.UnrecordedCount++
		case row.LatestNAVDate < snapshot.ExpectedNAVDate:
			row.Status = "late"
			snapshot.LateCount++
		default:
			row.Status = "current"
			snapshot.CurrentCount++
		}
		if row.SuspectCount > 0 {
			snapshot.SuspectCount++
		}
	}
	rank := map[string]int{"late": 0, "unrecorded": 1, "current": 2}
	sort.Slice(snapshot.funds, func(i, j int) bool {
		a, b := snapshot.funds[i], snapshot.funds[j]
		if a.SuspectCount != b.SuspectCount {
			return a.SuspectCount > b.SuspectCount
		}
		if a.Status != b.Status {
			return rank[a.Status] < rank[b.Status]
		}
		if a.LatestNAVDate != b.LatestNAVDate {
			return a.LatestNAVDate < b.LatestNAVDate
		}
		return a.FundID < b.FundID
	})
	return snapshot
}

func (s *qualitySnapshot) page(filter, query string, page int) QualityPage {
	out := QualityPage{QualitySummary: s.QualitySummary, Page: page, PageSize: qualityPageSize, Items: make([]QualityFund, 0, qualityPageSize)}
	offset := (page - 1) * qualityPageSize
	q := strings.ToLower(strings.TrimSpace(query))
	for _, row := range s.funds {
		if filter != "all" && filter != row.Status && !(filter == "suspect" && row.SuspectCount > 0) {
			continue
		}
		if q != "" && !strings.Contains(row.FundID, q) && !strings.Contains(strings.ToLower(row.Name), q) {
			continue
		}
		if out.Total >= offset && len(out.Items) < qualityPageSize {
			out.Items = append(out.Items, row)
		}
		out.Total++
	}
	return out
}

// A single repeatable-read snapshot keeps the batch and NAV counts consistent.
// A non-trading day is a review hint only, especially for overseas funds.
func scanDataQuality(ctx context.Context, db *gorm.DB, now time.Time) (qualityScan, error) {
	var result qualityScan
	local := now.In(trading.TradingLocation())
	today := local.Format(time.DateOnly)
	start := local.AddDate(0, 0, 1-historyLookback)
	var closed []string
	for date := start; !date.After(local); date = date.AddDate(0, 0, 1) {
		if !trading.IsTradingDay(date) {
			closed = append(closed, date.Format(time.DateOnly))
		}
	}
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Only infer a full catalog run from a shared timestamp on a large batch.
		// A one-off fund edit or a small import must not turn the indicator green.
		if err := tx.Raw(`SELECT catalog_synced_at, count(*) AS catalog_count FROM funds
            WHERE catalog_synced_at IS NOT NULL AND catalog_status IS DISTINCT FROM ?
            GROUP BY catalog_synced_at HAVING count(*) >= ? ORDER BY catalog_synced_at DESC LIMIT 1`,
			domain.FundCatalogStatusCatalogMissing, domain.MinFullCatalogSize).Scan(&result).Error; err != nil {
			return err
		}
		return tx.Raw(`WITH nav AS (
            SELECT fund_id,
                max(date) FILTER (WHERE date <= ? AND net_asset_val > 0) AS latest,
                count(suspect_date) AS suspect_count, max(suspect_date) AS last_suspect
            FROM (
                SELECT fund_id,date,net_asset_val,
                    CASE WHEN date >= ? AND (date > ? OR date IN ? OR net_asset_val IS NULL OR net_asset_val <= 0)
                        THEN date END AS suspect_date
                FROM fund_history
            ) AS points GROUP BY fund_id
        )
        SELECT f.id AS fund_id, f.name, coalesce(to_char(nav.latest,'YYYY-MM-DD'),'') AS latest_nav_date,
            coalesce(nav.suspect_count,0) AS suspect_count,
            coalesce(to_char(nav.last_suspect,'YYYY-MM-DD'),'') AS last_suspect_date
        FROM funds f LEFT JOIN nav ON nav.fund_id=f.id
        WHERE f.catalog_status = ? OR f.catalog_status IS NULL OR f.catalog_status = ''`,
			today, start.Format(time.DateOnly), today, closed, domain.FundCatalogStatusActive).Scan(&result.Funds).Error
	}, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	return result, err
}
