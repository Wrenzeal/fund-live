package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/trading"
	"github.com/shopspring/decimal"
)

type accuracyRepo struct {
	domain.FundRepository // Any chart/history read or write panics: neither is proof of a live observation.
	fund                  domain.Fund
	holdings              []domain.StockHolding
}

func (r *accuracyRepo) GetFundByID(context.Context, string) (*domain.Fund, error) {
	return &r.fund, nil
}

func (r *accuracyRepo) GetFundHoldings(context.Context, string) ([]domain.StockHolding, error) {
	return r.holdings, nil
}

func accuracyAt(day string, h, m, s int) time.Time {
	d, err := time.ParseInLocation(time.DateOnly, day, trading.TradingLocation())
	if err != nil {
		panic(err)
	}
	return d.Add(time.Duration(h*3600+m*60+s) * time.Second)
}

func accuracyPoint(day, ret string) string {
	return fmt.Sprintf(`{"x":%d,"y":1.1,"equityReturn":%s,"unitMoney":""}`, accuracyAt(day, 0, 0, 0).UnixMilli(), ret)
}

func accuracyJS(points ...string) []byte {
	return []byte(`var fS_code = "000001";var Data_netWorthTrend = [` + strings.Join(points, ",") + `];`)
}

func accuracyQuote(stamp string) []byte {
	fields := make([]string, 36)
	fields[2], fields[3], fields[4], fields[30] = "600519", "102", "100", stamp
	return []byte(`v_sh600519="` + strings.Join(fields, "~") + `";`)
}

func accuracyFixture(t *testing.T) (*EstimateAccuracyService, *time.Time, *accuracyRepo) {
	t.Helper()
	t.Setenv("ESTIMATE_ACCURACY_DIR", t.TempDir())
	t.Setenv("ESTIMATE_ACCURACY_FUNDS", "000001")
	repo := &accuracyRepo{fund: domain.Fund{ID: "000001", Name: "测试股票", Type: "stock"}, holdings: []domain.StockHolding{{StockCode: "600519", Exchange: domain.ExchangeSH, HoldingRatio: decimal.NewFromInt(8), ReportingPeriod: "2026Q3"}}}
	now := accuracyAt("2026-12-14", 14, 56, 0)
	s := NewEstimateAccuracyService(repo)
	s.now = func() time.Time { return now.UTC() }
	s.fetch = func(_ context.Context, url string) ([]byte, error) {
		if strings.Contains(url, "qt.gtimg.cn") {
			return accuracyQuote("20261214145559"), nil
		}
		if now.Hour() >= 15 {
			return accuracyJS(accuracyPoint("2026-12-11", "0"), accuracyPoint("2026-12-14", "-0.5")), nil
		}
		return accuracyJS(accuracyPoint("2026-12-11", "0")), nil
	}
	return s, &now, repo
}

func TestEstimateAccuracyImmutableAcrossRestart(t *testing.T) {
	ctx := context.Background()
	s, now, repo := accuracyFixture(t)
	if err := s.capture(ctx, "000001"); err != nil {
		t.Fatal(err)
	}
	original := s.fetch
	s = NewEstimateAccuracyService(repo)
	s.now = func() time.Time { return *now }
	s.fetch = func(context.Context, string) ([]byte, error) {
		t.Fatal("must not refresh frozen sample")
		return nil, nil
	}
	if err := s.capture(ctx, "000001"); err != nil {
		t.Fatal(err)
	}
	r, err := s.Report(ctx, "000001")
	if err != nil || r.SampleCount != 0 || r.MeanAbsoluteError != nil {
		t.Fatalf("before close: %+v %v", r, err)
	}
	*now = accuracyAt("2026-12-14", 20, 0, 0)
	s.fetch = original
	r, err = s.Report(ctx, "000001")
	if err != nil || r.SampleCount != 1 || !r.MeanAbsoluteError.Equal(decimal.RequireFromString("2.5")) || !r.MaxAbsoluteError.Equal(*r.MeanAbsoluteError) || !r.DirectionRate.IsZero() || !r.Rows[0].Sample.Coverage.Equal(decimal.NewFromInt(8)) || r.Rows[0].Date != "2026-12-14" || !r.Insufficient {
		t.Fatalf("after close: %+v %v", r, err)
	}
}

