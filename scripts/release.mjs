#!/usr/bin/env node
// 提交业务代码后运行：自动递增版本、同步四处版本号、创建发布提交与 annotated tag，并原子推送到 main。
// tag 推送后会触发 GitHub Actions 构建安装包并创建草稿 Release。

import { writeFileSync } from "node:fs";
import {
	VERSION_FILES,
	assertReleaseVersions,
	gitOrThrow,
	nextVersion,
	readText,
	replaceVersion,
	runGit,
} from "./release-lib.mjs";

const CHANGED_FILES = [
	"package.json",
	"src-tauri/tauri.conf.json",
	"src-tauri/Cargo.toml",
	"src-tauri/Cargo.lock",
];

const args = process.argv.slice(2);
const knownFlags = new Set(["--dry-run", "--help", "-h"]);
const unknownFlags = args.filter((arg) => arg.startsWith("-") && !knownFlags.has(arg));
if (unknownFlags.length) throw new Error(`未知参数: ${unknownFlags.join(", ")}`);

if (args.includes("--help") || args.includes("-h")) {
	console.log(`用法: pnpm release [patch|minor|major|X.Y.Z] [--dry-run]

先提交业务代码，再运行此命令。它会同步四处版本号、创建 release commit 和
annotated tag，并原子推送到 origin/main；tag 推送后自动触发 Release workflow。`);
	process.exit(0);
}

const dryRun = args.includes("--dry-run");
const positional = args.filter((arg) => !arg.startsWith("-"));
if (positional.length > 1) {
	throw new Error("最多只能指定一个更新段位或明确版本号");
}

if (!dryRun) {
	const dirty = gitOrThrow(["status", "--porcelain"]);
	if (dirty) {
		throw new Error(`工作区有未提交的改动，请先提交业务代码再发布:\n${dirty}`);
	}
}

const branch = gitOrThrow(["rev-parse", "--abbrev-ref", "HEAD"]);
if (!dryRun && branch !== "main") {
	throw new Error(`请切回 main 并先提交业务代码；当前分支是 ${branch}`);
}

const { version: currentVersion } = assertReleaseVersions();
const requested = positional[0] ?? "patch";
const version = nextVersion(currentVersion, requested);
const tag = `v${version}`;

if (runGit(["rev-parse", "-q", "--verify", `refs/tags/${tag}`]).status === 0) {
	throw new Error(`本地已存在 tag ${tag}`);
}

if (!dryRun) {
	const fetch = runGit(["fetch", "--no-tags", "origin", "main"]);
	if (fetch.error || fetch.status !== 0) {
		throw new Error(
			`无法读取远端 main，尚未修改任何文件:\n${fetch.error?.message ?? fetch.stderr.trim()}`,
		);
	}
	if (runGit(["merge-base", "--is-ancestor", "FETCH_HEAD", "HEAD"]).status !== 0) {
		throw new Error("本地 main 与远端分叉，请先 pull/rebase 并整理提交后再发布");
	}

	const remoteTag = runGit([
		"ls-remote",
		"--exit-code",
		"--tags",
		"origin",
		`refs/tags/${tag}`,
	]);
	if (remoteTag.status === 0) {
		throw new Error(`远端已存在 tag ${tag}`);
	}
	if (remoteTag.status !== 2) {
		throw new Error(`无法确认远端 tag 状态:\n${remoteTag.stderr.trim()}`);
	}
}

const pkgNext = replaceVersion(
	readText(VERSION_FILES.package),
	/("version"\s*:\s*")[^"]+(")/,
	version,
	"package.json",
);
const tauriNext = replaceVersion(
	readText(VERSION_FILES.tauri),
	/("version"\s*:\s*")[^"]+(")/,
	version,
	"src-tauri/tauri.conf.json",
);
const cargoTomlNext = replaceVersion(
	readText(VERSION_FILES.cargoToml),
	/(\[package\][\s\S]*?version\s*=\s*")[^"]+(")/,
	version,
	"src-tauri/Cargo.toml",
);
const cargoLockNext = replaceVersion(
	readText(VERSION_FILES.cargoLock),
	/(name = "ducktube"\r?\nversion = ")[^"]+(")/,
	version,
	"src-tauri/Cargo.lock",
);

JSON.parse(pkgNext);
JSON.parse(tauriNext);

if (dryRun) {
	console.log(`dry-run: ${currentVersion} -> ${version}，目标 tag 为 ${tag}`);
	console.log("实际运行会创建 release commit、annotated tag，并原子推送 main 与 tag。");
	process.exit(0);
}

writeFileSync(VERSION_FILES.package, pkgNext);
writeFileSync(VERSION_FILES.tauri, tauriNext);
writeFileSync(VERSION_FILES.cargoToml, cargoTomlNext);
writeFileSync(VERSION_FILES.cargoLock, cargoLockNext);

assertReleaseVersions(version);

gitOrThrow(["add", ...CHANGED_FILES]);
gitOrThrow(["commit", "-m", `chore: release ${tag}`]);
gitOrThrow(["tag", "-a", tag, "-m", tag]);

console.log(`已更新版本: ${currentVersion} -> ${version}`);
console.log(`已创建提交: chore: release ${tag}`);
console.log(`已创建 annotated tag: ${tag}`);

const push = runGit([
	"push",
	"--atomic",
	"origin",
	"HEAD:refs/heads/main",
	`refs/tags/${tag}`,
]);
if (push.error || push.status !== 0) {
	console.error(`推送失败:\n${push.error?.message ?? push.stderr.trim()}`);
	console.error("本地发布提交和 tag 已保留。修复远端问题后可重试同一个原子推送:");
	console.error(
		`  git push --atomic origin HEAD:refs/heads/main refs/tags/${tag}`,
	);
	process.exit(1);
}

console.log(`已原子推送 main 与 ${tag}。`);
console.log("GitHub Actions 将自动开始构建；完成后检查新的草稿 Release，确认无误再手动发布。");
