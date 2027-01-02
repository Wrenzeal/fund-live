package service

import (
	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
)

// Validate each sell independently. Amount is removed cost, and ConfirmedNav
// can be inherited from the purchase. Neither is redemption evidence.
func calendarRedemption(tx domain.UserFundHoldingTransaction, nav decimal.Decimal) (net, fee decimal.Decimal, reason string) {
	rawNet, rawFee := tx.Metadata["redemption_net"], tx.Metadata["redemption_fee"]
	if rawNet == "" || rawFee == "" {
		return net, fee, "redemption"
	}
	if !redemptionMoney.MatchString(rawNet) || !redemptionMoney.MatchString(rawFee) {
		return net, fee, "redemption_mismatch"
	}
	if !nav.IsPositive() {
		return net, fee, "nav"
	}
	net = decimal.RequireFromString(rawNet)
	fee = decimal.RequireFromString(rawFee)
	if !net.IsPositive() || !net.Add(fee).Equal(tx.Shares.Mul(nav).Round(2)) {
		return net, fee, "redemption_mismatch"
	}
	return net, fee, ""
}

// Rebuild each boundary from the validated ledger, never from a previously
// rounded profit. Missing NAVs thus affect only the dates that use them.
func (d *CalendarDay) calculate(lots []*calendarLot, prices calendarPrices, beforeClose bool) {
	opening, closing, purchases, dividends := decimal.Zero, decimal.Zero, decimal.Zero, decimal.Zero
	redeemed, fees := decimal.Zero, decimal.Zero
	for _, l := range lots {
		if len(l.rows) == 0 || l.rows[0].AsOfDate > d.Date {
			continue
		}
		before, after := decimal.Zero, decimal.Zero
		soldToday := false
		for i, tx := range l.rows {
			if tx.AsOfDate > d.Date {
				break
			}
			// A weekend opening is a snapshot after the last close, not an
			// investment gain or an opening balance at that earlier close.
			if tx.AsOfDate > d.Previous && tx.AsOfDate < d.Date {
				d.Reason = "opening"
			}
			if tx.AsOfDate == d.Date {
				kind := string(tx.Type)
				if tx.Metadata["reinvest"] == "true" && tx.Type == "dividend" {
					kind = "reinvest"
				}
				event := CalendarEvent{ID: tx.ID, FundID: l.fund, Type: kind}
				switch kind {
				case "opening":
					d.Reason = "opening"
				case "sell":
					soldToday = true
					nav := prices.at(l.fund, tx.AsOfDate)
					net, fee, reason := calendarRedemption(tx, nav)
					if reason != "" {
						d.Reason = reason
					} else if l.issue == "" && !beforeClose {
						event.Shares = tx.Shares.String()
						event.NAV = nav.String()
						event.RedemptionNet = net.StringFixed(2)
						event.RedemptionFee = fee.StringFixed(2)
						redeemed = redeemed.Add(net)
						fees = fees.Add(fee)
					}
				case "buy":
					purchases = purchases.Add(tx.Amount)
				case "dividend":
					dividends = dividends.Add(tx.Amount)
				}
				d.Events = append(d.Events, event)
			}
			if l.issue == "" {
				if tx.AsOfDate <= d.Previous {
					before = l.balances[i]
				}
				after = l.balances[i]
			}
		}
		if l.issue != "" {
			d.Reason = l.issue
			continue
		}
		if after.IsZero() && before.IsZero() && !soldToday {
			continue
		}
		p := CalendarPosition{FundID: l.fund, BasisID: l.rows[0].ID, Before: before.String(), After: after.String()}
		start, end := prices.at(l.fund, d.Previous), prices.at(l.fund, d.Date)
		if before.IsPositive() && start.IsPositive() {
			p.PreviousNAV = start.String()
		}
		if after.IsPositive() && end.IsPositive() {
			p.NAV = end.String()
		}
		d.Positions = append(d.Positions, p)
		if d.Reason == "" && (before.IsPositive() && p.PreviousNAV == "" || after.IsPositive() && p.NAV == "" || beforeClose) {
			d.Reason = "nav"
		}
		opening = opening.Add(before.Mul(start).RoundBank(2))
		closing = closing.Add(after.Mul(end).RoundBank(2))
	}
	if d.Reason != "" {
		d.Status = "unavailable"
		return
	}
	if len(d.Positions) == 0 {
		return
	}
	d.Status = "ready"
	d.Opening = opening.StringFixed(2)
	d.Closing = closing.StringFixed(2)
	d.Purchases = purchases.StringFixed(2)
	d.Dividends = dividends.StringFixed(2)
	if redeemed.IsPositive() {
		d.RedemptionNet = redeemed.StringFixed(2)
		d.RedemptionFee = fees.StringFixed(2)
	}
	// The actual cash received is already net of fees.
	d.Profit = closing.Sub(opening).Sub(purchases).Add(dividends).Add(redeemed).StringFixed(2)
}
