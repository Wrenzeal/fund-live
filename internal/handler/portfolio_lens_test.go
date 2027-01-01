package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/middleware"
	"github.com/RomaticDOG/fund/internal/repository"
	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

type lensStub struct {
	account, period string
	err             error
}

func (s *lensStub) Read(_ context.Context, id, period string, _ time.Time) (service.PortfolioLensResult, error) {
	s.account = id
	s.period = period
	return service.PortfolioLensResult{Status: "empty"}, s.err
}

func TestPortfolioLensAccess(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	s := &lensStub{}
	var viewer *domain.User
	r.Use(func(c *gin.Context) {
		if viewer != nil {
			c.Set("current_user", viewer)
		}
	})
	r.GET("/lens", PortfolioLens(s))
	r.GET("/disabled", PortfolioLens(nil))
	check := func(path string, status int) {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != status || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") || strings.Contains(w.Body.String(), "sensitive") {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	check("/lens", 401)
	viewer = &domain.User{ID: "owner"}
	check("/disabled", 503)
	check("/lens?user_id=other", 400)
	check("/lens?period=1&period=2", 400)
	if s.account != "" {
		t.Fatal("unexpected read")
	}
	check("/lens?period=2026-09-30", 200)
	if s.account != "owner" || s.period != "2026-09-30" {
		t.Fatal(s)
	}
	s.err = service.ErrLensPeriod
	check("/lens?period=bad", 400)
	s.err = errors.New("sensitive db error")
	check("/lens", 503)
}

// Read the memory repositories through the authenticated
// router with a fixed clock. Never use the working database or a live session.
type fixedLens struct{ lens *service.PortfolioLens }

func (f fixedLens) Read(ctx context.Context, userID, period string, _ time.Time) (service.PortfolioLensResult, error) {
	return f.lens.Read(ctx, userID, period, time.Date(2027, 1, 5, 10, 0, 0, 0, time.UTC))
}

func TestPortfolioLensReadOnlyIntegration(t *testing.T) {
	gin.SetMode(gin.TestMode)
	a, err := service.LoadDisclosureArchive(os.DirFS("../../docs/contracts/fund-disclosures"))
	if err != nil {
		t.Fatal(err)
	}
	users := repository.NewMemoryUserRepository()
	funds := repository.NewMemoryFundRepository()
	ctx := t.Context()
	holding := domain.UserFundHolding{ID: "lot1", UserID: "account1", FundID: "005827", Shares: decimal.NewFromInt(3000), EntryType: "opening", AsOfDate: "2026-11-02", Note: "not returned"}
	pending := domain.UserFundHolding{ID: "lot2", UserID: "account2", FundID: "005827", EntryType: "buy", AsOfDate: "2027-01-05", Amount: decimal.NewFromInt(500)}
	for _, row := range []domain.UserFundHolding{holding, pending} {
		if err := users.SaveFundHolding(ctx, &row); err != nil {
			t.Fatal(err)
		}
	}
	if err := funds.SaveFundHistory(ctx, &domain.FundHistory{FundID: "005827", Date: "2027-01-05", NetAssetVal: decimal.NewFromInt(2)}); err != nil {
		t.Fatal(err)
	}
	var viewer string
	r := gin.New()
	r.GET("/api/v1/user/holdings/lens", func(c *gin.Context) {
		if viewer != "" {
			c.Set("current_user", &domain.User{ID: viewer})
			c.Set("current_session", &domain.UserSession{ID: "test", UserID: viewer})
		}
	}, middleware.RequireAuth(nil, "session"), PortfolioLens(fixedLens{service.NewPortfolioLens(a, users, funds)}))
	for _, tc := range []struct {
		id     string
		code   int
		status string
	}{{"", 401, ""}, {"account1", 200, "ready"}, {"account2", 200, "unpriced"}, {"account3", 200, "empty"}} {
		viewer = tc.id
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/user/holdings/lens?period=2026-09-30", nil))
		var result struct {
			Data service.PortfolioLensResult `json:"data"`
		}
		if w.Code != tc.code || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Data.Status != tc.status || strings.Contains(w.Body.String(), "not returned") {
			t.Fatal(tc, w.Body.String())
		}
		if tc.status == "ready" && (result.Data.Covered == nil || result.Data.Covered.String() != "42.62") {
			t.Fatal(result)
		}
		if tc.status != "ready" && (result.Data.Covered != nil || len(result.Data.Stocks) > 0) {
			t.Fatal("leak")
		}
	}
	for _, original := range []domain.UserFundHolding{holding, pending} {
		got, err := users.GetFundHolding(ctx, original.UserID, original.ID)
		if err != nil || got == nil || !reflect.DeepEqual(*got, original) {
			t.Fatal("read modified lot", got, err)
		}
	}
}
