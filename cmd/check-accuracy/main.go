// Command check-accuracy inspects local valuation samples without starting FundLive.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/service"
)

const usage = `用法: check-accuracy [-as-of 2026-12-14T15:00:00+08:00]
只读检查 ESTIMATE_ACCURACY_DIR 本地目录和 ESTIMATE_ACCURACY_FUNDS 六位份额白名单（逗号分隔）。
-as-of: 带时区的 RFC3339 时点，默认当前时间。按北京时间最近已收盘交易日检查，窗口内另列当日进度。
标准输出为 JSON。退出码: 0 全部已采且有余量；1 缺失、非法或目录已满；2 关闭、配置/参数错误、日历未知或检查失败。`

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, out, stderr io.Writer) int {
	fs := flag.NewFlagSet("check-accuracy", flag.ContinueOnError)
	// flag errors can echo arbitrary arguments, including private paths.
	fs.SetOutput(io.Discard)
	at := time.Now()
	fs.Func("as-of", "RFC3339", func(value string) error {
		var err error
		at, err = time.Parse(time.RFC3339, value)
		return err
	})
	err := fs.Parse(args)
	if errors.Is(err, flag.ErrHelp) {
		fmt.Fprintln(out, usage)
		return 0
	}
	if err != nil || fs.NArg() != 0 {
		fmt.Fprintln(stderr, usage)
		return 2
	}

	dir := strings.TrimSpace(os.Getenv("ESTIMATE_ACCURACY_DIR"))
	funds := strings.TrimSpace(os.Getenv("ESTIMATE_ACCURACY_FUNDS"))
	if dir != "" && funds != "" && !localDirectory(dir) {
		fmt.Fprintln(out, `{"status":"invalid_directory","funds":[]}`)
		return 2
	}
	report := service.NewEstimateAccuracyService(nil).CaptureHealth(context.Background(), at)
	if report.Status == "disabled" && (dir != "" || funds != "") {
		report.Status = "invalid_config"
	}
	if err := json.NewEncoder(out).Encode(report); err != nil {
		fmt.Fprintln(stderr, "无法输出检查结果")
		return 2
	}
	switch report.Status {
	case "ok":
		return 0
	case "unhealthy":
		return 1
	default:
		return 2
	}
}

// Reject UNC/device paths and URLs before any filesystem lookup. Inspect the
// configured path from the root down so a link cannot redirect the next lookup.
func localDirectory(dir string) bool {
	normal := strings.ReplaceAll(dir, `\`, "/")
	if strings.HasPrefix(normal, "//") || strings.Contains(normal, "://") {
		return false
	}
	path, err := filepath.Abs(dir)
	if err != nil || !localVolume(filepath.VolumeName(path)) {
		return false
	}
	var parents []string
	for p := path; p != filepath.Dir(p); p = filepath.Dir(p) {
		parents = append(parents, p)
	}
	for i := len(parents) - 1; i >= 0; i-- {
		info, err := os.Lstat(parents[i])
		if errors.Is(err, os.ErrNotExist) {
			return true // Missing directories are empty, never created by the check.
		}
		if err != nil || !info.IsDir() {
			return false
		}
	}
	return true
}
