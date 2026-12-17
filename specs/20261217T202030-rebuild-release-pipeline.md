# 重建桌面应用发布流水线

**状态：** 已完成  
**负责人：** Codex  
**一句话：** 用一条本地版本命令完成版本提交、tag 和原子推送，让 tag push 自动触发按平台隔离构建、统一校验和草稿发布。

## 当前形态

- `scripts/release.mjs` 同时修改版本、提交、打 tag 并推送。
- Release workflow 手动运行时从旧 tag checkout，却使用默认分支里的工作流定义。
- 四个 `tauri-action` job 并行写同一个 GitHub Release 和 `latest.json`。
- updater 私钥被 workflow 静默清洗；错误 Secret 不能尽早暴露。
- `contents: write` 作用于整个 workflow，构建 job 也拥有发布权限。

## 目标形态

```text
提交业务代码
  → pnpm release
  → 更新版本、创建 release commit 与 annotated tag
  → 原子推送 main 和 tag
  → tag push 自动触发 Release
  → 质量与发布资格校验
  → 四平台构建并上传 Actions artifacts
  → 汇总、验证、生成 latest.json 与校验和
  → 创建草稿 Release
  → 真机验收后人工 Publish
```

已确定的设计选择：

- 版本脚本在业务代码已提交后运行，拥有版本提交、annotated tag 和原子推送。
- workflow 由 `v*` tag push 自动触发，并从这个 tag 对应的提交构建。
- tag 在构建前已存在；CI 只在所有平台构建、签名、汇总成功后创建草稿 Release。
- `latest.json` 只由单一汇总 job 生成。
- updater 私钥原样交给 Tauri CLI，不再修改 Secret 内容。
- 构建 job 没有 Release 写权限；只有汇总发布 job 能创建草稿 Release。
- 正式版本使用手动发布门槛；先只支持 stable 通道。
- 草稿验收失败时删除草稿并用新补丁版本重做；正式发布后的版本、资产和签名不复用、不覆盖。

## 实施清单

- [x] 重写版本脚本：在干净 `main` 上更新版本、创建 release commit 与 annotated tag，并原子推送。
- [x] 增加发布元数据检查：tag 与版本一致、tag 指向当前提交且为 annotated tag，密钥可签名。
- [x] 增加 updater 清单与校验和生成脚本，并校验各平台产物完整性。
- [x] 重写 Release workflow：tag push 自动触发，校验、四平台构建、汇总、创建草稿 Release 分层执行。
- [x] 固定构建工具链与 sidecar 版本、校验下载内容，避免 `latest/download`。
- [x] 将发布权限收窄到汇总 job，其余 job 只读并上传 Actions artifacts。
- [x] 更新 `BUILD.md`，说明直接提交版本、草稿验收、失败重试和正式发布规则。

## 证明

- `pnpm release --dry-run` 只报告版本变化和将推送的 tag，不修改文件。
- 发布检查脚本能在版本不一致、tag 已存在或私钥格式错误时明确失败。
- 清单脚本用固定输入生成唯一的 `latest.json` 与 `SHA256SUMS.txt`，缺少任一平台时失败。
- workflow YAML 可解析，脚本通过 Node 语法检查与本地单元级验证。
- `pnpm build` 与 `cargo check` 通过，证明改动没有破坏应用构建。

## 实现记录

- `scripts/release.mjs` 在业务代码提交后更新版本、创建 release commit 与 annotated tag，并原子推送 `main` 和 tag。
- 新增发布元数据、签名、产物整理、汇总验签和校验和脚本。
- `.github/workflows/release.yml` 改为 tag push 自动触发的 `validate → build → publish`，Actions 固定到 commit SHA，构建输入固定版本。
- Windows PFX 导入与 macOS 签名环境变量已接入；未配置系统签名凭据时仍只能形成内部草稿。
- `BUILD.md` 已改成“提交代码 → `pnpm release` → tag push 自动构建 → 草稿 Release → 手动发布”的操作流程。

## 复查

```text
Files read
.github/
`-- workflows/release.yml
scripts/
|-- assemble-release.mjs
|-- check-release.mjs
|-- prepare-binaries.mjs
|-- release-lib.mjs
|-- release-scripts.test.mjs
|-- release.mjs
|-- stage-release-artifacts.mjs
`-- verify-signing-key.mjs
BUILD.md
package.json
specs/
`-- 20261217T202030-rebuild-release-pipeline.md
```

- 真实 Tauri 构建发现空 Apple Secret 会被当成已配置证书；workflow 已在调用 Tauri 前移除空的 Apple 环境变量并重新构建验证。
- 汇总脚本会清理输出目录，因此增加了根目录、仓库根目录和输入父目录保护，并补了回归测试。
- 平台定义中的未使用字段已删除；共享模块只保留多个脚本实际复用的版本、目标和验签规则。
- `pnpm test:release`：5 个测试通过。
- `pnpm build`、`cargo check --manifest-path src-tauri/Cargo.toml`：通过。
- 使用临时 updater 密钥完成真实 `aarch64-apple-darwin` 构建并成功整理 `.app.tar.gz`、`.sig`、`.dmg`。
- 在临时 Git 仓库与裸远端中实际执行版本脚本：成功创建版本提交、annotated tag，并原子推送 `main` 与 tag。
- workflow 的 tag push 触发器、YAML 和所有 Bash `run` 块语法检查通过。
- 未在 GitHub 上实际启动 workflow；仓库仍需配置 `release` environment、updater Secret 和系统签名凭据。
