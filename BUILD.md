# 构建与运行指南

> 面向本地开发与打包。执行前请确认已按第 1 节配好环境。

---

## 1. 环境要求

| 依赖 | 版本要求 | 说明 |
|---|---|---|
| Node.js | ≥ 18 | 前端构建 |
| pnpm | 11.5.0 | 项目已锁定，不要用 npm |
| Rust / rustc | **≥ 1.94** | Tauri 2.13 与 dialog 插件的要求，低于此版本无法编译 |
| Xcode Command Line Tools | macOS 必需 | `xcode-select --install` |
| WebView2 | Windows 必需 | Win10/11 一般已预装 |

当前项目代码骨架已就绪，**唯一常见的启动失败原因是 Rust 版本过低**（若机器是 1.88 会报 `rustc is not supported`）。

### 检查版本

```bash
node --version
pnpm --version
rustc --version
```

### 升级 Rust

```bash
rustup update stable
rustc --version   # 确认 ≥ 1.94
```

国内网络较慢时，可先设镜像：

```bash
export RUSTUP_DIST_SERVER=https://rsproxy.cn
export RUSTUP_UPDATE_ROOT=https://rsproxy.cn/rustup
rustup update stable
```

---

## 2. 安装前端依赖

```bash
cd /Users/darcrand/vscode-workspace/apps/yt-fuload
pnpm install
```

> 包管理器统一用 pnpm。不要运行 `npm install`，也不要重新生成 `package-lock.json`。

---

## 3. 编译检查（验证后端代码）

首次编译会拉取并编译数百个 crate，耗时 5–15 分钟属正常。

```bash
cd /Users/darcrand/vscode-workspace/apps/yt-fuload/src-tauri
cargo check
```

看到 `Finished` 即表示后端代码编译通过。若报错：

- 报 `rustc X is not supported` → 回到第 1 节升级 Rust。
- 报 Rust 代码编译错误 → 记录完整报错反馈给开发者。

---

## 4. 本地运行

### 方式 A：一条命令（推荐）

`tauri.conf.json` 已配置 `beforeDevCommand`，会自动拉起前端开发服务器：

```bash
cd /Users/darcrand/vscode-workspace/apps/yt-fuload
pnpm tauri dev
```

### 方式 B：两个终端分别运行

终端 A（前端，端口 5173）：

```bash
cd /Users/darcrand/vscode-workspace/apps/yt-fuload
pnpm dev
```

终端 B（桌面应用）：

```bash
cd /Users/darcrand/vscode-workspace/apps/yt-fuload
pnpm tauri dev
```

---

## 5. 放入 sidecar 二进制

开发阶段本机只需保留**当前平台**的一套 sidecar。其他平台的二进制不需要放在本地，CI 会在构建前按目标平台自动准备。**没有当前平台的二进制时界面能打开，但点击解析/下载会失败。**

### 命名规则

```
<工具名>-<target-triple>[.exe]
```

`tauri.conf.json` 与代码中均用不带后缀的基础名引用（`yt-dlp`、`ffmpeg`、`ffprobe`、`deno`）。

### 需要的工具

| 工具 | 用途 | 缺失后果 |
|---|---|---|
| `yt-dlp` | 解析与下载引擎 | 核心功能不可用 |
| `ffmpeg` / `ffprobe` | 音视频合流、元数据 | 无法合并音视频、只能拿到单轨 |
| `deno` | JS 运行时（yt-dlp-ejs） | 可能只能拿到低清晰度或 403 |

### 目标平台三元组

| 平台 | target triple |
|---|---|
| macOS Intel | `x86_64-apple-darwin` |
| macOS Apple Silicon | `aarch64-apple-darwin` |
| Windows x64 | `x86_64-pc-windows-msvc`（文件名加 `.exe`） |
| Linux x86_64 | `x86_64-unknown-linux-gnu` |

可用 `rustc --print host-tuple` 查看当前机器应使用的后缀。

### 示例：macOS Apple Silicon 放入 yt-dlp

