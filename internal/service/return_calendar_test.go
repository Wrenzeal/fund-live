package service

import (
	"context"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/repository"
	"github.com/shopspring/decimal"
)

// Use the real writers: sell.Amount is removed cost, and a cash dividend
// inherits the original purchase NAV/date instead of a new confirmation.
type calendarFixture struct {
	*testing.T
	*UserPreferenceService
	ledger *repository.MemoryUserRepository
	fund   *repository.MemoryFundRepository
}

func calendarSetup(t *testing.T, prices ...string) *calendarFixture {
	r, f := repository.NewMemoryUserRepository(), repository.NewMemoryFundRepository()
	x := &calendarFixture{t, NewUserPreferenceService(f, r, r, r, r), r, f}
	x.check(f.SaveFund(t.Context(), &domain.Fund{ID: "014662"}))
	for i, v := range prices {
		if v != "" {
			x.nav(i+2, v)
		}
	}
	return x
}

func (x *calendarFixture) check(err error) {
	x.Helper()
	if err != nil {
		x.Fatal(err)
	}
}

func nov(day int) time.Time { return time.Date(2026, 11, day, 16, 0, 0, 0, holdingTradeLocation) }
func (x *calendarFixture) nav(day int, v string) {
	x.check(x.fund.SaveFundHistory(x.Context(), &domain.FundHistory{FundID: "014662", Date: nov(day).Format(time.DateOnly), NetAssetVal: decimal.RequireFromString(v)}))
}

func (x *calendarFixture) buy(day int, amount string) string {
	h, err := x.CreateFundHolding(x.Context(), "owner", "014662", amount, nov(day).Add(-2*time.Hour).Format(time.RFC3339), "private note")
	x.check(err)
	return h.ID
}

func (x *calendarFixture) read(day int) ReturnCalendarResult {
	x.Helper()
	got, err := NewReturnCalendar(x.ledger, x.fund).Read(x.Context(), "owner", "2026-11", nov(day))
	x.check(err)
	return got
}

func (x *calendarFixture) want(c ReturnCalendarResult, day int, status, profit string) {
	x.Helper()
	d := c.Days[day-1]
	if d.Status != status || d.Profit != profit {
		x.Fatalf("day %d: %+v, want %s %s", day, d, status, profit)
	}
}

func TestReturnCalendarContributionsPeriodsAndTrace(t *testing.T) {
	x := calendarSetup(t, "2", "2", "2.1", "2", "2", "", "", "2.01")
	x.buy(2, "100")
	x.buy(3, "200")
	c := x.read(9)
	x.want(c, 1, "closed", "")
	x.want(c, 2, "ready", "0.00")
	x.want(c, 3, "ready", "0.00")
	x.want(c, 4, "ready", "15.00")
	x.want(c, 5, "ready", "-15.00")
	x.want(c, 10, "future", "")
	d := c.Days[2]
	if d.Opening != "100.00" || d.Closing != "300.00" || d.Purchases != "200.00" || d.Previous != "2026-11-02" || len(d.Events) != 1 || len(d.Positions) != 2 || d.Positions[0].BasisID == "" {
		t.Fatalf("trace: %+v", d)
	}
	if c.Summary.Profit != "1.50" || c.Summary.Count != 6 || c.Weeks[1].Profit != "0.00" || c.Weeks[2].Profit != "1.50" || c.Weeks[1].From != "2026-11-02" {
		t.Fatalf("periods: %+v %+v", c.Weeks, c.Summary)
	}
}

func TestReturnCalendarOpeningAndDividends(t *testing.T) {
	x := calendarSetup(t, "2", "1.9", "2", "2.1")
	h, err := x.CreateFundHoldingWithInput(x.Context(), "owner", domain.CreateFundHoldingInput{EntryType: "opening", FundID: "014662", Amount: "60", Shares: "50", SnapshotDate: "2026-11-02"})
	x.check(err)
	_, err = x.RecordFundHoldingDividend(x.Context(), "owner", h.ID, domain.DividendFundHoldingInput{Amount: "5", TradeAt: "2026-11-03T10:00:00+08:00"})
	x.check(err)
	_, err = x.RecordFundHoldingDividend(x.Context(), "owner", h.ID, domain.DividendFundHoldingInput{Amount: "4", Shares: "2", Reinvest: true, TradeAt: "2026-11-04T10:00:00+08:00"})
	x.check(err)
	c := x.read(5)
	x.want(c, 2, "unavailable", "")
	x.want(c, 3, "ready", "0.00")
	x.want(c, 4, "ready", "9.00")
	x.want(c, 5, "ready", "5.20")
	if c.Days[2].Dividends != "5.00" || c.Days[3].Dividends != "0.00" || c.Summary.Profit != "" {
		t.Fatal("opening or dividend counted twice")
	}
}

