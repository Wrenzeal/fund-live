# 3.1.5 收益日历

页面 `/holdings/calendar`，鉴权后请求 `GET /api/v1/user/holdings/calendar?month=YYYY-MM`。注册方式：`handler.ReturnCalendar(service.NewReturnCalendar(fundHoldingRepo, fundRepo))`。只读当前会话，拒绝缺少月份、非法月份、重复参数、账户参数和其他查询参数。返回 `APIResponse`；400 `INVALID_CALENDAR_MONTH`、401 `UNAUTHORIZED`、503 `CALENDAR_UNAVAILABLE`。成功和失败均为 `Cache-Control: private, no-store`。

## 录入已确认的赎回

确认单只在用户主动记录卖出时写入。前端有到账信息时调用 `POST /api/v1/user/holdings/:holdingId/sell/settled`，须同时提供 `redemption_net` 与 `redemption_fee`（十进制元字符串，最多 12 位整数和两位小数，零费用填 `"0"`），以及实际卖出 `shares` 或 `sell_all: true`，要求该笔有确认份额。老服务不认识专用路径时不能降级到普通卖出重试。都未填写时继续走 `/sell`，`amount` 始终是减少的成本，不是回款。不从备注或后续净值倒推旧记录。

## 数据和回溯

- `data.month` 是所选月，`today` 为北京时间日期。`days` 按自然日升序，`weeks` 为周一至周日与所选月的交集，`summary` 为月汇总。当月只计算截至当天的记录；尚未收盘的持仓日待核。休市依据 `internal/trading` 内置日历，不推算未覆盖年份。
- `days[].status` 为 `ready / unavailable / empty / closed / future`。只有 `ready` 带 `profit`，真实零收益是字符串 `"0.00"`。`previous` 为上个交易日；`opening / closing / purchases / dividends` 是期初市值、期末市值、买入本金、现金分红，单位元。有核平赎回时，`redemption_net / redemption_fee` 为当日到账净额合计与已扣费用合计，显式零费用为 `"0.00"`。`positions` 给出基金代码、起始流水 ID、期初期末份额和对应官方单位净值；`events` 给出当日有效流水 ID、基金代码及类型。核平的 `sell` 另带逐笔 `shares / nav / redemption_net / redemption_fee`，清仓后仍能回溯卖出份额与计价净值。页面可跳到流水详情，不返回原始备注、用户标识或整包元数据。
- 周、月分别按日汇总，`from / to` 为日历范围，`count / missing` 是可算与待核日数。任何待核日使该期间 `unavailable`，不返回部分合计；没有持仓日为 `empty`，休市、未来及无持仓不按零收益填充。
- 待核原因：`nav`（收盘或相邻净值不足）、`pending`（确认不足）、`confirmation`（确认与历史不匹配）、`cash_flow`（金额未核平）、`opening`（期初基线）、`redemption`（净额或费用缺失）、`redemption_mismatch`（金额无效或赎回未核平）、`ledger`（流水链不完整或尚不支持）、`limit`（超限）、`calendar`（交易日历未覆盖）。

## 核算边界

**日收益 = 期末市值 − 期初市值 − 买入本金 ＋ 现金分红 ＋ 赎回净额**。每笔市值按份额乘当日单位净值，以十进制银行家舍入到分；再汇总。只表示已记录持仓的变动，不含账户现金余额、不可见费用，不是券商对账单、收益率或到账承诺。

1. 从 `ListFundHoldings` 和 `ListFundHoldingTransactionsFiltered` 按持仓 ID 核对起始记录、每步成本与份额、最终持仓。流水每页 50，持仓或全历史流水超过 1000 条拒绝部分计算。不能按录入时间筛月份：补录可能晚于计价日。买入、卖出、分红按 `TradeAt` 和 `trading.ResolvePricingDate` 复核 `AsOfDate`，15:00 起或休市顺延；`CreatedAt` 只用于同日排序，不是确认或到账时间。
2. 买入须有已存份额、同日确认净值和日期，并与官方历史、本金除净值保留六位份额及反算金额一致。自动确认只更新持仓，故仅单条原始买入未写确认、持仓仍为同日同额自动确认时，允许读取该持仓的已存确认。不能仅凭历史净值给待确认流水补份额。以确认净值日复盘，不声称还原当时何时获知确认。追加是新持仓，净值不变时新增市值与本金抵消。
3. `opening` 只建份额基线，不用剩余成本代替市值。快照日无收益，休市登记后首个交易日也不跨越快照推算。后续要求上个交易日和当日的同基金正净值，按 `GetFundHistoriesByLookupKeys` 精确匹配，不沿用旧值、不根据涨幅倒算、不读估算、不触发确认或爬虫。
4. 现金分红按流水金额加一次；红利再投核对金额、份额和同日净值，只增加份额。卖出 `Amount` 是移除成本，`ConfirmedNav` 可继承原买入，均不作为赎回款依据。仅 `sell` 读取成对元数据 `redemption_net`（实际到账净额，正数元）、`redemption_fee`（已扣赎回费，非负元）。写入端只在明确卖出份额或全卖时接受；读取端复用写入金额格式，最多两位小数，不把缺失费用当零。
   - 逐笔验证 `净额 + 费用 = 四舍五入到分(卖出份额 × 计价日同基金官方单位净值)`，包括清仓。两笔相反差额不能抵消。只加到账净额，不再减费。按计价日归属，不推断实际到账时间。例：期初 100 元，卖 10 份，当日净值 3.0006，到账 29.64 元、费用 0.37 元，合计 30.01 元；期末 120.02 元，当日收益 49.66 元。
   - 没填、单边、金额无效、缺净值或不平，卖出日和覆盖该日的周、月不出收益。若份额和成本链独立核平，部分卖出后仍可计算剩余份额；全卖期末为零，次日起不再计价。未知元数据、手续费份额调整和不明差额均不猜测。
5. 跳过作废原单及同笔匹配的自动冲正标记，仍核对实际余额；单纯作废不等于已回滚。校正、调整、删除或无法还原的变更可能使整笔持仓自起始日待核；缺失起始记录、存在关联历史删除标志、重复流水或无法归属时，整月不算。不以其他持仓的局部结果冒充组合收益。
6. 这是按当前可读记录重建的历史，不是冻结快照。各仓储读取不是同一数据库事务；无法察觉完全消失且不留痕的流水或账户外事件。页面使用 `no-store`，切月、切账户、重新校验身份时卸载旧结果并取消请求；不写浏览器存储。隐藏金额时也隐藏明细。页面继承私有区域并显式 `noindex, nofollow`。

## 验证入口

- Go：`go test ./internal/service ./internal/handler -run ReturnCalendar -count=1`，真实内存仓储和业务写入方法覆盖追加、跨月、期初、分红、赎回、作废与冲正、缺失记录、费用差额、分页及鉴权。
- `web/` 内定向 ESLint：`node ./node_modules/eslint/bin/eslint.js src/app/holdings/calendar tests/e2e/return-calendar.spec.ts`。
- 浏览器用例 `web/tests/e2e/return-calendar.spec.ts` 仅使用合成数据，覆盖游客、切换账户、部分赎回和清仓明细、净额及费用遮罩、日、周视图、流水链接、切月重试及 360 / 1280 宽度，由集成方运行。
