// Package service contains the core business logic implementations.
package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/database"
	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const defaultFailedMappingRetryCooldown = 30 * time.Minute

var (
	relatedETFLinkPattern = regexp.MustCompile(`href="https?://fund\.eastmoney\.com/(\d{6})\.html">查看相关ETF`)
	trackingTargetPattern = regexp.MustCompile(`跟踪标的：</a>\s*([^|<]+)`)
)

type fundMappingStore interface {
	GetByFeederCode(ctx context.Context, feederCode string) (*database.FundMapping, error)
	Save(ctx context.Context, mapping *database.FundMapping) error
}

type gormFundMappingStore struct {
	db *gorm.DB
}

func (s *gormFundMappingStore) GetByFeederCode(ctx context.Context, feederCode string) (*database.FundMapping, error) {
	if s == nil || s.db == nil {
		return nil, nil
	}

	var mapping database.FundMapping
	result := s.db.WithContext(ctx).
		Where("feeder_code = ?", feederCode).
		First(&mapping)
	if result.Error != nil {
		if result.Error == gorm.ErrRecordNotFound {
			return nil, nil
		}
		return nil, result.Error
	}

	return &mapping, nil
}

func (s *gormFundMappingStore) Save(ctx context.Context, mapping *database.FundMapping) error {
	if s == nil || s.db == nil || mapping == nil {
		return nil
	}

	now := time.Now()
	record := database.FundMapping{FeederCode: mapping.FeederCode}
	return s.db.WithContext(ctx).
		Where("feeder_code = ?", mapping.FeederCode).
		Assign(map[string]interface{}{
			"feeder_name":   mapping.FeederName,
			"target_code":   mapping.TargetCode,
			"target_name":   mapping.TargetName,
			"is_resolved":   mapping.IsResolved,
			"resolved_at":   mapping.ResolvedAt,
			"resolve_error": mapping.ResolveError,
			"updated_at":    now,
		}).
		FirstOrCreate(&record).Error
}

// HoldingsSourceKind describes where a fallback holdings snapshot came from.
// A portfolio-share fallback is deliberately distinct from a target ETF: the former
// must be valued with its disclosed stock holdings, while the latter may be valued
// directly from the instrument quote.
type HoldingsSourceKind string

const (
	HoldingsSourceDirect         HoldingsSourceKind = "direct"
	HoldingsSourceTargetETF      HoldingsSourceKind = "target_etf"
	HoldingsSourcePortfolioShare HoldingsSourceKind = "portfolio_share"
)

// HoldingsResolution contains the holdings used for calculation and their provenance.
type HoldingsResolution struct {
	Holdings        []domain.StockHolding
	SourceFundID    string
	SourceKind      HoldingsSourceKind
	WarmupScheduled bool
}

// knownPortfolioShareMappings contains only relationships confirmed by an official
// share-class notice. Keep this list intentionally small; unknown A/C pairs are
// discovered conservatively from the catalog and matching portfolio names below.
var knownPortfolioShareMappings = map[string][]string{
	"029367": {"007639"},
	"007639": {"029367"},
}

// FundResolver handles resolution of feeder funds to their target ETFs and, when
// direct disclosures are absent, conservative fallback to another share class of
// the same fund portfolio. It keeps persistent ETF mappings and uses deterministic
// catalog/search behavior instead of AI so runtime behavior stays predictable.
type FundResolver struct {
	mappingStore    fundMappingStore
	fundRepo        domain.FundRepository
	dataLoader      *FundDataLoader
	searchByQuery   func(ctx context.Context, query string) ([]eastmoneySearchResult, error)
	loadDetailHints func(ctx context.Context, fundCode string) (*fundDetailResolutionHints, error)
	now             func() time.Time
	retryCooldown   time.Duration
}