func TestReturnCalendarSaleIsNotProceeds(t *testing.T) {
	x := calendarSetup(t, "2", "3", "3.1", "4", "4.1")
	id := x.buy(2, "100")
	_, err := x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{Shares: "10", TradeAt: "2026-11-02T15:00:00+08:00"})
	x.check(err)
	_, err = x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{SellAll: true, TradeAt: "2026-11-05T10:00:00+08:00"})
	x.check(err)
	c := x.read(6)
	x.want(c, 2, "ready", "0.00")
	x.want(c, 3, "unavailable", "")
	x.want(c, 4, "ready", "4.00")
	x.want(c, 5, "unavailable", "")
	x.want(c, 6, "empty", "")
	if c.Weeks[1].Profit != "" || c.Summary.Profit != "" || c.Days[2].Reason != "redemption" {
		t.Fatal("incomplete periods cannot have totals")
	}
}

func TestReturnCalendarMissingNAVAndUnconfirmedStayUnknown(t *testing.T) {
	x := calendarSetup(t, "2", "", "2.1", "2.2")
	x.buy(2, "100")
	c := x.read(5)
	x.want(c, 3, "unavailable", "")
	x.want(c, 4, "unavailable", "")
	x.want(c, 5, "ready", "5.00")
	x.buy(3, "20")
	x.nav(3, "2")
	c = x.read(5)
	x.want(c, 2, "ready", "0.00")
	x.want(c, 3, "unavailable", "")
	x.want(c, 5, "unavailable", "")
	hs, err := x.ledger.ListFundHoldings(x.Context(), "owner")
	x.check(err)
	for _, h := range hs {
		if h.AsOfDate == "2026-11-03" {
			if !h.Shares.IsZero() {
				t.Fatal("read confirmed a pending buy")
			}
			h.Shares = decimal.NewFromInt(10)
			h.ConfirmedNav = decimal.NewFromInt(2)
			h.ConfirmedNavDate = h.AsOfDate
			x.check(x.ledger.SaveFundHolding(x.Context(), &h))
		}
	}
	x.want(x.read(4), 4, "ready", "6.00")
}

func TestReturnCalendarNeverInfersFeesOrMissingHistory(t *testing.T) {
	for _, mode := range []string{"fee gap", "void", "deleted", "changed NAV", "adjustment", "bad date", "missing origin"} {
		t.Run(mode, func(t *testing.T) {
			x := calendarSetup(t, "2", "2.1")
			id := x.buy(2, "100")
			h, err := x.ledger.GetFundHolding(x.Context(), "owner", id)
			x.check(err)
			txs, err := x.ledger.ListFundHoldingTransactions(x.Context(), "owner", 50)
			x.check(err)
			switch mode {
			case "fee gap":
				h.Shares = decimal.NewFromInt(49)
				x.check(x.ledger.SaveFundHolding(x.Context(), h))
			case "void":
				_, err = x.VoidFundHoldingTransaction(x.Context(), "owner", txs[0].ID, "void")
				x.check(err)
			case "deleted":
				_, err = x.ledger.DeleteFundHoldingTransaction(x.Context(), "owner", txs[0].ID)
				x.check(err)
			case "changed NAV":
				x.nav(2, "2.2")
			case "adjustment":
				_, err = x.AdjustFundHoldingShares(x.Context(), "owner", id, domain.AdjustFundHoldingSharesInput{TargetShares: "49", TradeAt: "2026-11-03T10:00:00+08:00"})
				x.check(err)
			case "bad date":
				h.ConfirmedNavDate = "2026-11-03"
				x.check(x.ledger.SaveFundHolding(x.Context(), h))
			case "missing origin":
				x.check(x.ledger.DeleteFundHolding(x.Context(), "owner", id))
			}
			x.want(x.read(3), 3, "unavailable", "")
		})
	}
}

func TestReturnCalendarPaginatesByLedgerNotMonth(t *testing.T) {
	x := calendarSetup(t, "2", "2.1")
	for range 51 {
		x.buy(2, "100")
	}
	x.want(x.read(3), 3, "ready", "255.00")
}

func TestReturnCalendarWeekendOpeningDoesNotBecomeIncome(t *testing.T) {
	x := calendarSetup(t, "2", "2.1")
	_, err := x.CreateFundHoldingWithInput(x.Context(), "owner", domain.CreateFundHoldingInput{EntryType: "opening", FundID: "014662", Amount: "90", Shares: "50", SnapshotDate: "2026-11-01"})
	x.check(err)
	c := x.read(3)
	x.want(c, 2, "unavailable", "")
	x.want(c, 3, "ready", "5.00")
}

