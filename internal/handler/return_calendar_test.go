package handler

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/repository"
	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
)

func TestReturnCalendarPrivateRead(t *testing.T) {
	repo := repository.NewMemoryUserRepository()
	_ = repo.SaveFundHolding(t.Context(), &domain.UserFundHolding{ID: "test", UserID: "someone", FundID: "secret"})
	r := gin.New()
	viewer := ""
	r.Use(func(c *gin.Context) {
		if viewer != "" {
			c.Set("current_user", &domain.User{ID: viewer})
		}
	})
	r.GET("/calendar", ReturnCalendar(service.NewReturnCalendar(repo, repository.NewMemoryFundRepository())))
	check := func(query string, code int) {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/calendar"+query, nil))
		if w.Code != code || w.Header().Get("Cache-Control") != "private, no-store" || strings.Contains(w.Body.String(), "secret") || code == 200 && !strings.Contains(w.Body.String(), `"status":"empty"`) {
			t.Fatalf("%s %d: %s", query, w.Code, w.Body.String())
		}
	}
	check("?month=2026-11", 401)
	viewer = "owner"
	check("?month=2026-11", 200)
	for _, q := range []string{"", "?month=2026-1", "?month=2026-13", "?month=2026-11&user_id=someone", "?month=2026-11&month=2026-10", "?month=2026-11&wrong=%zz"} {
		check(q, 400)
	}
}
