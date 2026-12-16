# Fiora 稳固优化部署说明

本次不做 Go 重写，也不更换 Node.js 运行时。改动集中在上传文件持久化、MongoDB/上传文件备份、R2 异地备份、可信代理真实 IP、在线状态准确性和低风险数据库索引。

## 1. 先理解现有 `.env`

你当前的配置大致是：

```env
FIORA_JWT_SECRET=保留你原来的值
FIORA_DOMAIN=chat2.example.com
DisableRegister=false
FIORA_INVITE_CODE=
```

`FIORA_JWT_SECRET` 是登录令牌的签名密钥，不是 MongoDB 密码，也与代理真实 IP 无关。当前 Compose 中 MongoDB 没有设置账号密码，但它只连接内部 Docker 网络、没有公开端口；这次不贸然启用 MongoDB 鉴权，以免造成停机或旧数据无法连接。

再增加：

```env
FIORA_TRUST_PROXY_HEADERS=true
```

仅在所有能够访问 `chat:9200` 的来源都可信时启用此项。前提是 Caddy 必须覆盖客户端传入的 `X-Forwarded-For`；默认的 Caddy `reverse_proxy` 会管理这个请求头。若以后直接公开 9200，必须改回 `false`。

### 注册与临时组

开放临时注册时，服务端会创建独立的「临时组」。如果已有同名普通群，新建群的名称会追加序号。现有账号和群组保持原状。

| 注册方式 | 初始身份 | 可用会话 |
| --- | --- | --- |
| 不填邀请码或只填空格 | 待认证用户 | 仅临时组 |
| 填写有效邀请码 | 正式成员 | 默认群「休息室」，可添加好友、私聊和加入其他群 |
| 管理员创建账号 | 正式成员 | 同上 |

填写错误的邀请码会导致注册失败。默认开放临时注册。若 `FIORA_INVITE_CODE` 为空，所有自助注册账号均需认证。`DisableRegister=true` 会关闭两种自助注册方式，已注册用户仍可登录。

待认证用户保留用户名和密码，可在临时组发送消息和查看该组历史，不能主动退群或邀请他人。临时身份没有自动到期时间。普通成员无法搜索或加入临时组，管理员可搜索「临时组」并加入。

管理员可在网页的「管理员控制台 → 待认证账号」或新版 App 的「其它 → 查看待认证账号」中按用户名搜索。列表按注册时间从早到晚排列，每页 10 人。选择「通过认证」并确认后，账号将退出临时组并加入休息室，原有登录令牌继续有效。当前服务进程上的在线设备会自动重连。认证不会授予管理员权限。

首次部署时可以先注册，再用以下命令指定首位管理员。将 `USERNAME` 替换为已核实的用户名。命令会同时完成该账号的成员认证，执行后须重新登录。

```sh
docker compose exec chat yarn --cwd packages/bin script setAdmin USERNAME
```

### 临时用户配额

下表列出 Docker Compose 的可选环境变量。修改后需重建聊天服务容器。

| 环境变量 | 默认值 | 行为 |
| --- | --- | --- |
| `FIORA_ENABLE_TEMPORARY_USER` | `true` | 设为 `false` 后，新用户须填写有效邀请码，已有临时账号仍可登录和认证 |
| `FIORA_TEMPORARY_MESSAGE_LIMIT` | `15` | 每个临时账号每分钟允许的消息发送请求数，包括重试 |
| `FIORA_TEMPORARY_MAX_FILE_SIZE` | `5` | 单次上传上限，单位为 MiB |
| `FIORA_TEMPORARY_DAILY_UPLOAD_MB` | `50` | 每个临时账号 24 小时内的累计上传上限，单位为 MiB |

数值配置接受正整数。计数由 Redis 维护，同一账号的所有设备共享额度，时间窗口从首次计费开始。上传按解码后的字节数计量，写入存储前扣减额度。注册尝试按 IP 限制为每 10 分钟 10 次，通过参数和邀请码检查后，每个 IP 在 24 小时内可申请 3 个注册名额。关闭临时注册且未配置邀请码时，自助注册不可用。

### 密码与登录状态

管理员在网页「管理员控制台 → 重置用户密码」或 App「其它 → 重置用户密码」中填写用户名和新密码。新密码不能全为空白，按 UTF-8 编码最多 72 字节，首尾空格保留。旧版客户端未提交新密码时，请求会被拒绝。

用户自行改密或管理员重置密码后，系统会撤销该账号的旧登录令牌，并断开当前服务进程内该账号的所有连接。升级前签发的有效令牌可继续使用，直到账号改密或令牌到期。认证临时用户无需改密。

### 消息确认与重试

新版网页和 App 在服务端确认支持消息去重后启用重试。未收到发送回执时，客户端会在等待 10 秒或原账号重新连接后补发一次。30 秒内仍未收到回执时，客户端会提示检查聊天记录。关闭客户端不会保留待发送队列。

服务端使用消息集合的稀疏唯一索引 `requestKey` 对发送者和发送编号去重。已撤回消息保留去重记录并清空正文。同一编号提交不同内容会被拒绝。没有发送编号的旧客户端仍可发消息。

## 2. 第一次加上传目录挂载前，复制容器内旧文件

必须在重建 Fiora 容器前执行，否则新的空目录挂载会暂时遮住镜像或旧容器中的文件：