func TestReturnCalendarPriorMonthAndBeforeClose(t *testing.T) {
	x := calendarSetup(t, "2.1")
	x.nav(-1, "2")
	x.buy(-1, "100")
	c := x.read(2)
	x.want(c, 2, "ready", "5.00")
	if c.Days[1].Previous != "2026-10-30" {
		t.Fatal(c.Days[1])
	}
	c, err := NewReturnCalendar(x.ledger, x.fund).Read(x.Context(), "owner", "2026-11", nov(2).Add(-2*time.Hour).UTC())
	x.check(err)
	x.want(c, 2, "unavailable", "")
}

func TestReturnCalendarVoidCashAndReverseSale(t *testing.T) {
	x := calendarSetup(t, "2", "2", "2.1")
	id := x.buy(2, "100")
	_, err := x.RecordFundHoldingDividend(x.Context(), "owner", id, domain.DividendFundHoldingInput{Amount: "12", TradeAt: "2026-11-03T10:00:00+08:00"})
	x.check(err)
	txs, err := x.ledger.ListFundHoldingTransactions(x.Context(), "owner", 50)
	x.check(err)
	_, err = x.VoidFundHoldingTransaction(x.Context(), "owner", txs[0].ID, "void")
	x.check(err)
	_, err = x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{Shares: "20", TradeAt: "2026-11-04T10:00:00+08:00"})
	x.check(err)
	txs, err = x.ledger.ListFundHoldingTransactions(x.Context(), "owner", 50)
	x.check(err)
	_, err = x.ApplyFundHoldingTransactionRollback(x.Context(), "owner", txs[0].ID, "rollback")
	x.check(err)
	c := x.read(4)
	x.want(c, 3, "ready", "0.00")
	x.want(c, 4, "ready", "5.00")
	if len(c.Days[2].Events)+len(c.Days[3].Events) != 0 {
		t.Fatal("void and rollback are not cash flows")
	}
}

type alteredCalendarLedger struct {
	*repository.MemoryUserRepository
	change func([]domain.UserFundHoldingTransaction)
}

func (r alteredCalendarLedger) ListFundHoldingTransactionsFiltered(ctx context.Context, user string, filter domain.UserFundHoldingTransactionFilter) ([]domain.UserFundHoldingTransaction, error) {
	rows, err := r.MemoryUserRepository.ListFundHoldingTransactionsFiltered(ctx, user, filter)
	r.change(rows)
	return rows, err
}

func TestReturnCalendarRejectsUnexplainedCashAndBadRemainders(t *testing.T) {
	x := calendarSetup(t, "2", "2", "2.1")
	id := x.buy(2, "100")
	_, err := x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{Shares: "10", TradeAt: "2026-11-03T10:00:00+08:00"})
	x.check(err)
	for _, change := range []func([]domain.UserFundHoldingTransaction){
		func(rows []domain.UserFundHoldingTransaction) { rows[1].Metadata["fee"] = "5" },
		func(rows []domain.UserFundHoldingTransaction) { rows[0].Metadata["previous_amount"] = "101" },
		func(rows []domain.UserFundHoldingTransaction) { rows[0].Metadata["remaining_shares"] = "41" },
		func(rows []domain.UserFundHoldingTransaction) {
			rows[1].Metadata[domain.HoldingTransactionDeletedHistoryKey] = "true"
		},
		func(rows []domain.UserFundHoldingTransaction) { rows[0].ID = rows[1].ID },
	} {
		c, err := NewReturnCalendar(alteredCalendarLedger{x.ledger, change}, x.fund).Read(x.Context(), "owner", "2026-11", nov(4))
		x.check(err)
		x.want(c, 4, "unavailable", "")
	}
}

// Keep the calendar tests independent of the sell form. Attach only the two
// optional metadata strings to copies of actual sell records at read time.
func (x *calendarFixture) withRedemptions(day int, amounts map[string][2]string) ReturnCalendarResult {
	x.Helper()
	ledger := alteredCalendarLedger{x.ledger, func(rows []domain.UserFundHoldingTransaction) {
		for _, tx := range rows {
			if pair, ok := amounts[tx.TradeAt]; ok && tx.Type == domain.UserFundHoldingTransactionSell {
				if pair[0] != "" {
					tx.Metadata["redemption_net"] = pair[0]
				}
				if pair[1] != "" {
					tx.Metadata["redemption_fee"] = pair[1]
				}
			}
		}
	}}
	c, err := NewReturnCalendar(ledger, x.fund).Read(x.Context(), "owner", "2026-11", nov(day))
	x.check(err)
	return c
}