// NewFundResolver creates a new fund resolver.
func NewFundResolver(db *gorm.DB, fundRepo domain.FundRepository) *FundResolver {
	return &FundResolver{
		mappingStore:    &gormFundMappingStore{db: db},
		fundRepo:        fundRepo,
		dataLoader:      NewFundDataLoader(fundRepo),
		searchByQuery:   searchFundsByKeyword,
		loadDetailHints: fetchFundDetailResolutionHints,
		now:             time.Now,
		retryCooldown:   defaultFailedMappingRetryCooldown,
	}
}

// SetFundDataLoader overrides the transient fund data loader used for target ETF hydration.
func (r *FundResolver) SetFundDataLoader(loader *FundDataLoader) {
	if loader != nil {
		r.dataLoader = loader
	}
}

// IsFeederFund checks if a fund is a feeder fund (联接基金).
func IsFeederFund(fundName string) bool {
	return strings.Contains(fundName, "联接")
}

// ResolveDisplayHoldings returns the next-layer display holdings for a fund when available.
// Unlike GetHoldingsWithFallback, this is meant for UI display and intentionally stops at the
// immediate target layer (ETF / fund / index) instead of continuing to stock lookthrough.
func (r *FundResolver) ResolveDisplayHoldings(ctx context.Context, fundID string, fundName string) (*domain.FundHoldingsDisplay, error) {
	cachedMapping, err := r.getCachedMapping(ctx, fundID)
	if err != nil {
		return nil, err
	}

	if cachedMapping != nil && cachedMapping.IsResolved && cachedMapping.TargetCode != "" {
		targetName := strings.TrimSpace(cachedMapping.TargetName)
		if targetName == "" {
			targetName = r.lookupTargetFundName(ctx, cachedMapping.TargetCode)
		}
		return &domain.FundHoldingsDisplay{
			DisplayLevel: domain.FundHoldingsDisplayLevelTarget,
			DisplayItems: []domain.FundHoldingsDisplayItem{
				r.buildTargetDisplayItem(ctx, cachedMapping.TargetCode, targetName, domain.FundHoldingsDisplayTargetTypeETFFund, "mapping", true),
			},
			LookthroughAvailable: true,
		}, nil
	}

	if !IsFeederFund(fundName) {
		return nil, nil
	}

	detailHints, err := r.fetchResolutionHints(ctx, fundID)
	if err != nil {
		return nil, err
	}
	if detailHints == nil {
		return nil, nil
	}

	if detailHints.RelatedETFCode != "" && detailHints.RelatedETFCode != fundID {
		targetName := r.lookupTargetFundName(ctx, detailHints.RelatedETFCode)
		if targetName == "" {
			targetName = strings.TrimSpace(detailHints.TrackingTarget)
		}
		return &domain.FundHoldingsDisplay{
			DisplayLevel: domain.FundHoldingsDisplayLevelTarget,
			DisplayItems: []domain.FundHoldingsDisplayItem{
				r.buildTargetDisplayItem(ctx, detailHints.RelatedETFCode, targetName, domain.FundHoldingsDisplayTargetTypeETFFund, "detail_related_etf", true),
			},
			LookthroughAvailable: true,
		}, nil
	}

	if strings.TrimSpace(detailHints.TrackingTarget) != "" {
		return &domain.FundHoldingsDisplay{
			DisplayLevel: domain.FundHoldingsDisplayLevelTarget,
			DisplayItems: []domain.FundHoldingsDisplayItem{
				{
					ItemType:      domain.FundHoldingsDisplayItemTypeTargetFund,
					TargetType:    domain.FundHoldingsDisplayTargetTypeIndex,
					Code:          "",
					Name:          strings.TrimSpace(detailHints.TrackingTarget),
					WeightPercent: decimal.NewFromInt(100),
					IsPrimary:     true,
					Source:        "detail_tracking_target",
				},
			},
			LookthroughAvailable: false,
		}, nil
	}

	return nil, nil
}

