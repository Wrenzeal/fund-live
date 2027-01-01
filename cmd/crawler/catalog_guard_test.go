package main

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"testing"

	"github.com/RomaticDOG/fund/internal/crawler"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestCatalogLiveHTTPS(t *testing.T) {
	if os.Getenv("FUNDLIVE_TEST_CATALOG_HTTPS") != "1" {
		t.Skip("opt-in read-only upstream check")
	}
	funds, err := crawler.NewFundListCrawler().FetchAllFunds(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	plan, err := prepareCatalogImport(funds, "all", 100000)
	if err != nil {
		t.Fatal(err)
	}
	if plan.markMissing {
		t.Fatal("limited sync would mark missing")
	}
	t.Logf("HTTPS source: %d unique codes, %d selected, no database connection", len(plan.sourceCodes), len(plan.funds))
}

func catalogSample(n int) []crawler.FundListItem {
	funds := make([]crawler.FundListItem, n)
	for i := range funds {
		code := fmt.Sprintf("%06d", i+1)
		funds[i] = crawler.FundListItem{Code: code, Name: "基金" + code}
	}
	return funds
}

func TestPrepareCatalogImport(t *testing.T) {
	source := catalogSample(20000)
	for _, tt := range []struct {
		mode                         string
		limit, input, write, compare int
		missing                      bool
	}{
		{"all", 0, 20000, 20000, 20000, true},
		{"all", 100000, 20000, 20000, 20000, false},
		{"all", 3, 20000, 3, 20000, false},
		{"stock", 0, 5, 5, 0, false},
		{"popular", 2, 5, 2, 0, false},
	} {
		plan, err := prepareCatalogImport(source[:tt.input], tt.mode, tt.limit)
		if err != nil || len(plan.funds) != tt.write || len(plan.sourceCodes) != tt.compare || plan.markMissing != tt.missing {
			t.Errorf("%s limit %d: write=%d compare=%d missing=%v err=%v", tt.mode, tt.limit, len(plan.funds), len(plan.sourceCodes), plan.markMissing, err)
		}
	}
	if _, err := prepareCatalogImport(source[:19999], "all", 100000); err == nil {
		t.Error("short initial source accepted")
	}
	for _, bad := range []crawler.FundListItem{{Code: "020000", Name: " "}, {Code: "000001", Name: "重复"}, {Code: "A20000", Name: "非法"}} {
		source[19999] = bad
		if _, err := prepareCatalogImport(source, "all", 1); err == nil {
			t.Errorf("bad tail accepted: %+v", bad)
		}
	}
	source[19999] = crawler.FundListItem{Code: "020000", Name: "基金020000"}
	for i := range 1001 {
		source[i].Name = source[19999].Name
	}
	if _, err := prepareCatalogImport(source, "all", 100000); err == nil {
		t.Error("mass duplicate names accepted")
	}
}

func TestCatalogBaseline(t *testing.T) {
	plan, err := prepareCatalogImport(catalogSample(22500), "all", 100000)
	if err != nil {
		t.Fatal(err)
	}
	previous := make([]string, 25001)
	for i := range previous {
		previous[i] = fmt.Sprintf("%06d", i+1)
	}
	if err := checkCatalogBaseline(plan.sourceCodes, previous[:25000]); err != nil {
		t.Fatalf("90%% boundary: %v", err)
	}
	if err := checkCatalogBaseline(plan.sourceCodes, previous); err == nil {
		t.Fatal("drop over 10% accepted")
	}
	if err := checkCatalogBaseline(plan.sourceCodes, previous[2501:]); err == nil {
		t.Fatal("same-size code replacement accepted")
	}
	if err := checkCatalogBaseline(plan.sourceCodes, nil); err != nil {
		t.Fatal(err)
	}
}

// Exercise GORM's transaction and PostgreSQL statements without opening a socket.
type catalogDB struct {
	driver.Conn
	events   []string
	failAt   int
	baseline []string
}

func (d *catalogDB) Driver() driver.Driver                        { return nil }
func (d *catalogDB) Connect(context.Context) (driver.Conn, error) { return d, nil }
func (d *catalogDB) Close() error                                 { return nil }
func (d *catalogDB) Begin() (driver.Tx, error)                    { d.events = append(d.events, "begin"); return d, nil }
func (d *catalogDB) BeginTx(_ context.Context, _ driver.TxOptions) (driver.Tx, error) {
	return d.Begin()
}
func (d *catalogDB) Commit() error   { d.events = append(d.events, "commit"); return nil }
func (d *catalogDB) Rollback() error { d.events = append(d.events, "rollback"); return nil }
func (d *catalogDB) QueryContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	if !strings.Contains(query, "catalog_status") {
		return nil, fmt.Errorf("unexpected baseline query: %s", query)
	}
	d.events = append(d.events, "read")
	if len(d.events) == d.failAt {
		return nil, errors.New("simulated baseline read failure")
	}
	return &catalogRows{d.baseline}, nil
}
func (d *catalogDB) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	switch {
	case strings.HasPrefix(query, "INSERT INTO") && strings.Contains(query, "ON CONFLICT"):
		d.events = append(d.events, "batch")
	case strings.HasPrefix(query, "UPDATE") && strings.Contains(query, "fund_valuation_profiles"):
		d.events = append(d.events, "missing")
	default:
		return nil, errors.New("unexpected catalog write")
	}
	if len(d.events) == d.failAt {
		return nil, errors.New("simulated write failure")
	}
	return driver.RowsAffected(1), nil
}