func TestReturnCalendarRedemptionNetAfterFees(t *testing.T) {
	x := calendarSetup(t, "2", "3.0006", "3.1")
	id := x.buy(2, "100")
	const partial = "2026-11-02T15:00:00+08:00"
	const full = "2026-11-04T11:00:00+08:00"
	_, err := x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{Shares: "10", TradeAt: partial, RedemptionNet: "29.64", RedemptionFee: "0.37"})
	x.check(err)
	_, err = x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{SellAll: true, TradeAt: full, RedemptionNet: "123.40", RedemptionFee: "0.60"})
	x.check(err)
	c := x.read(5)
	// 120.02 - 100 + 29.64, then 0 - 120.02 + 123.40. No second fee deduction.
	x.want(c, 3, "ready", "49.66")
	x.want(c, 4, "ready", "3.38")
	x.want(c, 5, "empty", "")
	if c.Summary.Profit != "53.04" || c.Weeks[1].Profit != "53.04" || c.Summary.Missing != 0 {
		t.Fatalf("periods: %+v %+v", c.Weeks, c.Summary)
	}
	d := c.Days[2]
	e := d.Events[0]
	if d.RedemptionNet != "29.64" || d.RedemptionFee != "0.37" || e.RedemptionNet != d.RedemptionNet || e.RedemptionFee != d.RedemptionFee || e.Shares != "10" || e.NAV != "3.0006" {
		t.Fatalf("missing proof: %+v", d)
	}
	if c.Days[3].Closing != "0.00" || c.Days[3].Events[0].NAV != "3.1" {
		t.Fatalf("full redemption needs pricing NAV: %+v", c.Days[3])
	}
}

func TestReturnCalendarRedemptionNeedsBothAmountsAndSameDayNAV(t *testing.T) {
	x := calendarSetup(t, "2", "3", "3.1")
	id := x.buy(2, "100")
	const sold = "2026-11-03T13:00:00+08:00"
	_, err := x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{Shares: "10", TradeAt: sold})
	x.check(err)
	for _, pair := range [][2]string{{"", ""}, {"30", ""}, {"", "0"}, {"29.49", "0.50"}, {"20.00", "0"}, {"30.01", "-0.01"}, {"0", "30"}, {"29.999", "0.001"}, {"3e1", "0"}, {"30", "bad"}} {
		t.Run(pair[0]+"_"+pair[1], func(t *testing.T) {
			c := x.withRedemptions(4, map[string][2]string{sold: pair})
			x.want(c, 2, "ready", "0.00")
			x.want(c, 3, "unavailable", "")
			x.want(c, 4, "ready", "4.00")
			if c.Weeks[1].Profit != "" || c.Summary.Profit != "" || c.Days[2].RedemptionNet != "" || c.Days[2].Events[0].RedemptionFee != "" {
				t.Fatal("unverified money or incomplete total returned")
			}
		})
	}
	c := x.withRedemptions(3, map[string][2]string{sold: {"30", "0"}})
	x.want(c, 3, "ready", "50.00")
	if c.Days[2].RedemptionFee != "0.00" {
		t.Fatal("missing explicit zero fee")
	}
	x = calendarSetup(t, "2")
	id = x.buy(2, "100")
	_, err = x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{SellAll: true, TradeAt: sold})
	x.check(err)
	c = x.withRedemptions(3, map[string][2]string{sold: {"100", "0"}})
	x.want(c, 3, "unavailable", "")
}

func TestReturnCalendarRedemptionChecksEachSaleBeforeSumming(t *testing.T) {
	x := calendarSetup(t, "2")
	id := x.buy(2, "100")
	const first = "2026-11-02T14:15:00+08:00"
	const last = "2026-11-02T14:30:00+08:00"
	_, err := x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{Shares: "10", TradeAt: first})
	x.check(err)
	_, err = x.SellFundHolding(x.Context(), "owner", id, domain.SellFundHoldingInput{SellAll: true, TradeAt: last})
	x.check(err)
	c := x.withRedemptions(2, map[string][2]string{first: {"19.75", "0.25"}, last: {"79.50", "0.50"}})
	x.want(c, 2, "ready", "-0.75")
	if c.Days[1].RedemptionNet != "99.25" || c.Days[1].RedemptionFee != "0.75" {
		t.Fatal(c.Days[1])
	}
	c = x.withRedemptions(2, map[string][2]string{first: {"19.74", "0.25"}, last: {"79.51", "0.50"}})
	x.want(c, 2, "unavailable", "")
}