```bash
cd /Users/darcrand/vscode-workspace/apps/yt-fuload/src-tauri/binaries

curl -L https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp_macos \
  -o yt-dlp-aarch64-apple-darwin
chmod +x yt-dlp-aarch64-apple-darwin
```

> yt-dlp 官方 `yt-dlp_macos` 是 universal 二进制，当前 arm64 开发只需保留 `yt-dlp-aarch64-apple-darwin` 这一份；x86_64 / Windows / Linux 版本由 CI 在打包前按需下载，不需要本地复制。
> ffmpeg / ffprobe 需自行准备各平台构建（macOS 用 evermeet.cx，Windows 用 gyan.dev，Linux 用 johnvansickle.com）；deno 从 GitHub Releases 取对应 triple 的包。

注意：`binaries/` 下的可执行文件已在 `.gitignore` 中排除，不会提交到仓库。

---

## 6. 打包发布

`tauri.conf.json` 中 `bundle.targets` 已配置为 `dmg`/`app`（macOS）、`nsis`（Windows）、`deb`/`appimage`（Linux）。

```bash
cd /Users/darcrand/vscode-workspace/apps/yt-fuload
pnpm tauri build
```

产物位于 `src-tauri/target/release/bundle/`。

- macOS：需开发者签名与公证，否则用户需手动解除隔离。
- Windows：建议代码签名以规避 SmartScreen 提示。
- Linux：注意 sidecar 需保留可执行权限。

### 6.1 GitHub Actions 发布流水线

发布分成“准备版本”和“自动构建”两段。版本脚本负责发布提交、annotated tag 和推送；tag 推送后由 GitHub Actions 自动构建，并创建等待人工确认的草稿 Release。

```text
提交业务代码
  → pnpm release
  → 更新版本、创建 release commit 与 annotated tag
  → 原子推送 main 和 tag
  → Actions 自动触发
  → 检查版本、前端构建、updater 公私钥
  → 四平台并行构建并上传 Actions artifacts
  → 汇总、验签、生成 latest.json 与 SHA256SUMS.txt
  → 创建草稿 Release
  → 真机验收后人工 Publish
```

#### 第一步：提交业务代码

先正常提交本次修复或功能：

```bash
git switch main
git pull --ff-only

git add .
git commit -m "fix: 描述本次修复"
```

业务代码可以已经推送到 `main`，也可以只在本地提交；版本脚本会在最后把本地 `main` 上的提交一起原子推送。

#### 第二步：运行版本脚本

工作区必须干净，当前分支必须是 `main`：

```bash
pnpm release --dry-run       # 预览下一个 patch 版本
pnpm release                  # 0.1.5 -> 0.1.6
pnpm release minor            # 0.1.5 -> 0.2.0
pnpm release major            # 0.1.5 -> 1.0.0
pnpm release 0.3.0            # 明确指定更高的稳定版本
```

实际运行时会先确认：

- 工作区没有未提交改动，当前分支是 `main`。
- 远端 `main` 是本地 `main` 的祖先，避免覆盖远程提交。
- 对应的本地和远程 tag 都不存在。

检查通过后，脚本会自动：

1. 同步 `package.json`、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock` 四处版本号。
2. 创建 `chore: release vX.Y.Z` 提交。
3. 创建 `vX.Y.Z` annotated tag。
4. 用一次原子 push 同时推送 `main` 和 tag。

`package.json` 是版本号的编辑入口；其他三处必须与它一致。版本只接受 `X.Y.Z` 稳定格式，不能低于当前版本。

#### 第三步：Actions 自动构建

推送 tag 会自动触发 `.github/workflows/release.yml`，不需要再进入 Actions 页面手动运行。workflow 依次执行：

1. `validate`：确认 tag 与代码版本一致、tag 是 annotated tag 且指向当前提交，运行 `pnpm build` 并验证 updater 公私钥。
2. `build`：macOS arm64、macOS x86_64、Windows x64、Linux x64 四个 job。
3. `publish`：下载四份 Actions artifact，验证所有 updater 签名，生成唯一的 `latest.json` 和 `SHA256SUMS.txt`，最后创建草稿 Release。

构建 job 只有 `contents: read` 权限，不能修改 GitHub Release。它们把规范化后的文件上传为临时 Actions artifact；只有 `publish` 拥有 `contents: write`。

#### 固定的构建输入

- runner 固定为 `macos-15`（arm64）、`macos-15-intel`、`windows-2022`、`ubuntu-22.04`。
- Node 固定为 `22.24.0`，Rust 固定为 `1.100.1`，pnpm 使用 `package.json#packageManager` 锁定的版本。
- GitHub Actions 依赖固定在 commit SHA，不使用可移动的 `@v*` 标签。
- yt-dlp、ffmpeg、ffprobe、Deno 使用明确版本并校验 SHA-256，不再下载 `latest`。
- 每个平台只传自己的 bundle target；macOS 两个架构的 updater 包会改成带 `aarch64` / `x86_64` 的唯一文件名，避免 `FouTube.app.tar.gz` 互相覆盖。