// GetHoldingsWithFallback returns holdings for a fund, with fallback to a verified
// same-portfolio share class or, for feeder funds, the target ETF.
//
// This legacy-shaped wrapper keeps existing callers source-compatible. New code that
// needs to distinguish a portfolio-share fallback from an ETF fallback should call
// ResolveHoldingsWithFallback instead.
func (r *FundResolver) GetHoldingsWithFallback(ctx context.Context, fundID string, fundName string) ([]domain.StockHolding, string, error) {
	resolution, err := r.ResolveHoldingsWithFallback(ctx, fundID, fundName)
	return resolution.Holdings, resolution.SourceFundID, err
}

// ResolveHoldingsWithFallback resolves the best available disclosed holdings source.
// Direct holdings always win. A/C share fallback is only attempted for non-feeder
// funds and is accepted only when the normalized portfolio name and share-class
// suffix match (or an explicit official mapping is present).
func (r *FundResolver) ResolveHoldingsWithFallback(ctx context.Context, fundID string, fundName string) (HoldingsResolution, error) {
	resolution := HoldingsResolution{
		SourceFundID: strings.TrimSpace(fundID),
		SourceKind:   HoldingsSourceDirect,
	}

	holdings, err := r.fundRepo.GetFundHoldings(ctx, fundID)
	if err != nil {
		return resolution, err
	}
	resolution.Holdings = holdings
	if hasEffectiveHoldings(holdings) {
		return resolution, nil
	}

	// A/C (or other share-class) funds commonly disclose one portfolio for only
	// one share. Do this before feeder ETF resolution, but never treat a 联接基金's
	// other share as a stock portfolio: those funds are handled by ETF resolution.
	if !IsFeederFund(fundName) {
		if shareResolution, ok, shareErr := r.resolvePortfolioShareHoldings(ctx, fundID, fundName); shareErr != nil {
			log.Printf("⚠️ Portfolio-share holdings resolution failed for %s: %v", fundID, shareErr)
		} else if ok {
			return shareResolution, nil
		}
	}

	allowSearchFallback := IsFeederFund(fundName)
	if allowSearchFallback {
		log.Printf("🔍 Fund %s (%s) is a feeder fund with no direct holdings, attempting to resolve target ETF...", fundID, fundName)
	}

	cachedMapping, err := r.getCachedMapping(ctx, fundID)
	if err != nil {
		log.Printf("⚠️ Failed to load cached mapping for %s: %v", fundID, err)
	}

	if cachedMapping != nil && cachedMapping.IsResolved && cachedMapping.TargetCode != "" {
		targetCode := cachedMapping.TargetCode
		log.Printf("✅ Found existing mapping: %s -> %s", fundID, targetCode)
		holdings, err := r.loadTargetHoldingsWithFallback(ctx, targetCode)
		if err != nil {
			return HoldingsResolution{SourceFundID: targetCode, SourceKind: HoldingsSourceTargetETF}, fmt.Errorf("failed to get holdings for target ETF %s: %w", targetCode, err)
		}
		if hasEffectiveHoldings(holdings) {
			return HoldingsResolution{Holdings: holdings, SourceFundID: targetCode, SourceKind: HoldingsSourceTargetETF}, nil
		}
		log.Printf("⚠️ Cached target ETF %s has no holdings, will fallback to direct quote", targetCode)
		return HoldingsResolution{SourceFundID: targetCode, SourceKind: HoldingsSourceTargetETF}, nil
	}

	detailHints, err := r.fetchResolutionHints(ctx, fundID)
	if err != nil {
		log.Printf("⚠️ Failed to load fund detail hints for %s: %v", fundID, err)
	}
	if detailHints != nil && detailHints.RelatedETFCode != "" && detailHints.RelatedETFCode != fundID {
		targetCode := detailHints.RelatedETFCode
		targetName := r.lookupTargetFundName(ctx, targetCode)
		r.saveMapping(ctx, fundID, fundName, targetCode, targetName, "")

		holdings, err := r.loadTargetHoldingsWithFallback(ctx, targetCode)
		if err != nil {
			return HoldingsResolution{SourceFundID: targetCode, SourceKind: HoldingsSourceTargetETF}, fmt.Errorf("failed to get holdings for target ETF %s: %w", targetCode, err)
		}
		if hasEffectiveHoldings(holdings) {
			return HoldingsResolution{Holdings: holdings, SourceFundID: targetCode, SourceKind: HoldingsSourceTargetETF}, nil
		}

		log.Printf("⚠️ Target ETF %s has no holdings, will fallback to direct quote", targetCode)
		return HoldingsResolution{SourceFundID: targetCode, SourceKind: HoldingsSourceTargetETF}, nil
	}

	if !allowSearchFallback {
		return resolution, nil
	}

	if cachedMapping != nil && !cachedMapping.IsResolved && !r.shouldRetryFailedMapping(cachedMapping) {
		log.Printf("ℹ️ Recent unresolved mapping cached for %s, skipping target ETF re-resolution during cooldown", fundID)
		return resolution, fmt.Errorf("target ETF resolution temporarily skipped after recent failure")
	}

	targetCode, err := r.resolveAndSaveMapping(ctx, fundID, fundName, detailHints)
	if err != nil {
		return resolution, fmt.Errorf("failed to resolve target ETF: %w", err)
	}
	if targetCode == "" {
		return resolution, fmt.Errorf("could not find target ETF for feeder fund: %s", fundName)
	}

	holdings, err = r.loadTargetHoldingsWithFallback(ctx, targetCode)
	if err != nil || len(holdings) == 0 {
		log.Printf("⚠️ Target ETF %s has no holdings, will fallback to direct quote", targetCode)
		return HoldingsResolution{SourceFundID: targetCode, SourceKind: HoldingsSourceTargetETF}, nil
	}

	return HoldingsResolution{Holdings: holdings, SourceFundID: targetCode, SourceKind: HoldingsSourceTargetETF}, nil
}

