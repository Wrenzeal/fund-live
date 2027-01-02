package main

import (
	"time"

	"github.com/RomaticDOG/fund/internal/service"
)

// Set by scripts/build-backend-release.sh via -ldflags. Local builds leave these empty.
var (
	buildCommit string
	builtAt     string
	releaseID   string
)

func healthResponse(storageMode, emailCodeLogin string, quality *service.QualityMonitor) map[string]any {
	return map[string]any{
		"status":           "ok",
		"timestamp":        time.Now().Unix(),
		"service":          "FundLive API",
		"version":          "3.1.0-rc.1",
		"quality_scan":     quality.ScanStatus(time.Now()),
		"storage_mode":     storageMode,
		"email_code_login": emailCodeLogin,
		"commit":           buildCommit,
		"built_at":         builtAt,
		"release_id":       releaseID,
	}
}
