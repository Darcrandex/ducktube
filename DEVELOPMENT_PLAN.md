# FouTube 开发方案

> 基于开源项目 [yt-dlp](https://github.com/yt-dlp/yt-dlp) 构建的全新 UI YouTube 视频下载器。
>
> 版本：v1.0 · 日期：2026-12-16

---

## 1. 项目概述

### 1.1 目标

做一个体验现代化、轻量、跨平台的桌面视频下载器。底层复用 yt-dlp 强大的站点解析与下载能力，上层用全新设计的 UI 提供友好的交互，让用户无需接触命令行即可完成下载。

### 1.2 已确认的决策

| 项目 | 决策 |
|---|---|
| 应用形态 | 桌面应用 |
| 技术栈 | Tauri 2 + React / TypeScript |
| 首版范围 | MVP（核心下载链路） |
| 目标平台 | Windows / macOS / Linux（三平台） |

### 1.3 为什么这样做

yt-dlp 官方明确建议：**集成时不要解析普通 stdout**，而应使用 `-J` / `--dump-json`、`--print`、`--progress-template`、`--exec` 等结构化输出。因此正确的做法是把 yt-dlp 当作**独立子进程**运行，通过 JSON 通信，而不是把它嵌入应用主进程。这样带来三个决定性优势：

1. **引擎可独立升级** —— 应对 YouTube 持续升级的反爬策略（见第 5 节），不必等待 App 发版。
2. **前端技术栈不受束缚** —— 可以用任意现代 Web 技术做 UI，不被 Python 生态锁定。
3. **隔离性更好** —— 引擎崩溃不会拖垮整个应用。

官方 Python API（`YoutubeDL` 类）虽然功能更强，但会把应用锁死在 Python 运行时里，不适合作为现代 GUI 应用的架构基础。

---

## 2. 项目现状调研

### 2.1 yt-dlp 本体

| 项目 | 数据 |
|---|---|
| 最新版本 | 2026.12.12（2026-12-13 发布） |
| 活跃度 | 约 21.6 万 star，主分支持续高频更新 |
| 主语言 | Python |
| 许可证 | Unlicense（源码、PyPI 源码包与 wheel） |

### 2.2 同类 GUI 项目（参考）

| 项目 | 技术栈 | 说明 |
|---|---|---|
| yt-dlp.app | Tauri v2 + Rust | 强调零配置、引擎自动下载与热更新 |
| OSD Downloader | Tauri + React | sidecar 进程集成、格式选择、队列 |
| imsyy/yt-dlp-gui | Tauri + Vue | 跨平台，支持 1000+ 站点 |
| VidBee | Electron + React + TS | UI 友好，多任务队列 |
| ezytdl | Electron | yt-dlp 高级前端 |

**结论**：Tauri 与 Electron 都是成熟可行路线；对工具型应用，Tauri 在体积与启动速度上优势明显。

---

## 3. 技术架构

### 3.1 分层设计

```
┌─────────────────────────────────────────────────────────┐
│ 界面层 · Web UI                                         │
│ React + TypeScript / Vite / Tailwind + shadcn / Zustand │
├─────────────────────────────────────────────────────────┤
│ 应用层 · Tauri 2 (Rust)                                 │
│ 原生壳 / IPC 命令桥 / SQLite 持久化                      │
├─────────────────────────────────────────────────────────┤
│ 引擎层 · 子进程 sidecar（核心，可独立升级）               │
│ yt-dlp / Deno + yt-dlp-ejs / ffmpeg + PO Token provider │
├─────────────────────────────────────────────────────────┤
│ 资源层 · 本地系统                                       │
│ 结构化输出 / 浏览器 cookies / 文件系统                   │
└─────────────────────────────────────────────────────────┘
```

### 3.2 桌面壳选型对比

| 维度 | Tauri 2（选用） | Electron |
|---|---|---|
| 安装包体积 | 约 10–15 MB | 约 80–150 MB |
| 内存占用 | 低（复用系统 WebView） | 高（自带 Chromium） |
| sidecar 进程管理 | 内置 `Command.sidecar()` | `child_process` 手写 |
| 系统原生能力 | Rust 插件，权限模型严格 | Node API，生态繁杂 |
| 开发效率 | 需少量 Rust | 纯 JS/TS 上手最快 |
| 现成参考 | yt-dlp.app、OSD | VidBee、ezytdl |

选择 Tauri 的理由：下载器是工具型应用，用户很在意启动速度与安装包体积；且 `Command.sidecar()` 对子进程的管理开箱即用，与本项目"引擎即子进程"的架构天然契合。

### 3.3 推荐目录结构

```
yt-fuload/
├── src/                        # React 前端
│   ├── components/             # UI 组件
│   ├── stores/                 # Zustand 状态（队列、设置）
│   ├── lib/                    # IPC 封装、类型定义
│   └── App.tsx
├── src-tauri/                  # Rust 后端
│   ├── src/
│   │   ├── commands.rs         # IPC 命令
│   │   ├── downloader.rs       # sidecar 进程管理
│   │   └── db.rs               # SQLite 持久化
│   ├── binaries/               # yt-dlp / ffmpeg / deno 等 sidecar
│   ├── capabilities/           # Tauri 权限配置
│   └── tauri.conf.json
├── docs/                       # 项目文档
├── DEVELOPMENT_PLAN.md         # 本文档
├── package.json
└── README.md
```

---

## 4. 核心实现链路

一次下载的完整运行时数据流：

### 步骤 1 · 粘贴链接
前端校验 URL 格式与站点是否受支持。

### 步骤 2 · 解析元数据
Rust 侧通过 sidecar 执行：

```bash
yt-dlp --dump-json <URL>
```

解析返回的 JSON，提取标题、时长、缩略图、可用格式列表（清晰度、编码、文件大小等），渲染到 UI 供用户选择。

> 注意：`YoutubeDL.extract_info` 的返回值**不保证可 JSON 序列化**，如需序列化请用 `YoutubeDL.sanitize_info` 处理。使用子进程 `--dump-json` 时输出已是规范 JSON，可规避此问题。

### 步骤 3 · 选择格式
用户选择清晰度 / 音视频组合，生成对应的 format 选择字符串（如 `bv*+ba/b`）。

### 步骤 4 · 下载与进度
执行下载并输出结构化进度：

```bash
yt-dlp -f <format> --progress-template <template> -o <output> <URL>
```

逐行读取 stdout 中的进度 JSON，通过 Tauri event 推送到前端更新进度条；支持取消与失败重试，MVP 不提供进程级暂停，取消后可重新下载。

### 步骤 5 · 合并落盘
ffmpeg 完成音视频合流与后处理，文件落盘到用户配置目录。

---

## 5. 关键风险与应对

> 本节直接影响产品能否"持续可用"，优先级高于 UI 打磨。

### 5.1 YouTube 反爬（2026 年现状）

YouTube 已完成一轮底层反爬架构升级，主要变化与应对：

| 变化 | 表现 | 应对 |
|---|---|---|
| SABR 协议逐步替代 DASH | 能解析页面但下载 403 或仅低清 | 指定 `tv` / `mweb` 等 player_client |
| PO Token 强制校验 | 403 或"确认你不是机器人"页面 | 内置 PO Token provider 插件（如 bgutil） |
| JS 签名求解需运行时 | 部分格式拿不到、只剩低清 | 内置 Deno + yt-dlp-ejs |
| 登录态内容 | 会员/年龄限制内容不可访问 | 支持导入浏览器 cookies |

**架构层面的要求（MVP 先做检测，更新留待后续）**：

1. 引擎独立更新是后续目标；MVP 通过一键环境检测确认 yt-dlp 版本与依赖状态。
2. 内置或自动安装 JS 运行时（Deno / Node）。
3. 集成 PO Token provider 插件。
4. 设置中允许调整 `player_client` 等 extractor 参数。
5. 错误归因要清晰：区分"IP 被风控" / "缺 Token" / "需登录" / "版本过旧"，而不是让用户对着 403 发懵。

### 5.2 IP 风控

数据中心 / VPN IP 大面积被拦截。UI 需提供清晰的诊断提示与代理设置入口，并对 403 / 429 做有限次数的智能重试。

### 5.3 授权合规

| 分发内容 | 许可证 | 合规要求 |
|---|---|---|
| yt-dlp 源码 / PyPI wheel | Unlicense | 可自由使用 |
| 官方 PyInstaller 独立二进制 | 含 GPLv3 代码 | 随应用分发需遵守 GPLv3 |

建议：明确所分发二进制的许可证来源，必要时在应用中附上第三方许可清单（`THIRD_PARTY_LICENSES.txt`）。

### 5.4 法律边界

产品定位为"下载用户有权访问的内容"的工具，不内置绕过付费墙或 DRM 的能力，在 UI 中加入合规使用提示。

---

## 6. MVP 范围

**包含**

- 单视频链接下载
- 元数据预览与格式选择（清晰度 / 音视频 / 文件大小）
- 下载队列：进度、取消、重新下载
- 基础设置：下载目录、cookies 导入、代理、一键环境检测
- 清晰的错误提示与归因
- Windows / macOS / Linux 三平台构建

**不包含（留待 v2）**

- 播放列表 / 频道批量下载
- 字幕 / 弹幕下载
- 主题定制
- 下载历史可视化与搜索

---

## 7. 三平台打包

| 平台 | 产物 | 注意事项 |
|---|---|---|
| macOS | `.dmg` / `.app` | 需开发者签名与公证；注意 Apple Silicon 兼容 |
| Windows | NSIS / MSI 安装包 | 需处理 SmartScreen 签名 |
| Linux | AppImage / deb | 注意 sidecar 执行权限 |

已落地 `.github/workflows/release.yml` 与 `scripts/release.mjs`：提交业务代码后运行 `pnpm release` 自动递增版本、创建发布提交与 annotated tag 并推送；`v*` tag 触发 Actions 按矩阵构建四个目标并上传草稿 Release，人工检查后手动发布。签名与公证可在 Secrets 配置后启用（详见 `BUILD.md` 第 6 节）。

---

## 8. 实施路线

| 阶段 | 任务 |
|---|---|
| 1. 项目骨架 | Tauri 2 + React 初始化，配置 sidecar，三平台基础构建跑通 |
| 2. 核心链路 | 接通元数据解析 → 格式选择 → 下载 → 进度回传，跑通第一条完整下载 |
| 3. 队列与设置 | 实现下载队列管理、设置面板、cookies / 代理配置 |
| 4. 反爬加固 | 集成 JS 运行时、PO Token provider、引擎更新、错误归因 |
| 5. 打包发布 | CI 矩阵构建、三平台安装包、签名与公证 |

---

## 附录 · 参考链接

- yt-dlp 仓库：https://github.com/yt-dlp/yt-dlp
- 嵌入 yt-dlp 官方文档：https://github.com/yt-dlp/yt-dlp#embedding-yt-dlp
- Tauri 2 文档：https://v2.tauri.app/
- PO Token provider（bgutil）：https://github.com/yt-dlp-ejs/bgutil-ytdlp-pot-provider