#### 草稿 Release 与正式发布

CI 只创建 **draft Release**。此时：

- tag 已指向版本脚本创建的发布提交。
- Release 包含各平台安装包、updater 包、`.sig`、`latest.json`、`SHA256SUMS.txt`。
- 草稿不会成为 `/releases/latest`，现有用户不会收到更新。

在草稿中人工验收安装、启动和从上一版本升级，再点击 **Publish release**。正式发布前不要让未签名、未公证的 macOS / Windows 包进入稳定通道。

失败处理规则：

- 原子推送失败：本地发布提交和 tag 会保留，按脚本输出的重试命令补推；不要再次运行版本脚本。
- CI 基础设施临时失败：在 GitHub 的该次运行页点击 Re-run jobs。
- 代码或构建失败：修复后提交新的业务 commit，再运行 `pnpm release patch` 产生下一个版本；不要移动已推送的 tag。
- 草稿验收失败：删除草稿，修复后发布新的补丁版本。
- 一旦正式发布：资产、签名和版本号不可覆盖或重用；问题通过更高的补丁版本修复。

### 6.2 应用内自动更新（updater）密钥配置

项目已接入 `tauri-plugin-updater`。每个平台的构建 job 生成 updater 包和 `.sig`；汇总 job 验证签名后统一生成 `latest.json`，不再让四个 job 并行覆盖同一个文件。**updater 强制签名**，启用前必须生成一对密钥并配置两处：

**第一步：生成签名密钥（在本地执行一次，务必妥善保存）**

```bash
pnpm tauri signer generate -- -w ~/.tauri/foutube.key
```

会生成两个文件：

- `~/.tauri/foutube.key` —— **私钥**，用于签名安装包，绝不能泄露或丢失（丢失后已安装用户将无法收到后续更新）
- `~/.tauri/foutube.key.pub` —— **公钥**，可公开

若生成时设置了 passphrase，记住它，下面要用。

**第二步：把公钥填入 `src-tauri/tauri.conf.json`**

将 `plugins.updater.pubkey` 的占位值 `PLACEHOLDER_PUBLIC_KEY_REPLACE_ME` 替换为公钥文件的**完整内容**（一行 base64 字符串，不是文件路径）。

**第三步：把私钥配到 GitHub Secrets**

在仓库 **Settings → Secrets and variables → Actions** 新建 secret：

| Secret 名 | 值 |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | **必填**：私钥文件的完整内容（一行 base64 字符串），不是路径，也不要解码 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | **仅当生成密钥时设了 passphrase 才需要**；空密码生成的密钥不要创建此项，否则 Tauri 会拿这个密码解密并报 `Wrong password for that key` |

