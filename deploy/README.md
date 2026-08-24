# quiet 部署与备份

## Docker Compose

在仓库根目录执行：

```sh
QUIET_AUTH_TOKEN='replace-with-a-long-random-token' docker compose -f deploy/docker-compose.yml up -d --build
curl http://127.0.0.1:8080/healthz
curl -H "Authorization: Bearer $QUIET_AUTH_TOKEN" http://127.0.0.1:8080/v1/stream
```

本地开发可以省略 `QUIET_AUTH_TOKEN`，服务端会保持未认证状态。生产环境应设置长随机 token，并只通过 TLS 反向代理暴露服务。

## 直接运行

```sh
go build -trimpath -o quiet-server ./cmd/quiet-server
QUIET_AUTH_TOKEN='replace-with-a-long-random-token' ./quiet-server -addr 127.0.0.1:8080 -data /var/lib/quiet
```

服务端会在 data 目录中自动创建 SQLite 数据库、迁移表和 `attachments/`。SQLite 与附件目录应放在持久磁盘，进程使用单实例即可。

## 完整备份

`quiet-backup` 会建立一个新的目录，包含：

- `database.sqlite`：SQLite `VACUUM INTO` 快照；
- `contents.jsonl`：包含已删除内容的 JSONL；
- `markdown/<content-id>.md`：每条内容的 Markdown/纯文本投影；
- `attachments/`：附件原文件；
- `manifest.json`：文件布局、数量和生成时间。

```sh
go run ./cmd/quiet-backup -data ./data -output ./backups/$(date +%Y%m%d-%H%M%S)
```

目标目录必须不存在；建议使用 cron/systemd timer 写入带日期的新目录，再由外部程序加密并复制到异地存储。恢复时先停止服务，将 `database.sqlite` 与 `attachments/` 放回同一 data 目录，再启动服务。
