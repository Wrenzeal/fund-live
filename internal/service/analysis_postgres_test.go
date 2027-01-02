package service

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/database"
	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/repository"
	"github.com/shopspring/decimal"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

// Only the disposable loopback instance used by TestQualityPostgres is eligible.
// Never use application configuration, the global DB, or an existing test database.
func analysisPostgresDB(t *testing.T) *gorm.DB {
	t.Helper()
	raw := os.Getenv("FUNDLIVE_QUALITY_TEST_PORT")
	if raw == "" {
		t.Skip("requires an isolated PostgreSQL instance")
	}
	port, err := strconv.ParseUint(raw, 10, 16)
	if err != nil || port == 0 || port == 5432 {
		t.Fatal("expected a dedicated non-default PostgreSQL test port")
	}
	// Allow the job's PGPASSWORD but not saved connection profiles or passwords.
	t.Setenv("PGSERVICE", "")
	t.Setenv("PGPASSFILE", os.DevNull)
	open := func(name string) *gorm.DB {
		t.Helper()
		dsn := fmt.Sprintf("host=127.0.0.1 port=%d user=postgres dbname=%s sslmode=disable TimeZone=UTC connect_timeout=5", port, name)
		db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		pool, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := pool.Close(); err != nil {
				t.Error(err)
			}
		})
		return db
	}

	admin := open("postgres")
	name := "fundlive_analysis_" + strings.ToLower(rand.Text())
	if err := admin.Exec("CREATE DATABASE " + name + " TEMPLATE template0").Error; err != nil {
		t.Fatal(err)
	}
	// LIFO: close our pool before DROP, then close the admin connection last.
	t.Cleanup(func() {
		if err := admin.Exec("DROP DATABASE " + name).Error; err != nil {
			t.Error(err)
		}
	})
	db := open(name)
	var current string
	if err := db.Raw("SELECT current_database()").Scan(&current).Error; err != nil || current != name {
		t.Fatalf("cannot verify isolated database %q: got %q, err=%v", name, current, err)
	}
	if err := database.RunDatabaseMigrations(db); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestAnalysisPostgres(t *testing.T) {
	db := analysisPostgresDB(t)
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	archive, err := LoadDisclosureArchive(os.DirFS("../../docs/contracts/fund-disclosures"))
	check(err)
	funds := repository.NewPostgresFundRepository(db)
	ledger := repository.NewPostgresUserRepository(db)
	writer := NewUserPreferenceService(funds, ledger, ledger, ledger, ledger)
	const fund = "005827"
	const trade = "2027-01-04T14:00:00+08:00"
	check(funds.SaveFund(ctx, &domain.Fund{ID: fund, Name: "合成样本"}))
	nav := func(date, price string) {
		t.Helper()
		check(funds.SaveFundHistory(ctx, &domain.FundHistory{
			FundID: fund, Date: date, NetAssetVal: decimal.RequireFromString(price),
		}))
	}
	// Let PostgreSQL enforce read-only access even when the missing confirmation
	// could now be filled. Both services must use repository data, not the writer.
	read := func(user string, day int) (ReturnCalendarResult, PortfolioLensResult) {
		t.Helper()
		at := time.Date(2027, 1, day, 17, 0, 0, 0, holdingTradeLocation)
		var cal ReturnCalendarResult
		var lens PortfolioLensResult
		check(db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			u := repository.NewPostgresUserRepository(tx)
			f := repository.NewPostgresFundRepository(tx)
			var err error
			cal, err = NewReturnCalendar(u, f).Read(ctx, user, "2027-01", at)
			if err != nil {
				return err
			}
			lens, err = NewPortfolioLens(archive, u, f).Read(ctx, user, "2026-09-30", at)
			return err
		}, &sql.TxOptions{ReadOnly: true}))
		if len(cal.Days) != 31 {
			t.Fatalf("%s: expected January calendar, got %d days", user, len(cal.Days))
		}
		return cal, lens
	}

	// The same fund and pricing day in both accounts exercise two distinct paths:
	// late confirmation on the untouched lot and buy-time confirmation on the sold lot.
	other, err := writer.CreateFundHolding(ctx, "other", fund, "200", trade, "")
	check(err)
	nav("2027-01-04", "2")
	pending, lens := read("other", 4)
	if d := pending.Days[3]; d.Status != "unavailable" || d.Reason != "pending" || d.Profit != "" || lens.Status != "unpriced" || lens.Covered != nil {
		t.Fatalf("pending lot priced by a reader: %+v, lens=%s", d, lens.Status)
	}
	h, err := ledger.GetFundHolding(ctx, "other", other.ID)
	check(err)
	if h == nil || !h.Shares.IsZero() || !h.ConfirmedNav.IsZero() || h.ConfirmedNavDate != "" {
		t.Fatalf("reader persisted a confirmation: %+v", h)
	}
	_, err = writer.ListFundHoldings(ctx, "other")
	check(err)
	h, err = ledger.GetFundHolding(ctx, "other", other.ID)
	check(err)
	if h == nil || h.Shares.String() != "100" || h.ConfirmedNav.String() != "2" || h.ConfirmedNavDate != "2027-01-04" || h.ManualConfirmation {
		t.Fatalf("automatic confirmation not stored: %+v", h)
	}

	lot, err := writer.CreateFundHolding(ctx, "owner", fund, "100", trade, "")
	check(err)
	nav("2027-01-05", "2.1")
	partial := domain.SellFundHoldingInput{
		TradeAt: "2027-01-04T15:00:00+08:00", Shares: "10", RedemptionNet: "20.9", RedemptionFee: "0.1",
	}
	if _, err := writer.SellFundHolding(ctx, "other", lot.ID, partial); !errors.Is(err, ErrFundHoldingNotFound) {
		t.Fatalf("cross-account sale: got %v, want holding not found", err)
	}
	_, err = writer.SellFundHolding(ctx, "owner", lot.ID, partial)
	check(err)
	h, err = ledger.GetFundHolding(ctx, "owner", lot.ID)
	check(err)
	if h == nil || h.Amount.String() != "80" || h.Shares.String() != "40" || h.ConfirmedNavDate != "2027-01-04" {
		t.Fatalf("partial sale changed remaining basis: %+v", h)
	}
	cal, lens := read("owner", 5)
	if cal.Summary.Profit != "4.90" || lens.Status != "ready" || lens.NAVDate != "2027-01-05" || lens.Lots != 1 || lens.Matched != 1 ||
		len(lens.Funds) != 1 || lens.Funds[0].ID != fund || lens.Covered == nil || lens.Covered.String() != "42.62" || len(lens.Stocks) != 10 {
		t.Fatalf("after partial sale: summary=%+v, lens=%+v", cal.Summary, lens)
	}

	nav("2027-01-06", "2.2")
	_, err = writer.SellFundHolding(ctx, "owner", lot.ID, domain.SellFundHoldingInput{
		TradeAt: "2027-01-06T14:00:00+08:00", SellAll: true, RedemptionNet: "88", RedemptionFee: "0",
	})
	check(err)
	cal, lens = read("owner", 7)
	if lens.Status != "empty" || lens.Lots != 0 || len(lens.Stocks) != 0 || cal.Days[6].Status != "empty" {
		t.Fatalf("after full sale: next day=%+v, lens=%+v", cal.Days[6], lens)
	}
	if cal.Summary.Status != "ready" || cal.Summary.Count != 3 || cal.Summary.Profit != "8.90" || len(cal.Weeks) < 2 || cal.Weeks[1].Profit != "8.90" {
		t.Fatalf("net proceeds must not be charged fees twice: %+v, weeks=%+v", cal.Summary, cal.Weeks)
	}

	// Compare the persisted cost and metadata with the corresponding calendar
	// event by ID, without relying on created_at ordering or timestamp precision.
	rows, err := ledger.ListFundHoldingTransactions(ctx, "owner", 10)
	check(err)
	if len(rows) != 3 {
		t.Fatalf("owner: got %d transactions, want 3", len(rows))
	}
	byDate := make(map[string]domain.UserFundHoldingTransaction)
	for _, row := range rows {
		if row.UserID != "owner" || row.HoldingID != lot.ID || row.FundID != fund || row.ID == "" {
			t.Fatalf("transaction identity: %+v", row)
		}
		byDate[row.AsOfDate] = row
	}
	buy := byDate["2027-01-04"]
	if buy.Type != "buy" || buy.Amount.String() != "100" || buy.Shares.String() != "50" || buy.ConfirmedNav.String() != "2" || buy.ConfirmedNavDate != buy.AsOfDate {
		t.Fatalf("purchase confirmation: %+v", buy)
	}
	if d := cal.Days[3]; d.Purchases != "100.00" || d.Closing != "100.00" || d.Profit != "0.00" || len(d.Events) != 1 || d.Events[0].ID != buy.ID {
		t.Fatalf("purchase day: %+v", d)
	}
	for _, want := range []struct {
		day                                                   int
		cost, shares, nav, net, fee, opening, closing, profit string
	}{
		{5, "20", "10", "2.1", "20.90", "0.10", "100.00", "84.00", "4.90"},
		{6, "80", "40", "2.2", "88.00", "0.00", "84.00", "0.00", "4.00"},
	} {
		d := cal.Days[want.day-1]
		row := byDate[d.Date]
		if row.Type != "sell" || row.Amount.String() != want.cost || row.Shares.String() != want.shares ||
			row.Metadata["redemption_net"] != want.net || row.Metadata["redemption_fee"] != want.fee || (row.Metadata["sell_all"] == "true") != (want.day == 6) {
			t.Fatalf("%s: redemption transaction %+v", d.Date, row)
		}
		if d.Status != "ready" || d.Opening != want.opening || d.Closing != want.closing || d.Profit != want.profit ||
			d.RedemptionNet != want.net || d.RedemptionFee != want.fee || len(d.Events) != 1 {
			t.Fatalf("redemption day: %+v", d)
		}
		e := d.Events[0]
		if e.ID != row.ID || e.Type != "sell" || e.Shares != want.shares || e.NAV != want.nav || e.RedemptionNet != want.net || e.RedemptionFee != want.fee {
			t.Fatalf("%s: redemption event %+v", d.Date, e)
		}
		foreign, err := ledger.GetFundHoldingTransaction(ctx, "other", row.ID)
		check(err)
		if foreign != nil {
			t.Fatalf("other account could read sale %s", row.ID)
		}
	}
	cal, lens = read("other", 6)
	if cal.Summary.Profit != "20.00" || cal.Days[5].Closing != "220.00" || len(cal.Days[5].Events) != 0 ||
		lens.Status != "ready" || lens.Lots != 1 || lens.NAVDate != "2027-01-06" {
		t.Fatalf("other account affected by owner sales: %+v, lens=%+v", cal.Days[5], lens)
	}
}
