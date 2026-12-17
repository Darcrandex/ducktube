# Tauri 桌面应用构建与发布指南

本文是一份面向 Tauri 2 应用的通用教程，介绍从本地构建、版本管理、GitHub Actions 多平台打包，到代码签名、草稿 Release 与自动更新的完整发布流程。

不依赖任何特定项目或文档，你可以直接对照自己的 Tauri 项目落地。

---

## 1. 先理解 Tauri 的构建产物

Tauri 应用由两部分组成：前端（任意 Web 框架构建出的静态资源）和 Rust 后端（应用逻辑与窗口管理）。执行构建时：

```text
tauri build
  ├─ 1. 运行 beforeBuildCommand（例如 pnpm build），产出前端静态文件
  ├─ 2. 以 release 模式编译 Rust，并将前端资源嵌入可执行文件
  └─ 3. 调用平台打包器，生成安装包与分发格式
```

最终产物位于 `src-tauri/target/<target>/release/bundle/` 下，按平台划分为不同目录：

| 平台 | 常见打包格式 | 产物示例 | 说明 |
|---|---|---|---|
| macOS | `app`、`dmg` | `MyApp_1.0.0_aarch64.dmg` | `.app` 是应用包，`.dmg` 是分发磁盘镜像 |
| Windows | `nsis`、`msi` | `MyApp_1.0.0_x64-setup.exe`、`MyApp_1.0.0_x64_en-US.msi` | NSIS 安装器更轻量，MSI 适合企业分发 |
| Linux | `deb`、`rpm`、`appimage` | `myapp_1.0.0_amd64.deb`、`MyApp_1.0.0_amd64.AppImage` | 建议同时提供 deb 与 AppImage |

在 `src-tauri/tauri.conf.json` 里可以显式指定打包格式，减少不必要的构建时间：

```json
{
  "bundle": {
    "active": true,
    "targets": ["dmg", "app"]
  }
}
```

### 为什么必须在目标平台上构建

Tauri 依赖各平台的系统 WebView（Windows 的 WebView2、macOS 的 WKWebView、Linux 的 WebKitGTK），还要链接平台原生库，因此**无法方便地在 Linux 上直接产出 macOS/Windows 安装包**。正确做法是使用 CI 的多平台矩阵：每个目标平台由对应的系统 runner 构建。

---

## 2. 构建前的环境与配置

### 2.1 本地环境

| 依赖 | 说明 |
|---|---|
| Node.js（≥ 18）与包管理器 | 构建前端资源 |
| Rust 工具链（`rustup`） | 编译 Rust 后端；Tauri 版本较新时需保持 Rust 为较新 stable |
| macOS | Xcode Command Line Tools（`xcode-select --install`） |
| Windows | WebView2 Runtime（Win10/11 通常已内置）、MSVC 构建工具 |
| Linux | `libwebkit2gtk-4.1-dev`、`build-essential`、`libssl-dev`、`librsvg2-dev`、`libayatana-appindicator3-dev`、`patchelf` 等 |

Linux 依赖随发行版略有差异，Tauri 官方文档为每个包管理器维护了安装命令；CI 中常用 Ubuntu 22.04，因为它是自带 `libwebkit2gtk-4.1-dev` 的最老长期支持版本，产物兼容性最好。

### 2.2 基础配置

一个可发布的应用至少需要确认：

- `productName`：安装包与可执行文件的显示名称；
- `identifier`：应用唯一标识（如 `com.example.myapp`），macOS 签名公证、数据目录、自动更新都会依赖它，**发布后不要轻易修改**；
- `version`：应用版本号（见第 3 节）；
- `icon`：各平台图标齐全；
- `bundle.targets`：要生成的安装包格式。

### 2.3 额外二进制（sidecar）

如果应用需要随包分发外部可执行文件（例如 ffmpeg、自定义 CLI），Tauri 提供 `externalBin` / `resources` 机制：