func TestEstimateAccuracyRejectsUnprovableInputs(t *testing.T) {
	for _, variant := range []string{"early", "close", "weekend", "future", "stale", "missing-time", "mismatched-symbol", "missing-quote", "cross-close", "stale-nav", "already-published", "bad-share", "old-period", "future-period", "overseas", "feeder", "duplicate", "unsupported-year"} {
		t.Run(variant, func(t *testing.T) {
			s, now, repo := accuracyFixture(t)
			fetch := s.fetch
			switch variant {
			case "early":
				*now = accuracyAt("2026-12-14", 14, 54, 59)
			case "close":
				*now = accuracyAt("2026-12-14", 15, 0, 0)
			case "weekend":
				*now = accuracyAt("2026-12-13", 14, 56, 0)
			case "unsupported-year":
				*now = accuracyAt("2099-12-14", 14, 56, 0)
			case "old-period":
				repo.holdings[0].ReportingPeriod = "2025Q1"
			case "future-period":
				repo.holdings[0].ReportingPeriod = "2026Q4"
			case "overseas":
				repo.fund.Type = "qdii"
			case "feeder":
				repo.fund.Name = "测试联接"
			case "duplicate":
				repo.holdings = append(repo.holdings, repo.holdings[0])
			}
			s.fetch = func(ctx context.Context, url string) ([]byte, error) {
				b, err := fetch(ctx, url)
				if strings.Contains(url, "qt.gtimg.cn") {
					switch variant {
					case "future":
						return accuracyQuote("20261214145601"), nil
					case "stale":
						return accuracyQuote("20261214145100"), nil
					case "missing-time":
						return accuracyQuote(""), nil
					case "mismatched-symbol":
						return []byte(strings.Replace(string(b), "sh600519", "sz600519", 1)), nil
					case "missing-quote":
						return nil, nil
					case "cross-close":
						*now = accuracyAt("2026-12-14", 15, 0, 0)
					}
				} else {
					switch variant {
					case "stale-nav":
						return accuracyJS(accuracyPoint("2026-12-10", "0")), nil
					case "already-published":
						return accuracyJS(accuracyPoint("2026-12-14", "0")), nil
					case "bad-share":
						return []byte(strings.Replace(string(b), "000001", "000002", 1)), nil
					}
				}
				return b, err
			}
			_ = s.capture(context.Background(), "000001")
			files, _ := filepath.Glob(filepath.Join(os.Getenv("ESTIMATE_ACCURACY_DIR"), "000001", "*"))
			if len(files) != 0 {
				t.Fatalf("unexpected sample %v", files)
			}
		})
	}
}

