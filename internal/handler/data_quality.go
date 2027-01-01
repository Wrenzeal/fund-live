package handler

import (
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
)

type qualityReader interface {
	Page(filter, query string, page int) (service.QualityPage, bool)
}

// DataQuality must be registered under the authenticated admin group.
func DataQuality(reader qualityReader, activity *Activity) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		filter := c.DefaultQuery("filter", "all")
		query := strings.TrimSpace(c.Query("q"))
		page, err := strconv.Atoi(c.DefaultQuery("page", "1"))
		validFilter := filter == "all" || filter == "late" || filter == "current" || filter == "unrecorded" || filter == "suspect"
		if err != nil || page < 1 || page > 1000000 || !validFilter || !utf8.ValidString(query) || utf8.RuneCountInString(query) > 100 {
			c.JSON(http.StatusBadRequest, APIResponse{Error: &APIError{Code: "INVALID_QUALITY_QUERY", Message: "Invalid data quality filter, query or page"}})
			return
		}
		data, ok := reader.Page(filter, query, page)
		if !ok {
			c.JSON(http.StatusServiceUnavailable, APIResponse{Error: &APIError{Code: "QUALITY_UNAVAILABLE", Message: "No completed data quality scan is available"}})
			return
		}
		c.JSON(http.StatusOK, APIResponse{Success: true, Data: struct {
			service.QualityPage
			Activity []activityDay `json:"activity"`
		}{data, activity.days()}})
	}
}
