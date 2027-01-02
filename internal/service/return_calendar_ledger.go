package service

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/trading"
	"github.com/shopspring/decimal"
)

type calendarLot struct {
	fund     string
	current  *domain.UserFundHolding
	rows     []domain.UserFundHoldingTransaction
	balances []decimal.Decimal // shares after each active, validated row
	issue    string
}

// A month filter on CreatedAt would discard both opening balances and late entries.
func (s *ReturnCalendarService) loadLots(ctx context.Context, user string) ([]*calendarLot, string, error) {
	current, err := s.holdings.ListFundHoldings(ctx, user)
	if err != nil {
		return nil, "", err
	}
	const page, limit = 50, 1000
	if len(current) > limit {
		return nil, "limit", nil
	}
	var lots []*calendarLot
	byID := map[string]*calendarLot{}
	lotFor := func(id, fund string) *calendarLot {
		if byID[id] == nil {
			byID[id] = &calendarLot{fund: fund}
			lots = append(lots, byID[id])
		}
		return byID[id]
	}
	for i, h := range current {
		if h.UserID != user {
			return nil, "", errors.New("calendar holding owner mismatch")
		}
		if h.ID == "" || h.FundID == "" || byID[h.ID] != nil {
			return nil, "ledger", nil
		}
		lotFor(h.ID, h.FundID).current = &current[i]
	}
	seen := map[string]bool{}
	for offset := 0; ; offset += page {
		txs, err := s.holdings.ListFundHoldingTransactionsFiltered(ctx, user, domain.UserFundHoldingTransactionFilter{Offset: offset, Limit: page})
		if err != nil {
			return nil, "", err
		}
		if offset+len(txs) > limit {
			return nil, "limit", nil
		}
		for _, tx := range txs {
			if tx.UserID != user {
				return nil, "", errors.New("calendar transaction owner mismatch")
			}
			if tx.ID == "" || seen[tx.ID] || tx.FundID == "" || tx.HoldingID == "" {
				return nil, "ledger", nil
			}
			seen[tx.ID] = true
			lot := lotFor(tx.HoldingID, tx.FundID)
			if lot.fund != tx.FundID || tx.Metadata[domain.HoldingTransactionDeletedHistoryKey] == "true" {
				return nil, "ledger", nil
			}
			if _, err := time.Parse(time.DateOnly, tx.AsOfDate); err != nil {
				return nil, "ledger", nil
			}
			lot.rows = append(lot.rows, tx)
		}
		if len(txs) < page {
			break
		}
	}
	for _, lot := range lots {
		// A void alone need not reverse the holding. Ignore matched rollback markers
		// only; the remaining chain must still reconcile to the stored snapshot.
		void := map[string]bool{}
		for _, tx := range lot.rows {
			if tx.Voided {
				void[tx.ID] = true
			}
		}
		lot.rows = slices.DeleteFunc(lot.rows, func(tx domain.UserFundHoldingTransaction) bool {
			return tx.Voided || tx.Metadata["source"] == "rollback_apply" && void[tx.Metadata["rolled_back_transaction"]] && (tx.Type == "correction" || tx.Type == "delete")
		})
		// Restore insertion order for tied timestamps in the newest-first
		// ledger. Every transition still has to match its before/after values.
		slices.Reverse(lot.rows)
		slices.SortStableFunc(lot.rows, func(a, b domain.UserFundHoldingTransaction) int {
			if a.AsOfDate != b.AsOfDate {
				return strings.Compare(a.AsOfDate, b.AsOfDate)
			}
			return a.CreatedAt.Compare(b.CreatedAt)
		})
		if len(lot.rows) == 0 {
			if lot.current != nil {
				return nil, "ledger", nil
			}
			continue
		}
		if lot.rows[0].Type != "opening" && lot.rows[0].Type != "buy" {
			return nil, "ledger", nil
		}
	}
	return lots, "", nil
}

// Only fields emitted by the ledger writers have defined accounting semantics.
// In particular, do not ignore a new fee field or interpret a note as a payment.
func knownCalendarFields(tx domain.UserFundHoldingTransaction) bool {
	for key := range tx.Metadata {
		switch key {
		case "redemption_net", "redemption_fee":
			if tx.Type != domain.UserFundHoldingTransactionSell {
				return false
			}
		case "source", "holding_entry_type", "snapshot_date", "sell_all", "reinvest",
			"previous_amount", "remaining_amount", "previous_shares", "remaining_shares",
			"confirmed_nav", "confirmed_nav_date", "manual_confirmation", "remaining_manual_confirm",
			"previous_confirmed_nav", "previous_confirmed_nav_date", "previous_manual_confirmation",
			"remaining_confirmed_nav", "remaining_confirmed_nav_date":
		default:
			return false
		}
	}
	return true
}

