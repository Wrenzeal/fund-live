package repository

import (
	"context"
	"fmt"
	"time"

	"github.com/RomaticDOG/fund/internal/database"
	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func validateFundHistoryRange(fundID, start, end string, rows []domain.FundHistory) error {
	if fundID == "" || start > end || len(rows) == 0 {
		return fmt.Errorf("empty or invalid history range")
	}
	if _, err := time.Parse("2006-01-02", start); err != nil {
		return err
	}
	if _, err := time.Parse("2006-01-02", end); err != nil {
		return err
	}
	seen := make(map[string]bool)
	for _, row := range rows {
		if _, err := time.Parse("2006-01-02", row.Date); err != nil {
			return err
		}
		if row.FundID != fundID || row.Date < start || row.Date > end || !row.NetAssetVal.GreaterThan(decimal.Zero) || seen[row.Date] {
			return fmt.Errorf("invalid official history record")
		}
		seen[row.Date] = true
	}
	return nil
}

func (r *MemoryFundRepository) ReplaceFundHistoryRange(ctx context.Context, fundID, start, end string, rows []domain.FundHistory) error {
	if err := validateFundHistoryRange(fundID, start, end, rows); err != nil {
		return err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	retained := make([]domain.FundHistory, 0, len(r.history[fundID])+len(rows))
	for _, row := range r.history[fundID] {
		if row.Date < start || row.Date > end {
			retained = append(retained, row)
		}
	}
	r.history[fundID] = append(retained, rows...)
	return nil
}

func (r *PostgresFundRepository) ReplaceFundHistoryRange(ctx context.Context, fundID, start, end string, rows []domain.FundHistory) error {
	if err := validateFundHistoryRange(fundID, start, end, rows); err != nil {
		return err
	}
	return r.db.WithContext(ctx).Transaction(func(db *gorm.DB) error {
		if err := db.Where("fund_id = ? AND date >= ? AND date <= ?", fundID, start, end).Delete(&database.FundHistory{}).Error; err != nil {
			return err
		}
		repo := NewPostgresFundRepository(db)
		for index := range rows {
			if err := repo.SaveFundHistory(ctx, &rows[index]); err != nil {
				return err
			}
		}
		return nil
	})
}

// An upstream window can be shorter or older than the local one. Never delete
// dates or overwrite corrections just because a chart requested a wider range.
func (r *MemoryFundRepository) InsertMissingFundHistories(ctx context.Context, id string, rows []domain.FundHistory) error {
	if len(rows) == 0 {
		return nil
	}
	if err := validateFundHistoryRange(id, rows[0].Date, rows[len(rows)-1].Date, rows); err != nil {
		return err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	existing := make(map[string]bool, len(r.history[id]))
	for _, row := range r.history[id] {
		existing[row.Date] = true
	}
	for _, row := range rows {
		if !existing[row.Date] {
			r.history[id] = append(r.history[id], row)
		}
	}
	return nil
}

func (r *PostgresFundRepository) InsertMissingFundHistories(ctx context.Context, id string, rows []domain.FundHistory) error {
	if len(rows) == 0 {
		return nil
	}
	if err := validateFundHistoryRange(id, rows[0].Date, rows[len(rows)-1].Date, rows); err != nil {
		return err
	}
	records := make([]database.FundHistory, 0, len(rows))
	for _, row := range rows {
		date, err := time.Parse(time.DateOnly, row.Date)
		if err != nil {
			return err
		}
		records = append(records, database.FundHistory{FundID: id, Date: date, NetAssetVal: row.NetAssetVal, AccumVal: row.AccumVal, DailyReturn: row.DailyReturn})
	}
	return r.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "fund_id"}, {Name: "date"}}, DoNothing: true,
	}).Create(&records).Error
}
