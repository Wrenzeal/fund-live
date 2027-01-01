package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/domain"
	"github.com/go-resty/resty/v2"
)

// LoadDisclosureNotices reads only the first regular-report and miscellaneous
// pages (corrections may be separate notices). Never follow links or redirects.
func (s *FundNoticeSource) LoadDisclosureNotices(ctx context.Context, code string) ObservationNoticeBatch {
	var b ObservationNoticeBatch
	if !isObservationFundCode(code) {
		b.Err = errors.New("invalid disclosure fund code")
		return b
	}
	// Share the transport, not the redirect/retry settings of the live client.
	client := resty.New().SetTransport(s.client.GetClient().Transport).
		SetHeader("User-Agent", "Mozilla/5.0").SetTimeout(5 * time.Second).
		SetRedirectPolicy(resty.NoRedirectPolicy()).SetResponseBodyLimit(1 << 20).
		OnAfterResponse(checkDisclosureResponse)
	source := FundNoticeSource{client: client}
	for _, category := range []string{"3", "6"} {
		if err := ctx.Err(); err != nil {
			b.Err = errors.Join(b.Err, err)
			break
		}
		items, err := source.fetchNoticePage(ctx, code, category)
		if err == nil && (items == nil || len(items) > 8) {
			err = errors.New("invalid disclosure page")
			items = nil
		}
		var page []domain.FundObservationNotice
		for _, item := range items {
			date := strings.TrimSpace(item.PublishDate)
			if _, e := reviewDay(date); e != nil || item.FundCode != code || strings.TrimSpace(item.Title) == "" {
				err = errors.New("invalid disclosure notice")
				break
			}
			id := strings.TrimSpace(item.ID)
			url := "https://fundf10.eastmoney.com/jjgg_" + code + ".html"
			if strings.HasPrefix(id, "AN") && observationDigits(id[2:]) {
				url = "https://fund.eastmoney.com/gonggao/" + code + "," + id + ".html"
			}
			page = append(page, domain.FundObservationNotice{
				ID: id, Title: item.Title, Scope: "fund", PublishedAt: date,
				SourceName: "东方财富基金公告", SourceURL: url,
			})
		}
		if err != nil {
			err = fmt.Errorf("category %s: %w", category, err)
		} else {
			b.Notices = append(b.Notices, page...)
		}
		b.recordRequest(err)
	}
	return b
}

// HTTP 200 alone is not evidence of a successful (possibly empty) list.
func checkDisclosureResponse(_ *resty.Client, r *resty.Response) error {
	if !r.IsSuccess() {
		return fmt.Errorf("notice source HTTP %d", r.StatusCode())
	}
	body := r.String()
	if strings.HasPrefix(body, "jQuery(") && strings.HasSuffix(body, ")") {
		body = body[len("jQuery(") : len(body)-1]
	}
	var result struct{ ErrCode int }
	if json.Unmarshal([]byte(body), &result) != nil || result.ErrCode != 0 {
		return errors.New("invalid disclosure response or source error")
	}
	return nil
}
