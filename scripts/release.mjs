#!/usr/bin/env node
// 发布辅助脚本：自动递增版本号 -> 生成 release commit -> 打 annotated tag。
// 用法：pnpm release [patch|minor|major] [--push] [--dry-run]
// 默认 patch；版本号从 package.json 读取并自动递增。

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
  if (remoteCheck.status !== 2 && remoteCheck.status !== null) {
    console.warn(`警告: 无法检查远程 tag（网络异常？）: ${remoteCheck.stderr.trim()}`);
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
    gitOrThrow(["push", "origin", branch]);
    gitOrThrow(["push", "origin", tag]);
    console.log(`已推送 ${branch} 和 ${tag}`);
  } else {
    console.log("如需触发发布，请执行:");
    console.log(`  git push origin ${branch}`);
    console.log(`  git push origin ${tag}`);
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
