package crawler

import (
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestParseFundListRejectsWholeInvalidSource(t *testing.T) {
	const good = `["000001","A","基金A","混合型"]`
	for name, bad := range map[string]string{
		"empty":        `var r = [];`,
		"truncated":    `var r = [` + good,
		"short row":    `var r = [` + good + `,["000002"]];`,
		"null row":     `var r = [` + good + `,null];`,
		"short code":   `var r = [["12345","A","基金A",""]];`,
		"non-digit":    `var r = [["12345X","A","基金A",""]];`,
		"spaces":       `var r = [[" 000001","A","基金A",""]];`,
		"zero code":    `var r = [["000000","A","基金A",""]];`,
		"blank name":   `var r = [["000001","A"," \t　",""]];`,
		"duplicate":    `var r = [` + good + `,["000001","B","基金B",""]];`,
		"junk":         `var r = [` + good + `];oops`,
		"bad encoding": "var r = [[\"000001\",\"A\",\"\xff\",\"\"]];",
	} {
		t.Run(name, func(t *testing.T) {
			if funds, err := new(FundListCrawler).parseFundList(bad); err == nil || len(funds) != 0 {
				t.Fatalf("got %v, %v; want no rows and an error", funds, err)
			}
		})
	}
}

type listTransport func(*http.Request) (*http.Response, error)

func (f listTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestFetchAllFundsHTTPS(t *testing.T) {
	c := NewFundListCrawler()
	c.client.SetTransport(listTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != "https://fund.eastmoney.com/js/fundcode_search.js" || r.Referer() != "https://fund.eastmoney.com/" {
			t.Fatalf("unexpected URL %s or referer %s", r.URL, r.Referer())
		}
		// The upstream includes a BOM, empty types, and distinct codes sharing a name.
		const body = "\ufeffvar r = " + `[["000001","A"," 基金A ","","A"],
            ["000002","B","基金A","混合型","B"]];`
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	}))
	funds, err := c.FetchAllFunds(t.Context())
	if err != nil || len(funds) != 2 || funds[0].Code != "000001" || funds[0].Name != "基金A" || funds[0].FullName != funds[0].Name {
		t.Fatalf("FetchAllFunds() = %v, %v", funds, err)
	}
}
