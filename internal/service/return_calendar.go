package service

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/trading"
	"github.com/shopspring/decimal"
)

var ErrCalendarMonth = errors.New("invalid calendar month")

// Intentionally no access to confirmation, preferences, caches or history refresh.
type calendarLedger interface {
	ListFundHoldings(context.Context, string) ([]domain.UserFundHolding, error)
	ListFundHoldingTransactionsFiltered(context.Context, string, domain.UserFundHoldingTransactionFilter) ([]domain.UserFundHoldingTransaction, error)
}

type calendarNAVs interface {
	GetFundHistoriesByLookupKeys(context.Context, []domain.FundHistoryLookupKey) (map[domain.FundHistoryLookupKey]*domain.FundHistory, error)
}

type ReturnCalendarService struct {
	holdings calendarLedger
	funds    calendarNAVs
}

func NewReturnCalendar(holdings calendarLedger, funds calendarNAVs) *ReturnCalendarService {
	return &ReturnCalendarService{holdings, funds}
}

type ReturnCalendarResult struct {
	Month   string           `json:"month"`
	Today   string           `json:"today"`
	Days    []CalendarDay    `json:"days"`
	Weeks   []CalendarPeriod `json:"weeks"`
	Summary CalendarPeriod   `json:"summary"`
}

type CalendarPeriod struct {
	From    string `json:"from"`
	To      string `json:"to"`
	Status  string `json:"status"`
	Count   int    `json:"count"`
	Missing int    `json:"missing"`
	Profit  string `json:"profit,omitempty"`
}

type CalendarDay struct {
	Date          string             `json:"date"`
	Status        string             `json:"status"`
	Reason        string             `json:"reason,omitempty"`
	Previous      string             `json:"previous,omitempty"`
	Opening       string             `json:"opening,omitempty"`
	Closing       string             `json:"closing,omitempty"`
	Purchases     string             `json:"purchases,omitempty"`
	Dividends     string             `json:"dividends,omitempty"`
	RedemptionNet string             `json:"redemption_net,omitempty"`
	RedemptionFee string             `json:"redemption_fee,omitempty"`
	Profit        string             `json:"profit,omitempty"`
	Positions     []CalendarPosition `json:"positions,omitempty"`
	Events        []CalendarEvent    `json:"events,omitempty"`
}

type CalendarPosition struct {
	FundID      string `json:"fund_id"`
	BasisID     string `json:"basis_id"`
	Before      string `json:"before"`
	After       string `json:"after"`
	PreviousNAV string `json:"previous_nav,omitempty"`
	NAV         string `json:"nav,omitempty"`
}

type CalendarEvent struct {
	ID            string `json:"id"`
	FundID        string `json:"fund_id"`
	Type          string `json:"type"`
	Shares        string `json:"shares,omitempty"`
	NAV           string `json:"nav,omitempty"`
	RedemptionNet string `json:"redemption_net,omitempty"`
	RedemptionFee string `json:"redemption_fee,omitempty"`
}