func calendarMatchesMetadata(m map[string]string, key string, want decimal.Decimal) bool {
	// The sell writer serializes zero remaining shares as an empty string.
	if v, ok := m[key]; ok && key == "remaining_shares" && want.IsZero() && v == "" {
		return true
	}
	n, ok, err := decimalFromMetadata(m, key)
	return ok && err == nil && n.Equal(want)
}

func calendarValidPricing(tx domain.UserFundHoldingTransaction) bool {
	t, err := time.Parse(time.RFC3339, tx.TradeAt)
	return err == nil && trading.ResolvePricingDate(t).PricingDate == tx.AsOfDate
}

func (l *calendarLot) reconcile(prices calendarPrices, today string) {
	if len(l.rows) == 0 {
		return
	}
	l.issue = "ledger" // fail closed until the final lot has been independently checked
	for _, tx := range l.rows {
		if !knownCalendarFields(tx) {
			return
		}
	}
	base, h := l.rows[0], l.current
	amount, shares, nav, date, asOf := base.Amount, base.Shares, base.ConfirmedNav, base.ConfirmedNavDate, base.AsOfDate
	if !amount.IsPositive() || !amount.Equal(amount.Round(2)) {
		return
	}
	if base.Type == "buy" {
		if !calendarValidPricing(base) {
			return
		}
		// Automatic confirmation updates the holding, not its original activity.
		// Only use a persisted confirmation for the identical, untouched lot.
		if shares.IsZero() && nav.IsZero() && date == "" && len(l.rows) == 1 && h != nil && !h.ManualConfirmation && h.Amount.Equal(amount) && h.AsOfDate == asOf {
			shares, nav, date = h.Shares, h.ConfirmedNav, h.ConfirmedNavDate
		}
		if !shares.IsPositive() || !nav.IsPositive() || date == "" || date > today {
			l.issue = "pending"
			return
		}
		if date != asOf || !shares.Equal(amount.DivRound(nav, 6)) || !shares.Mul(nav).RoundBank(2).Equal(amount) {
			l.issue = "cash_flow"
			return
		}
		if !prices.at(l.fund, date).Equal(nav) {
			l.issue = "confirmation"
			return
		}
	} else if !shares.IsPositive() || base.Metadata["snapshot_date"] != asOf || !nav.IsZero() || date != "" {
		return
	}
	l.balances = append(l.balances, shares)
	for _, tx := range l.rows[1:] {
		m := tx.Metadata
		if !shares.IsPositive() || !calendarValidPricing(tx) || !tx.Amount.IsPositive() || !tx.Amount.Equal(tx.Amount.Round(2)) {
			return
		}
		if !calendarMatchesMetadata(m, "previous_amount", amount) || !calendarMatchesMetadata(m, "previous_shares", shares) {
			return
		}
		switch tx.Type {
		case "sell":
			if !tx.Shares.IsPositive() {
				return
			}
			amount = amount.Sub(tx.Amount)
			shares = shares.Sub(tx.Shares)
			if amount.IsNegative() || shares.IsNegative() || amount.IsZero() != shares.IsZero() || shares.IsZero() != (m["sell_all"] == "true") {
				return
			}
		case "dividend":
			switch m["reinvest"] {
			case "false":
				if !tx.Shares.IsZero() {
					return
				}
			case "true":
				price := prices.at(l.fund, tx.AsOfDate)
				if !tx.Shares.IsPositive() || tx.ConfirmedNavDate != tx.AsOfDate || !tx.ConfirmedNav.Equal(tx.Amount.DivRound(tx.Shares, 6)) || !price.Mul(tx.Shares).RoundBank(2).Equal(tx.Amount) {
					l.issue = "cash_flow"
					return
				}
				shares = shares.Add(tx.Shares)
				nav, date, asOf = tx.ConfirmedNav, tx.ConfirmedNavDate, tx.AsOfDate
			default:
				return
			}
		default:
			return // corrections, adjustments and deletions are not cash flows
		}
		if !calendarMatchesMetadata(m, "remaining_amount", amount) || !calendarMatchesMetadata(m, "remaining_shares", shares) {
			return
		}
		l.balances = append(l.balances, shares)
	}
	if shares.IsZero() {
		if h != nil {
			return
		}
	} else if h == nil || holdingEntryType(h.EntryType) != string(base.Type) ||
		!h.Amount.Equal(amount) || !h.Shares.Equal(shares) || h.AsOfDate != asOf ||
		!h.ConfirmedNav.Equal(nav) || h.ConfirmedNavDate != date {
		return
	}
	l.issue = ""
}
