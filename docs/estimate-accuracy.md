# 3.1.6 估值误差报告

`/fund/{六位份额代码}/accuracy` 读取 `GET /api/v1/fund/:id/accuracy`。只核对服务器当时冻结的固定方法估值，不评价个人收益，也不是详情页任意时间、任意行情源的历史回放。

## 启用与边界

默认关闭。启动 Go 服务前同时设置，例如：

```powershell
$env:ESTIMATE_ACCURACY_DIR = 'D:\FundLiveData\estimate-accuracy'
$env:ESTIMATE_ACCURACY_FUNDS = '000001,003095'
```

- 示例代码仅演示格式，不保证有合格持仓。最多 12 个六位代码，列表非法则整体关闭。仅为配置中的份额采样和读取，移出名单不会删文件。使用可信的单机持久目录，限制为服务账号可写，避免项目、静态资源或临时目录。配置按启动时读取，无数据库迁移。`Start(ctx)` 可随服务取消，GET 不触发采样、预热、分时回填或净值写入。
- 按项目交易日历覆盖年份、北京时间 **[14:55, 15:00)** 尝试，30 秒一次、并发最多 4、单份额单次最多 10 秒。服务需在窗口运行，时钟应准确。每天只认第一笔合格记录。跨收盘、休市、日历未知、网络失败均不补采；具体失败看服务日志 `estimate accuracy skipped`。无失败日志存档时只报「未取得事前留样」，不推断具体故障。
- 只追加 `<目录>/<份额>/YYYY-MM-DD.json`，每份额最多 512 个目录项，每条最多 2 KiB。独占新建、写入并同步；同日并发、重启或残缺文件均不覆盖。满额停止，超限拒读，不自动清理。维护时停服务、备份完整目录，在窗口外归档老文件，保留足够历史和当日文件；归档部分不参与报告。目录和系统时钟是信任边界，不能防管理员改写或伪造，不支持多机各自写一份再合并。

## 证据和口径

1. `cn-direct-weighted-v1` 只读本份额仓库内 1–50 条直接披露境内股票。须同一已结束季度、距采样日不超过 150 天，代码与市场一致、不重复、权重为正且合计不超过 100%。不借其他份额、联接目标、QDII、境外持仓或估值配置。没有报告期的内存演示数据不会入样。覆盖率是参与股票的披露权重之和，不是当前仓位。
2. 采样前直读天天基金 `pingzhongdata/{id}.js`，要求 `fS_code` 相符、`Data_netWorthTrend` 最新一条恰是前一交易日且单位净值为正。当日已发布、未来或过期基准均拒绝。再读腾讯 `qt.gtimg.cn`，全量校验代码、交易所、现价、昨收与源时间（字段 30），时间须在采样窗口内、不晚于冻结时刻、最老不超过 90 秒。复用 `buildEstimateSnapshotFromQuotes` 计算权重归一化涨跌幅，冻结来源、方法、基准、持仓期、数量、覆盖、行情时间范围和留样时间。
3. 现有分时可能经 `ReplaceTimeSeriesByDate` 回填或盘后对齐，常规行情 `UpdatedAt` 可能只是接收时间，已存 `DailyReturn` 可能由净值差推算。三者均不能作为本报告的配对证据。读取时重验留样结构、时间、份额及方法；不导入旧数据。
4. 收盘后再次读取同一份额源，按北京时间净值日精确匹配。要求日期严格递增、无未来日期、前一条日期和净值均与冻结基准相符，使用明确的数字 `equityReturn`（包括 0），跳过分红等 `unitMoney` 事件。官方源仅进程内缓存 5 分钟，失败缓存 30 秒，跨收盘切换；源失败不给旧缓存充数。官方修订可能改变报告，不修改事前记录。

## 响应

沿用 `success/data/error`。400 非法代码，404 份额不存在，503 仓库或留样目录读取失败。200 的 `status` 为 `disabled`、`not_tracked`、`no_sample`、`active` 或 `full`。`as_of` 为报告时间，`official_checked_at` 是核验时间而非发布时间。

`rows` 按日期倒序，从最新已收盘交易日回看至第 30 个有效配对或首个留样文件日；当日已留样未收盘另标 `pending_close`。`missing` 按原因累计：`no_sample` 无留样、`invalid_sample` 留样无效、`official_unavailable` 无法核验来源、`missing_official` 无同日净值、`incomparable_return` 无明确可比涨跌幅、`base_mismatch` 基准不符。缺配不进分母，不用相邻日替代。

- `sample.estimate_percent`、`official_percent` 为百分数；`error_pp` = 估算 − 官方，单位为百分点。例：+1.2% 与 −0.3% 相差 +1.5 个百分点。
- `mean_absolute_error_pp`、`max_absolute_error_pp` 分别对绝对误差求均值和最大值。`direction_match_percent` 是符号相同的比例（百分数），涨、跌、平三态独立。小数由 Go decimal 输出为字符串。
- `sample_count < target` 时 `insufficient=true`；没有有效样本时三项汇总为 `null`，不输出排名或虚假零值。

回归：`go test ./internal/service ./internal/handler -run EstimateAccuracy -count=1`。页面场景见 `web/tests/e2e/estimate-accuracy.spec.ts`。

运行检查：在与采集服务相同的目录配置下使用 [check-accuracy](../cmd/check-accuracy/README.md)。只查本地文件，不读账本或联网；首次启用前的交易日缺样仍然显示缺失，不要补造。隔离验收环境的构建、测试和停用见[操作说明](../deploy/preview/README.md)。