func TestEstimateAccuracyNoInferredOfficialReturn(t *testing.T) {
	for _, v := range []string{"null", "duplicate", "changed-base", "offline", "missing-day", "distribution", "corrupt"} {
		t.Run(v, func(t *testing.T) {
			s, now, _ := accuracyFixture(t)
			ctx := context.Background()
			if err := s.capture(ctx, "000001"); err != nil {
				t.Fatal(err)
			}
			*now = accuracyAt("2026-12-14", 16, 0, 0)
			base := accuracyPoint("2026-12-11", "1")
			day := accuracyPoint("2026-12-14", "0")
			s.fetch = func(context.Context, string) ([]byte, error) {
				switch v {
				case "offline":
					return nil, errors.New("source down")
				case "null":
					return accuracyJS(base, accuracyPoint("2026-12-14", "null")), nil
				case "duplicate":
					return accuracyJS(base, day, day), nil
				case "changed-base":
					return accuracyJS(strings.Replace(base, "1.1", "1.2", 1), day), nil
				case "missing-day":
					return accuracyJS(base), nil
				case "distribution":
					return accuracyJS(base, strings.Replace(day, `"unitMoney":""`, `"unitMoney":"分红"`, 1)), nil
				}
				return accuracyJS(base, day), nil
			}
			if v == "corrupt" {
				if err := os.WriteFile(filepath.Join(os.Getenv("ESTIMATE_ACCURACY_DIR"), "000001", "2026-12-14.json"), []byte("{}"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			r, err := s.Report(ctx, "000001")
			if err != nil || r.SampleCount != 0 || r.MeanAbsoluteError != nil || r.MaxAbsoluteError != nil || r.DirectionRate != nil || len(r.Rows) == 0 || r.Rows[0].Reason == "" {
				t.Fatalf("%+v %v", r, err)
			}
		})
	}
}

func TestEstimateAccuracyLastThirtyPairsAcrossGaps(t *testing.T) {
	s, now, _ := accuracyFixture(t)
	ctx := context.Background()
	var points []string
	end := *now
	for i := 0; i < 35; i++ {
		d := now.Format(time.DateOnly)
		prev := trading.GetPreviousTradingDay(*now).Format(time.DateOnly)
		if i != 1 && i != 8 {
			s.fetch = func(_ context.Context, url string) ([]byte, error) {
				if strings.Contains(url, "qt.gtimg.cn") {
					return accuracyQuote(now.Format("20060102150405")), nil
				}
				return accuracyJS(accuracyPoint(prev, "0")), nil
			}
			if err := s.capture(ctx, "000001"); err != nil {
				t.Fatal(err)
			}
		}
		ret := "2"
		switch i {
		case 0:
			ret = "-1"
		case 2:
			ret = "null"
		case 3:
			ret = "0"
		case 33:
			ret = "-20"
		}
		points = append([]string{accuracyPoint(d, ret)}, points...)
		*now = accuracyAt(prev, 14, 56, 0)
	}
	*now = end.Add(5 * time.Hour)
	s.fetch = func(context.Context, string) ([]byte, error) { return accuracyJS(points...), nil }
	r, err := s.Report(ctx, "000001")
	if err != nil || r.SampleCount != 30 || r.Insufficient || len(r.Rows) != 33 || r.Rows[1].Reason != "no_sample" || r.Rows[2].Reason == "" || r.MaxAbsoluteError.String() != "3" || r.MeanAbsoluteError.String() != "0.1667" || r.DirectionRate.String() != "93.33" {
		t.Fatalf("%+v %v", r, err)
	}
}

func TestEstimateAccuracyClosedDayMustFollowFrozenBase(t *testing.T) {
	s, now, _ := accuracyFixture(t)
	if err := s.capture(t.Context(), "000001"); err != nil {
		t.Fatal(err)
	}
	*now = accuracyAt("2026-12-14", 16, 0, 0)
	s.fetch = func(context.Context, string) ([]byte, error) {
		return accuracyJS(accuracyPoint("2026-12-11", "0"), accuracyPoint("2026-12-13", "0.1"), accuracyPoint("2026-12-14", "0.2")), nil
	}
	report, err := s.Report(t.Context(), "000001")
	if err != nil || report.SampleCount != 0 || report.Missing["base_mismatch"] != 1 {
		t.Fatalf("unexpected pair: %+v %v", report, err)
	}
}

func TestEstimateAccuracyConcurrentFirstWriteAndFlatReturn(t *testing.T) {
	s, now, _ := accuracyFixture(t)
	original := s.fetch
	s.fetch = func(ctx context.Context, url string) ([]byte, error) {
		if strings.Contains(url, "qt.gtimg.cn") {
			return []byte(strings.Replace(string(accuracyQuote("20261214145600")), "~102~", "~100~", 1)), nil
		}
		return original(ctx, url)
	}
	done := make(chan error, 8)
	for range cap(done) {
		go func() { done <- s.capture(t.Context(), "000001") }()
	}
	for range cap(done) {
		if err := <-done; err != nil {
			t.Error(err)
		}
	}
	*now = accuracyAt("2026-12-14", 15, 0, 0)
	s.fetch = func(context.Context, string) ([]byte, error) {
		return accuracyJS(accuracyPoint("2026-12-11", "1"), accuracyPoint("2026-12-14", "0")), nil
	}
	r, err := s.Report(t.Context(), "000001")
	if err != nil || r.SampleCount != 1 || !r.MeanAbsoluteError.IsZero() || r.DirectionRate.String() != "100" || !*r.Rows[0].Match {
		t.Fatalf("flat: %+v %v", r, err)
	}
}

func TestEstimateAccuracyLimitsAndReadOnly(t *testing.T) {
	s, _, repo := accuracyFixture(t)
	s.fetch = func(context.Context, string) ([]byte, error) { t.Fatal("unnecessary source request"); return nil, nil }
	dir := filepath.Join(s.dir, "000001")
	r, err := s.Report(t.Context(), "000001")
	if err != nil || r.Status != "no_sample" {
		t.Fatal(r, err)
	}
	if _, err = os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("report created sample folder")
	}
	if err = os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for i := range accuracyFileLimit {
		if err = os.WriteFile(filepath.Join(dir, fmt.Sprint(i)), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err = s.capture(t.Context(), "000001"); err == nil {
		t.Fatal("directory cap ignored")
	}
	t.Setenv("ESTIMATE_ACCURACY_FUNDS", "000001,../breakout")
	if len(NewEstimateAccuracyService(repo).funds) != 0 {
		t.Fatal("invalid list did not fail closed")
	}
}

func TestEstimateAccuracyRefusesAlteredProvenance(t *testing.T) {
	for name, replace := range map[string][2]string{
		"marked backfill": {`{`, `{"backfilled":true,`}, "wrong source": {`"tencent"`, `"chart"`}, "different method": {accuracyMethod, "other-version"}, "wrong share": {`"000001"`, `"000002"`}, "after hours": {`T14:56:00`, `T15:00:00`}, "future quote": {`"latest_quote_at":"2026-12-14T14:55:59`, `"latest_quote_at":"2026-12-14T14:58:59`},
	} {
		t.Run(name, func(t *testing.T) {
			s, now, _ := accuracyFixture(t)
			if err := s.capture(t.Context(), "000001"); err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(s.dir, "000001", "2026-12-14.json")
			data, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			bad := strings.Replace(string(data), replace[0], replace[1], 1)
			if bad == string(data) {
				t.Fatal("fixture not changed")
			}
			if err = os.WriteFile(path, []byte(bad), 0600); err != nil {
				t.Fatal(err)
			}
			if err = s.capture(t.Context(), "000001"); err != nil {
				t.Fatal(err)
			}
			*now = accuracyAt("2026-12-14", 18, 0, 0)
			r, err := s.Report(t.Context(), "000001")
			if err != nil || r.SampleCount != 0 || r.Missing["invalid_sample"] != 1 {
				t.Fatalf("%+v %v", r, err)
			}
		})
	}
}