func (r *FundResolver) resolvePortfolioShareHoldings(ctx context.Context, fundID, fundName string) (HoldingsResolution, bool, error) {
	candidateCodes := append([]string(nil), knownPortfolioShareMappings[strings.TrimSpace(fundID)]...)

	baseName, shareClass := splitPortfolioShareClass(fundName)
	if (baseName == "" || shareClass == "") && len(candidateCodes) == 0 {
		return HoldingsResolution{}, false, nil
	}

	sourceCompany := ""
	if r.fundRepo != nil {
		if sourceFund, err := r.fundRepo.GetFundByID(ctx, fundID); err == nil && sourceFund != nil {
			sourceCompany = normalizeFundName(sourceFund.Company)
		}
	}

	if r.fundRepo != nil {
		candidates, err := r.fundRepo.SearchFunds(ctx, baseName, 20)
		if err != nil {
			log.Printf("⚠️ Failed to search portfolio share candidates for %s: %v", fundID, err)
		} else {
			for _, candidate := range candidates {
				if candidate == nil || candidate.ID == fundID {
					continue
				}
				candidateBase, candidateClass := splitPortfolioShareClass(candidate.Name)
				if candidateBase != baseName || candidateClass == "" || candidateClass == shareClass {
					continue
				}
				candidateCodes = append(candidateCodes, candidate.ID)
			}
		}
	}

	seen := make(map[string]struct{}, len(candidateCodes))
	for _, candidateCode := range candidateCodes {
		candidateCode = strings.TrimSpace(candidateCode)
		if candidateCode == "" || candidateCode == fundID {
			continue
		}
		if _, exists := seen[candidateCode]; exists {
			continue
		}
		seen[candidateCode] = struct{}{}

		candidateFund, err := r.fundRepo.GetFundByID(ctx, candidateCode)
		if err != nil {
			continue
		}
		if len(knownPortfolioShareMappings[fundID]) == 0 {
			if candidateFund == nil {
				continue
			}
			candidateBase, candidateClass := splitPortfolioShareClass(candidateFund.Name)
			if candidateBase != baseName || candidateClass == "" || candidateClass == shareClass {
				continue
			}
			candidateCompany := normalizeFundName(candidateFund.Company)
			if sourceCompany != "" && candidateCompany != "" && sourceCompany != candidateCompany {
				continue
			}
		}

		holdings, warmupScheduled, loadErr := r.loadPortfolioShareHoldingsWithFallback(ctx, candidateCode)
		if loadErr != nil && len(holdings) == 0 {
			continue
		}
		if hasEffectiveHoldings(holdings) || warmupScheduled {
			return HoldingsResolution{
				Holdings:        holdings,
				SourceFundID:    candidateCode,
				SourceKind:      HoldingsSourcePortfolioShare,
				WarmupScheduled: warmupScheduled,
			}, true, nil
		}
	}

	return HoldingsResolution{}, false, nil
}

