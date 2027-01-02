package handler

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/middleware"
	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
)

func comparisonError(c *gin.Context, status int, code string) {
	c.JSON(status, APIResponse{Error: &APIError{Code: code, Message: http.StatusText(status)}})
}

func DisclosureMatrix(archive *service.DisclosureArchive) gin.HandlerFunc {
	return disclosureMatrix(archive, time.Now)
}

// Keep the selection out of access logs. Neither evidence nor the observation
// clock can be supplied by the browser.
func disclosureMatrix(archive *service.DisclosureArchive, clock func() time.Time) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		at := clock()
		if archive == nil {
			comparisonError(c, 503, "DISCLOSURES_DISABLED")
			return
		}
		periods := archive.ReportPeriods(at)
		if len(periods) == 0 {
			comparisonError(c, 503, "NO_REPORTS")
			return
		}
		var input struct {
			Codes  []string `json:"codes"`
			Period string   `json:"period"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 1024))
		dec.DisallowUnknownFields()
		if c.Request.URL.RawQuery != "" || c.ContentType() != "application/json" || dec.Decode(&input) != nil || dec.Decode(new(any)) != io.EOF {
			comparisonError(c, 400, "INVALID_SELECTION")
			return
		}
		if input.Period == "" {
			input.Period = periods[0]
		}
		if !slices.Contains(periods, input.Period) {
			comparisonError(c, 400, "INVALID_PERIOD")
			return
		}
		m, err := archive.Matrix(input.Codes, input.Period, at)
		if err != nil {
			comparisonError(c, 400, "INVALID_SELECTION")
			return
		}
		c.JSON(200, APIResponse{Success: true, Data: struct {
			service.DisclosureMatrix
			Periods []string `json:"periods"`
		}{m, periods}})
	}
}

type comparisonHoldings interface {
	ListFundHoldings(context.Context, string) ([]domain.UserFundHolding, error)
}

// Read lots directly: opening a comparison must never confirm transactions.
func HoldingCodes(repo comparisonHoldings) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		viewer, ok := middleware.CurrentUser(c)
		if !ok || viewer == nil || viewer.ID == "" {
			comparisonError(c, 401, "UNAUTHORIZED")
			return
		}
		if c.Request.URL.RawQuery != "" {
			comparisonError(c, 400, "INVALID_SELECTION")
			return
		}
		lots, err := repo.ListFundHoldings(c.Request.Context(), viewer.ID)
		if err != nil {
			comparisonError(c, 503, "HOLDINGS_UNAVAILABLE")
			return
		}
		ids := make([]string, 0, len(lots))
		for _, lot := range lots {
			if lot.UserID != viewer.ID {
				comparisonError(c, 503, "HOLDINGS_UNAVAILABLE")
				return
			}
			ids = append(ids, lot.FundID)
		}
		slices.Sort(ids)
		c.JSON(200, APIResponse{Success: true, Data: slices.Compact(ids)})
	}
}