- 文件名遵循 `<名称>-<target-triple>[.exe]`，例如 `tool-aarch64-apple-darwin`、`tool-x86_64-pc-windows-msvc.exe`；
- 需要在 `tauri.conf.json` 中声明，并在代码里通过 shell 插件或路径解析调用；
- **CI 构建前必须按目标平台准备好文件**；通常写一个脚本按固定版本和 SHA-256 校验和下载，避免每次构建结果不一致；
- 注意可执行权限，Linux/macOS 下需要 `chmod +x`。

这类文件通常不提交到 Git，而是在构建阶段下载，以便同时支持四个平台。

---

## 3. 版本号管理

### 3.1 版本号散落在多处

Tauri 项目常见需要保持一致的版本位置：

| 位置 | 作用 |
|---|---|
| `package.json` 的 `version` | 前端包版本 |
| `src-tauri/tauri.conf.json` 的 `version` | **安装包与运行时读取的版本** |
| `src-tauri/Cargo.toml` 的 `[package] version` | Rust 包版本，应用运行时也会读取 |
| `src-tauri/Cargo.lock` 中应用自身的版本 | 锁文件记录 |
| Git tag（如 `v1.2.3`） | 发布标识，CI 一般据此触发 |

只要其中一处忘记更新，就可能出现安装包版本、界面显示的版本与 tag 不一致。

### 3.2 两种常用做法

**做法一：单一来源 + 构建时读取**

在 `tauri.conf.json` 中让 `version` 直接指向 `package.json`：

```json
{
  "version": "../package.json"
}
```

这样只改 `package.json` 的版本（以及 `Cargo.toml` 如需与 Rust 侧一致），其余由 Tauri 读取。适合前端主导的项目。

**做法二：脚本同步**

编写一个版本脚本，从 `package.json` 读取当前版本，按语义化版本（SemVer）规则计算下一个版本，再一次性写入 `package.json`、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock`，并再次校验四处一致。适合希望统一控制发布节奏、并在本地顺手创建提交与 tag 的项目。

无论哪种做法，建议在 CI 的第一道关卡加入版本一致性检查：**tag 必须等于代码中的版本号**，不一致就直接拒绝构建。

### 3.3 版本号约定

- 使用语义化版本 `MAJOR.MINOR.PATCH`：修复 → patch，向后兼容的新功能 → minor，破坏性变更 → major；
- tag 统一用 `v` 前缀（`v1.2.3`），并保持全仓库一致；
- **tag 一经推送视为不可变**。版本发布出错时，不要移动或强推已公开的 tag，应修复后发布更高版本。

---

## 4. 发布模式：先选一种节奏

| 模式 | 操作方式 | 适用场景 |
|---|---|---|
| 手动打包上传 | 本地 `tauri build`，在 GitHub Releases 页面手动创建并上传 | 偶尔发布、产物少、带实验性质 |
| tag 触发自动发布 | 推送 tag → CI 构建 → 直接创建正式 Release | 流程稳定、希望一步到位 |
| **tag 触发 + 草稿 Release** | 推送 tag → CI 构建 → 创建草稿 → 人工检查后手动 Publish | 推荐，多平台产物需要人工验收 |

推荐第三种：它兼顾了自动化的效率与发布前的可控性。草稿 Release 仅对拥有写权限的人可见，不会影响用户和自动更新检查，等你确认安装包与更新说明无误后再正式发布。

---

## 5. 用 GitHub Actions 构建多平台安装包

### 5.1 触发方式

最常见的触发方式是推送版本 tag：

```yaml
on:
  push:
    tags:
      - "v*"
```

也可以增加 `workflow_dispatch` 支持手动试构建。建议同时设置并发控制，避免同一时间重复发布：

```yaml
concurrency:
  group: release
  cancel-in-progress: false
```

### 5.2 权限

创建 Release 与上传资源需要写权限。遵循最小权限原则，将默认权限收紧，只在发布 job 中放开：

```yaml
permissions:
  contents: read
```

（发布 job 中再声明 `contents: write`。）

### 5.3 一个最小可用的工作流

下面示例使用官方 `tauri-apps/tauri-action`，它会在构建完成后自动创建（或复用）GitHub Release，并上传安装包：

```yaml
name: Release

on:
  push:
    tags:
      - "v*"

permissions:
  contents: read

