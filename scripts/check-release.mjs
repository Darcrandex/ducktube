#!/usr/bin/env node
// 发布门禁：验证 tag 与代码版本一致、tag 为 annotated tag 且指向当前检出的提交。

import { appendFileSync } from "node:fs";
import { assertReleaseVersions, gitOrThrow, runGit } from "./release-lib.mjs";

const args = process.argv.slice(2);
const knownFlags = new Set(["--tagged", "--github-output"]);
const unknownFlags = args.filter((arg) => !knownFlags.has(arg));
if (unknownFlags.length) throw new Error(`未知参数: ${unknownFlags.join(", ")}`);

const { version } = assertReleaseVersions();
const tag = `v${version}`;

if (args.includes("--tagged")) {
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
}

if (args.includes("--github-output")) {
	const outputPath = process.env.GITHUB_OUTPUT;
	if (!outputPath) throw new Error("--github-output 需要 GITHUB_OUTPUT");
	appendFileSync(
		outputPath,
		`version=${version}\ntag=${tag}\nsource_sha=${gitOrThrow(["rev-parse", "HEAD"])}\n`,
	);
}

console.log(`发布元数据有效: ${tag}`);
