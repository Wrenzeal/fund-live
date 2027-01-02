package handler

import (
	"log"
	"net/http"

	"github.com/RomaticDOG/fund/internal/service"
	"github.com/gin-gonic/gin"
)

type EstimateAccuracyHandler struct {
	accuracy *service.EstimateAccuracyService
}

func NewEstimateAccuracyHandler(accuracy *service.EstimateAccuracyService) *EstimateAccuracyHandler {
	return &EstimateAccuracyHandler{accuracy: accuracy}
}

// GetAccuracy only reads observations; a public request can never trigger a capture.
func (h *EstimateAccuracyHandler) GetAccuracy(c *gin.Context) {
	id := c.Param("id")
	if !validFundID(id) {
		c.JSON(http.StatusBadRequest, APIResponse{Error: &APIError{Code: "INVALID_FUND_ID", Message: "请输入六位基金代码。"}})
		return
	}
	c.Header("Cache-Control", "no-store")
	report, err := h.accuracy.Report(c.Request.Context(), id)
	if err != nil {
		log.Printf("estimate accuracy unavailable for %s: %v", id, err)
		c.JSON(http.StatusServiceUnavailable, APIResponse{Error: &APIError{Code: "ACCURACY_UNAVAILABLE", Message: "估值留样暂时无法读取，请稍后重试。"}})
		return
	}
	if report == nil {
		c.JSON(http.StatusNotFound, APIResponse{Error: &APIError{Code: "FUND_NOT_FOUND", Message: "未找到该基金。"}})
		return
	}
	c.JSON(http.StatusOK, APIResponse{Success: true, Data: report})
}
