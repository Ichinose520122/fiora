# Fiora 备份恢复演练

`scripts/backup-local.sh` 生成 MongoDB 归档、上传目录归档和 SHA-256 校验清单。`scripts/backup-r2.sh` 上传同一组文件。曲库、部署配置、Pixiv 和网易云账号、Redis 与网关卷按[持久化数据清单](../README.md#持久化数据)单独备份。

## 准备隔离环境

在独立主机或虚拟机中准备一份 Fiora 部署，使用单独的数据卷、上传目录、Compose 项目名和验证域名。使用备份对应的 Fiora 镜像版本。配置新的 JWT 密钥和验证域名，并关闭公开注册。需要核对音乐、Pixiv 或 Watch 的恢复状态时，使用对应备份与隔离的外部服务配置。

将同一批次的 `manifest.sha256`、`mongodb.archive.gz` 和 `uploads.tar.gz` 放到同一个目录。如果备份位于 R2，先将三份文件完整下载到本地。以下命令在隔离主机的新部署目录执行，并以默认数据库名 `fiora` 为例。

## 校验并恢复

```sh
set -eu
backup_dir=/path/to/backups/20261211T010000Z
export COMPOSE_PROJECT_NAME=fiora-restore

(cd "$backup_dir" && sha256sum -c manifest.sha256)
sh scripts/setup-storage.sh
docker network inspect ichinose-proxy >/dev/null 2>&1 || docker network create ichinose-proxy
docker compose up -d --wait mongodb redis
docker compose exec -T mongodb mongorestore --gzip --archive --nsInclude='fiora.*' --stopOnError \
  < "$backup_dir/mongodb.archive.gz"
tar -xzf "$backup_dir/uploads.tar.gz" -C uploads
docker compose pull
docker compose up -d --no-build
```

归档导入应在干净的数据库中执行。自定义数据库名的部署需要同步调整 `--nsInclude` 和隔离环境的 MongoDB 连接配置。若恢复中断，重新准备干净的演练环境再试。恢复账户登录前，按[主站 HTTPS 配置](../README.md#配置主站-https)为验证域名启用 HTTPS。

## 验收

- 用备份中已有的测试账号登录，确认可以打开预期的群组和私聊。
- 核对备份时间点之前的聊天记录和撤回状态。打开至少一条图片消息并下载至少一个文件，确认 MongoDB 记录与上传目录对应。
- 记录备份时间、镜像标签、校验结果和各项抽查结果。需要迁移生产数据时，以通过上述检查的归档作为恢复基线。
