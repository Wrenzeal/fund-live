package trading

import (
	"errors"
	"testing"
	"time"
)

func TestIsTradingDayUsesEmbeddedHolidayCalendar(t *testing.T) {
	holiday := time.Date(2025, time.April, 4, 12, 0, 0, 0, TradingLocation())
	if IsTradingDay(holiday) {
		t.Fatalf("expected %s to be a holiday", holiday.Format("2006-01-02"))
	}

	tradingDay := time.Date(2025, time.April, 7, 12, 0, 0, 0, TradingLocation())
	if !IsTradingDay(tradingDay) {
		t.Fatalf("expected %s to be a trading day", tradingDay.Format("2006-01-02"))
	}
}

func TestGetMarketStatusPreMarketUsesUnifiedTradingCalendar(t *testing.T) {
	now := time.Date(2025, time.April, 7, 8, 59, 0, 0, TradingLocation())
	status := GetMarketStatus(now)

	if status.Session != SessionPreMarket {
		t.Fatalf("expected pre-market session, got %s", status.Session)
	}
	if status.DisplayDate != "2025-04-03" {
		t.Fatalf("expected display date 2025-04-03, got %s", status.DisplayDate)
	}
	if status.PreviousTradingDay != "2025-04-03" {
		t.Fatalf("expected previous trading day 2025-04-03, got %s", status.PreviousTradingDay)
	}
	if status.NextTradingDay != "2025-04-08" {
		t.Fatalf("expected next trading day 2025-04-08, got %s", status.NextTradingDay)
	}
	if status.NextSessionStart == nil || status.NextSessionStart.Format(time.RFC3339) != "2025-04-07T09:00:00+08:00" {
		t.Fatalf("unexpected next session start: %#v", status.NextSessionStart)
	}
}

func TestGetMarketStatusCallAuctionUsesUnifiedTradingCalendar(t *testing.T) {
	now := time.Date(2025, time.April, 7, 9, 5, 0, 0, TradingLocation())
	status := GetMarketStatus(now)

	if status.Session != SessionCallAuction {
		t.Fatalf("expected call auction session, got %s", status.Session)
	}
	if status.IsTrading {
		t.Fatalf("expected call auction to be non-trading")
	}
	if status.DisplayDate != "2025-04-03" {
		t.Fatalf("expected display date 2025-04-03 during call auction, got %s", status.DisplayDate)
	}
	if status.NextTransitionAt == nil || status.NextTransitionAt.Format(time.RFC3339) != "2025-04-07T09:30:00+08:00" {
		t.Fatalf("unexpected next transition: %#v", status.NextTransitionAt)
	}
}

func TestGetCurrentSessionCallAuctionBoundary(t *testing.T) {
	beforeAuction := time.Date(2025, time.April, 7, 8, 59, 0, 0, TradingLocation())
	if session := GetCurrentSession(beforeAuction); session != SessionPreMarket {
		t.Fatalf("before 09:00 session = %s, want %s", session, SessionPreMarket)
	}

	startAuction := time.Date(2025, time.April, 7, 9, 0, 0, 0, TradingLocation())
	if session := GetCurrentSession(startAuction); session != SessionCallAuction {
		t.Fatalf("09:00 session = %s, want %s", session, SessionCallAuction)
	}

	endAuction := time.Date(2025, time.April, 7, 9, 29, 0, 0, TradingLocation())
	if session := GetCurrentSession(endAuction); session != SessionCallAuction {
		t.Fatalf("09:29 session = %s, want %s", session, SessionCallAuction)
	}

	openMarket := time.Date(2025, time.April, 7, 9, 30, 0, 0, TradingLocation())
	if session := GetCurrentSession(openMarket); session != SessionMorning {
		t.Fatalf("09:30 session = %s, want %s", session, SessionMorning)
	}

	holidayAuction := time.Date(2025, time.October, 2, 9, 10, 0, 0, TradingLocation())
	if session := GetCurrentSession(holidayAuction); session == SessionCallAuction {
		t.Fatalf("holiday session should not be call auction")
	}
}