jobs:
  create-release:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    outputs:
      release_id: ${{ steps.create_release.outputs.id }}
    steps:
      - uses: actions/checkout@v4

      - name: 校验 tag 与版本号一致
        run: |
          set -euo pipefail
          VERSION=$(node -p "require('./package.json').version")
          test "v${VERSION}" = "${GITHUB_REF_NAME}" || {
            echo "tag ${GITHUB_REF_NAME} 与 package.json 版本 ${VERSION} 不一致" >&2
            exit 1
          }

      - name: 创建草稿 Release
        id: create_release
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          set -euo pipefail
          gh release create "${GITHUB_REF_NAME}" \
            --draft \
            --verify-tag \
            --title "MyApp ${GITHUB_REF_NAME}" \
            --generate-notes
          echo "id=$(gh release view "${GITHUB_REF_NAME}" --json databaseId -q .databaseId)" >> "$GITHUB_OUTPUT"

  build:
    needs: create-release
    strategy:
      fail-fast: false
      matrix:
        include:
          - platform: macos-15
            target: aarch64-apple-darwin
          - platform: macos-15-intel
            target: x86_64-apple-darwin
          - platform: windows-2022
            target: x86_64-pc-windows-msvc
          - platform: ubuntu-22.04
            target: x86_64-unknown-linux-gnu
    runs-on: ${{ matrix.platform }}
    steps:
      - uses: actions/checkout@v4

      - name: 安装 Linux 系统依赖
        if: matrix.platform == 'ubuntu-22.04'
        run: |
          sudo apt-get update
          sudo apt-get install -y \
            build-essential curl wget file libssl-dev \
            libwebkit2gtk-4.1-dev libayatana-appindicator3-dev \
            librsvg2-dev patchelf libxdo-dev

      - uses: pnpm/action-setup@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm

      - uses: dtolnay/rust-toolchain@stable
        with:
          targets: ${{ matrix.target }}

      - run: pnpm install --frozen-lockfile

      # 如应用有 sidecar：在这里按 target 下载并校验二进制
      # - run: node scripts/prepare-binaries.mjs
      #   env:
      #     TARGET_TRIPLE: ${{ matrix.target }}

      - name: 构建并上传到草稿 Release
        uses: tauri-apps/tauri-action@v0
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        with:
          tagName: ${{ github.ref_name }}
          releaseId: ${{ needs.create-release.outputs.release_id }}
          releaseName: MyApp ${{ github.ref_name }}
          releaseDraft: true
          includeUpdaterJson: false
          args: --target ${{ matrix.target }}
