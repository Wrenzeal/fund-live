//go:build !windows

package main

// As with the collector, the operator must provision a trusted local mount.
func localVolume(string) bool { return true }
