# 估值留样运行检查

只读检查本机留样文件，不启动服务、不读账户或数据库、不请求行情和官方净值，也不创建目录、补采、修复或清理。**通过只说明最近应采日的本地文件合格且目录尚有名额**，不证明进程在线、可写、历史连续或已与官方数据配对。

## 使用（PowerShell）

在仓库根目录构建，要求本机已有 Go 工具链和模块缓存。用编译出的程序获取原始退出码，不用 `go run` 判断 `1` 和 `2`。

```powershell
$env:GOTOOLCHAIN = 'local'
$env:GOPROXY = 'off'
$env:GONOPROXY = 'none'
$env:GOSUMDB = 'off'
$env:GOAUTH = 'off'
$env:GOVCS = '*:off'
go build -mod=readonly -o .\check-accuracy.exe ./cmd/check-accuracy
.\check-accuracy.exe -h

# 仅示例：在独立检查进程中使用与采集服务一致的本机目录和白名单。
$env:ESTIMATE_ACCURACY_DIR = '.\local-samples'
$env:ESTIMATE_ACCURACY_FUNDS = '000001,003095'
.\check-accuracy.exe -as-of '2026-12-14T15:00:00+08:00'
$LASTEXITCODE
```

- 两个变量均未设置时为 `disabled`，不尝试发现或读取其他配置。只设一项、代码不是六位数字或名单超限时为 `invalid_config`。沿用采集服务白名单（最多 12 个份额），按代码排序。只输出配置中的份额代码、状态、日期和计数，不输出路径、文件名、原始错误或样本内容。
- 只使用可信的本地普通目录，示例相对路径按当前工作目录解析。不要使用网络挂载、云同步占位文件、链接或可被其他人替换的目录。命令拒绝 UNC、URL、目录链接及 Windows 非本地卷；其他平台的挂载性质由操作者保证。检查不会测试写权限。
- `-as-of` 可省略，默认当前时间；指定时使用带时区的 RFC3339。`as_of` 和日期按北京时间。`expected_date` 为最近已收盘交易日：交易日 **15:00 起**检查当天，之前或休市时检查上一交易日。日期、应采日或其净值基准日超出项目日历覆盖时不猜测。

## 读取结果

检查结果为一行 JSON。`funds[].status` 只评价 `expected_date`：`captured` 是通过原留样解析器的记录，`missing` 是不存在（包括目录未创建），`invalid` 是文件存在但未通过校验。`last_valid_date` 是不晚于检查时点的最近有效留样日，无则省略；不能替代应采日。在交易日 `[14:55,15:00)`，`in_window` 为真，另列当日 `window_status`：`pending` 尚可采集、`captured` 已采、`invalid` 未通过校验。窗口内未采不提前判缺，已采也不能掩盖上一日缺失。

`entries` 计入份额目录下所有当前目录项，含无关文件和子目录；`remaining` 是距 `entry_limit`（512 项）的余量，不是磁盘可用字节。满额仍校验当日样本，但余量为 0；超限 `over_limit` 拒绝解析，`entries` 为 `null`、余量为 0。读失败 `read_error` 的计数为 `null`。指定历史时点也按当前磁盘内容校验，不还原历史目录；与采集并发时不是原子快照，建议收盘后复查。

| 退出码 | 含义 |
| --- | --- |
| `0` | `ok`：所有白名单份额应采日有效且有余量，窗口内无非法记录。`-h` 单独显示帮助也返回 0。 |
| `1` | `unhealthy`：应采日缺失或非法、窗口内已有非法记录、目录满额或超限。 |
| `2` | `disabled`、`invalid_config`、`invalid_directory`、`calendar_unknown`、`read_error` 或参数/输出错误。读失败优先于其他份额告警；参数错误仅向标准错误输出用法。 |

离线回归（沿用上面的 Go 环境变量）：

```powershell
go test -mod=readonly -count=1 ./cmd/check-accuracy ./internal/trading
go test -mod=readonly -count=1 -run '^TestEstimateAccuracy' ./internal/service
```
