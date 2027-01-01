package service

import (
	"context"
	"testing"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/RomaticDOG/fund/internal/repository"
	"github.com/shopspring/decimal"
)

func TestHoldingNAVRefreshRepairsShiftedDatesAndBackfillsOldDate(t *testing.T) {
	repo := repository.NewMemoryFundRepository()
	for _, date := range []string{"2026-11-01", "2025-10-10"} {
		_ = repo.SaveFundHistory(t.Context(), &domain.FundHistory{FundID: "014662", Date: date, NetAssetVal: decimal.NewFromInt(9)})
	}
	source := stubOfficialNAVHistoryCrawler{histories: map[string][]domain.FundHistory{"014662": {
		{FundID: "014662", Date: "2025-03-03", NetAssetVal: decimal.NewFromInt(1)},
		{FundID: "014662", Date: "2026-10-30", NetAssetVal: decimal.NewFromInt(2)},
		{FundID: "014662", Date: "2026-11-02", NetAssetVal: decimal.RequireFromString("2.2")},
	}}}
	loader := NewHoldingNAVRefresher(repo, source)
	if err := loader.Ensure(t.Context(), "014662", []string{"2025-03-03"}); err != nil {
		t.Fatal(err)
	}
	rows, _ := repo.GetFundHistoriesByLookupKeys(t.Context(), []domain.FundHistoryLookupKey{{FundID: "014662", Date: "2026-11-01"}, {FundID: "014662", Date: "2025-03-03"}, {FundID: "014662", Date: "2025-10-10"}})
	if rows[domain.FundHistoryLookupKey{FundID: "014662", Date: "2026-11-01"}] != nil {
		t.Fatal("UTC-shifted recent row remains")
	}
	if rows[domain.FundHistoryLookupKey{FundID: "014662", Date: "2025-03-03"}] == nil {
		t.Fatal("old confirmation NAV not fetched")
	}
	if rows[domain.FundHistoryLookupKey{FundID: "014662", Date: "2025-10-10"}] == nil {
		t.Fatal("unrelated old history removed outside bounded refresh")
	}
}

func TestPendingHistoricalConfirmationPersistsWithoutOverwritingOpeningShares(t *testing.T) {
	fundRepo := repository.NewMemoryFundRepository()
	repo := repository.NewMemoryUserRepository()
	_ = fundRepo.SaveFund(t.Context(), &domain.Fund{ID: "014662"})
	for _, date := range []string{"2025-03-03", "2026-11-02"} {
		_ = fundRepo.SaveFundHistory(t.Context(), &domain.FundHistory{FundID: "014662", Date: date, NetAssetVal: decimal.NewFromInt(2)})
	}
	now := time.Now()
	pending := &domain.UserFundHolding{ID: "pending", UserID: "owner", FundID: "014662", Amount: decimal.NewFromInt(1000), AsOfDate: "2025-03-03", UpdatedAt: now, EntryType: "buy"}
	opening := &domain.UserFundHolding{ID: "opening", UserID: "owner", FundID: "014662", Amount: decimal.NewFromInt(900), Shares: decimal.NewFromInt(777), AsOfDate: "2026-11-02", EntryType: "opening", ManualConfirmation: true, UpdatedAt: now}
	_ = repo.SaveFundHolding(t.Context(), pending)
	_ = repo.SaveFundHolding(t.Context(), opening)
	svc := NewUserPreferenceService(fundRepo, repo, repo, repo, repo)
	if _, err := svc.ListFundHoldings(context.Background(), "owner"); err != nil {
		t.Fatal(err)
	}
	stored, _ := repo.GetFundHolding(t.Context(), "owner", "pending")
	kept, _ := repo.GetFundHolding(t.Context(), "owner", "opening")
	if !stored.Shares.Equal(decimal.NewFromInt(500)) {
		t.Fatalf("pending shares not persisted: %+v", stored)
	}
	if !kept.Shares.Equal(decimal.NewFromInt(777)) {
		t.Fatal("opening shares were rederived from principal")
	}
}

