package main

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/RomaticDOG/fund/internal/crawler"
	"github.com/RomaticDOG/fund/internal/database"
	"github.com/RomaticDOG/fund/internal/domain"
	"gorm.io/gorm"
)

const (
	minCatalogSize         = domain.MinFullCatalogSize // Also protects a first sync with no database baseline.
	minCatalogBaseline     = 1000                      // A handful of manually added funds is not representative.
	minCatalogRetentionPct = 90
	minDistinctNamesPct    = 95 // Different share codes can legitimately share a name.
)

type catalogImport struct {
	funds       []crawler.FundListItem // Only the rows requested for writing.
	sourceCodes map[string]struct{}    // Untrimmed --list all source, nil for filtered lists.
	markMissing bool
}

func prepareCatalogImport(source []crawler.FundListItem, mode string, limit int) (catalogImport, error) {
	codes, err := crawler.FundListCodes(source)
	if err != nil {
		return catalogImport{}, err
	}
	plan := catalogImport{funds: source}
	if mode == "all" {
		if len(codes) < minCatalogSize {
			return catalogImport{}, fmt.Errorf("catalog has %d valid codes, minimum %d", len(codes), minCatalogSize)
		}
		names := make(map[string]struct{}, len(source))
		for _, fund := range source {
			names[strings.TrimSpace(fund.Name)] = struct{}{}
		}
		if len(names)*100 < len(source)*minDistinctNamesPct {
			return catalogImport{}, fmt.Errorf("catalog has only %d distinct names for %d codes, minimum %d%%", len(names), len(source), minDistinctNamesPct)
		}
		plan.sourceCodes = codes
		// An explicit positive limit disables missing marks even if no rows were cut.
		plan.markMissing = limit == 0
	}
	if limit > 0 && limit < len(source) {
		plan.funds = source[:limit]
	}
	return plan, nil
}

func checkCatalogBaseline(source map[string]struct{}, previous []string) error {
	if len(previous) < minCatalogBaseline {
		return nil
	}
	if len(source)*100 < len(previous)*minCatalogRetentionPct {
		return fmt.Errorf("catalog size dropped from %d to %d, minimum retention %d%%", len(previous), len(source), minCatalogRetentionPct)
	}
	retained := 0
	for _, code := range previous {
		if _, ok := source[code]; ok {
			retained++
		}
	}
	if retained*100 < len(previous)*minCatalogRetentionPct {
		return fmt.Errorf("catalog retained %d of %d previous codes (%d incoming), minimum %d%%", retained, len(previous), len(source), minCatalogRetentionPct)
	}
	return nil
}

func saveFundCatalogEntries(ctx context.Context, db *gorm.DB, plan catalogImport) (catalogSaveStats, error) {
	var stats catalogSaveStats
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if plan.sourceCodes != nil {
			var previous []string
			// Include legacy and unavailable shares, not previously missing entries.
			if err := tx.Model(&database.Fund{}).
				Where("catalog_status IS DISTINCT FROM ?", domain.FundCatalogStatusCatalogMissing).
				Where("id ~ '^[0-9]{6}$' AND id <> '000000'").
				Pluck("id", &previous).Error; err != nil {
				return fmt.Errorf("read catalog baseline: %w", err)
			}
			if err := checkCatalogBaseline(plan.sourceCodes, previous); err != nil {
				return err
			}
		}
		var err error
		stats, err = writeFundCatalogEntries(tx, plan.funds, plan.markMissing)
		return err
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return catalogSaveStats{}, err
	}
	return stats, nil
}
