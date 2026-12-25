# Fiora · Ichinose Custom

基于 [Fiora](https://github.com/yinxin630/fiora) 的自用聊天站，维护分支为 **`ichinose-custom`**。服务端与网页使用 Docker Compose 部署，原生 Android App 源码位于 `packages/app`，构建与使用方法见 [App 说明](packages/app/README.md)。

支持群聊、私聊、表情收藏、图片与文件消息，以及每个聊天独立的“一起听”房间：点歌队列、空闲歌单顺序 / 随机播放、歌词、旋转封面和个人音量。聊天框支持命令补全与 `/pixiv` 发图，并可通过 `/watch` 进入独立部署的 [Fiora Watch](https://github.com/Ichinose520122/fiora-watch) 影院。

## 8 位 UID 登录

所有账号都有固定的 8 位数字 UID。网页版可在「个人信息设置」查看，App 在个人页头像旁显示。点登录页的「用 UID 登录」，输入 UID 和原密码即可。原来的用户名登录继续有效，数字用户名和 UID 按所选方式分别查找。改名不会变更 UID。

升级前备份 MongoDB。新版服务端首次启动时创建唯一索引，并在开始监听前为缺少 UID 的旧账号分配号码。迁移可重复运行，已有 UID 保持不变。原有账号主键、好友关系、会话 ID 和机器人 API Key 均保留。先更新服务端，再更新网页、App 和机器人。旧客户端仍可用用户名登录。

## 部署方式

可选组件包括 [Fiora Watch](https://github.com/Ichinose520122/fiora-watch) 和 [Fiora Bot](https://github.com/Ichinose520122/fiora-bot)，均可独立部署。Fiora Bot 负责模型调用、记忆和插件运行。管理员在主站为机器人签发独立 API Key，绑定专用账号并限定允许访问的会话。接入流程及断线恢复协议见[机器人接入接口](docs/bot-api.md)。

本项目主要使用“**聊天服务器 + 国内阿里云网易云接口服务器**”的方式部署：搜索、歌单、登录和播放地址解析走国内服务器，避免主站海外 IP 访问网易云时出现的问题。

```text
浏览器 ──HTTPS / WebSocket──> 聊天服务器
                                  │
                                  └──HTTPS + 内部密钥──> 阿里云 music-api ──> 网易云
浏览器 ──播放解析后的音频地址────────────────────────────> 音乐 CDN
```

国内服务器负责音乐接口请求，**不代理浏览器的音频流量**。客户端仍需要能访问返回的音乐地址；账号权限、会员限制和平台风控仍可能影响播放。

主 Compose 通过 `local-music` profile 提供本地 `netease`，供单机部署或显式配置的本地回退使用。远程模式默认只启动 Fiora、MongoDB 和 Redis，聊天服务可独立于音乐服务启动。

已有部署应保留阿里云接口、Caddy 配置及数据卷，按下文核对接入变量，并沿用原 Compose 项目名。

## 1. 部署前提

| 项目 | 用途 |
| --- | --- |
| 一台 Linux x86_64 / amd64 聊天服务器 | 运行 Fiora、MongoDB、Redis；发布的镜像当前为 amd64 |
| 一台能正常访问网易云的国内服务器 | 可使用国内地域的阿里云 ECS，运行本项目的 music-api 镜像 |
| Docker Engine、Compose 插件、Git、OpenSSL | 两台服务器均安装；宿主机不需要单独安装 Node.js、MongoDB 或 Redis |
| 两个域名 | 例如 `chat.example.com` 指向聊天服务器，`music-api.example.com` 指向国内服务器 |
| DNS、端口与出站网络 | 配置 A 记录；只有 IPv6 确实可用时才配置 AAAA。HTTPS 网关需 TCP 80/443；HTTP/3 另需 UDP 443，SSH 保留现有管理端口 |
| 可用磁盘与内存 | 保存数据库、图片、曲库和备份；源码构建的 Node 堆上限为 1600 MB，需额外留出系统及容器内存 |
| 网易云账号 | 站点管理员可在音乐面板登录；部分歌曲需要相应会员权限 |

MongoDB 27017、Redis 6379、Fiora 9200 均不需要公开到互联网。国内接口通过 HTTPS 提供服务，3000 端口只绑定本机回环地址。除了主机防火墙，还需检查云平台安全组。

### 安装 Docker（全新 Ubuntu 22.04 / 24.04）

以下命令适用于全新 Ubuntu 环境，在两台服务器分别执行。使用 root shell；非 root 用户先执行 `sudo -i`。已有 Docker 环境应先检查 `docker compose version`，按实际版本确定是否需要安装或升级。

```sh
apt-get update
apt-get install -y ca-certificates curl git openssl
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker version
docker compose version
```

其他系统、旧版 Docker 升级和软件源连通问题，参考 [Docker 官方安装文档](https://docs.docker.com/engine/install/)。Ubuntu 命令依据 [官方 apt 安装说明](https://docs.docker.com/engine/install/ubuntu/)。

## 2. 国内阿里云：部署网易云接口

**已有本项目 music-api 的用户可跳到第 3 节**，复用原来的 HTTPS 地址、密钥和登录数据。普通的 NeteaseCloudMusicApi 镜像不一定包含本项目的 `/auth/*` 登录接口，不能直接视作同一服务。

首次部署，在国内服务器执行：

```sh
mkdir -p /opt
cd /opt
git clone --branch ichinose-custom --single-branch https://github.com/Ichinose520122/fiora.git fiora-music
cd /opt/fiora-music
cp deploy/netease.env.example deploy/netease.env
openssl rand -hex 32
chmod 600 deploy/netease.env
```

编辑 `deploy/netease.env`：

```dotenv
NETEASE_DOMAIN=music-api.example.com
NETEASE_API_TOKEN=上一步生成的64位十六进制密钥
NETEASE_BIND_PORT=3000
```

`NETEASE_API_TOKEN` 用于聊天服务器与音乐服务之间的鉴权，两端须配置相同值。该令牌、聊天 JWT 密钥与网易云 Cookie 分属不同用途，应分别管理。

### 国内服务器还没有 HTTPS 反向代理

确认域名解析正确、80/443 空闲，使用附带的 Caddy：

```sh
cd /opt/fiora-music
docker compose --env-file deploy/netease.env -p fiora-music -f deploy/netease.compose.yaml --profile https config --quiet
docker compose --env-file deploy/netease.env -p fiora-music -f deploy/netease.compose.yaml --profile https up -d --build
docker compose --env-file deploy/netease.env -p fiora-music -f deploy/netease.compose.yaml --profile https ps
curl -fsS https://music-api.example.com/health
```

`/health` 返回 `{"ok":true}` 表示服务能被访问，不代表网易云已经登录或歌曲一定可播放。普通音乐 API 与登录 API 均需内部密钥。

### 国内服务器已有 HTTPS 反向代理

仅启动音乐服务：

```sh
docker compose --env-file deploy/netease.env -p fiora-music -f deploy/netease.compose.yaml up -d --build netease
```

将现有代理的 `music-api.example.com` 转发目标设为 `127.0.0.1:3000`，并保留 `X-Music-Auth` 请求头。该地址适用于**运行在宿主机上的代理**；如果代理也在容器中，应把两个容器接入同一个 Docker 网络，通过音乐容器的服务名访问 3000，不能使用代理容器自己的 `127.0.0.1`。

网易云账号保存在该 Compose 项目的 `music_account` 数据卷中。变更部署目录或项目名时，应确认仍挂载原数据卷，避免登录状态丢失。

## 3. 聊天服务器：配置主站

在聊天服务器执行：

```sh
mkdir -p /opt
cd /opt
git clone --branch ichinose-custom --single-branch https://github.com/Ichinose520122/fiora.git fiora
cd /opt/fiora
cp .env.example .env
openssl rand -hex 32
chmod 600 .env
sh scripts/setup-storage.sh
```

编辑 `.env`，填写部署域名和专用密钥：

```dotenv
FIORA_DOMAIN=chat.example.com
FIORA_JWT_SECRET=为主站单独生成的64位十六进制密钥
FIORA_INVITE_CODE=请替换为自定义注册邀请码
DisableRegister=false
FIORA_TRUST_PROXY_HEADERS=true
FIORA_ADMINISTRATOR=

NETEASE_API_URL=https://music-api.example.com
NETEASE_API_TOKEN=与国内music-api完全相同的密钥
NETEASE_API_FALLBACK=
```

| 变量 | 说明 |
| --- | --- |
| `FIORA_DOMAIN` | 只有域名，不带 `https://`、路径或末尾斜杠 |
| `FIORA_JWT_SECRET` | 用于聊天登录，首次随机生成；更新时保留原值 |
| `FIORA_INVITE_CODE` | 填写正确邀请码可直接成为正式成员。此项为空时，所有自助注册账号都须经管理员认证后才能成为正式成员 |
| `DisableRegister` | 注册开放时为 `false`，关闭新注册时为 `true` |
| `FIORA_TRUST_PROXY_HEADERS` | 主站仅经可信反向代理访问时使用 `true`；直接公开应用端口时改为 `false` |
| `FIORA_ADMINISTRATOR` | 可选用户数据库 ID，多个用逗号分隔；通常使用下一节的管理员命令即可 |
| `NETEASE_API_URL` | 国内接口根地址，不追加 `/search`、`/auth` 等路径 |
| `NETEASE_API_TOKEN` | 国内服务的 `MusicAuthToken`，至少 32 个字符 |
| `NETEASE_API_FALLBACK` | 默认为空；本地回退需设置 `http://netease:3000` 并启用 `local-music` profile |
| `COMPOSE_PROFILES` | 单机或本地回退时设为 `local-music`；纯远程模式留空 |

上述变量由 Compose 显式传入容器；仅在 `.env` 中新增变量不会自动传递给应用，须同时核对 Compose 的环境变量映射。参见 [Compose 环境变量说明](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)。

**单机部署**需在 `.env` 中设置 `COMPOSE_PROFILES=local-music` 和 `NETEASE_API_URL=http://netease:3000`，并将 `NETEASE_API_TOKEN` 留空。本地服务会自动生成共享密钥，主站通过只读数据卷读取。已有单机和本地回退部署应在更新 Compose 前补上 `COMPOSE_PROFILES=local-music`。

### 启动主站

首次建立反向代理网络，然后构建并启动：

```sh
cd /opt/fiora
docker network inspect ichinose-proxy >/dev/null 2>&1 || docker network create ichinose-proxy
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 fiora
```

Fiora 会在 MongoDB 和 Redis 健康后启动，并在后台缓存 QQ 表情。Compose 通过 `/readyz` 检查主站与 MongoDB、Redis 的连接状态。启用了 `local-music` 时，Compose 同时启动本地音乐服务，音乐接口在该服务就绪后可用。已有远程部署如仍在运行旧的本地音乐容器，可在确认 `NETEASE_API_URL` 指向远程服务且未启用本地回退后，使用 `docker compose --profile local-music stop netease` 停止本地容器。

如果源码已经推送且 GitHub Actions 的镜像构建成功，可以使用发布镜像，免去服务器构建：

```sh
docker compose pull
docker compose up -d --no-build
```

默认镜像标签为 `ghcr.io/ichinose520122/fiora:ichinose-custom` 和 `ghcr.io/ichinose520122/fiora:music-api`。通过发布检查的提交也提供 `sha-<完整提交 SHA>` 和 `music-api-sha-<完整提交 SHA>` 两个标签。国内服务器无法拉取 GHCR 时，可在能拉取的机器执行 `docker save`，传输后在国内机器 `docker load`。替代音乐镜像前应验证其内部鉴权及 `/auth/*` 接口兼容性。

### 配置主站 HTTPS

使用 [ichinose-blog](https://github.com/Ichinose520122/ichinose-blog) 统一代理时，主站通过共享网络 `ichinose-proxy` 提供 `fiora:9200`。在博客的 `.env` 中使用空闲编号添加 `SITE_2=chat.example.com,fiora,9200`，域名应与本项目的 `FIORA_DOMAIN` 相同。在博客目录执行 `sh deploy/proxy.sh reload`。该方式只需启动一套 Caddy，无需再配置同域名站点。

同机部署 `chat` 分支时，使用不同目录和 Compose 项目名，第二个站点使用独立域名及 `chat:9200`。两个项目的 MongoDB 和 Redis 分别保留在各自的内部网络。迁移网络时先确认外部网络已创建，再在项目目录执行 `docker compose up -d --no-build` 更新容器网络。

如果当前没有占用 80/443 的反向代理，执行：

```sh
cd /opt/fiora
docker compose --env-file .env -p fiora-gateway -f deploy/caddy.compose.yaml up -d
```

该命令独立启动 Caddy，主站的 Compose 项目名和数据卷保持不变。Caddy 根据域名申请证书，具体前提见 [Caddy HTTPS 文档](https://caddyserver.com/docs/quick-starts/https)。

**其他已有 Docker Caddy 的部署可复用现有网关。** 将 Caddy 接入 `ichinose-proxy` 网络，在现有 Caddyfile 中添加以下配置并重载：

```caddyfile
chat.example.com {
    encode zstd gzip
    reverse_proxy fiora:9200
}
```

Fiora 使用 WebSocket，Caddy 的 `reverse_proxy` 可以代理。不要将整个 `packages/server/public` 挂载到宿主机，会遮住镜像内编译好的网页。

## 4. 注册账号、设置管理员、登录网易云

### 注册与成员认证

| 注册方式 | 初始身份 | 可用会话 |
| --- | --- | --- |
| 不填邀请码或只输入空格 | 临时用户 | 自动加入临时组，仅可在该组交流 |
| 填写有效邀请码 | 正式成员 | 自动加入默认群，可加好友、私聊和加入其他群 |
| 管理员创建账号 | 正式成员 | 自动加入默认群 |

填写错误的邀请码会返回错误。设置 `DisableRegister=true` 后，两种自助注册方式都会关闭。升级前已有账号保持原身份。首次开启注册时，系统创建独立的「临时组」。如果已有同名普通群，系统会给临时组名称追加序号，不会接管原群。

临时用户不能退出临时组、创建或加入其他群、添加好友或收发私聊。认证没有自动到期时间。管理员可在网页 **管理员控制台 → 用户账号** 或 App **管理员面板** 中选择 **只看待认证**，核对账号后点击 **通过认证** 并确认。通过后账号退出临时组、加入默认群，已连接的设备会自动重连。用户仍使用原账号和密码，认证不会授予管理权限。

新站尚无管理员时，可以先注册账号，再按下文使用管理员命令。将临时账号设为站点管理员时会一并完成成员认证。

### 账号管理

管理员可在网页 **管理员控制台 → 用户账号 → 全部账号**，或 App 管理员面板的 **全部账号** 中查看所有账号，支持用户名搜索、每页 20 个和刷新。列表显示身份、注册时间和最近登录时间，按最近登录时间排序。时间按设备本地时区显示，最近登录包含密码登录、自动登录和重连；“暂无记录”表示尚未登录或历史记录缺失。此列表仅限管理员读取，不返回密码或登录 IP。服务器更新后网页即可使用，App 需安装包含此功能的新构建。

网页和 App 的“重置用户密码”需填写用户名及自定义新密码，不再使用固定密码。新密码不能为空，UTF-8 编码不超过 72 字节；首尾空格按输入原样保留。重置或自行修改密码后，该账号所有已登录设备的旧连接和旧 token 都会失效，需要重新登录。旧版 App 未提供新密码时会收到错误提示，管理员需更新 App 或使用新版网页操作。


1. 浏览器打开 `https://chat.example.com`，注册并登录聊天账号。
2. 在聊天服务器把该账号设为管理员，参数填**登录账号名 / 洛克王国 ID**，不是展示昵称：

```sh
cd /opt/fiora
docker compose exec fiora ../../node_modules/.bin/ts-node --transpile-only ../bin/index.ts setAdmin "你的登录账号" true
```

3. 退出聊天账号并重新登录，以刷新当前连接权限。
4. 打开左侧“音乐 → 网易云账号”，用手机号和验证码登录；短信被平台风控拦截时，可以使用界面里的 `MUSIC_U` 登录。
5. 搜索并点一首可完整播放的歌。浏览器阻止自动播放时，点击播放器的“加入”或“重试”。

网易云账号为**站点共用账号**，仅站点管理员可管理；其他聊天用户不需要分别登录网易云。使用远程接口时，登录请求和账号保存都发生在国内服务上，不在浏览器保存网易云 Cookie，也不要把凭据发到聊天框。

取消数据库中的管理员权限：

```sh
docker compose exec fiora ../../node_modules/.bin/ts-node --transpile-only ../bin/index.ts setAdmin "你的登录账号" false
```

若同时在 `FIORA_ADMINISTRATOR` 中配置过该用户 ID，也要删除该 ID 并重建 Fiora；已建立的连接需要重新登录才会刷新权限。

## 5. 音乐、本地曲库、Pixiv 与影院

| 操作 | 用法 |
| --- | --- |
| 点歌 | `/music 歌名`，也支持网易云歌曲 ID / 完整链接 |
| 搜索 | `/music search 关键词`，system 搜索结果可点击点歌 |
| 选择来源 | `/music netease 歌名`、`/music local 歌名` |
| 导入歌单 | 音乐面板“导入歌单”，可加入队列、仅保存或设为空闲歌单 |
| 查看队列 | `/music list` 或音乐面板“播放队列” |
| 加入 / 退出 | `/music join`、`/music leave` |
| 投票切歌 | `/music vote` |
| 管理播放 | 有控制权限时使用 `/music pause`、`/music resume`、`/music next` |
| Pixiv 发图 | `/pixiv 作品ID` 或 `/pixiv https://www.pixiv.net/artworks/作品ID` |
| 其他命令 | `-roll`、`-roll 1000`、`-rps` |

群聊和私聊各有独立音乐房间。点歌优先进入队列；队列结束后继续空闲歌单。群主、站点管理员或私聊参与者可在“导入歌单”选择空闲播放模式，默认顺序，也支持随机。当前没有歌曲时隐藏顶部播放器。

### 本地歌曲

在聊天服务器的 `/opt/fiora/music/` 放音频和 `library.json`，例如：

```text
music/
├── library.json
└── sample.mp3
```

`library.json`：

```json
[
  {
    "id": "local-001",
    "title": "示例歌曲",
    "artist": "歌手",
    "duration": 180,
    "file": "sample.mp3",
    "lyrics": "[00:00.00]第一行歌词\n[00:12.00]第二行歌词"
  }
]
```

`duration` 为实际秒数；`file` 为曲库根目录中的文件名。也可用 `url` 字段提供客户端能访问的 HTTPS 音频地址。目录已只读挂载到容器，添加歌曲后重新搜索即可。

QQ 音乐保留了自定义 API 入口，但没有随本部署提供 QQ 服务；本文默认部署网易云和本地曲库。

### Pixiv

支持 `/pixiv 作品ID` 和 `/pixiv 作品页链接`，多图按页全部发送。`/pixiv https://i.pximg.net/...jpg` 只发送链接对应的那张图片；也可以把完整的 HTTPS 图片直链单独粘贴到聊天框发送。直链保留原本的页码和清晰度，不会转换成整组作品。支持 JPG、PNG、GIF、WebP。

图片由**聊天服务器**下载并保存在 `uploads/ImageMessage`，聊天服务器必须能访问 Pixiv 和 `i.pximg.net`，与阿里云音乐接口无关。客户端读取本站保存的图片，避免直接外链的防盗链限制。

需要登录才能访问的作品，可由站点管理员连接一个站点共用的 Pixiv 账号：

1. 在浏览器登录 [Pixiv 官网](https://www.pixiv.net/)。
2. 按 F12，打开 **Application（应用）→ Cookies → https://www.pixiv.net**，复制 `PHPSESSID` 的 Value。Firefox 在“存储”面板查找。
3. 在聊天室侧栏打开 **管理员控制台 → Pixiv 账号**，粘贴到密码输入框，点击 **验证并保存**。请使用 HTTPS，不要把凭据发在聊天、日志或 GitHub。
4. 保存成功后，所有用户的作品 ID / 作品页请求会使用该账号。可点击 **验证已保存状态** 检查是否过期，失效后重新导入。**移除登录** 仅删除聊天服务器保存的凭据，不会退出浏览器中的 Pixiv。

采用网页登录状态导入，无需提交 Pixiv 密码。此接入使用 Pixiv 网页接口，接口或风控变化可能需要调整；账号本身没有查看权限、作品删除、网络不可达的问题不会因登录而自动解决。

Docker Compose 已包含 `PixivAccountFile: /pixiv-auth/account.json` 和 `pixiv_account:/pixiv-auth` 持久卷，重建主站容器后登录状态仍保留。凭据存放在静态文件目录之外，不回传给客户端，也不发送给图片 CDN。

**Pixiv 账号功能接入：** 该功能由主站提供，不要求变更国内网易云服务。更新主站代码及镜像后，确认 Compose 的 `fiora.environment`、`fiora.volumes` 和顶层 `volumes` 包含上述配置，再执行 `docker compose up -d --no-deps --force-recreate fiora`。自定义 Compose 应保留现有网易云地址、令牌及其他配置。

单张上限 20 MB，整组上限 100 MB / 200 张；不可访问或超过限制会返回 system 提示，不会将不完整的结果视为发送成功。

### 独立影院

[Fiora Watch](https://github.com/Ichinose520122/fiora-watch) 提供同步观影、在线片源解析、Bilibili 扫码登录与字幕、管理员下载及本地媒体库。Fiora 负责影院邀请、身份交接和聊天记录，视频解析与播放由 Watch 独立处理。

在群聊或私聊输入 `/watch` 创建邀请，也可使用 `/watch 视频地址` 创建带片源的邀请。点击邀请时重新验证成员资格并签发 60 秒一次性票据。新版影院会自动读取邀请中的片源链接。影院房间授权与聊天授权约为 180 分钟。房间成员均可搜索、选片和控制同步播放。

影院评论写入原聊天记录；选片后更新该聊天最新影院邀请的标题和封面。两端须配置相同的专用共享密钥，并保持 Fiora 签发者地址与 Watch 的 `FIORA_ORIGIN` 一致。

部署与功能范围以 [Watch README](https://github.com/Ichinose520122/fiora-watch#readme) 为准；Fiora 侧配置项见 [.env.example](.env.example) 和 [docker-compose.yaml](docker-compose.yaml)。

## 6. 更新与备份

### 更新代码

保留原部署目录、Compose 项目名、`.env` 和数据卷。更新前按当前音乐部署方式核对 `.env`。

| 当前部署 | 更新前配置 |
| --- | --- |
| 仅使用远程音乐服务 | `NETEASE_API_URL` 指向远程服务，`NETEASE_API_FALLBACK` 与 `COMPOSE_PROFILES` 留空 |
| 主站运行本地音乐服务 | `COMPOSE_PROFILES=local-music`，`NETEASE_API_URL=http://netease:3000`，`NETEASE_API_TOKEN` 留空 |
| 远程音乐服务与本地回退 | 保留远程地址和令牌，设置 `NETEASE_API_FALLBACK=http://netease:3000` 与 `COMPOSE_PROFILES=local-music` |

源码构建更新步骤如下。

```sh
cd /opt/fiora
sh scripts/backup-local.sh
git pull --ff-only origin ichinose-custom
docker compose config --quiet
docker compose up -d --build
```

使用发布镜像时，待目标提交的 Actions 构建成功后，改用 `docker compose pull && docker compose up -d --no-build`。只更新代码但继续运行旧镜像不会生效。

回滚发布镜像时，在主站 `.env` 设置 `FIORA_IMAGE=ghcr.io/ichinose520122/fiora:sha-<完整提交SHA>`，再拉取并重建主站。回滚音乐镜像时，在实际运行音乐服务的 `.env` 或 `deploy/netease.env` 设置 `FIORA_MUSIC_IMAGE=ghcr.io/ichinose520122/fiora:music-api-sha-<完整提交SHA>`，再使用该部署原有的 Compose 文件、项目名和 profile 拉取并重建 `netease`。镜像回滚沿用现有数据卷。需要恢复到历史数据时，先在隔离环境验证备份。

重新跟随默认发布标签时，移除相应的镜像覆盖变量，再执行拉取和重建。使用默认标签更新前，可在 [Docker 镜像构建记录](https://github.com/Ichinose520122/fiora/actions/workflows/docker-image.yml) 确认目标提交已通过发布检查。

国内服务使用独立配置；首次按本 README 部署的实例可执行：

```sh
cd /opt/fiora-music
git pull --ff-only origin ichinose-custom
docker compose --env-file deploy/netease.env -p fiora-music -f deploy/netease.compose.yaml --profile https up -d --build
```

使用已有反向代理的国内实例，去掉 `--profile https`，并在命令末尾指定 `netease`。既有实例按自己的原 Compose 文件和项目名更新。

### 持久化数据

| 位置 | 内容 |
| --- | --- |
| 主站 `mongodb_data`、`mongodb_config` | 用户、聊天记录、群聊与音乐房间状态 |
| 主站 `redis_data` | Redis 持久化状态 |
| 主站 `uploads/` | 头像、背景、文件、图片（含 Pixiv）与 QQ 表情缓存 |
| 主站 `pixiv_account` 卷 | Pixiv 登录凭据，备份需保密 |
| 主站 `music/` | 本地音频及曲库配置 |
| 主站 `music_internal` | 本地音乐服务自动生成的内部密钥 |
| 音乐服务所在主机的 `music_account` | 网易云登录信息；远程模式需备份国内服务的数据卷 |
| Caddy 的 `caddy_data`、`caddy_config` | 证书与代理运行数据 |
| `.env`、`deploy/netease.env` | 域名、JWT 密钥、服务间密钥等配置 |

表中为 Compose 逻辑卷名，实际名称带项目名前缀。普通 `docker compose down` 保留命名数据卷；**不要使用 `down -v` 清理正在使用的数据**。

### 本地与异地备份

```sh
cd /opt/fiora
sh scripts/backup-local.sh
```

此脚本备份 **MongoDB 和 uploads**，生成 `backups/<UTC时间>/mongodb.archive.gz`、`uploads.tar.gz` 和校验清单。它不包含 `music/`、配置文件、Redis、音乐账号或 Caddy 数据卷；这些内容按上表另行备份。数据库与文件不是事务快照，重要迁移前可暂停聊天写入。

可选 Cloudflare R2 异地备份仍保留，上传的是上述备份目录：

```sh
cp scripts/r2.env.example r2.env
chmod 600 r2.env
# 编辑 r2.env，填写 R2 的 S3 凭据、桶名等
set -a
. ./r2.env
set +a
sh scripts/backup-r2.sh
```

脚本可通过 Docker 运行 AWS CLI，宿主机不必单独安装。备份默认不自动删除，请按磁盘容量和保留周期管理。备份含账号数据，配置与网易云 Cookie 不要提交到 Git。

备份校验、隔离环境恢复步骤及验收项目见[恢复演练](docs/restore.md)。

## 7. 常见问题

| 现象 | 检查方向 |
| --- | --- |
| 主站 502 | `docker compose ps`、`docker compose logs --tail=100 fiora`；Caddy 与 Fiora 是否同在 `ichinose-proxy` |
| HTTPS 证书申请失败 | 域名 A / AAAA 记录、80/443、安全组及是否已有服务占用端口 |
| 提示 ichinose-proxy 网络不存在 | 先执行 `docker network create ichinose-proxy` |
| 网易云接口不可用 | 国内服务健康状态、HTTPS 连通、主站 URL、两边密钥是否一致；修改环境变量后需 `up -d` 重建容器，单纯 restart 不会更新环境 |
| 健康检查正常但登录失败 | `/health` 只检查进程；确认是本项目 music-api，检查国内服务日志与平台风控 |
| 搜索正常但某首无法播放 | 登录状态、会员 / 版权 / 试听限制；尝试其他歌曲，确认浏览器能访问音乐 CDN |
| 没声音 | 点击“加入 / 重试”，检查个人音量、标签页静音与浏览器自动播放限制 |
| Pixiv 下载失败 | 检查聊天服务器网络、作品访问权限和体积；需要登录时在管理员控制台连接 Pixiv 并验证状态。已有 pximg 直链可单独发送 |
| 上传或账号重建后丢失 | 核对是否换了部署目录、Compose 项目名或数据卷挂载；不要直接删除旧卷 |
| 构建被系统终止 | 查看内存占用，优先使用已发布镜像；Docker 构建仍需要访问镜像仓库和 npm / Yarn 软件源 |

## 仓库结构与维护范围

- `docker-compose.yaml`、`Dockerfile`：主站部署与构建。
- `deploy/`：国内 music-api、可选 Caddy、Docker 构建辅助与网易云登录适配。
- `packages/web`、`server`、`config`、`database`、`utils`、`assets`：网页与后端依赖，Docker 构建必需。
- `packages/bin`：容器内管理员和维护工具。
- `packages/app`：原生 Android App，已接入音乐、Pixiv、QQ/收藏表情、文件发送与应用内更新；不参与 Docker 构建。见 [App 构建说明](packages/app/README.md)，安装包见 [Android Release](https://github.com/Ichinose520122/fiora/releases/tag/android-latest)。
- `scripts/`：存储初始化、本地备份和 R2 备份。

主站部署说明以本 README 为准，Android 构建与使用说明位于 `packages/app/README.md`。Docker 发布工作流运行 Bot 网关、聊天会话、影院桥接、音乐持久化的指定测试，以及 Fiora 与 Watch 的真实容器联动检查。GitHub Actions 同时提供 Android 类型检查与 APK 构建，以及 CodeQL 分析。

## 贡献者与 AI 协作

| 贡献者 / 工具 | 参与内容 |
| --- | --- |
| [yinxin630 及 Fiora 原项目贡献者](https://github.com/yinxin630/fiora/graphs/contributors) | 原项目设计、开发与维护 |
| [Ichinose520122](https://github.com/Ichinose520122) | 本分支需求、定制方向、审核、部署与维护 |
| ChatGPT（OpenAI） | AI 协作：需求梳理、方案讨论与文档辅助 |
| Codex（OpenAI） | AI 协作：代码实现、问题排查、针对性验证与仓库整理 |

AI 工具署名用于记录辅助开发与文档协作，项目审核、发布和维护由维护者负责。

## 许可与依赖致谢

基于 [yinxin630/fiora](https://github.com/yinxin630/fiora)，遵循 [MIT License](LICENSE)，保留原作者版权声明。网易云接口使用 [NeteaseCloudMusicApiEnhanced](https://github.com/neteasecloudmusicapienhanced/api)。


### 重连、群名与头像头饰

新版网页和 Android App 对同一次发送沿用相同编号。服务端已保存消息但客户端没有收到确认时，点击重试会返回原消息。点歌和 Pixiv 等命令在执行前登记编号，进行中的请求可稍后再确认。Android 需要更新主站与 App 后使用此功能。

网页从后台或最小化状态返回前台时检查连接：连接正常则同步遗漏消息；3 秒内无响应则主动重连、恢复登录并补消息。当前聊天页和草稿保留；曾经在线的页面返回时提供 12 秒静默恢复窗口，持续失败才显示断线提示。尚未发出的请求会等待连接恢复（最多 12 秒）；已经发出但结果不确定的消息不会自动重发，避免重复。浏览器冻结或丢弃标签页时，网页无法承诺持续后台在线；恢复运行后会检查连接并补消息。

默认群仅在数据库中不存在时创建，重建容器保留已保存的群名。历史部署中被覆盖的群名需重新设置；更新时应保留 MongoDB 数据卷。

网页设置和 App 的头像挂件区域新增“头像头饰”，普通用户可选择光环、星星、蝴蝶结、薄荷芽、小花等。管理员面板的“设置用户头饰”支持按用户名设置皇冠或其他头饰。头饰仅改变外观，不改变管理权限；普通用户更换掉获赠的皇冠后，需要管理员再次设置。头饰保存在 MongoDB，网页与 App 共用，其他客户端会在头像资料下一次刷新时显示（通常一分钟内）。

### 图片与 HTTP/3

网页上传 PNG/JPEG/GIF/WebP 图片、头像与背景时使用带登录令牌的 HTTP 接口 `POST /api/upload/image`，图片二进制数据通过 HTTP 传输，不占用聊天 WebSocket 通道。接口保留登录有效期、密码变更失效、封禁、文件归属、大小与格式检查，并限制并发和读取时间。启用 OSS 时仍优先直传 OSS。图片显示本身也是普通 HTTP 请求。

浏览器缓存覆盖聊天图片、头像、群头像、背景、QQ 表情和前端资源。带用户 ID / 时间戳或随机标识的上传图片与 Pixiv 本地图片缓存一年；其他静态图片缓存 30 天。前端脚本、图片、字体等带内容版本号的资源缓存一年，文件变化会生成新地址；HTML 与 Service Worker 每次校验更新。网页还通过 Service Worker 保存最近使用的同域图片，最多 200 项、30 天，超出后清理旧项；需要 HTTPS 和浏览器支持，未启用时仍使用普通 HTTP 缓存。原生 App 已使用图片缓存，并沿用这些服务端响应头。

网页直传和服务端上传到 OSS 的新图片同时写入缓存元数据；已有 OSS 对象需在存储侧更新元数据后才能使用新的 HTTP 缓存时长。外部图片遵循来源服务器的缓存策略。上传接口、登录凭据与聊天接口不进入图片缓存。

HTTP/3 由浏览器和 HTTPS 网关协商，前端不能强制指定。仓库附带的 Caddy Compose 已映射 `443:443/udp`；还需在服务器防火墙和云安全组放行 UDP 443。如果使用独立 Caddy/CDN，需在实际对外网关启用，Fiora 内部的 9200 端口无需改成 QUIC。浏览器不支持或 UDP 不通时可继续使用 HTTP/2、HTTP/1.1；无需强制 H3。

确认方法：浏览器开发者工具 → Network → 显示 Protocol 列，查看图片 GET 或上传 POST 是否为 `h3`；响应中的 `Alt-Svc: h3` 仅表示服务器声明支持，不代表本次传输已经使用 H3。App 是否使用 H3 由其原生网络栈决定。

参考：[Caddy 协议配置](https://caddyserver.com/docs/caddyfile/options#protocols)、[Alt-Svc 的含义](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Alt-Svc)。
