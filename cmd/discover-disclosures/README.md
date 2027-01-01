# 3.1.1 季报公告候选发现（只读）

从仓库根目录运行，参数放在代码前。向 stdout 输出一份 JSON；如需保存，由调用方重定向到档案目录之外的新文件。

```sh
go run -mod=readonly ./cmd/discover-disclosures -as-of 2026-10-31 -period 2026-09-30 005827 110022
go run -mod=readonly ./cmd/discover-disclosures -as-of 2026-10-31 005827 > leads.json
```

- 必填 `-as-of YYYY-MM-DD`，按列表公布日（含当天）过滤。可选 `-period YYYY-MM-DD` 指定不晚于观察日的季末。仅接受 1–8 个六位 ASCII 数字代码，保留前导零，按首次出现顺序处理，重复代码只查一次。
- 复用东方财富基金公告 `JJGG`，仅查分类 3、6 各第一页，每页最多 8 条。串行、无应用层重试，每次请求限 5 秒、响应体限 1 MiB，整批共享 30 秒请求预算。不接受外部 URL，不跟随重定向，不访问公告详情或 PDF，不读账户、不连数据库、不写档案。
- `results` 按代码列出请求数、成功数、状态及 `candidates`。`found` 表示有候选，`empty` 表示两页成功但筛后为空，`partial` 表示部分失败（保留成功页候选），`failed` 表示无成功页。缺失或空值 `Data`、接口报错、代码不符或行数据损坏均视为整页失败；`Data: []` 是成功。出现失败或超时仍输出结果及 `error`，并以非零状态退出；参数错误不发请求、不输出 JSON。诊断写 stderr。
- 仅从标题推断季度，例如“2026年第3季度报告”“2026年三季报”。跳过摘要、提示公告、未识别或多重匹配的标题、公布日早于季末的记录。保留原题、公布日、来源及公告 ID；仅 `AN` 加数字生成详情链接，其余回退至该基金公告列表。每个代码内按公告 ID 去重，无 ID 时按公布日与去空白标题去重，不按季度合并。
- `review` 始终为 `pending`。`revision_hint` 仅提示更正、修订等字样，不决定版本或取代原公告。**这不是可导入的归档文件**。请另行核对管理人原件、份额关系、报告期、修订顺序、页码和指纹，再按 [人工归档流程](../archive-disclosures/README.md) 操作。

观察日只筛选本次取得的近期页面，不重建历史快照，也不证明当日某时已可见。标题可能误判、漏判，列表会滚动；空结果不代表未披露，不保证全市场覆盖。

离线测试（模拟公告响应）：

```sh
go test -mod=readonly ./cmd/discover-disclosures ./internal/service -run '^Test(Discover|DisclosureNotice)' -count=1
```
