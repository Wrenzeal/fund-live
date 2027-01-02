package main

import (
	"testing"
	"time"
)

func TestHealthResponseIncludesReleaseIdentity(t *testing.T) {
	oldCommit, oldTime, oldID := buildCommit, builtAt, releaseID
	t.Cleanup(func() { buildCommit, builtAt, releaseID = oldCommit, oldTime, oldID })
	buildCommit = "0123456789abcdef0123456789abcdef01234567"
	builtAt = "2026-11-03T10:20:30Z"
	releaseID = "9007199254740993"

	before := time.Now().Unix()
	got := healthResponse("postgres", "degraded", nil)
	if got["quality_scan"] != "disabled" {
		t.Fatal(got)
	}
	if ts, ok := got["timestamp"].(int64); !ok || ts < before || ts > time.Now().Unix() {
		t.Errorf("timestamp = %v, want current Unix seconds", got["timestamp"])
	}
	for key, want := range map[string]string{
		"status":           "ok",
		"service":          "FundLive API",
		"version":          "3.1.0-rc.1",
		"storage_mode":     "postgres",
		"email_code_login": "degraded",
		"commit":           buildCommit,
		"built_at":         builtAt,
		"release_id":       releaseID,
	} {
		if got[key] != want {
			t.Errorf("%s = %#v, want %q", key, got[key], want)
		}
	}
}
