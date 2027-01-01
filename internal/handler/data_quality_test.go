package handler

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/middleware"
	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
)

type qualityStub struct {
	calls     int
	available bool
}

func (s *qualityStub) Page(filter, q string, page int) (service.QualityPage, bool) {
	s.calls++
	return service.QualityPage{Page: page, Items: []service.QualityFund{{Name: q, Status: filter}}}, s.available
}

func TestDataQualityAccessAndQueryValidation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	source := &qualityStub{}
	r := gin.New()
	var viewer *domain.User
	r.Use(func(c *gin.Context) {
		if viewer != nil {
			c.Set("current_user", viewer)
		}
	})
	r.GET("/quality", middleware.RequireAdmin(), DataQuality(source, NewActivity()))
	check := func(query string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/quality"+query, nil))
		if w.Code != status {
			t.Fatalf("%s => %d: %s", query, w.Code, w.Body.String())
		}
		if status == 200 && !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
			t.Error("admin content may be cached")
		}
		return w.Body.String()
	}
	check("", 401)
	viewer = &domain.User{ID: "member"}
	check("", 403)
	viewer = &domain.User{ID: "admin", IsAdmin: true}
	for _, q := range []string{"?page=0", "?page=-1", "?page=2.1", "?page=9999999999999999", "?filter=oops", "?q=" + strings.Repeat("a", 101)} {
		check(q, 400)
	}
	if source.calls != 0 {
		t.Fatal("fetched snapshot for unauthorized or invalid input")
	}
	check("", 503)
	source.available = true
	body := check("?page=2&q=005827&filter=late", 200)
	for _, part := range []string{`"success":true`, `"activity":[{`, `"page":2`, `"name":"005827"`, `"status":"late"`} {
		if !strings.Contains(body, part) {
			t.Fatal(body)
		}
	}
}