func TestGetMarketStatusHolidayUsesUnifiedTradingCalendar(t *testing.T) {
	now := time.Date(2025, time.October, 2, 10, 0, 0, 0, TradingLocation())
	status := GetMarketStatus(now)

	if status.Session != SessionHoliday {
		t.Fatalf("expected holiday session, got %s", status.Session)
	}
	if status.LastTradingDay != "2025-09-30" {
		t.Fatalf("expected last trading day 2025-09-30, got %s", status.LastTradingDay)
	}
	if status.NextTradingDay != "2025-10-09" {
		t.Fatalf("expected next trading day 2025-10-09, got %s", status.NextTradingDay)
	}
	if status.DisplayDate != "2025-09-30" {
		t.Fatalf("expected display date 2025-09-30, got %s", status.DisplayDate)
	}
}

func TestResolvePricingDate(t *testing.T) {
	sameDay := ResolvePricingDate(time.Date(2026, time.March, 31, 14, 59, 0, 0, TradingLocation()))
	if sameDay.PricingDate != "2026-03-31" || sameDay.Rule != PricingDateSameDayClose {
		t.Fatalf("expected same-day pricing, got %+v", sameDay)
	}

	afterCutoff := ResolvePricingDate(time.Date(2026, time.March, 31, 15, 0, 0, 0, TradingLocation()))
	if afterCutoff.PricingDate != "2026-04-01" || afterCutoff.Rule != PricingDateNextTradingDay {
		t.Fatalf("expected next trading day after cutoff, got %+v", afterCutoff)
	}

	holiday := ResolvePricingDate(time.Date(2025, time.April, 4, 14, 59, 0, 0, TradingLocation()))
	if holiday.PricingDate != "2025-04-07" || holiday.Rule != PricingDateNextTradingDay {
		t.Fatalf("expected next trading day for holiday trade, got %+v", holiday)
	}
}

func TestParseTradeAt(t *testing.T) {
	parsed, err := ParseTradeAt("2026-03-31T14:59:00+08:00")
	if err != nil {
		t.Fatalf("expected RFC3339 timestamp to parse, got %v", err)
	}
	if parsed.Format(time.RFC3339) != "2026-03-31T14:59:00+08:00" {
		t.Fatalf("unexpected parsed timestamp: %s", parsed.Format(time.RFC3339))
	}

	if _, err := ParseTradeAt(""); !errors.Is(err, ErrInvalidTradeTime) {
		t.Fatalf("expected invalid trade time for empty input, got %v", err)
	}
}

func Test2027ExchangeClosuresAndPricingBoundaries(t *testing.T) {
	for _, tc := range []struct{ last, open string }{
		{"2026-12-31", "2027-01-04"}, {"2027-02-04", "2027-02-15"}, {"2027-04-02", "2027-04-06"},
		{"2027-04-30", "2027-05-06"}, {"2027-06-08", "2027-06-10"}, {"2027-09-14", "2027-09-16"}, {"2027-09-30", "2027-10-08"},
	} {
		last, _ := time.ParseInLocation(time.DateOnly, tc.last, TradingLocation())
		open, _ := time.ParseInLocation(time.DateOnly, tc.open, TradingLocation())
		if !IsTradingDay(last) || !IsTradingDay(open) || GetNextTradingDay(last).Format(time.DateOnly) != tc.open || GetPreviousTradingDay(open).Format(time.DateOnly) != tc.last {
			t.Errorf("wrong exchange boundary: %v", tc)
		}
		if got := ResolvePricingDate(last.Add(15 * time.Hour).UTC()).PricingDate; got != tc.open {
			t.Errorf("after-close pricing %s: got %s, want %s", tc.last, got, tc.open)
		}
		for day := last.AddDate(0, 0, 1); day.Before(open); day = day.AddDate(0, 0, 1) {
			if IsTradingDay(day) || GetMarketStatus(day.Add(10*time.Hour)).IsTrading {
				t.Errorf("expected closed %v", day)
			}
		}
	}
}
