# FundLive 后端持续交付与服务器接入

**边界：** GitHub 发布成功只表示可信制品已生成。只有目标服务器安装了更新器、切换版本后本地和公网 `/health` 的 `commit` 与 `release_id` 都匹配，才表示 API 已上线。前端仍由 Vercel 发布，不要在同一台服务器再装应用仓库的 Actions Runner。

## 首次接入已有生产机

仅适用于未由更新器管理的旧版 `2026.11.03-holding-opening`、Ubuntu x86_64、systemd、PostgreSQL。初次安装前请在云服务商控制台核实 SSH 主机指纹、服务器身份、线上版本、备份及恢复能力。不要把密码或私钥放进仓库、Actions 或聊天。建议使用已验证的密钥登录；修改凭据前保持可用的控制台会话。

1. 检查 `systemctl status fund-live-backend --no-pager` 与 `curl -fsS http://127.0.0.1:13896/health`。API 用 `fundlive` 用户运行，`ExecStart=/opt/fund-live/fund-live-backend`，crawler 位于同目录。程序与目录应归 root 管理，不允许组或其他人写入。若实际拓扑不同，先核实，不要盲目替换 unit 或递归改权限。
2. 需要 `/usr/bin/python3` 3.10+、curl、GNU tar、busctl、sha256sum 和支持 `gh attestation verify --bundle --source-digest --source-ref --signer-workflow --deny-self-hosted-runners --predicate-type` 的 [GitHub CLI](https://github.com/cli/cli/blob/trunk/docs/install_linux.md)。缺少时按官方软件源说明单独安装，无需 `gh auth login`。允许访问 GitHub API、Release 存储及签名信任根服务；无需新开入站端口。
3. 从已审核的仓库版本将 `scripts/bootstrap-fund-live.sh` 复制到服务器仅 root 可写目录。此文件固定首版更新器的提交和摘要；不接受网络返回的脚本直接交给 shell。以下为服务器命令，第一次只预检，第二次才安装。首次运行安排维护窗口，先完成备份。

```bash
sudo bash /root/bootstrap-fund-live.sh
sudo bash /root/bootstrap-fund-live.sh --enable
sudo systemctl list-timers fund-live-updater.timer --no-pager
```

安装后，原始 API 与 crawler 副本位于 `/opt/fund-live/releases/0/`，两个旧入口转为 `current/` 下的符号链接。原有 API unit、Nginx、环境文件和数据库不由更新器改写。更新器脚本位于 `/usr/local/lib/fund-live/updater.py`。第一次计时约两分钟，之后每五分钟检查一次；首次更新会获取当时最新的可信后端版本，而不是锁定在安装器的版本。单实例重启有短暂中断，已启动的 crawler 在下次运行时使用新版本。

## 发布和核验

3.0.0 的 `/health` 返回产品版本 `3.0.0`。已接入的生产机仍按制品 `commit` 和 `release_id` 核验，不用重新引导或修改更新器的旧版常量。检查 API 域名与站点代理 `/health` 均匹配后，另查 `quality_scan` 是否转为 `fresh`；它不是进程就绪条件。Vercel 上确认 `/about#quick-start`，匿名回访 `/fund/005827`、`/?fund=029367`、`/fund/019204` 与 `/watchlist`。本次收尾不迁移数据库，前端兼容无 `activity` 的旧快照。

- [Backend release](../.github/workflows/backend-release.yml) 对相关 Go、数据库、打包和更新器改动做测试。PR 只测试构建；仅本仓库 `main` 推送或手动选择 `main` 才能发布。前端、普通文档不触发该工作流。原 self-hosted 工作流移除了后端目标，手动前端和量化任务默认关闭，只有显式设置 `ENABLE_LEGACY_DEPLOY=true` 才可用。
- GitHub 托管构建机跑 Python 更新/回滚测试、systemd unit 校验、Go test/vet 和模块校验，输出 Linux amd64 包。独立发布作业签发并验证来源证明，发布 `backend-<run_id>-<完整提交>`。请在仓库启用 `main` 保护和工作流变更审核；验签证明构建来源，不代替代码审核。
- `fund-live-backend-linux-amd64.tar.gz` 仅含 API、crawler、`manifest.json`；`SHA256SUMS` 校验业务包，`provenance.json` 绑定两个压缩包。`fund-live-updater.tar.gz` 只供人工审核安装，运行中的更新器不会用业务包自更新。后续升级更新器需重新审核并更新引导脚本中固定的提交、run ID 和摘要。
- `check` 只核对候选版本，不激活；`update` 和 timer 共用排他锁。失败、锁冲突、网络不可达时看日志。无更新或已隔离的旧版本不会重启。确认健康还需核对 `commit` 和 `release_id`，不能只看 HTTP 200。

```bash
sudo python3 -I /usr/local/lib/fund-live/updater.py status
sudo python3 -I /usr/local/lib/fund-live/updater.py check
sudo systemctl start fund-live-updater.service
sudo journalctl -u fund-live-updater.service -n 50 --no-pager
curl -fsS http://127.0.0.1:13896/health
curl -fsS https://api.fund.wrenzeal.top/health
curl -fsS https://fund.wrenzeal.top/health
```

## 降级、回滚与恢复

`/opt/fund-live/.update-state.json` 记录当前、前一版、最高尝试编号和未完成切换。更新器在切换 `current` 前记录待办，新 API 启动失败、版本错配或健康异常时尝试恢复旧版。进程被中断则下次优先恢复；恢复也失败时保持待恢复状态，需人工检查日志。保留最近五个安装目录及受保护版本。失败或人工回滚后不会再次自动安装相同或更小的 run ID；需要发新版本时使用 **Run workflow** 创建新运行，不能只重跑旧 run。

```bash
sudo systemctl disable --now fund-live-updater.timer
# 先确认 updater.service 不在运行，且上一个 API 兼容当前数据库。
sudo systemctl is-active fund-live-updater.service
sudo python3 -I /usr/local/lib/fund-live/updater.py rollback
curl -fsS http://127.0.0.1:13896/health
# 原因排除、确认下一次发布安全后再恢复定时检查：
sudo systemctl enable --now fund-live-updater.timer
```

## 数据库变更

`manifest.json` 的 `schema_sha256` 对该提交的 `internal/database/` 和 `scripts/sql/` 两个版本树计算摘要。与当前已批准基线不同则拒绝切换，后续普通提交也不会绕过。它是保守的代码变更检测（包括目录内测试），不是数据库实测，不覆盖其他路径中的动态 SQL。更新器不会自动执行 SQL；应用启动时原有的数据库初始化检查和种子写入仍存在。迁移与 API 必须向后兼容，必要时先禁用 timer、备份、分阶段发布。已有库不要重跑空库脚本。

仅在人工核对完整差异、备份数据库、完成所需升级并确认旧程序可以回退后，指定候选提交批准一次：

```bash
sudo python3 -I /usr/local/lib/fund-live/updater.py update --approve-schema <完整40位提交>
```

该参数不会执行迁移，也不能跳过验签。程序回滚不会还原数据库。高风险财务逻辑变更请在合并 `main` 前审核并按需暂停计时器，更新器不会自动判断业务风险。
