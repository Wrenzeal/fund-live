package handler

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/repository"
	"github.com/gin-gonic/gin"
)

type unavailableSearch struct{ domain.FundRepository }

func (unavailableSearch) SearchFunds(context.Context, string, int) ([]*domain.Fund, error) {
	return nil, errors.New("no data")
}

func TestActivityCountsOutcomesNotPeople(t *testing.T) {
	gin.SetMode(gin.TestMode)
	now := time.Date(2026, 12, 15, 15, 59, 0, 0, time.UTC)
	a := newActivity(func() time.Time { return now })
	r := gin.New()
	h := &FundHandler{fundRepo: repository.NewMemoryFundRepository()}
	r.GET("/search", a.Search, h.Search)
	r.POST("/watchlist", a.Watchlist, func(c *gin.Context) { c.Status(201) })
	r.POST("/holdings", a.Holdings, func(c *gin.Context) {
		if c.Query("ok") == "1" {
			c.Status(201)
		} else {
			c.Status(400)
		}
	})
	request := func(method, path string) { r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(method, path, nil)) }
	for _, q := range []string{"", "混合", "noSuchFund", "混合&category=absent"} {
		request("GET", "/search?q="+q)
	}
	h.fundRepo = unavailableSearch{}
	request("GET", "/search?q=abc")
	request("POST", "/watchlist")
	request("POST", "/holdings")
	request("POST", "/holdings?ok=1")
	rows := a.days()
	if len(rows) != 1 || rows[0].Searches != 3 || rows[0].Empty != 2 || rows[0].Failed != 1 || rows[0].Watchlist != 1 || rows[0].Holdings != 1 || !rows[0].Since.Equal(now) {
		t.Fatal(rows)
	}
	now = now.Add(time.Minute)
	request("POST", "/watchlist")
	next := a.days()
	if len(next) != 2 || next[0].Searches != 0 || next[0].Watchlist != 1 || rows[0].Watchlist != 1 {
		t.Fatal(next)
	}
	now = now.AddDate(0, 0, 7)
	if got := a.days(); len(got) != 1 || got[0].Watchlist != 0 {
		t.Fatal(got)
	}
}
