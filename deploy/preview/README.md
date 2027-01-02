# 3.1 隔离验收环境

只用于测试，**不用生产库、生产环境文件或生产账户**。该目录不是 `deploy/backend` 更新器的安装包，不会更新 `current`。Compose 项目名固定为 `fundlive-rc31`。请先确认没有同名项目、卷或冲突端口；测试环境只允许通过本机回环或 SSH 转发访问。只有 API 发布到 `127.0.0.1:18973`，PostgreSQL 不发布端口。数据库仅连接内部网络，业务容器以非 root 账号运行，程序与档案只读，独立 `/samples` 持久化。邮件登录和量化队列未接入。

## 构建和首次启动

1. 在项目根目录从审核过的提交运行 `bash deploy/preview/build.sh /path/to/new-output /path/to/verified-pdfs`。脚本从 Git HEAD 取源码，忽略未提交改动。用 Go 校验全部管理人原件，输出不含 PDF 或密码的 Linux amd64 目录。记录本地 `sha256sum /path/to/new-output/SHA256SUMS`。通过已验证的 SSH 连接复制到**新建的独立目录**。对照本地清单摘要，再在目标目录运行 `sha256sum -c SHA256SUMS`。
2. 服务器须有 Compose、openssl 和受信的 `postgres:15-alpine` 镜像；直接使用本地审核过的镜像摘要，不自动拉取其他镜像。以下为**首次**启动，已有环境不能重新生成数据库密码、清空数据卷或替换已有留样目录。

```bash
set -eu
umask 077
test ! -e .env && test ! -e samples || exit 1
chmod 700 .
chmod 755 api crawler service.test check-accuracy disclosures
chmod 644 schema.sql disclosures/*.json
mkdir -m 700 samples
chown 65534:65534 samples
export RC_IMAGE="$(docker image inspect postgres:15-alpine --format '{{index .RepoDigests 0}}')"
case "$RC_IMAGE" in postgres@sha256:*) ;; *) exit 1;; esac
printf 'RC_IMAGE=%s\nRC_DB_PASSWORD=%s\nRC_SAMPLE_CODES=003095,110022\n' "$RC_IMAGE" "$(openssl rand -hex 28)" > .env
docker compose config -q
sh check-postgres.sh
docker compose up -d --wait --wait-timeout 75
codes=003095,003096,005827,009342,110022,007639,029367,019204
docker compose exec -T api /app/crawler --save-db --codes "$codes" --concurrency 2
docker compose exec -T api /app/crawler --save-db --history-only --history-days 90 --codes "$codes" --concurrency 2
docker compose restart api
```

`check-postgres.sh` 使用单独的无网络、无宿主端口、tmpfs 数据库，测试进程只共享其网络空间。测试库用随机名称，用完即销毁。默认普通 `go test` 会跳过 PostgreSQL 专项；开发分支 CI 和正式发布验证在临时 PostgreSQL 上另跑。不要将 `FUNDLIVE_QUALITY_TEST_PORT` 指向正在使用的数据库。

## 联调和运维

- 执行 `docker compose ps`、`curl -fsS http://127.0.0.1:18973/health`，版本提交须与 `REVISION` 相同，发布标识必须是 `staging-` 加七位短提交。`quality_scan=fresh` 仅代表巡检新鲜度，8 只样本不构成全市场目录。检查 `docker compose logs --tail=100 api` 时不要公开私有日志或环境文件。
- 北京时间交易日 14:55 至 15:00 前由 API 进程自动留样。`docker compose exec -T api /app/check-accuracy` 只读验证本地样本以及空间名额，详见[退出码](../../cmd/check-accuracy/README.md)。启动前的缺失日不会补写。收盘后另查 `/api/v1/fund/003095/accuracy`、`/api/v1/fund/110022/accuracy` 确认官方配对，不能用进程健康代替。名单和开关更改需重新创建 API 容器，保留原目录与卷。
- 若需显式探测公开行情源，可在有已核验季报的项目根目录运行 `FUNDLIVE_PREVIEW_FEEDS=1 go test -mod=readonly ./internal/service -count=1 -run '^TestAccuracyPreviewFeeds$' -v`。只检查这两只 2026Q3 样本的解析和日期，报告超龄需重新核验，不写快照。这不是交易窗口验收。
- 转发 `ssh -N -L 127.0.0.1:18974:127.0.0.1:18973 <已授权运维账户>`。本地在 `web/` 清空 `NEXT_PUBLIC_API_URL`，设置 `BACKEND_URL=http://127.0.0.1:18974`、`NEXT_PUBLIC_PORTFOLIO_LENS=true`，构建并启动 Next 于 `127.0.0.1:3191`。`RC_COMMIT=<REVISION 中的完整提交> node scripts/verify-rc31.mjs` 会以随机测试账号写入独立库并注销，保留测试流水。脚本只适用于该组固定季报、2026 年 12 月末净值和近期盘后行情，要求源码与服务版本一致、非生产发布标识，时间推移后需更新验收样本。可通过 `RC_SCREENSHOTS` 指定测试截图目录。不要用真实邮箱或真实交易记录。
- 停用：在该目录 `docker compose down`，**不加 `-v`**。回退仅替换已校验的隔离版制品，保持数据库和留样；更新档案只追加版本，复核原件后重启隔离 API。不要让正式更新器加载该目录。正式发布仍按[生产流程](../../docs/backend-cicd.md)另行验签及验收。
