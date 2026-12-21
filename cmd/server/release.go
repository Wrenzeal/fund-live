package main

import "time"

// Set by scripts/build-backend-release.sh via -ldflags. Local builds leave these empty.
var (
	buildCommit string
	builtAt     string
	releaseID   string
)

func healthResponse(storageMode, emailCodeLogin string) map[string]any {
	return map[string]any{
		"status":           "ok",
		"timestamp":        time.Now().Unix(),
		"service":          "FundLive API",
		"version":          "2026.11.03-holding-opening",
		"storage_mode":     storageMode,
		"email_code_login": emailCodeLogin,
		"commit":           buildCommit,
		"built_at":         builtAt,
		"release_id":       releaseID,
	}
}