type catalogRows struct{ ids []string }

func (*catalogRows) Columns() []string { return []string{"id"} }
func (*catalogRows) Close() error      { return nil }
func (r *catalogRows) Next(row []driver.Value) error {
	if len(r.ids) == 0 {
		return io.EOF
	}
	row[0], r.ids = r.ids[0], r.ids[1:]
	return nil
}

func TestCatalogTransaction(t *testing.T) {
	source := catalogSample(20000)
	different := make([]string, len(source))
	for i := range different {
		different[i] = fmt.Sprintf("%06d", i+100000)
	}
	for _, tt := range []struct {
		name, mode string
		limit      int
		baseline   []string
		failAt     int
		want       string
	}{
		{"baseline read fails", "all", 100000, nil, 2, "begin read rollback"},
		{"large limit", "all", 100000, nil, 0, "begin read " + strings.Repeat("batch ", 20) + "commit"},
		{"guard before writes", "all", 100000, different, 0, "begin read rollback"},
		{"limited import", "all", 1, nil, 0, "begin read batch commit"},
		{"manual import", "popular", 2, nil, 0, "begin batch commit"},
		{"second batch fails", "all", 100000, nil, 4, "begin read batch batch rollback"},
		{"missing fails", "all", 0, nil, 23, "begin read " + strings.Repeat("batch ", 20) + "missing rollback"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			mock := &catalogDB{baseline: tt.baseline, failAt: tt.failAt}
			conn := sql.OpenDB(mock)
			defer conn.Close()
			db, err := gorm.Open(postgres.New(postgres.Config{Conn: conn, WithoutReturning: true}), &gorm.Config{Logger: logger.Discard})
			if err != nil {
				t.Fatal(err)
			}
			plan, err := prepareCatalogImport(source, tt.mode, tt.limit)
			if err != nil {
				t.Fatal(err)
			}
			stats, err := saveFundCatalogEntries(t.Context(), db, plan)
			if got := strings.Join(mock.events, " "); got != tt.want {
				t.Fatalf("events = %s, want %s (err: %v)", got, tt.want, err)
			}
			if strings.HasSuffix(tt.want, "rollback") {
				if err == nil || stats != (catalogSaveStats{}) {
					t.Fatalf("rollback = %+v, %v", stats, err)
				}
			} else if err != nil || stats.Upserted != len(plan.funds) {
				t.Fatalf("commit = %+v, %v", stats, err)
			}
		})
	}
}
