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

开发阶段本机只需保留**当前平台**的一套 sidecar。**没有当前平台的二进制时界面能打开，但点击解析/下载会失败。**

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

> yt-dlp 官方 `yt-dlp_macos` 是 universal 二进制，当前 arm64 开发只需保留 `yt-dlp-aarch64-apple-darwin` 这一份。
> ffmpeg / ffprobe 需自行准备各平台构建（macOS 用 evermeet.cx，Windows 用 gyan.dev，Linux 用 johnvansickle.com）；deno 从 GitHub Releases 取对应 triple 的包。

注意：`binaries/` 下的可执行文件已在 `.gitignore` 中排除，不会提交到仓库。

---

## 6. 本地打包

`tauri.conf.json` 中 `bundle.targets` 已配置为 `dmg`/`app`（macOS）、`nsis`（Windows）、`deb`/`appimage`（Linux）。

```bash
cd /Users/darcrand/vscode-workspace/apps/yt-fuload
pnpm tauri build
```

产物位于 `src-tauri/target/release/bundle/`。

- macOS：需开发者签名与公证，否则用户需手动解除隔离。
- Windows：建议代码签名以规避 SmartScreen 提示。
- Linux：注意 sidecar 需保留可执行权限。

### 6.1 发布新版本（GitHub Actions）

发布流程分两段：本地脚本负责递增版本、创建发布提交与 tag 并推送；tag 推送后由 GitHub Actions 自动构建四个平台，并创建一个 **草稿 Release**，最后在 GitHub 上人工检查并手动发布。

```text
提交业务代码
  → pnpm release
  → 自动递增版本、同步四处版本号
  → 创建 chore: release vX.Y.Z 提交与 annotated tag
  → 原子推送 main 与 tag
  → Actions 自动触发
  → 校验 tag 与版本、前端构建
  → 四平台并行构建安装包并上传 artifact
  → 汇总校验产物、生成 SHA256SUMS.txt
  → 创建草稿 Release
  → 在 GitHub 检查产物后手动 Publish release
```

#### 第一步：提交业务代码

```bash
git switch main
git pull --ff-only

git add .
git commit -m "fix: 描述本次修复"
```

#### 第二步：执行发布脚本

要求当前分支为 `main` 且工作区干净：

```bash
pnpm release --dry-run       # 预览下一个 patch 版本
pnpm release                  # 0.1.6 -> 0.1.7
pnpm release minor            # 0.1.6 -> 0.2.0
pnpm release major            # 0.1.6 -> 1.0.0
pnpm release 0.3.0            # 明确指定更高的稳定版本
```

脚本会先确认本地与远端 tag 不冲突、本地 `main` 未落后于远端，然后自动：

1. 同步 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 四处版本号。
2. 创建 `chore: release vX.Y.Z` 提交。
3. 创建 `vX.Y.Z` annotated tag。
4. 原子推送 `main` 与 tag 到 `origin`。

`package.json` 是版本号入口，其余三处必须与它一致；版本只接受 `X.Y.Z` 稳定格式，不能低于当前版本。

#### 第三步：Actions 自动构建

推送 tag 会自动触发 `.github/workflows/release.yml`：

1. `validate`：确认 tag 是 annotated tag、指向当前提交且与四处版本号一致，运行 `pnpm build`。
2. `build`：macOS arm64、macOS x86_64、Windows x64、Linux x64 四个 job 并行构建。构建前由 `scripts/prepare-binaries.mjs` 按目标平台下载固定版本的 yt-dlp / ffmpeg / ffprobe / deno 并校验 SHA-256。
3. `publish`：下载四个平台的 artifact，确认五个安装包齐全，生成 `SHA256SUMS.txt`，创建 **draft Release**。

构建输入固定：runner 为 `macos-15` / `macos-15-intel` / `windows-2022` / `ubuntu-22.04`，Node `22.24.0`，Rust `1.100.1`，Actions 依赖固定在 commit SHA。

#### 第四步：手动发布

进入 GitHub 仓库的 **Releases** 页面打开该草稿，检查各平台安装包与 `SHA256SUMS.txt`，确认无误后点击 **Publish release**。

失败处理：

- 原子推送失败：本地发布提交和 tag 会保留，按脚本输出的重试命令补推；不要重复运行版本脚本。
- CI 临时失败：在该次 Actions 运行页点击 Re-run jobs。
- 代码或构建失败：修复并提交新 commit，再运行 `pnpm release patch` 生成下一个版本；不要移动已推送的 tag。
- 草稿验收失败：删除草稿，修复后用更高补丁版本重新发布。

#### 可选：系统签名与公证

workflow 已预留 macOS 与 Windows 签名环境变量；未配置时仍会生成未签名的草稿安装包，仅适合内部验收。

- **macOS**：在仓库 Secrets 配置 `APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`。
- **Windows**：配置 `WINDOWS_CERTIFICATE`（PFX 文件的 Base64 内容）与 `WINDOWS_CERTIFICATE_PASSWORD`。

---

## 7. 打包前注意事项（必读）

> 本机开发可以直接跑，但**打包分发前**必须逐项确认以下内容，否则用户拿到的安装包会下载失败。

### 7.1 当前 binaries 状态

本机（arm64）开发所需的 4 个文件已齐全且可执行：

| 文件 | 状态 |
|---|---|
| `yt-dlp-aarch64-apple-darwin` | ✅ universal，含 x86_64 / arm64 两种架构 |
| `ffmpeg-aarch64-apple-darwin` | ✅ ffmpeg 9.1（动态链接，本机开发可用） |
| `ffprobe-aarch64-apple-darwin` | ✅ ffprobe 9.1（动态链接，本机开发可用） |
| `deno-aarch64-apple-darwin` | ✅ deno 2.9.9 |

x86_64 / Windows / Linux 所需的 sidecar 需在对应平台打包前另行准备并放入 `binaries/`。

### 7.2 ⚠️ ffmpeg / ffprobe 必须换成静态构建（关键）

当前 `binaries/` 中的 ffmpeg / ffprobe 是从 Homebrew 复制的**动态链接版**，依赖本机路径：

```text
/opt/homebrew/Cellar/ffmpeg/9.1_1/lib/libavcodec.63.dylib
/opt/homebrew/opt/openssl@4/lib/libssl.4.dylib
...
```

- **本机开发**：完全正常，能合并音视频。
- **打包分发**：用户机器上没有这些 Homebrew 库，合并音视频会失败。

打包前需把 `binaries/` 中对应平台的 ffmpeg / ffprobe 换成静态版：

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

- **macOS**：配置 `APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`，由 Tauri 完成 Developer ID 签名和公证。
- **Windows**：配置代码签名证书并完成 Authenticode 签名。

---

## 8. 常见问题

**Q：`failed to watch .../Cargo.toml: No path was found`**
A：Rust 后端骨架缺失。确认 `Cargo.toml`、`build.rs`、`src/` 等文件位于 `src-tauri/` 下。

**Q：`rustc 1.88.0 is not supported`**
A：升级 Rust 到 ≥ 1.94（第 1 节）。这是目前最主要的启动失败原因。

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