workflow 会把这两个 secret 原样注入签名步骤，不会删除字符或改写私钥。空密码密钥不需要配置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`；workflow 会在值为空时移除该环境变量，让 Tauri 按空密码处理。

> **排障：日志报 `failed to decode secret key: ...`**
>
> 常见两种：`Missing comment in secret key`（私钥内容不完整，漏了首行）和 `Invalid symbol 37, offset 348`（私钥末尾多了字符）。
>
> 安装包本身已构建成功，失败发生在 updater 签名阶段，不是代码问题。`tauri signer generate` 写出的 `~/.tauri/foutube.key` 是 **base64 字符串**；如果先解码再手工复制，很容易漏掉第一行 `untrusted comment: ...`，Tauri 就会报这个错。注意密钥注释里的 `rsign encrypted secret key` 是 minisign 的固定格式，**空密码生成的密钥也是这样**，不能据此判断设过密码。
>
> 先在本地验证密钥（空密码就不要带 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）：
>
> ```bash
> printf 'updater-test' > /tmp/foutube-sign-test.txt
> TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/foutube.key)" \
> pnpm tauri signer sign /tmp/foutube-sign-test.txt
> rm -f /tmp/foutube-sign-test.txt /tmp/foutube-sign-test.txt.sig
> ```
>
> 提示 `Your file was signed successfully` 后重设 Secret。用命令从原始文件写入，避免复制粘贴混入提示符或漏行：
>
> ```bash
> # 私钥：直接从文件写入，最稳妥；不要解码，也不要从终端输出里复制
> gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/foutube.key
>
> # 只有生成时设过 passphrase 才需要下面这一项，且必须与生成时完全一致
> # printf %s '你的密码' | gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
> ```
>
> 若报 `Invalid symbol 37, offset 348`：37 是 `%` 的 ASCII 码，说明 Secret 末尾混入了 `%`，通常是从 zsh 的 `cat` 输出复制时带上了终端标记。新 workflow 不再静默清洗私钥，而会在 `validate` job 直接失败；按上面的重定向命令重设 Secret。
>
> 若已误建 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`（尤其是非空值），用 `gh secret delete TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 删除后再重跑。
>
> 修好后到失败的 Actions 运行页点 **Re-run all jobs** 即可，不需要重新打 tag。

**第四步：正式发布（关键）**

updater 的 endpoint 是 `/releases/latest/download/latest.json`。**草稿 Release 不会成为 latest**，因此每次发布必须在草稿里确认产物无误后点 **Publish release** 正式发布，客户端才能检测到更新。

客户端检测已接入：启动时延迟 3 秒静默检测一次，发现新版本时顶栏更新按钮出现高亮圆点并弹出提示；点击顶栏更新按钮可手动检测。确认后 `check()` → `downloadAndInstall()`（带下载进度）→ `relaunch()`。启动静默检测的失败会被忽略，不打扰用户。

> 旧的 v0.1.1 用户因当时未带 updater 插件，收不到更新提示，属正常现象；从接入 updater 后的第一个正式版本起才生效。

### 6.3 受保护环境与操作系统代码签名

在仓库 **Settings → Environments** 创建名为 `release` 的环境，把 6.2 的 updater 凭据和下面的系统签名凭据保存在该环境中。为了让 tag push 后立即开始构建，不要给这个环境配置 Required reviewers；需要阻止未授权 tag 时，应使用仓库 tag 规则或保护规则。

updater 的 minisign 签名与操作系统代码签名是两层独立保护：

- **macOS**：按 Tauri 约定的环境变量配置 `APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`。workflow 会把这些值传给 Tauri，由它完成 Developer ID 签名和公证。
- **Windows**：配置 `WINDOWS_CERTIFICATE`（PFX 文件的 Base64 内容）和 `WINDOWS_CERTIFICATE_PASSWORD`。workflow 在 Windows runner 导入证书，并通过 Tauri 的 `certificateThumbprint` 配置完成 Authenticode 签名。
- 缺少系统签名凭据时仍可做内部构建，但 workflow 只会留下未签名草稿；这种草稿不应发布到稳定通道。

updater 私钥必须离线备份。丢失后无法继续给已安装用户发布更新；泄露后攻击者可以签署恶意更新。不要在普通密钥轮换中随意替换它，因为已安装客户端只信任配置中的旧公钥。

---

## 7. 打包前注意事项（必读）

> 本机开发可以直接跑，但**打包分发前**必须逐项确认以下内容，否则用户拿到的安装包会下载失败。

### 7.1 当前 binaries 状态与缺口

本机（arm64）开发所需的 4 个文件已齐全且可执行：

| 文件 | 状态 |
|---|---|
| `yt-dlp-aarch64-apple-darwin` | ✅ universal，含 x86_64 / arm64 两种架构 |
| `ffmpeg-aarch64-apple-darwin` | ✅ ffmpeg 9.1（动态链接，本机开发可用） |
| `ffprobe-aarch64-apple-darwin` | ✅ ffprobe 9.1（动态链接，本机开发可用） |
| `deno-aarch64-apple-darwin` | ✅ deno 2.9.9 |

x86_64 / Windows / Linux 的 sidecar **不在本地保留**，由 GitHub Actions 在打包前按目标平台下载并放入 `binaries/`。本地只跑 `pnpm tauri dev` 时无需关心。CI 下载的 ffmpeg / ffprobe 是静态版，会覆盖本地的动态版。

### 7.2 ⚠️ ffmpeg / ffprobe 必须换成静态构建（关键）

当前 `binaries/` 中的 ffmpeg / ffprobe 是从 Homebrew 复制的**动态链接版**，依赖本机路径：

```text
/opt/homebrew/Cellar/ffmpeg/9.1_1/lib/libavcodec.63.dylib
/opt/homebrew/opt/openssl@4/lib/libssl.4.dylib
...
```

- **本机开发**：完全正常，能合并音视频。
- **打包分发**：用户机器上没有这些 Homebrew 库，合并音视频会失败。

CI 打包统一使用 `eugeneware/ffmpeg-static` 的 `b6.1.1` 静态构建（macOS arm64/x64、Windows x64、Linux x64 全覆盖），由 `scripts/prepare-binaries.mjs` 自动下载，无需手动替换。

若临时在本机执行 `pnpm tauri build`，需自行把 `binaries/` 中对应平台的 ffmpeg / ffprobe 换成静态版：

| 平台 | 本地静态构建来源 |
|---|---|
| macOS | evermeet.cx / osxexperts.net |
| Windows | gyan.dev（essentials 静态包） |
| Linux | johnvansickle.com |

替换后用 `otool -L <文件>`（macOS）检查，输出里不应再出现 `/opt/homebrew` 等本机路径。

### 7.3 授权与合规

- **yt-dlp**：源码 / wheel 为 Unlicense，但官方 PyInstaller 独立二进制含 GPLv3 代码。随应用分发独立二进制需遵守 GPLv3 并附许可说明。
- **ffmpeg**：按 LGPL / GPL 构建版本分别处理许可义务。
- **产品边界**：仅用于下载用户有权访问的内容，不内置绕过付费墙 / DRM 的能力。

### 7.4 签名与公证

updater 签名保证应用内更新包没有被篡改；macOS Developer ID / 公证和 Windows Authenticode 负责系统安装信任。两者的凭据和检查方式见 6.2、6.3。

---

## 8. 常见问题

**Q：`failed to watch .../Cargo.toml: No path was found`**
A：Rust 后端骨架缺失。当前已补齐 `Cargo.toml`、`build.rs`、`src/` 等文件；若仍出现，确认目录位于 `src-tauri/` 下。

**Q：`rustc 1.88.0 is not supported`**
A：升级 Rust 到 ≥ 1.92（第 1 节）。这是目前最主要的启动失败原因。

**Q：界面能开，但解析链接报错**
A：检查 `binaries/` 是否放入了对应平台的 yt-dlp；再看报错是否与反爬有关（403 / 人机验证），可在设置里配置代理、cookies 或 player client。

**Q：`ERR_PNPM_IGNORED_BUILDS`**
A：pnpm 11 的构建脚本安全策略。`pnpm-workspace.yaml` 已将 esbuild 设为 `false`，正常运行不会触发；如重装后出现，执行 `pnpm approve-builds` 选择允许。

---

## 附：当前项目约定

- 前端：`pnpm dev` / `pnpm build`
- 桌面：`pnpm tauri dev` / `pnpm tauri build`
- 包管理器：**pnpm 11.5.0**（禁用 npm）
- 主题：抹茶绿主题色，支持浅色 / 深色 / 跟随系统（首页顶部主题按钮切换并自动保存）
- 详细方案见 `DEVELOPMENT_PLAN.md`
