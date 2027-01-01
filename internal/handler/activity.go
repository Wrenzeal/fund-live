package handler

import (
	"net/http"
	"sync"
	"time"

	"github.com/RomaticDOG/fund/internal/trading"
	"github.com/gin-gonic/gin"
)

// Activity is a per-process count of HTTP outcomes, never identities or payloads.
// Keep at most seven Beijing dates with observations (including today).
type Activity struct {
	mu   sync.Mutex
	now  func() time.Time
	rows []activityDay
}

type activityDay struct {
	Since     time.Time `json:"since"`
	Searches  uint64    `json:"searches"`
	Empty     uint64    `json:"empty"`
	Failed    uint64    `json:"failed"`
	Watchlist uint64    `json:"watchlist"`
	Holdings  uint64    `json:"holdings"`
}

func NewActivity() *Activity { return newActivity(time.Now) }
func newActivity(clock func() time.Time) *Activity {
	return &Activity{now: clock, rows: []activityDay{{Since: clock().In(trading.TradingLocation())}}}
}

func (a *Activity) todayLocked() *activityDay {
	now := a.now().In(trading.TradingLocation())
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	if a.rows[0].Since.Before(midnight) {
		cutoff := midnight.AddDate(0, 0, -6)
		for len(a.rows) > 0 && a.rows[len(a.rows)-1].Since.Before(cutoff) {
			a.rows = a.rows[:len(a.rows)-1]
		}
		a.rows = append([]activityDay{{Since: midnight}}, a.rows...)
	}
	return &a.rows[0]
}

func (a *Activity) days() []activityDay {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.todayLocked()
	return append([]activityDay(nil), a.rows...)
}

const emptySearchKey = "fundlive.emptySearch"

func (a *Activity) Search(c *gin.Context) {
	c.Next()
	a.mu.Lock()
	defer a.mu.Unlock()
	day := a.todayLocked()
	switch status := c.Writer.Status(); {
	case status == http.StatusOK:
		day.Searches++
		if c.GetBool(emptySearchKey) {
			day.Empty++
		}
	case status >= 500:
		day.Failed++
	}
}

func (a *Activity) Watchlist(c *gin.Context) {
	c.Next()
	if c.Writer.Status() == http.StatusCreated {
		a.mu.Lock()
		defer a.mu.Unlock()
		a.todayLocked().Watchlist++
	}
}

func (a *Activity) Holdings(c *gin.Context) {
	c.Next()
	if c.Writer.Status() == http.StatusCreated {
		a.mu.Lock()
		defer a.mu.Unlock()
		a.todayLocked().Holdings++
	}
}
