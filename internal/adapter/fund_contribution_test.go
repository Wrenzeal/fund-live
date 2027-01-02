package adapter

import (
	"strings"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
)

func TestContributionRequiresProviderTimeAndActualPrice(t *testing.T) {
	for _, provider := range []string{"sina", "tencent"} {
		for _, tc := range []struct {
			name, price, stamp string
			valid              bool
		}{
			{"trade", "10", "20261103102430", true},
			{"flat", "9", "20261103102430", true},
			{"fallback", "0", "20261103102430", false},
			{"no time", "10", "", false},
			{"bad time", "10", "20261303102430", false},
		} {
			t.Run(provider+"/"+tc.name, func(t *testing.T) {
				fields := make([]string, 32)
				fields[3] = tc.price
				if provider == "sina" {
					fields[0], fields[1], fields[2] = "A", "8", "9"
					if tc.stamp != "" {
						s := tc.stamp
						fields[30], fields[31] = s[:4]+"-"+s[4:6]+"-"+s[6:8], s[8:10]+":"+s[10:12]+":"+s[12:]
					}
					quotes, err := (&SinaFinanceProvider{}).parseResponse(`var hq_str_sh600001="`+strings.Join(fields, ",")+`";`, nil)
					if err != nil {
						t.Fatal(err)
					}
					checkObservation(t, quotes["600001"], tc.valid)
				} else {
					fields[1], fields[2], fields[4], fields[5], fields[30] = "A", "600001", "9", "8", tc.stamp
					quote, err := (&TencentQuoteProvider{}).parseQuote("sh600001", fields)
					if err != nil {
						t.Fatal(err)
					}
					checkObservation(t, quote, tc.valid)
				}
			})
		}
	}
}

func checkObservation(t *testing.T, quote domain.StockQuote, valid bool) {
	t.Helper()
	if !quote.CurrentPrice.IsPositive() {
		t.Fatal("legacy estimate should retain fallback price")
	}
	obs := quote.Observation
	if (obs != nil) != valid || valid && (obs.Exchange != domain.ExchangeSH || obs.QuotedAt.Format(time.RFC3339) != "2026-11-03T10:24:30+08:00") {
		t.Fatalf("observation = %+v, valid = %t", obs, valid)
	}
}
