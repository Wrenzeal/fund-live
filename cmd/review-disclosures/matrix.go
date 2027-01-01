package main

import (
	_ "embed"
	"fmt"
	"html/template"
	"io"
	"strings"
	"time"

	"github.com/RomaticDOG/fund/internal/service"
	"github.com/shopspring/decimal"
)

//go:embed matrix.html
var matrixPage string

func pct(v decimal.Decimal) string { return v.StringFixed(2) + "%" }
func timeLabel(t time.Time) string {
	return t.In(time.FixedZone("CST", 8*3600)).Format("2006-01-02 15:04:05")
}
func changeLabel(v decimal.Decimal) string {
	if v.IsZero() {
		return "与上季持平"
	}
	verb := "增加"
	if v.IsNegative() {
		verb = "减少"
	}
	return verb + " " + v.Abs().StringFixed(2) + " 个百分点"
}

func renderMatrix(out io.Writer, m service.DisclosureMatrix) error {
	// The two mirrored cells select one canonical pair and one detail panel.
	cells := make([][]int, len(m.Nodes))
	for i := range cells {
		cells[i] = make([]int, len(m.Nodes))
	}
	selected := 0
	for i, p := range m.Pairs {
		cells[p.Left][p.Right] = i
		cells[p.Right][p.Left] = i
		best := m.Pairs[selected].Current.Weight
		if w := p.Current.Weight; w != nil && (best == nil || w.GreaterThan(*best)) {
			selected = i
		}
	}
	funcs := template.FuncMap{
		"signed": func(v decimal.Decimal) string {
			if v.IsPositive() {
				return "+" + v.StringFixed(2)
			}
			return v.StringFixed(2)
		},
		"minWidth": func(n int) int { return 36 + 62*n },
		"sides": func(r service.DisclosureComparison) []service.DisclosureSide {
			return []service.DisclosureSide{r.Left, r.Right}
		},
		"pct": pct, "timeLabel": timeLabel, "change": changeLabel, "join": strings.Join,
		"letter": func(i int) string { return string(rune('A' + i)) },
		"tone": func(v decimal.Decimal) string {
			if v.IsZero() {
				return "zero"
			}
			return fmt.Sprintf("level-%d", min(5, 1+v.IntPart()/10))
		},
		"status": func(status string) string {
			switch status {
			case "pending":
				return "新版待复核"
			case "missing-report":
				return "缺少本期重仓表"
			case "unverified":
				return "本期关系未核实"
			default:
				return "资料不足"
			}
		},
	}
	t, err := template.New("matrix").Funcs(funcs).Parse(matrixPage)
	if err != nil {
		return err
	}
	return t.Execute(out, struct {
		service.DisclosureMatrix
		Cells    [][]int
		Selected int
	}{m, cells, selected})
}