func (r *FundResolver) loadPortfolioShareHoldingsWithFallback(ctx context.Context, sourceCode string) ([]domain.StockHolding, bool, error) {
	holdings, err := r.fundRepo.GetFundHoldings(ctx, sourceCode)
	if err == nil && hasEffectiveHoldings(holdings) {
		return holdings, false, nil
	}
	if r.dataLoader == nil {
		return holdings, false, err
	}
	_, cachedHoldings, cached := r.dataLoader.PeekCachedFundData(sourceCode)
	if cached && hasEffectiveHoldings(cachedHoldings) {
		return cachedHoldings, false, nil
	}
	return holdings, r.dataLoader.ScheduleEnsureFundData(sourceCode), err
}

func splitPortfolioShareClass(name string) (string, string) {
	value := strings.TrimSpace(name)
	if value == "" {
		return "", ""
	}
	shareClass := ""
	for _, suffix := range []string{"A", "B", "C", "D", "E", "F", "I"} {
		for _, pattern := range []string{suffix, suffix + "类", "（" + suffix + "）", "(" + suffix + ")"} {
			if strings.HasSuffix(value, pattern) {
				shareClass = suffix
				value = strings.TrimSpace(strings.TrimSuffix(value, pattern))
				return normalizeFundName(value), shareClass
			}
		}
	}
	return normalizeFundName(value), ""
}

func (r *FundResolver) getCachedMapping(ctx context.Context, feederCode string) (*database.FundMapping, error) {
	if r.mappingStore == nil {
		return nil, nil
	}
	return r.mappingStore.GetByFeederCode(ctx, feederCode)
}

func (r *FundResolver) shouldRetryFailedMapping(mapping *database.FundMapping) bool {
	if mapping == nil || mapping.IsResolved {
		return true
	}
	if r.retryCooldown <= 0 {
		return true
	}

	lastAttempt := mapping.UpdatedAt
	if lastAttempt.IsZero() {
		return true
	}

	now := time.Now()
	if r.now != nil {
		now = r.now()
	}

	return now.After(lastAttempt.Add(r.retryCooldown))
}

// resolveAndSaveMapping resolves the target ETF via deterministic Eastmoney search and stores the mapping.
func (r *FundResolver) resolveAndSaveMapping(ctx context.Context, feederCode, feederName string, detailHints *fundDetailResolutionHints) (string, error) {
	targetCode, err := r.resolveBySearch(ctx, feederCode, feederName, detailHints)
	if err != nil {
		r.saveMapping(ctx, feederCode, feederName, "", "", err.Error())
		return "", err
	}

	r.saveMapping(ctx, feederCode, feederName, targetCode, r.lookupTargetFundName(ctx, targetCode), "")
	log.Printf("✅ Resolved and saved mapping via search: %s -> %s", feederCode, targetCode)
	return targetCode, nil
}

