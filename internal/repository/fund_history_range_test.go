package repository

import (
	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
	"testing"
)

func TestInsertMissingFundHistories(t *testing.T) {
	t.Run("memory", func(t *testing.T) { checkMissingNAVInsert(t, NewMemoryFundRepository()) })
	t.Run("postgres", func(t *testing.T) {
		db, cleanup := openPostgresUserRepoTestDB(t)
		defer cleanup()
		checkMissingNAVInsert(t, NewPostgresFundRepository(db))
	})
}

func checkMissingNAVInsert(t *testing.T, repo domain.FundRepository) {
	t.Helper()
	const id = "019204"
	if err := repo.SaveFund(t.Context(), &domain.Fund{ID: id, Name: "测试基金"}); err != nil {
		t.Fatal(err)
	}
	original := domain.FundHistory{FundID: id, Date: "2025-01-03", NetAssetVal: decimal.NewFromInt(2)}
	if err := repo.SaveFundHistory(t.Context(), &original); err != nil {
		t.Fatal(err)
	}
	backfill := []domain.FundHistory{{FundID: id, Date: "2025-01-02", NetAssetVal: decimal.NewFromInt(1)}, {FundID: id, Date: "2025-01-03", NetAssetVal: decimal.NewFromInt(3)}}
	for range 2 {
		if err := repo.InsertMissingFundHistories(t.Context(), id, backfill); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := repo.ListFundHistoriesByFundIDs(t.Context(), []string{id}, 30)
	if err != nil || len(rows[id]) != 2 || rows[id][0].Date != "2025-01-02" || !rows[id][1].NetAssetVal.Equal(original.NetAssetVal) {
		t.Fatalf("unexpected backfill: %v %v", rows, err)
	}
}
