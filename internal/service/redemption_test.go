package service

import (
	"errors"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
)

func TestReturnCalendarRedemptionWriter(t *testing.T) {
	x := calendarSetup(t, "2", "2.1", "2.2")
	id := x.buy(2, "100")
	trade := nov(3).Add(-2 * time.Hour).Format(time.RFC3339)
	for _, in := range []domain.SellFundHoldingInput{
		{Shares: "10", RedemptionNet: "20.9"}, {Shares: "10", RedemptionFee: "0.1"},
		{Shares: "10", RedemptionNet: "0", RedemptionFee: "1"}, {Shares: "10", RedemptionNet: "21", RedemptionFee: "-1"},
		{Shares: "10", RedemptionNet: "20.9001", RedemptionFee: "0.1"}, {Shares: "10", RedemptionNet: "1e6", RedemptionFee: "0.1"},
		{Amount: "20", RedemptionNet: "20.9", RedemptionFee: "0.1"},
	} {
		in.TradeAt = trade
		if _, err := x.SellFundHolding(t.Context(), "owner", id, in); !errors.Is(err, ErrInvalidHoldingSell) {
			t.Fatalf("invalid input accepted: %+v, %v", in, err)
		}
	}
	h, e := x.SellFundHolding(t.Context(), "owner", id, domain.SellFundHoldingInput{TradeAt: trade, Shares: "10", RedemptionNet: "20.9", RedemptionFee: "0.1"})
	x.check(e)
	if h.Amount.String() != "80" || h.Shares != "40" {
		t.Fatal("cash must not change remaining cost or shares", h)
	}
	_, e = x.SellFundHolding(t.Context(), "owner", id, domain.SellFundHoldingInput{TradeAt: nov(4).Add(-2 * time.Hour).Format(time.RFC3339), SellAll: true, RedemptionNet: "88", RedemptionFee: "0"})
	x.check(e)
	txs, e := x.ListFundHoldingTransactions(t.Context(), "owner", 10)
	x.check(e)
	if len(txs) != 3 {
		t.Fatal(len(txs))
	}
	cal := x.read(4)
	x.want(cal, 3, "ready", "4.90")
	x.want(cal, 4, "ready", "4.00")
	if cal.Summary.Profit != "8.90" {
		t.Fatal(cal.Summary)
	}
	amounts := map[string]string{}
	for _, tx := range txs {
		if tx.Type == "sell" {
			amounts[tx.Amount.String()] = tx.Metadata["redemption_net"] + "/" + tx.Metadata["redemption_fee"]
		}
	}
	if amounts["20"] != "20.90/0.10" || amounts["80"] != "88.00/0.00" {
		t.Fatal(amounts)
	}
}
