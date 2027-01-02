package handler

import (
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/middleware"
	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
)

func ReturnCalendar(reader *service.ReturnCalendarService) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		fail := func(status int, code string) {
			c.JSON(status, APIResponse{Error: &APIError{Code: code, Message: http.StatusText(status)}})
		}
		user, ok := middleware.CurrentUser(c)
		if !ok || user == nil || strings.TrimSpace(user.ID) == "" {
			fail(401, "UNAUTHORIZED")
			return
		}
		q, err := url.ParseQuery(c.Request.URL.RawQuery)
		if err != nil || len(q) != 1 || len(q["month"]) != 1 {
			fail(400, "INVALID_CALENDAR_MONTH")
			return
		}
		result, err := reader.Read(c.Request.Context(), user.ID, q.Get("month"), time.Now())
		if errors.Is(err, service.ErrCalendarMonth) {
			fail(400, "INVALID_CALENDAR_MONTH")
			return
		}
		if err != nil {
			fail(503, "CALENDAR_UNAVAILABLE")
			return
		}
		c.JSON(200, APIResponse{Success: true, Data: result})
	}
}
