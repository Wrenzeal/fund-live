package handler

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/RomaticDOG/fund/internal/repository"
	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
)

func TestEstimateAccuracyEndpoint(t *testing.T) {
	t.Setenv("ESTIMATE_ACCURACY_DIR", "")
	t.Setenv("ESTIMATE_ACCURACY_FUNDS", "")
	h := NewEstimateAccuracyHandler(service.NewEstimateAccuracyService(repository.NewMemoryFundRepository()))
	router := gin.New()
	router.GET("/api/v1/fund/:id/accuracy", h.GetAccuracy)
	for id, want := range map[string]int{"12345": 400, "12345a": 400, "999999": 404, "005827": 200} {
		rr := httptest.NewRecorder()
		router.ServeHTTP(rr, httptest.NewRequest("GET", "/api/v1/fund/"+id+"/accuracy", nil))
		if rr.Code != want {
			t.Fatalf("%s: %d %s", id, rr.Code, rr.Body.String())
		}
		var body struct {
			Success bool
			Data    map[string]any
		}
		if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil || body.Success != (want == 200) {
			t.Fatal(rr.Body.String())
		}
		if want == 200 && (body.Data["status"] != "disabled" || body.Data["sample_count"] != float64(0) || body.Data["mean_absolute_error_pp"] != nil || body.Data["insufficient"] != true) {
			t.Fatal(rr.Body.String())
		}
	}
}
