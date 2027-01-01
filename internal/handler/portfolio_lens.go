package handler

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"time"

	"github.com/RomaticDOG/fund/internal/middleware"
	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
)

type lensReader interface {
	Read(context.Context, string, string, time.Time) (service.PortfolioLensResult, error)
}

// PortfolioLens derives the viewer exclusively from RequireAuth. The only
// selectable date is the disclosure period, not a historical account snapshot.
func PortfolioLens(reader lensReader) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		fail := func(status int, code string) {
			c.JSON(status, APIResponse{Error: &APIError{Code: code, Message: http.StatusText(status)}})
		}
		viewer, ok := middleware.CurrentUser(c)
		if !ok || viewer == nil || viewer.ID == "" {
			fail(401, "UNAUTHORIZED")
			return
		}
		if reader == nil {
			fail(503, "LENS_DISABLED")
			return
		}
		q, err := url.ParseQuery(c.Request.URL.RawQuery)
		if err != nil || (len(q) > 0 && (len(q) != 1 || len(q["period"]) != 1 || len(q.Get("period")) != 10)) {
			fail(400, "INVALID_LENS_PERIOD")
			return
		}
		result, err := reader.Read(c.Request.Context(), viewer.ID, q.Get("period"), time.Now())
		if errors.Is(err, service.ErrLensPeriod) {
			fail(400, "INVALID_LENS_PERIOD")
			return
		}
		if err != nil {
			fail(503, "LENS_UNAVAILABLE")
			return
		}
		c.JSON(200, APIResponse{Success: true, Data: result})
	}
}