func TestCorrectedNAVRefreshesOnlySafeAutomaticShares(t *testing.T) {
	funds := repository.NewMemoryFundRepository()
	repo := repository.NewMemoryUserRepository()
	_ = funds.SaveFund(t.Context(), &domain.Fund{ID: "014662"})
	_ = funds.SaveFundHistory(t.Context(), &domain.FundHistory{FundID: "014662", Date: "2025-03-03", NetAssetVal: decimal.NewFromInt(2)})
	_ = funds.SaveFundHistory(t.Context(), &domain.FundHistory{FundID: "014662", Date: "2026-11-02", NetAssetVal: decimal.RequireFromString("2.2")})
	oldNAV := decimal.RequireFromString("1.5")
	oldShares := decimal.NewFromInt(1000).DivRound(oldNAV, 6)
	for _, id := range []string{"automatic", "reinvested"} {
		shares := oldShares
		if id == "reinvested" {
			shares = shares.Add(decimal.NewFromInt(100))
		}
		_ = repo.SaveFundHolding(t.Context(), &domain.UserFundHolding{ID: id, UserID: "owner", FundID: "014662", EntryType: "buy", Amount: decimal.NewFromInt(1000), Shares: shares, ConfirmedNav: oldNAV, ConfirmedNavDate: "2025-03-03", AsOfDate: "2025-03-03", UpdatedAt: time.Now()})
	}
	svc := NewUserPreferenceService(funds, repo, repo, repo, repo)
	if _, err := svc.ListFundHoldings(t.Context(), "owner"); err != nil {
		t.Fatal(err)
	}
	auto, _ := repo.GetFundHolding(t.Context(), "owner", "automatic")
	reinvested, _ := repo.GetFundHolding(t.Context(), "owner", "reinvested")
	if !auto.Shares.Equal(decimal.NewFromInt(500)) {
		t.Fatal("automatic share confirmation was not repaired")
	}
	if !reinvested.Shares.Equal(oldShares.Add(decimal.NewFromInt(100))) {
		t.Fatal("reinvested shares were overwritten")
	}
}

func TestEnsureWindowOnlyAddsMissingVerifiedDates(t *testing.T) {
	const id = "029367"
	repo := repository.NewMemoryFundRepository()
	end := time.Date(2025, 12, 31, 0, 0, 0, 0, time.UTC)
	var rows []domain.FundHistory
	for i := 199; i >= 0; i-- {
		rows = append(rows, domain.FundHistory{FundID: id, Date: end.AddDate(0, 0, -i).Format(time.DateOnly), NetAssetVal: decimal.NewFromInt(1)})
	}
	old := rows[199]
	old.NetAssetVal = decimal.NewFromInt(7)
	if err := repo.SaveFundHistory(t.Context(), &old); err != nil {
		t.Fatal(err)
	}
	source := stubOfficialNAVHistoryCrawler{histories: map[string][]domain.FundHistory{id: rows}}
	s := NewHoldingNAVRefresher(repo, source)
	for _, n := range []int{30, 90, 180, 180} {
		if err := s.EnsureWindow(t.Context(), id, n, nil); err != nil {
			t.Fatal(err)
		}
		got, err := repo.ListFundHistoriesByFundIDs(t.Context(), []string{id}, 180)
		if err != nil || len(got[id]) != n || got[id][0].Date != rows[len(rows)-n].Date || !got[id][n-1].NetAssetVal.Equal(old.NetAssetVal) {
			t.Fatalf("window %d, length %d, error=%v", n, len(got[id]), err)
		}
	}
	if err := s.EnsureWindow(t.Context(), id, 181, nil); err == nil {
		t.Fatal("unbounded window accepted")
	}
}

func TestEnsureWindowRejectsInvalidSourceBeforeAnyWrite(t *testing.T) {
	for _, bad := range []domain.FundHistory{
		{FundID: "000002", Date: "2025-02-04", NetAssetVal: decimal.NewFromInt(1)},
		{FundID: "000001", Date: "2025-02-04"},
		{FundID: "000001", Date: "2025-02-03", NetAssetVal: decimal.NewFromInt(1)},
		{FundID: "000001", Date: "2999-02-03", NetAssetVal: decimal.NewFromInt(1)},
	} {
		repo := repository.NewMemoryFundRepository()
		s := NewHoldingNAVRefresher(repo, stubOfficialNAVHistoryCrawler{histories: map[string][]domain.FundHistory{"000001": {{FundID: "000001", Date: "2025-02-03", NetAssetVal: decimal.NewFromInt(1)}, bad}}})
		if err := s.EnsureWindow(t.Context(), "000001", 30, nil); err == nil {
			t.Fatal("invalid payload accepted")
		}
		if latest, err := repo.GetLatestFundHistory(t.Context(), "000001"); err != nil || latest != nil {
			t.Fatal("unexpected write")
		}
	}
}
