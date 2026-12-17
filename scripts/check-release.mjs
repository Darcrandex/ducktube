#!/usr/bin/env node
// 发布门禁：既可检查本地待发布状态，也可验证 tag-push workflow 检出的发布 tag。

import { appendFileSync } from "node:fs";
import {
	assertReleaseVersions,
	gitOrThrow,
	runGit,
} from "./release-lib.mjs";

const args = process.argv.slice(2);
const knownFlags = new Set(["--remote", "--github-output", "--tagged"]);
const unknownFlags = args.filter((arg) => !knownFlags.has(arg));
if (unknownFlags.length) throw new Error(`未知参数: ${unknownFlags.join(", ")}`);

const { tauri, version } = assertReleaseVersions();
let tag = `v${version}`;

if (tauri.bundle?.createUpdaterArtifacts !== true) {
	throw new Error("src-tauri/tauri.conf.json 必须启用 bundle.createUpdaterArtifacts");
}

const updater = tauri.plugins?.updater;
if (updater?.requireSignedVersion !== true) {
	throw new Error("updater.requireSignedVersion 必须为 true");
}
if (typeof updater.pubkey !== "string" || updater.pubkey.trim().length === 0) {
	throw new Error("updater.pubkey 不能为空");
}
const decodedPublicKey = Buffer.from(updater.pubkey.trim(), "base64").toString("utf8");
if (!decodedPublicKey.includes("untrusted comment: minisign public key:")) {
	throw new Error("updater.pubkey 不是有效的 Tauri 公钥");
}

if (args.includes("--tagged")) {
	if (args.includes("--remote")) {
		throw new Error("--tagged 与 --remote 不能同时使用");
	}
	const checkedOutTag =
		process.env.GITHUB_REF_NAME ||
		gitOrThrow(["describe", "--exact-match", "--tags", "HEAD"]);
	if (checkedOutTag !== tag) {
		throw new Error(`tag ${checkedOutTag} 与代码版本 ${tag} 不一致`);
	}
	if (runGit(["cat-file", "-t", `refs/tags/${tag}`]).stdout.trim() !== "tag") {
		throw new Error(`${tag} 不是 annotated tag`);
	}
	const taggedCommit = gitOrThrow(["rev-list", "-n", "1", `refs/tags/${tag}`]);
	if (taggedCommit !== gitOrThrow(["rev-parse", "HEAD"])) {
		throw new Error(`${tag} 没有指向当前检出的提交`);
	}
} else {
	if (runGit(["rev-parse", "-q", "--verify", `refs/tags/${tag}`]).status === 0) {
		throw new Error(`本地已存在 tag ${tag}，不能为同一版本创建新发布`);
	}

	if (args.includes("--remote")) {
		const remote = runGit([
			"ls-remote",
			"--exit-code",
			"--tags",
			"origin",
			`refs/tags/${tag}`,
		]);
		if (remote.status === 0) {
			throw new Error(`远端已存在 tag ${tag}`);
		}
		if (remote.status !== 2) {
			throw new Error(`无法确认远端 tag 状态:\n${remote.stderr.trim()}`);
		}
	}
}

if (args.includes("--github-output")) {
	const outputPath = process.env.GITHUB_OUTPUT;
	if (!outputPath) throw new Error("--github-output 需要 GITHUB_OUTPUT");
	appendFileSync(outputPath, `version=${version}\ntag=${tag}\nsource_sha=${gitOrThrow(["rev-parse", "HEAD"])}\n`);
}

console.log(`发布元数据有效: ${tag}`);
