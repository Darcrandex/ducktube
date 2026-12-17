#!/usr/bin/env node
// 发布辅助脚本：自动递增版本号 -> 生成 release commit -> 打 annotated tag。
// 用法：pnpm release [patch|minor|major] [--push] [--dry-run]
// 默认 patch，默认不推送；版本号从 package.json 读取并自动递增。
// 构建不会由脚本触发：由 GitHub Actions 页面手动运行 Release workflow。
// --push 可选：额外推送分支和 tag（推送本身不触发构建）；--no-push 为兼容空操作。

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const FILES = {
  package: join(ROOT, "package.json"),
  tauri: join(ROOT, "src-tauri", "tauri.conf.json"),
  cargoToml: join(ROOT, "src-tauri", "Cargo.toml"),
  cargoLock: join(ROOT, "src-tauri", "Cargo.lock"),
};

function git(args) {
  return spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
}

function gitOrThrow(args) {
  const result = git(args);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} 失败:\n${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

function read(path) {
  return readFileSync(path, "utf8");
}

function replaceOnce(text, regex, version, path) {
  if (!regex.test(text)) {
    throw new Error(`未在 ${path} 中找到版本号字段，请检查文件格式`);
  }
  return text.replace(regex, (_match, prefix, suffix) => `${prefix}${version}${suffix}`);
}

function bumpVersion(current, segment) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(current);
  if (!match) {
    throw new Error(`当前版本号无法解析: ${current}`);
  }
  let [major, minor, patch] = match.slice(1).map(Number);
  if (segment === "major") {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (segment === "minor") {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }
  return `${major}.${minor}.${patch}`;
}

function main() {
  const args = process.argv.slice(2);
  const knownFlags = ["--push", "--no-push", "--dry-run"];
  const unknownFlags = args.filter(
    (arg) => arg.startsWith("--") && !knownFlags.includes(arg),
  );
  if (unknownFlags.length) {
    throw new Error(`未知参数: ${unknownFlags.join(", ")}`);
  }
  if (args.includes("--push") && args.includes("--no-push")) {
    throw new Error("--push 与 --no-push 不能同时使用");
  }
  // 默认只在本地创建提交和 tag；加 --push 才推送（且不再触发自动构建）。
  const shouldPush = args.includes("--push");
  const dryRun = args.includes("--dry-run");
  const positional = args.filter((arg) => !arg.startsWith("--"));

  if (positional.length > 1) {
    throw new Error("最多只能指定一个更新段位: patch | minor | major");
  }
  const segment = positional[0] ?? "patch";
  if (!["major", "minor", "patch"].includes(segment)) {
    throw new Error(`未知的更新段位: ${segment}（可选 major / minor / patch）`);
  }

  const pkg = JSON.parse(read(FILES.package));
  const version = bumpVersion(pkg.version, segment);
  const tag = `v${version}`;

  // 工作区必须干净，避免把业务代码混进版本提交。
  const dirty = gitOrThrow(["status", "--porcelain"]);
  if (dirty) {
    throw new Error("工作区有未提交的改动，请先提交代码再执行发布脚本:\n" + dirty);
  }

  const branch = gitOrThrow(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === "HEAD") {
    throw new Error("当前处于 detached HEAD，无法安全发布");
  }
  if (branch !== "main") {
    console.warn(`警告: 当前分支是 ${branch}，tag 将基于该分支的 HEAD。`);
  }

  // 本地与远程都不能有同名 tag。
  if (git(["rev-parse", "-q", "--verify", `refs/tags/${tag}`]).status === 0) {
    throw new Error(`本地已存在 tag ${tag}`);
  }
  const remoteCheck = spawnSync(
    "git",
    ["ls-remote", "--exit-code", "--tags", "origin", `refs/tags/${tag}`],
    { cwd: ROOT, encoding: "utf8" },
  );
  if (remoteCheck.status === 0) {
    throw new Error(`远程已存在 tag ${tag}`);
  }
  if (remoteCheck.error || (remoteCheck.status !== 0 && remoteCheck.status !== 2)) {
    const reason =
      remoteCheck.error?.message ?? remoteCheck.stderr.trim() ?? "未知错误";
    if (shouldPush && !dryRun) {
      // 要求推送时，连不上远端就立刻中止，避免改完版本却推不上去。
      throw new Error(`无法连接远端 origin，已中止发布（未改动任何文件）:\n${reason}`);
    }
    console.warn(`警告: 无法检查远程 tag（网络异常？）: ${reason}`);
  }

  // 更新四处版本号。
  const pkgRaw = read(FILES.package);
  const tauriRaw = read(FILES.tauri);
  const cargoTomlRaw = read(FILES.cargoToml);
  const cargoLockRaw = read(FILES.cargoLock);

  const pkgNext = replaceOnce(pkgRaw, /("version"\s*:\s*")[^"]+(")/, version, FILES.package);
  const tauriNext = replaceOnce(tauriRaw, /("version"\s*:\s*")[^"]+(")/, version, FILES.tauri);
  const cargoTomlNext = replaceOnce(
    cargoTomlRaw,
    /(\[package\][\s\S]*?version\s*=\s*")[^"]+(")/,
    version,
    FILES.cargoToml,
  );
  const cargoLockNext = replaceOnce(
    cargoLockRaw,
    /(name = "foutube"\nversion = ")[^"]+(")/,
    version,
    FILES.cargoLock,
  );

  // 写回前先确认 JSON 仍然合法。
  JSON.parse(pkgNext);
  JSON.parse(tauriNext);

  const changedFiles = [
    "package.json",
    "src-tauri/tauri.conf.json",
    "src-tauri/Cargo.toml",
    "src-tauri/Cargo.lock",
  ];

  if (dryRun) {
    console.log(`dry-run: ${pkg.version} -> ${version} (${segment})`);
    console.log(`dry-run: 将更新 ${changedFiles.join(", ")}`);
    console.log(`dry-run: 将提交 chore: release ${tag} 并创建 tag ${tag}`);
    console.log(
      shouldPush
        ? `dry-run: 将推送 origin ${branch} 和 origin ${tag}`
        : "dry-run: 不会推送（默认；需要时用 --push）",
    );
    return;
  }

  writeFileSync(FILES.package, pkgNext);
  writeFileSync(FILES.tauri, tauriNext);
  writeFileSync(FILES.cargoToml, cargoTomlNext);
  writeFileSync(FILES.cargoLock, cargoLockNext);

  gitOrThrow(["add", ...changedFiles]);
  gitOrThrow(["commit", "-m", `chore: release ${tag}`]);
  gitOrThrow(["tag", "-a", tag, "-m", tag]);

  console.log(`已更新版本: ${pkg.version} -> ${version}`);
  console.log(`已生成提交: chore: release ${tag}`);
  console.log(`已创建 tag: ${tag}`);

  if (shouldPush) {
    try {
      // 顺序很重要：先推分支再推 tag，否则 CI checkout 时可能找不到 commit。
      gitOrThrow(["push", "origin", branch]);
      console.log(`已推送分支 origin/${branch}`);
      gitOrThrow(["push", "origin", tag]);
      console.log(`已推送 tag origin/${tag}`);
      console.log("请到 GitHub Actions 页手动运行 Release workflow 触发构建。");
    } catch (error) {
      console.error(`推送失败：${error instanceof Error ? error.message : error}`);
      console.error("本地提交与 tag 已创建，可手动补推：");
      console.error(`  git push origin ${branch}`);
      console.error(`  git push origin ${tag}`);
      process.exit(1);
    }
  } else {
    console.log("未推送（默认）。下一步：");
    console.log(`  git push origin ${branch}`);
    console.log(`  git push origin ${tag}`);
    console.log("  然后到 GitHub Actions 页点 Run workflow，填入该 tag 手动触发构建");
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
