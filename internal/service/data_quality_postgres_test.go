package service

import (
	"fmt"
	"os"
	"strconv"
	"testing"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

// The release job starts an isolated local PostgreSQL. Do not read the application's
// database configuration or rely on any production tables, even when run locally.
func TestQualityPostgres(t *testing.T) {
	rawPort := os.Getenv("FUNDLIVE_QUALITY_TEST_PORT")
	if rawPort == "" {
		t.Skip("requires an isolated PostgreSQL instance")
	}
	port, err := strconv.ParseUint(rawPort, 10, 16)
	if err != nil || port == 0 {
		t.Fatal("invalid PostgreSQL test port")
	}
	db, err := gorm.Open(postgres.Open(fmt.Sprintf("host=127.0.0.1 port=%d user=postgres dbname=postgres sslmode=disable TimeZone=UTC", port)), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	// Temporary tables live on a single connection and disappear when it closes.
	err = db.Connection(func(conn *gorm.DB) error {
		for _, stmt := range []string{
			`CREATE TEMP TABLE funds(id text PRIMARY KEY,name text,catalog_status text,catalog_synced_at timestamptz)`,
			`CREATE TEMP TABLE fund_history(fund_id text, date date, net_asset_val numeric)`,
			`INSERT INTO funds SELECT lpad(i::text,6,'0'),'样本'||i,'active','2026-11-02 02:00+08' FROM generate_series(1,20000) i`,
			`INSERT INTO funds VALUES ('900001','部分更新','active','2026-11-02 03:00+08'), ('900002','下架','unavailable',NULL),('900003','缺失','catalog_missing',NULL),('900004','旧版',NULL,NULL)`,
			`INSERT INTO fund_history VALUES ('000001','2026-10-30',1.2),('000001','2026-11-01',1.3),('000001','2026-11-02',1.4),('000002','2026-11-02',0),('000002','2026-11-03',1.0),('000003','2026-10-30',1.0),('000003','2025-01-01',0),('900002','2026-11-01',1.0)`,
		} {
			if err := conn.Exec(stmt).Error; err != nil {
				return err
			}
		}
		now := time.Date(2026, 11, 2, 15, 30, 0, 0, time.UTC)
		report, err := scanDataQuality(t.Context(), conn, now)
		if err != nil {
			return err
		}
		summary := buildQualitySnapshot(now, report).page("suspect", "", 1)
		if summary.CatalogCount != 20000 || summary.CatalogStatus != "ok" || summary.CatalogSyncedAt == nil || summary.CatalogSyncedAt.UTC().Hour() != 18 || summary.ActiveCount != 20002 || summary.LateCount != 1 || summary.CurrentCount != 1 || summary.UnrecordedCount != 20000 || summary.SuspectCount != 2 || summary.Total != 2 {
			return fmt.Errorf("incorrect summary: %+v", summary.QualitySummary)
		}
		first, second := summary.Items[0], summary.Items[1]
		if first.FundID != "000002" || first.Status != "unrecorded" || first.LastSuspectDate != "2026-11-03" || first.SuspectCount != 2 || second.FundID != "000001" || second.Status != "current" || second.LatestNAVDate != "2026-11-02" || second.SuspectCount != 1 {
			return fmt.Errorf("unexpected suspect rows: %+v", summary.Items)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}
