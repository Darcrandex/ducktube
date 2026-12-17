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

curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos \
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

### 6.1 GitHub Actions 手动构建（推荐）

已提供 `.github/workflows/release.yml` 与 `scripts/prepare-binaries.mjs`：

- 触发方式：**只在 GitHub Actions 页面手动 Run workflow**，默认自动使用仓库里最新的 `v*` tag，无需填写；推送 tag 不会自动触发构建
- 构建矩阵：macOS arm64、macOS x86_64、Windows x64、Linux x64
- 每个 job 先 checkout 到填写的 tag，再按 `TARGET_TRIPLE` 下载当前平台的四个 sidecar，执行 `pnpm tauri build`
- yt-dlp / ffmpeg / ffprobe / deno 全部由 CI 按需下载，不提交进仓库
- 产物上传到**草稿 Release**，人工确认后再正式发布

发布流程：

```bash
# 1. 先提交业务代码
git add .
git commit -m "feat: 你的改动"

# 2. 自动递增版本（默认补丁）、生成 release commit、打 tag，并推送分支与 tag
pnpm release          # 例如 0.1.3 -> 0.1.4
pnpm release minor
pnpm release major
```

第 3 步：到仓库 **Actions → Release → Run workflow**，直接点运行即可，会自动构建最新的 `v0.1.4` tag。脚本推送分支和 tag **不会**触发构建；若要构建旧 tag，可在 Run workflow 时填写 `tag_name` 覆盖。

`pnpm release` 从 `package.json` 读取当前版本并自动递增，同步更新 `package.json` / `tauri.conf.json` / `Cargo.toml` / `Cargo.lock` 四处版本号，生成 `chore: release vX.Y.Z` 提交和 annotated tag，并推送到 `origin`。

- 更新段位：`patch`（默认）/ `minor` / `major`
- 默认推送分支和 tag 到 `origin`；`--no-push` 只创建本地提交和 tag
- `--push` 为兼容写法，与默认行为一致
- 推送不会触发构建，每次发布都要在 Actions 页手动运行 Release workflow
- 加 `--dry-run` 只预览不改动：`pnpm release minor --dry-run`
- 执行前工作区必须干净（业务代码需先提交）；使用 `--push` 时远端不可达会在改动文件前中止

> 版本号以 `package.json` 为准。若要为已有 tag 构建而不递增版本，手动执行 `git tag vX.Y.Z && git push origin vX.Y.Z`，然后在 Actions 页填写该 tag。

> 前提：仓库已推送到 GitHub。macOS 签名/公证、Windows 代码签名的证书步骤仍以注释形式留在 workflow 中，配置证书后再启用；它们只影响 Gatekeeper / SmartScreen 提示，不影响 updater 签名（见 6.2）。

### 6.2 应用内自动更新（updater）密钥配置

项目已接入 `tauri-plugin-updater`，`-updater` 的构建产物（`.sig` + `latest.json`）由 CI 自动生成并上传。**updater 强制签名**，启用前必须生成一对密钥并配置两处：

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

workflow 会注入这两个 secret。空密码密钥不需要配置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`，Tauri 会自动按空密码处理。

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
> 提示 `Your file was signed successfully` 后再重设 Secret（用命令写入，避免复制粘贴漏行）：
>
> ```bash
> # 私钥：直接从文件写入，最稳妥；不要解码，也不要从终端输出里复制
> gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/foutube.key
>
> # 只有生成时设过 passphrase 才需要下面这一项，且必须与生成时完全一致
> # printf %s '你的密码' | gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
> ```
>
> 若报 `Invalid symbol 37, offset 348`：37 是 `%` 的 ASCII 码，348 正好是私钥文件长度，说明 secret 末尾多了一个 `%`。这通常是从 zsh 终端 `cat` 输出复制时，把 zsh 在文件末尾（无换行）显示的反色 `%` 标记一起复制进去了。workflow 里已加自动清理步骤（剥掉 `%`、空白和换行），所以即使 secret 带了多余字符也能构建；但仍建议用上面的 `<` 重定向方式重设，保持 secret 干净。
>
> 若已误建 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`（尤其是非空值），用 `gh secret delete TAURI_SIGNING_PRIVATE_KEY_PASSWORD` 删除后再重跑。
>
> 修好后到失败的 Actions 运行页点 **Re-run all jobs** 即可，不需要重新打 tag。

**第四步：正式发布（关键）**

updater 的 endpoint 是 `/releases/latest/download/latest.json`。**草稿 Release 不会成为 latest**，因此每次发布必须在草稿里确认产物无误后点 **Publish release** 正式发布，客户端才能检测到更新。

客户端检测已接入：启动时延迟 3 秒静默检测一次，发现新版本时顶栏更新按钮出现高亮圆点并弹出提示；点击顶栏更新按钮可手动检测。确认后 `check()` → `downloadAndInstall()`（带下载进度）→ `relaunch()`。启动静默检测的失败会被忽略，不打扰用户。

> 旧的 v0.1.1 用户因当时未带 updater 插件，收不到更新提示，属正常现象；从接入 updater 后的第一个正式版本起才生效。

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

macOS 需开发者签名 + 公证（否则用户需手动解除隔离）；Windows 建议代码签名规避 SmartScreen 提示。操作见第 6 节。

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
