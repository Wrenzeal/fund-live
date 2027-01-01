# 人工复核披露批量归档（3.1.1）

从仓库根目录运行，三个参数均为已存在且互不相同的受信本地目录：

```sh
go run -mod=readonly ./cmd/archive-disclosures -candidates ./reviewed -pdf-dir ./originals -archive ./docs/contracts/fund-disclosures
```

默认 `dry-run` 只列出新增文件和跳过数量。确认后在同一命令末尾加 `-apply`，工具会重新校验再追加。候选目录只放 `<id>.v<版本>.json`，每个新增版本在原件目录提供同名 `.pdf`。仅归档 JSON，不下载、不连数据库。

- 先独立校验非空历史，再按 `service.LoadDisclosureArchive` 校验合并档案。新系列从 v1 开始，修订连续追加。已有文件仅逐字节一致时跳过，无需历史 PDF。新增必须已人工标记 `verified` 且 PDF 的 SHA-256 与记录相符；工具不修改审核状态，不判定原件真伪或追溯已被改写的合法历史，请保留版本控制审查。
- `-apply` 用档案内 `.archive-disclosures.lock` 目录互斥并暂存，依赖本地文件系统支持硬链接，逐文件发布不覆盖。普通发布失败时尝试撤回本次新增；不保证整批原子可见或断电恢复。运行中不要用其他程序改写目录。异常中断后先确认没有写入进程，核对档案和遗留锁目录，移走锁目录后用原批次重新预演。
