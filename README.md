# DuckTube

> 一款专注于 **YouTube 视频下载**的现代化桌面应用 —— 基于 [yt-dlp](https://github.com/yt-dlp/yt-dlp) 构建、全新 UI、轻量跨平台（macOS / Windows / Linux）。

DuckTube 把强大的 yt-dlp 引擎封装进一个原生桌面应用里，**专为 YouTube 视频下载而设计**：粘贴 YouTube 链接即可解析视频信息，按清晰度选择格式，支持视频 / 纯音频下载、并发队列、实时进度、取消与重试，并内置浏览器 Cookies、Player client 与一键环境检测，无需接触命令行即可完成下载。

> **平台定位**：DuckTube 专注服务于 YouTube。浏览器 Cookies、Player client、JS 签名求解、错误归因等能力均针对 YouTube 专项优化。底层 yt-dlp 虽可解析其他站点，但本项目不对其提供支持与保障。

技术栈：**Tauri 2（Rust）+ React 18 + TypeScript + Vite + Tailwind CSS + Zustand**。

---

## 界面预览

> 点击图片查看大图。

<table>
  <tr>
    <td align="center"><b>链接解析与格式选择</b></td>
    <td align="center"><b>设置与排障</b></td>
    <td align="center"><b>关于</b></td>
  </tr>
  <tr>
    <td align="center"><a href="docs/preview/s1.jpg"><img src="docs/preview/s1.jpg" width="300" alt="链接解析与格式选择"></a></td>
    <td align="center"><a href="docs/preview/s2.jpg"><img src="docs/preview/s2.jpg" width="300" alt="设置与排障"></a></td>
    <td align="center"><a href="docs/preview/s3.jpg"><img src="docs/preview/s3.jpg" width="300" alt="关于"></a></td>
  </tr>
</table>

---

## 功能特性

### 视频解析与格式选择

- 粘贴 YouTube 视频链接，一键解析标题、封面、作者、时长与全部可用格式
- 按分辨率自动归并清晰度档位，展示推荐码率与预估文件大小
- **下载视频**：按所选分辨率取最高码率，优先选择 `h264 + m4a` 并以 MP4 合并输出，自动逐级降级兜底
- **仅下载音频**：自动选择最高码率音轨（优先 `m4a`）
- 解析失败展示明确原因与后续排查建议

### 下载队列

- 多任务队列管理：**排队中 / 下载中 / 已完成 / 失败 / 已取消** 状态一目了然
- 可配置并发下载数（默认 2，范围 1–8，调整后立即补位）
- 实时展示进度条、下载速度与剩余时间（ETA）
- 支持取消下载（含排队中任务）与失败 / 取消后重新下载
- 完成后显示最终文件名与路径，一键打开所在目录
- 支持清理已完成 / 失败 / 已取消的任务

### 设置与排障

- **下载目录**：自定义保存位置，留空使用系统默认下载目录
- **浏览器 Cookies**：分两种方式，二选一——①「从浏览器获取」：下拉框列出当前系统支持直读的浏览器（Windows 上仅 Firefox / Opera / Vivaldi，Chromium 系受系统加密保护不可直读），不要求已安装；选中尚未安装的浏览器时，下拉框下方给出官网下载入口；选中后点击「获取 Cookie」读取；②「导入 Cookie 文件」：用浏览器扩展导出 Netscape 格式 cookies.txt 后导入，适用所有浏览器。两种方式均显示读取结果与登录态，用于访问会员 / 年龄限制内容
- **Player client**：可指定 `youtube:player_client`（如 `tv,mweb`）用于应对反爬与 403
- **下载环境测试**：逐项检查网络连通性（直连 YouTube）、下载目录可写性与 Cookies 读取状态，每项独立执行并显示结果或错误信息；内置组件（yt-dlp / ffmpeg / ffprobe / deno）随应用分发、无需逐项检查
- **清晰的错误归因**：区分人机验证、403 / PO Token 缺失、需登录 / 会员权限、视频不可用、Cookies 读取失败、链接错误等情况，给出针对性提示

### 体验

- 鸭子黄主题色，支持**浅色 / 深色 / 跟随系统**，切换即时生效并自动保存
- 设置与主题持久化保存，重启后保留
- 内置 sidecar 二进制（yt-dlp、ffmpeg、ffprobe、deno），打包后不依赖系统 PATH
- **启动更新提醒**：打开应用时后台检查 GitHub 正式发布的最新版本，发现新版本在右下角提示并提供下载入口；网络异常时静默跳过，不打扰使用。可「稍后提醒」或「忽略此版本」（仅该版本）

> 更新提醒读取 GitHub Releases 的 `releases/latest`，只识别**已正式发布**的版本，草稿与预发布不会触发提示；因此发布后需在 Releases 页面点击 Publish release 才会对已安装用户生效。

---

## 技术架构

```
┌─────────────────────────────────────────────────────────┐
│ 界面层 · Web UI                                         │
│ React + TypeScript / Vite / Tailwind / Zustand          │
├─────────────────────────────────────────────────────────┤
│ 应用层 · Tauri 2 (Rust)                                 │
│ 原生壳 / IPC 命令桥 / 设置持久化 / 队列与并发调度         │
├─────────────────────────────────────────────────────────┤
│ 引擎层 · 子进程 sidecar（核心，可独立升级）               │
│ yt-dlp / ffmpeg / ffprobe / deno                        │
├─────────────────────────────────────────────────────────┤
│ 资源层 · 本地系统                                       │
│ 结构化 JSON 输出 / 浏览器 cookies / 文件系统              │
└─────────────────────────────────────────────────────────┘
```

- 后端以**独立子进程**方式调用 yt-dlp：解析使用 `--dump-single-json`，下载使用 `--progress-template` 与 `--print after_move:...` 输出结构化进度与最终文件路径，避免解析普通 stdout
- 前后端通过 Tauri IPC 命令与 `download://progress` 事件通信
- 设置保存在应用数据目录的 `settings.json`（identifier：`com.ducktube.app`）

### 目录结构

```
ducktube/
├── src/                        # React 前端
│   ├── components/             # 链接输入、格式选择、下载队列、设置抽屉、主题切换
│   ├── hooks/                  # 下载事件订阅、主题应用
│   ├── lib/                    # IPC 封装与类型定义
│   ├── stores/                 # Zustand 状态（队列、设置）
│   └── App.tsx
├── src-tauri/                  # Rust 后端
│   ├── src/
│   │   ├── commands.rs         # IPC 命令
│   │   ├── downloader.rs       # sidecar 进程管理、进度解析、并发队列
│   │   ├── diagnostics.rs      # 一键环境检测
│   │   ├── browsers.rs         # 浏览器检测
│   │   ├── store.rs            # 设置读写
│   │   └── models.rs           # 数据模型
│   ├── binaries/               # sidecar 二进制（不入库，按平台准备）
│   └── tauri.conf.json
├── scripts/                    # sidecar 下载校验、版本发布脚本
├── .github/workflows/          # 多平台构建与草稿 Release
├── BUILD.md                    # 构建与运行指南
├── DEVELOPMENT_PLAN.md         # 开发方案设计
└── RELEASE.md                  # Tauri 发布与签名通用指南
```

### IPC 命令一览

| 命令 | 说明 |
|---|---|
| `parse_url` | 调用 yt-dlp 解析视频元数据与格式列表 |
| `start_download` | 启动下载任务（超出并发上限时进入等待队列） |
| `cancel_download` | 取消运行中或排队中的任务 |
| `retry_download` | 以同一任务 ID 重新下载 |
| `get_settings` / `save_settings` | 读取 / 保存设置 |
| `list_browsers` | 列出浏览器及安装状态、Cookie 直读支持性与官方下载地址 |
| `run_diagnostics` | 按当前设置执行一键环境测试（网络、下载目录、Cookies） |
| `fetch_browser_cookies` | 读取指定浏览器的 YouTube Cookies 并返回统计结果 |
| `open_path` | 在文件管理器中打开路径 |

前端通过监听 `download://progress` 事件接收任务状态、进度、速度、ETA、错误与输出路径。

---

## 快速开始

### 1. 环境要求

| 依赖 | 版本要求 | 说明 |
|---|---|---|
| Node.js | ≥ 18 | 前端构建 |
| pnpm | **11.5.0** | 项目已锁定，不要使用 npm |
| Rust / rustc | **≥ 1.94** | Tauri 2.13 与 dialog 插件要求 |
| Xcode Command Line Tools | macOS 必需 | `xcode-select --install` |
| WebView2 | Windows 必需 | Win10 / Win11 一般已预装 |

```bash
node --version
pnpm --version
rustc --version
```

> 若 `rustc` 低于 1.94，请先执行 `rustup update stable`。这是最常见的启动失败原因。

### 2. 安装依赖

```bash
pnpm install
```

### 3. 准备 sidecar 二进制

应用运行依赖 `src-tauri/binaries/` 下的四个可执行文件：`yt-dlp`、`ffmpeg`、`ffprobe`、`deno`，命名遵循 `<工具名>-<target-triple>[.exe]`（如 `yt-dlp-aarch64-apple-darwin`）。

推荐使用脚本按当前平台自动下载固定版本并校验 SHA-256：

```bash
pnpm prepare-binaries
```

也可以手动下载对应平台文件放入 `src-tauri/binaries/`：

| 工具 | 用途 | 缺失后果 |
|---|---|---|
| `yt-dlp` | 解析与下载引擎 | 核心功能不可用 |
| `ffmpeg` / `ffprobe` | 音视频合并、媒体探测 | 无法合并音视频，只能下载单一格式 |
| `deno` | JS 运行时（应对 YouTube 签名校验） | 可能只能获取低清晰度或遭遇 403 |

常用 target triple：

| 平台 | target triple |
|---|---|
| macOS Apple Silicon | `aarch64-apple-darwin` |
| macOS Intel | `x86_64-apple-darwin` |
| Windows x64 | `x86_64-pc-windows-msvc`（文件名加 `.exe`） |
| Linux x86_64 | `x86_64-unknown-linux-gnu` |

> 没有当前平台的二进制时界面仍能打开，但点击解析 / 下载会失败。`binaries/` 下的文件已被 `.gitignore` 排除，不会提交到仓库。

### 4. 本地运行

```bash
# 一条命令（自动拉起前端开发服务器）
pnpm tauri dev
```

### 常用脚本

| 命令 | 说明 |
|---|---|
| `pnpm dev` | 仅启动前端开发服务器（端口 5173） |
| `pnpm build` | 类型检查并构建前端 |
| `pnpm tauri dev` | 启动桌面应用开发模式 |
| `pnpm tauri build` | 构建当前平台安装包（产物在 `src-tauri/target/release/bundle/`） |
| `pnpm prepare-binaries` | 下载并校验当前平台 sidecar 二进制 |
| `pnpm release` | 递增版本并创建发布提交与 tag，触发 CI 构建 |

---

## 打包与发布

### 本地打包

`tauri.conf.json` 已配置 macOS `dmg`/`app`、Windows `nsis`、Linux `deb`/`appimage` 打包目标：

```bash
pnpm tauri build
```

> **打包分发前注意**：`binaries/` 中的 ffmpeg / ffprobe 必须是静态构建（不依赖本机 Homebrew 等动态库），否则用户机器上无法合并音视频。使用 `pnpm prepare-binaries` 准备的文件已规避该问题。详见 [BUILD.md](BUILD.md) 第 7 节。

### 发布新版本（GitHub Actions）

```text
提交业务代码 → pnpm release
  → 自动同步四处版本号，创建发布提交与 annotated tag 并推送
  → Actions 触发：校验版本 → 四平台并行构建并下载校验 sidecar
  → 汇总产物、生成 SHA256SUMS.txt，创建草稿 Release
  → 人工检查后在 GitHub 手动 Publish release
```

```bash
pnpm release --dry-run   # 预览下一个 patch 版本
pnpm release             # patch：0.1.9 -> 0.1.10
pnpm release minor       # minor：0.1.9 -> 0.2.0
pnpm release major       # major：0.1.9 -> 1.0.0
pnpm release 0.3.0       # 指定明确的更高稳定版本
```

发布与签名流程详见 [BUILD.md](BUILD.md) 第 6.1 节与 [RELEASE.md](RELEASE.md)。

---

## 常见问题

**Q：界面能打开，但解析链接报错？**
检查 `src-tauri/binaries/` 是否已放入当前平台的 yt-dlp。若是 403 或人机验证，请在设置中配置浏览器 Cookies / Player client，并运行「下载环境测试」确认各项状态。

**Q：下载后只有单轨，或音视频没有合并？**
通常是安装包中的 `ffmpeg` / `ffprobe` sidecar 缺失、损坏或被安全软件误删（随应用分发，正常情况下都存在）。可重装应用或将其加入安全软件白名单。

**Q：出现 `rustc X is not supported`？**
升级 Rust 到 ≥ 1.94：`rustup update stable`。

**Q：下载的清晰度偏低或遇到 403？**
确认 `deno` sidecar 存在且可执行（用于 JS 签名求解；解析与下载时会通过 `--js-runtimes` 显式传给 yt-dlp），并可尝试在设置中调整 Player client（如 `tv,mweb`）。

**Q：需要下载会员 / 年龄限制视频？**
在设置的「浏览器 Cookies」里二选一：①「从浏览器获取」——下拉框列出当前系统支持直读的浏览器，选择其中一个已登录 YouTube 的浏览器，点右侧「获取 Cookie」，通过 `--cookies-from-browser` 直接使用；如果选中的浏览器尚未安装，下拉框下方会显示官网下载入口；②「导入 Cookie 文件」——安装 [Get cookies.txt LOCALLY](https://chromewebstore.google.com/detail/get-cookiestxt-locally/cclelndahbckbenkjhflpdbgdldlbecc)（[Firefox 版](https://addons.mozilla.org/firefox/addon/get-cookies-txt-locally/)）扩展导出 Netscape 格式 cookies.txt 后导入，通过 `--cookies` 使用。两种方式都会显示读取结果与登录态。

**Q：Windows 上读取浏览器 Cookies 总是失败？**
Windows 上 Chrome、Edge、Brave、Chromium 等受 App-Bound Encryption 保护，yt-dlp 无法从外部解密，因此不会出现在「从浏览器获取」的下拉框中。可选方案：改用 Firefox / Opera / Vivaldi（登录 YouTube 后在下拉框选中并点「获取 Cookie」），或任选浏览器用扩展导出 cookies.txt，切到「导入 Cookie 文件」标签导入。若无需会员内容，可不配置 Cookies。

---

## 合规与免责声明

- 本项目仅用于下载用户**有权访问**的内容，不内置绕过付费墙或 DRM 的能力，请遵守相关平台的服务条款与当地法律法规。
- 随应用分发的第三方二进制（yt-dlp、ffmpeg / ffprobe、deno）遵循各自许可证：yt-dlp 官方独立二进制含 GPLv3 代码，ffmpeg 按 LGPL / GPL 构建版本分别适用相应许可义务，分发时请遵守对应许可要求。

---

## 相关文档

- [BUILD.md](BUILD.md) — 环境要求、本地构建、sidecar 放置与发布流程
- [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) — 项目背景、架构选型与核心实现链路
- [RELEASE.md](RELEASE.md) — Tauri 2 应用通用构建、签名、公证与发布指南

## 参考链接

- [yt-dlp 仓库](https://github.com/yt-dlp/yt-dlp)
- [Tauri 2 文档](https://v2.tauri.app/)
- [PO Token provider（bgutil）](https://github.com/yt-dlp-ejs/bgutil-ytdlp-pot-provider)