```sh
cd /opt/chat

mkdir -p \
  uploads/Avatar \
  uploads/BackgroundImage \
  uploads/FileMessage \
  uploads/GroupAvatar \
  uploads/ImageMessage \
  uploads/QQExpression

service=chat  # 旧版服务名为 fiora 时，在替换配置前改为 fiora
container_id=$(docker compose ps -q "$service")
public_root=/usr/app/fiora/packages/server/public

for directory in Avatar BackgroundImage FileMessage GroupAvatar ImageMessage QQExpression; do
  if docker compose exec -T "$service" test -d "$public_root/$directory"; then
    docker cp \
      "$container_id:$public_root/$directory/." \
      "./uploads/$directory/"
  fi
done
```

检查复制结果：

```sh
du -sh uploads/*
find uploads -type f | wc -l
```

不要把整个 `packages/server/public` 挂载出去，否则会遮住镜像中编译好的网页文件。本项目只挂载六个上传子目录。

## 3. 部署修改后的源码

先给当前镜像保留一个本地回退标签：

```sh
docker image tag \
  ghcr.io/ichinose520122/fiora:chat \
  ghcr.io/ichinose520122/fiora:chat-before-stability
```

如原服务名为 `fiora`，完成备份后使用原 Compose 文件停止该服务。将交付包内容上传到 `/opt/chat`，保留原来的 `.env`，然后执行：

```sh
cd /opt/chat
docker network inspect ichinose-proxy >/dev/null 2>&1 || docker network create ichinose-proxy
sh scripts/setup-storage.sh
docker compose config --quiet
docker compose build chat
docker compose up -d
docker compose ps
docker compose logs --tail=100 chat
```

确认六个挂载已经生效：

```sh
docker inspect "$(docker compose ps -q chat)" \
  --format '{{json .Mounts}}'
```

输出中应出现六个 `Type: bind`，目标分别是 `Avatar`、`BackgroundImage`、`FileMessage`、`GroupAvatar`、`ImageMessage` 和 `QQExpression`。

若需要回退代码镜像：

```sh
docker image tag \
  ghcr.io/ichinose520122/fiora:chat-before-stability \
  ghcr.io/ichinose520122/fiora:chat
docker compose up -d --no-deps --force-recreate chat
```

MongoDB、Redis 和六个宿主机上传目录不会因回退 Fiora 镜像而被删除。

## 4. 本地备份

运行：

```sh
cd /opt/chat
sh scripts/backup-local.sh
```

每次会创建：

```text
backups/<UTC 时间>/
├── mongodb.archive.gz
├── uploads.tar.gz
└── manifest.sha256
```

校验某次备份：

```sh
cd /opt/chat/backups/<UTC 时间>
sha256sum --check manifest.sha256
docker compose exec -T mongodb \
  mongorestore --archive --gzip --dryRun \
  < mongodb.archive.gz
```

脚本使用临时目录和最终原子改名；备份失败时不会留下一个看似完整的最终目录。并发任务遇到相同临时目录时会拒绝运行，不会互相删除文件。

脚本默认不自动删除旧备份。建议确认 R2 连续备份成功后，在 R2 控制台设置生命周期规则，例如保留 30 或 90 天；本地只保留你能接受的最近几份，避免磁盘被历史备份占满。

## 5. 备份到 Cloudflare R2

需要的是 R2 的 S3 凭据：

- Access Key ID
- Secret Access Key
- Account ID
- Bucket 名称

普通 Cloudflare API Key/API Token 不能直接替代这组 S3 凭据。令牌权限只给备份 Bucket 的 Object Read & Write。

在服务器创建 `/opt/chat/r2.env`，不要提交到 Git：

```env
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
R2_PREFIX=fiora-backups
```

执行：

```sh
chmod 600 /opt/chat/r2.env
cd /opt/chat
set -a
. /opt/chat/r2.env
set +a
sh scripts/backup-r2.sh
```

R2 脚本会先生成本地备份并校验 SHA-256，再上传。服务器装有 AWS CLI 时直接使用；没有时自动运行 `amazon/aws-cli:2` 容器。密钥只从环境变量读取。

每天 03:20 的 cron 示例：

```cron
20 3 * * * cd /opt/chat && set -a && . /opt/chat/r2.env && set +a && /bin/sh scripts/backup-r2.sh >> /var/log/fiora-backup.log 2>&1
```

先手工完整执行一次并在 R2 中确认三个文件都存在，再添加 cron。

## 6. 在线状态变化

- “服务器已连接/连接已断开”只表示浏览器与 Fiora Socket 服务的连接。
- “对方在线/对方离线”表示目标用户是否存在有效 Socket。
- 群组显示在线人数。
- 查询失败或服务器断开时显示“状态未知”，不再错误显示离线。
- 服务端用户和群组在线缓存为 10 秒。
- Socket 登录和断开时主动清除相关缓存。
- 仍保留一分钟轮询，作为保守的最终一致性兜底。

## 7. 数据库低风险优化

新增的都是非唯一索引，旧库即使已有重复数据也不会因此阻塞启动：

- `messages`: `{ to: 1, createTime: -1 }`
- `histories`: `{ user: 1, linkman: 1 }`
- `sockets`: `{ user: 1 }`
- `notifications`: `{ user: 1 }`
- `friends`: `{ from: 1, to: 1 }`

历史已读位置从“先查询、再写入”改成一次原子 `upsert`，并等待写入完成。唯一约束、重复数据清理和更激进的数据结构调整暂缓。