func (s *ReturnCalendarService) Read(ctx context.Context, userID, month string, now time.Time) (ReturnCalendarResult, error) {
	first, err := time.ParseInLocation("2006-01", month, holdingTradeLocation)
	if err != nil || first.Year() < 1 || first.Format("2006-01") != month {
		return ReturnCalendarResult{}, ErrCalendarMonth
	}
	now = now.In(holdingTradeLocation)
	out := ReturnCalendarResult{Month: month, Today: now.Format(time.DateOnly)}
	lots, issue, err := s.loadLots(ctx, userID)
	if err != nil {
		return ReturnCalendarResult{}, err
	}
	if !slices.Contains(trading.CalendarCoverage(), first.Year()) {
		issue = "calendar"
	}
	var keys []domain.FundHistoryLookupKey
	funds := map[string]bool{}
	for _, lot := range lots {
		if len(lot.rows) == 0 || lot.rows[0].AsOfDate > out.Today || lot.rows[0].AsOfDate[:7] > month {
			continue
		}
		funds[lot.fund] = true
		for _, tx := range lot.rows {
			if tx.AsOfDate <= out.Today && (tx.Type == "buy" || tx.Metadata["reinvest"] == "true") {
				keys = append(keys, domain.FundHistoryLookupKey{FundID: lot.fund, Date: tx.AsOfDate})
			}
		}
	}
	for date := first; date.Before(first.AddDate(0, 1, 0)); date = date.AddDate(0, 0, 1) {
		d := CalendarDay{Date: date.Format(time.DateOnly), Status: "empty"}
		switch {
		case d.Date > out.Today:
			d.Status = "future"
		case issue != "calendar" && !trading.IsTradingDay(date):
			d.Status = "closed"
		case issue != "":
			d.Status = "unavailable"
			d.Reason = issue
		default:
			d.Previous = trading.GetPreviousTradingDay(date).Format(time.DateOnly)
			for fund := range funds {
				keys = append(keys, domain.FundHistoryLookupKey{FundID: fund, Date: d.Date}, domain.FundHistoryLookupKey{FundID: fund, Date: d.Previous})
			}
		}
		out.Days = append(out.Days, d)
	}
	if issue == "" {
		prices, err := s.prices(ctx, keys)
		if err != nil {
			return ReturnCalendarResult{}, err
		}
		for _, lot := range lots {
			lot.reconcile(prices, out.Today)
		}
		for i := range out.Days {
			d := &out.Days[i]
			if d.Status != "empty" {
				continue
			}
			d.calculate(lots, prices, d.Date == out.Today && now.Hour() < 15)
		}
	}
	weekStart := 0
	for i := range out.Days {
		if first.AddDate(0, 0, i).Weekday() == time.Sunday || i == len(out.Days)-1 {
			out.Weeks = append(out.Weeks, calendarPeriod(out.Days[weekStart:i+1]))
			weekStart = i + 1
		}
	}
	out.Summary = calendarPeriod(out.Days)
	return out, nil
}

type calendarPrices map[domain.FundHistoryLookupKey]decimal.Decimal

func (p calendarPrices) at(fund, date string) decimal.Decimal {
	return p[domain.FundHistoryLookupKey{FundID: fund, Date: date}]
}

func (s *ReturnCalendarService) prices(ctx context.Context, keys []domain.FundHistoryLookupKey) (calendarPrices, error) {
	p := calendarPrices{}
	// Keep the first read for each key, including absent rows.
	keys = slices.DeleteFunc(keys, func(key domain.FundHistoryLookupKey) bool {
		if _, duplicate := p[key]; duplicate {
			return true
		}
		p[key] = decimal.Zero
		return false
	})
	// Postgres expands each batch into fund IN (...) AND date IN (...).
	for batch := range slices.Chunk(keys, 256) {
		history, err := s.funds.GetFundHistoriesByLookupKeys(ctx, batch)
		if err != nil {
			return nil, err
		}
		for _, key := range batch {
			h := history[key]
			if h != nil && h.FundID == key.FundID && h.Date == key.Date && h.NetAssetVal.IsPositive() {
				p[key] = h.NetAssetVal
			}
		}
	}
	return p, nil
}

func calendarPeriod(days []CalendarDay) CalendarPeriod {
	p := CalendarPeriod{From: days[0].Date, To: days[len(days)-1].Date, Status: "empty"}
	total := decimal.Zero
	for _, d := range days {
		switch d.Status {
		case "ready":
			total = total.Add(decimal.RequireFromString(d.Profit))
			p.Count++
		case "unavailable":
			p.Missing++
		}
	}
	if p.Missing > 0 {
		p.Status = "unavailable"
	} else if p.Count > 0 {
		p.Status = "ready"
		p.Profit = total.StringFixed(2)
	}
	return p
}