```

几个关键点：

- **runner 标签**随 GitHub 镜像策略更新：Apple Silicon 用 `macos-15`（或 `macos-14`/`macos-latest`），Intel 用 `macos-15-intel`（或 `macos-13`）。以 GitHub 当前可用镜像为准；只面向 Apple Silicon 分发时可以去掉 Intel 任务。
- **先建草稿再构建**：由单独 job 创建草稿并输出 `releaseId`，构建 job 复用同一个 Release，避免多个矩阵任务并发创建同名 Release 时的竞争问题。
- **`releaseDraft: true`**：保持草稿状态，发布动作由人工完成。
- **`--target`**：在 arm64 机器上也能明确指定构建 x86_64，或用于 universal 构建（`universal-apple-darwin`，需额外安装双架构 target）。
- **`fail-fast: false`**：某个平台失败时其余平台继续完成，便于一次看到所有问题。

### 5.4 不用 tauri-action 的纯手写方式

如果希望完全掌控构建与上传，也可以只用 CLI：

```yaml
- run: pnpm tauri build --ci --target ${{ matrix.target }} --bundles dmg   # 或 nsis / deb,appimage
- name: 收集产物
  run: |
    mkdir -p dist
    cp src-tauri/target/${{ matrix.target }}/release/bundle/dmg/*.dmg dist/ 2>/dev/null || true
    cp src-tauri/target/${{ matrix.target }}/release/bundle/nsis/*.exe dist/ 2>/dev/null || true
    cp src-tauri/target/${{ matrix.target }}/release/bundle/deb/*.deb dist/ 2>/dev/null || true
    cp src-tauri/target/${{ matrix.target }}/release/bundle/appimage/*.AppImage dist/ 2>/dev/null || true
- uses: actions/upload-artifact@v4
  with:
    name: artifacts-${{ matrix.target }}
    path: dist
```

最后由一个汇总 job 下载所有 artifact、校验每个安装包都存在、生成 `SHA256SUMS.txt`，再用 `gh release create --draft` 创建草稿。相比直接调用 tauri-action，这种做法步骤多一些，但产物命名、校验和与发布内容完全可控。

### 5.5 产物收集的坑

- **不要递归扫描整个 `bundle/` 目录来匹配安装包**。Linux 下 Tauri 会把打包工具（如 `appimage/tools/linuxdeploy-*.AppImage`）放在 `bundle/` 内部，递归查找会把它们误认为安装包，导致数量校验失败。应只读取各格式对应的子目录（`dmg/`、`nsis/`、`deb/`、`appimage/`）下的直接文件。
- macOS 打包过程可能残留 `rw.*.dmg` 临时文件，收集时要排除。
- 不同平台任务上传的文件名可能重复，建议统一命名（如 `MyApp_<version>_<arch>.<ext>`）或按平台分目录，并在汇总 job 做存在性与非空校验。
- 生成校验和：`shasum -a 256` / `sha256sum`，并把校验文件一并附到 Release。

### 5.6 macOS DMG 构建的偶发失败（`hdiutil: create failed - Resource busy`）

GitHub 托管的 macOS runner 上，`hdiutil create` 偶发返回 `Resource busy`（错误码 49168），导致 DMG 打包步骤失败。这是 runner 上 XProtect / Spotlight 抢占新挂载磁盘镜像导致的已知抖动（见 [actions/runner-images#7522](https://github.com/actions/runner-images/issues/7522)），**与产物和代码无关**：通常直接重跑该 job 即可通过，同一构建的 arm64 / x64 也常只有一个架构失败。

应对方式（本项目已采用）：对 macOS 目标的 build 步骤做**有限重试**——失败时 `hdiutil detach` 残留的 `/Volumes/DuckTube*` 卷、删除半成品 `rw.*.dmg`、`sync` 后等待再试，最多 3 次；编译产物已缓存，重试只需数秒，签名 / 公证随每次 build 自动重跑。非 macOS 目标或重试耗尽仍立即失败，不会掩盖真实编译错误。

---

## 6. 代码签名与公证

未签名的安装包仍然能构建和分发，但用户会看到系统警告：

| 平台 | 未签名的表现 | 签名后 |
|---|---|---|
| macOS | Gatekeeper 提示“无法验证开发者”，需在隐私与安全里手动放行 | 双击即可打开 |
| Windows | SmartScreen 提示“Windows 已保护你的电脑” | 信誉建立后提示消失 |
| Linux | 无统一签名机制，依赖校验和与包管理器仓库 | — |

### 6.1 macOS：Developer ID 签名与公证

需要付费的 Apple Developer 账号，并准备一张 **Developer ID Application** 证书（导出为 `.p12`）。在 Tauri 中配置证书与公证凭据（CI 中通过环境变量传入）：

| 变量 | 说明 |
|---|---|
| `APPLE_CERTIFICATE` | `.p12` 证书的 Base64 内容 |
| `APPLE_CERTIFICATE_PASSWORD` | 导出证书时设置的密码 |
| `APPLE_SIGNING_IDENTITY` | 证书的标识名称，如 `Developer ID Application: Name (TEAMID)` |
| `APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID` | 用 Apple ID 进行公证（`APPLE_PASSWORD` 是 App 专用密码） |
| 或 `APPLE_API_ISSUER`、`APPLE_API_KEY`、`APPLE_API_KEY_PATH` | 使用 App Store Connect API Key 公证的替代方式 |

配置齐备后，`tauri build` 会自动完成签名、公证与票据装订（staple）。任一变量缺失时签名会跳过或失败，建议在 CI 中显式检查所需 Secrets 是否齐全。

如果暂时没有 Developer ID，至少可以做 **ad-hoc 签名**（`APPLE_SIGNING_IDENTITY=-`），让 Apple Silicon 机器能够运行应用；但用户首次打开仍需手动放行。也可以引导用户清除隔离属性：

```bash
xattr -dr com.apple.quarantine "/Applications/MyApp.app"
```

### 6.2 Windows：Authenticode 签名

常见做法有：

- **传统代码签名证书**（OV/EV）：在 `tauri.conf.json` 的 `bundle.windows` 中配置证书指纹（`certificateThumbprint` 与摘要算法），或提供自定义签名命令 `signCommand`；
- **Azure Trusted Signing** 等云签名服务：配置相应的凭据与签名命令；
- 在 CI 中先将 Base64 编码的 `.pfx` 解码为临时文件并导入证书库，再让 Tauri 按指纹签名，临时文件在用完后删除。

Windows 签名证书需要妥善保管，OV 证书签名后的 SmartScreen 信誉需要时间积累，EV 证书则更快生效。

### 6.3 签名相关的安全提醒

- 证书、密码、私钥只能存放在 CI 的 Secrets 中，**绝不能提交到仓库或写进日志**；
- 在 fork 发起的 PR 上不会注入 Secrets，因此签名步骤应只在 tag 触发的发布工作流中执行。

---

## 7. 自动更新（可选进阶）

Tauri 2 提供官方 updater 插件，应用启动或用户点击时向配置的端点请求更新清单，校验签名后下载并安装。

### 7.1 工作方式

```text
应用启动
  → 请求 endpoint（通常是 GitHub Releases 的 latest.json）
  → 比较 latest.json 中的 version 与当前版本
  → 有新版本：下载更新包，用内置公钥验证签名
  → 安装并重启
```

### 7.2 接入步骤

1. 生成一对专门用于更新签名的密钥：

   ```bash
   npx tauri signer generate -w ~/.tauri/myapp.key
   ```

   将生成的公钥写入 `tauri.conf.json` 的 `plugins.updater.pubkey`，私钥与密码妥善备份并配置为 CI Secrets。

2. 在配置中启用更新包生成并指定端点：

   ```json
   {
     "bundle": {
       "createUpdaterArtifacts": true
     },
     "plugins": {
       "updater": {
         "pubkey": "<生成器输出的公钥>",
         "endpoints": [
           "https://github.com/<owner>/<repo>/releases/latest/download/latest.json"
         ]
       }
     }
   }
   ```

3. 后端注册 `tauri-plugin-updater` 插件，前端引入 `@tauri-apps/plugin-updater` 并按文档检查更新、确认后安装。

4. 在构建环境中提供私钥：

   | Secret | 说明 |
   |---|---|
   | `TAURI_SIGNING_PRIVATE_KEY` | 私钥文件内容 |
   | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 生成密钥时设置的密码 |

   配置好后，构建过程会生成更新包（如 `.app.tar.gz`、`.msi.zip`）及其 `.sig` 签名文件。使用 `tauri-action` 且 `includeUpdaterJson: true` 时，会自动生成并上传 `latest.json`。

### 7.3 必须注意的点

- **更新签名密钥与操作系统代码签名是两套独立体系**：前者只用于更新包完整性校验，不需要购买证书；后者用于系统信任。
- **私钥丢失意味着已安装用户再也无法接收更新**（公钥已固化在旧版本中），务必离线备份，且不要频繁更换。
- **草稿和预发布 Release 不会被 updater 看到**：`releases/latest` 只返回正式发布的最新版本，因此检查草稿时自动更新尚未生效，点击 Publish 后才对外可用。
- **不要在草稿发布后修改 Release 里的更新包**，如发现产物有问题应发布更高版本。
- 若同时发布多个平台，`latest.json` 必须包含所有目标平台的条目；多矩阵 job 并发写同一清单时要注意串行或汇总生成，避免相互覆盖。
- 应用内应提供“检查更新”入口并默认关闭启动自动检查，避免未经用户同意就下载安装。

---

## 8. 发布检查清单

### 发布前

- [ ] `package.json`、`tauri.conf.json`、`Cargo.toml`、`Cargo.lock` 四处版本号一致
- [ ] 目标 tag 未被使用，且等于代码中的版本号
- [ ] 本地 `pnpm build`（或你的前端构建命令）通过
- [ ] sidecar / resources 按目标平台准备齐全，版本固定且经过校验
- [ ] 签名 Secrets 已配置（或明确接受本次发布为未签名版本）
- [ ] 发布说明已写好，包含重要变更、兼容性说明与平台限制

### 发布后（草稿阶段）

- [ ] Actions 全部成功，草稿 Release 中包含所有平台的安装包
- [ ] 文件命名、大小正常，`SHA256SUMS.txt` 已附带
- [ ] 在至少一台目标系统上实际安装并启动应用
- [ ] 若启用自动更新：`latest.json` 存在且各平台条目完整，能用旧版本验证一次升级
- [ ] 确认无误后点击 **Publish release**

---

## 9. 常见问题

**构建产物只有 `.app` 没有 `.dmg`，或只有 `.deb` 没有 AppImage**

检查 `tauri.conf.json` 的 `bundle.targets` 是否显式限制了格式；Linux 上 AppImage 打包需要 `patchelf` 等工具，缺失时只会产出部分格式。

**Linux 构建出的包在其他发行版无法运行**

AppImage 和 deb 都依赖构建机的 glibc 版本。应在较老的 Ubuntu（如 22.04）上构建以兼容更新的发行版；较新系统（如 Ubuntu 24.04）上构建的产物可能无法在 22.04 上运行。

**为什么不能在一个平台上构建所有系统的包**

Tauri 依赖目标系统的 WebView 与原生链接库，跨平台交叉编译受限且不受官方推荐。使用多平台 runner 矩阵是最稳妥的方式。

**macOS 提示应用已损坏或无法验证开发者**

- 未签名：需要在“系统设置 → 隐私与安全性”中放行；
- 只做了 ad-hoc 签名：同样需要手动放行，或清除隔离属性 `xattr -dr com.apple.quarantine`；
- 完整签名与公证的包不应出现此类提示，若仍出现请检查公证凭据和签名证书是否匹配。

**多个矩阵 job 都调用 `tauri-action`，出现重复上传或 Release 冲突**

让一个前置 job 先创建草稿并输出 `releaseId`，各构建 job 传入同一个 `releaseId`；或使用纯手写方式：各 job 只上传 Actions artifact，由汇总 job 统一创建草稿与上传。

**CI 某个平台失败，其他平台还继续跑吗**

`strategy.fail-fast: false` 会让其余平台继续执行，便于一次性修复所有问题。临时性失败（网络、runner 异常）可以直接 Re-run jobs；代码或构建问题则应修复后发布新版本。

**已经推送的 tag 发现有问题，可以删掉重推吗**

如果尚未公开、且发布流程允许，可删除草稿 Release 与远端 tag 后重新发布；**已经正式发布的版本不要删除或移动 tag**，应修复后发布更高的补丁版本。自动更新不会降级，删除已发布的版本会让用户陷入不一致状态。

**构建很慢或占用大量 CI 时间**

- 只构建需要的 `bundle.targets`，跳过不需要的格式；
- 为 Cargo 与包管理器开启缓存（如 `Swatinem/rust-cache`、`actions/setup-node` 的 cache）；
- 去掉不需要的架构矩阵（例如只发布 Apple Silicon 版本时去掉 Intel macOS）。

---

## 10. 小结

一套可靠的 Tauri 发布流程可以归纳为四点：

1. **单一版本来源**：版本号在一处递增，其余文件同步，CI 校验 tag 与版本一致；
2. **原生平台构建**：用 CI 矩阵在各平台 runner 上构建对应安装包，产物统一命名并校验完整性；
3. **草稿人工把关**：自动构建、自动创建草稿 Release，正式发布永远由人确认；
4. **签名与更新分离管理**：操作系统代码签名解决“能不能装”，updater 签名解决“更新包是否可信”，两套密钥各自保管，且 tag 与发布内容一经公开不可更改。
