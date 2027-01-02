package handler

import (
	"context"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
)

func TestDisclosureMatrixEndpoint(t *testing.T) {
	a, err := service.LoadDisclosureArchive(os.DirFS("../../docs/contracts/fund-disclosures"))
	if err != nil {
		t.Fatal(err)
	}
	at := time.Date(2027, 1, 5, 0, 0, 0, 0, time.UTC)
	r := gin.New()
	r.POST("/matrix", disclosureMatrix(a, func() time.Time { return at }))
	r.POST("/off", DisclosureMatrix(nil))
	check := func(path, body string, want int) string {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest("POST", path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		r.ServeHTTP(w, req)
		if w.Code != want || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
			t.Fatal(w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	body := `{"codes":["005827","009342"]}`
	got := check("/matrix", body, 200)
	for _, v := range []string{`"overlap_percent":"36.56"`, `"change_pp":"2.29"`, `"periods":["2026-09-30","2026-06-30"]`, `"sector_overlap_percent"`} {
		if !strings.Contains(got, v) {
			t.Fatal(v)
		}
	}
	for _, bad := range []string{body + `{}`, `{"codes":["005827","009342"],"as_of":"2029-01-01"}`, `{"codes":["005827","005827"]}`, `{"codes":["005827","009342"],"period":"2024-03-31"}`, body + strings.Repeat(" ", 2000)} {
		check("/matrix", bad, 400)
	}
	check("/matrix?user_id=x", body, 400)
	check("/off", body, 503)
	at = at.AddDate(-1, 0, 0)
	check("/matrix", body, 503)
}

type codeLots []domain.UserFundHolding

func (l codeLots) ListFundHoldings(_ context.Context, id string) ([]domain.UserFundHolding, error) {
	if id != "me" {
		panic("wrong account")
	}
	return l, nil
}
func TestDisclosureMatrixHoldingCodes(t *testing.T) {
	r := gin.New()
	l := codeLots{{UserID: "me", FundID: "003095", Note: "secret"}, {UserID: "me", FundID: "003095"}}
	r.GET("/guest", HoldingCodes(l))
	r.Use(func(c *gin.Context) { c.Set("current_user", &domain.User{ID: "me"}) })
	r.GET("/codes", HoldingCodes(l))
	r.GET("/other", HoldingCodes(codeLots{{UserID: "other", FundID: "005827"}}))
	for path, want := range map[string]int{"/guest": 401, "/codes": 200, "/other": 503, "/codes?user_id=x": 400} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") || strings.Contains(w.Body.String(), "secret") || want == 200 && !strings.Contains(w.Body.String(), `"data":["003095"]`) {
			t.Fatal(w.Code, w.Body.String())
		}
	}
}