func (r *FundResolver) resolveBySearch(ctx context.Context, feederCode, feederName string, detailHints *fundDetailResolutionHints) (string, error) {
	queries := buildResolverQueries(feederName, detailHints)
	searchFunc := r.searchByQuery
	if searchFunc == nil {
		searchFunc = searchFundsByKeyword
	}
	for _, query := range queries {
		results, err := searchFunc(ctx, query)
		if err != nil {
			continue
		}
		for _, candidate := range results {
			name := normalizeFundName(candidate.Name)
			if candidate.Code == feederCode {
				continue
			}
			if !isStandardFundCode(candidate.Code) {
				continue
			}
			if strings.Contains(name, "联接") {
				continue
			}
			if !strings.Contains(strings.ToUpper(name), "ETF") {
				continue
			}
			return candidate.Code, nil
		}
	}
	return "", fmt.Errorf("search fallback could not find target ETF for %s", feederName)
}

type eastmoneySearchResponse struct {
	Datas []eastmoneySearchResult `json:"Datas"`
}

type eastmoneySearchResult struct {
	Code string `json:"CODE"`
	Name string `json:"NAME"`
}

func searchFundsByKeyword(ctx context.Context, query string) ([]eastmoneySearchResult, error) {
	apiURL := fmt.Sprintf("http://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx?m=1&key=%s", url.QueryEscape(query))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, apiURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0")
	req.Header.Set("Referer", "http://fund.eastmoney.com/")

	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("search API returned status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}

	var parsed eastmoneySearchResponse
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, err
	}

	return parsed.Datas, nil
}

type fundDetailResolutionHints struct {
	RelatedETFCode string
	TrackingTarget string
}

