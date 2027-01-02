package main

import (
	"strings"

	"golang.org/x/sys/windows"
)

// Inspect the local DOS device mapping without opening a mapped network drive.
func localVolume(volume string) bool {
	if len(volume) != 2 || volume[1] != ':' {
		return false
	}
	name, err := windows.UTF16PtrFromString(volume)
	if err != nil {
		return false
	}
	var buf [1024]uint16
	n, err := windows.QueryDosDevice(name, &buf[0], uint32(len(buf)))
	return err == nil && strings.HasPrefix(windows.UTF16ToString(buf[:n]), `\Device\HarddiskVolume`)
}