func fetchFundDetailResolutionHints(ctx context.Context, fundCode string) (*fundDetailResolutionHints, error) {
	pageURL := fmt.Sprintf("https://fund.eastmoney.com/%s.html", fundCode)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, pageURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0")
	req.Header.Set("Referer", "http://fund.eastmoney.com/")

	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("detail page returned status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	body = bytes.TrimPrefix(body, []byte{0xEF, 0xBB, 0xBF})
	return parseFundDetailResolutionHintsHTML(string(body)), nil
}

func buildResolverQueries(feederName string, detailHints *fundDetailResolutionHints) []string {
	base := normalizeFundName(feederName)
	if idx := strings.Index(base, "联接"); idx > 0 {
		base = base[:idx]
	}
	base = strings.ReplaceAll(base, "发起式", "")
	base = strings.ReplaceAll(base, "基金", "")
	if strings.Contains(base, "ETF") {
		base = base[:strings.Index(base, "ETF")+len("ETF")]
	}

	queries := []string{base}
	if !strings.Contains(strings.ToUpper(base), "ETF") {
		queries = append(queries, base+"ETF")
	}
	if detailHints != nil {
		trackingTarget := normalizeFundName(detailHints.TrackingTarget)
		if trackingTarget != "" {
			queries = append(queries, trackingTarget, trackingTarget+"ETF")
		}
	}

	seen := make(map[string]struct{})
	filtered := make([]string, 0, len(queries))
	for _, q := range queries {
		q = strings.TrimSpace(q)
		if q == "" {
			continue
		}
		if _, ok := seen[q]; ok {
			continue
		}
		seen[q] = struct{}{}
		filtered = append(filtered, q)
	}
	return filtered
}

func normalizeFundName(name string) string {
	replacer := strings.NewReplacer(" ", "", "（", "", "）", "", "(", "", ")", "", "　", "")
	return replacer.Replace(strings.TrimSpace(name))
}

func isStandardFundCode(code string) bool {
	if len(code) != 6 {
		return false
	}
	for _, ch := range code {
		if ch < '0' || ch > '9' {
			return false
		}
	}
	return true
}

func parseFundDetailResolutionHintsHTML(text string) *fundDetailResolutionHints {
	hints := &fundDetailResolutionHints{}
	if matches := relatedETFLinkPattern.FindStringSubmatch(text); len(matches) == 2 {
		hints.RelatedETFCode = strings.TrimSpace(matches[1])
	}
	if matches := trackingTargetPattern.FindStringSubmatch(text); len(matches) == 2 {
		hints.TrackingTarget = strings.TrimSpace(html.UnescapeString(matches[1]))
	}
	if hints.RelatedETFCode == "" && hints.TrackingTarget == "" {
		return nil
	}
	return hints
}

func (r *FundResolver) fetchResolutionHints(ctx context.Context, fundCode string) (*fundDetailResolutionHints, error) {
	if r.loadDetailHints == nil {
		return nil, nil
	}
	return r.loadDetailHints(ctx, fundCode)
}

func (r *FundResolver) loadTargetHoldingsWithFallback(ctx context.Context, targetCode string) ([]domain.StockHolding, error) {
	holdings, err := r.fundRepo.GetFundHoldings(ctx, targetCode)
	if (err != nil || !hasEffectiveHoldings(holdings)) && r.dataLoader != nil {
		_, cachedHoldings, cached := r.dataLoader.PeekCachedFundData(targetCode)
		if cached && hasEffectiveHoldings(cachedHoldings) {
			return cachedHoldings, nil
		}
		r.dataLoader.ScheduleEnsureFundData(targetCode)
	}
	return holdings, err
}

func (r *FundResolver) lookupTargetFundName(ctx context.Context, targetCode string) string {
	if r == nil || r.fundRepo == nil || targetCode == "" {
		return ""
	}
	targetFund, err := r.fundRepo.GetFundByID(ctx, targetCode)
	if err != nil || targetFund == nil {
		return ""
	}
	return strings.TrimSpace(targetFund.Name)
}

func (r *FundResolver) buildTargetDisplayItem(
	ctx context.Context,
	targetCode string,
	targetName string,
	fallbackTargetType string,
	source string,
	isPrimary bool,
) domain.FundHoldingsDisplayItem {
	item := domain.FundHoldingsDisplayItem{
		ItemType:   domain.FundHoldingsDisplayItemTypeTargetFund,
		TargetType: fallbackTargetType,
		Code:       strings.TrimSpace(targetCode),
		Name:       strings.TrimSpace(targetName),
		WeightPercent: func() decimal.Decimal {
			if isPrimary {
				return decimal.NewFromInt(100)
			}
			return decimal.Zero
		}(),
		IsPrimary: isPrimary,
		Source:    source,
	}

	if r == nil || r.fundRepo == nil || targetCode == "" {
		return item
	}

	targetFund, err := r.fundRepo.GetFundByID(ctx, targetCode)
	if err != nil || targetFund == nil {
		return item
	}

	if strings.TrimSpace(targetFund.Name) != "" {
		item.Name = strings.TrimSpace(targetFund.Name)
	}
	if strings.Contains(strings.ToUpper(targetFund.Name), "ETF") {
		item.TargetType = domain.FundHoldingsDisplayTargetTypeETFFund
		return item
	}
	if strings.Contains(targetFund.Type, "index") || strings.Contains(targetFund.Type, "指数") {
		item.TargetType = domain.FundHoldingsDisplayTargetTypeIndex
		return item
	}

	item.TargetType = domain.FundHoldingsDisplayTargetTypeFund
	return item
}

// saveMapping saves a fund mapping to the database.
func (r *FundResolver) saveMapping(ctx context.Context, feederCode, feederName, targetCode, targetName, errorMsg string) {
	if r.mappingStore == nil {
		return
	}

	mapping := database.FundMapping{
		FeederCode: feederCode,
		FeederName: feederName,
		TargetCode: targetCode,
		TargetName: targetName,
		IsResolved: targetCode != "" && errorMsg == "",
	}

	if mapping.IsResolved {
		now := time.Now()
		if r.now != nil {
			now = r.now()
		}
		mapping.ResolvedAt = &now
	} else {
		mapping.ResolveError = errorMsg
	}

	if err := r.mappingStore.Save(ctx, &mapping); err != nil {
		log.Printf("⚠️ Failed to persist fund mapping %s: %v", feederCode, err)
	}
}
