#!/usr/bin/env node
// 汇总四平台 artifact，验证签名与完整性，并生成唯一的 latest.json 和 SHA256SUMS.txt。

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
	copyFileSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, join, parse, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
	ROOT,
	TARGETS,
	parseStableVersion,
	readJson,
	verifyUpdaterSignature,
} from "./release-lib.mjs";

function parseArgs(argv) {
	const result = { "verify-signatures": false };
	for (let index = 0; index < argv.length; index += 1) {
		const flag = argv[index];
		if (flag === "--verify-signatures") {
			result["verify-signatures"] = true;
			continue;
		}
		if (!flag.startsWith("--")) throw new Error(`无法识别的参数: ${flag}`);
		const value = argv[index + 1];
		if (!value || value.startsWith("--")) throw new Error(`${flag} 缺少值`);
		result[flag.slice(2)] = value;
		index += 1;
	}
	return result;
}

function assertFile(path, label) {
	let info;
	try {
		info = statSync(path);
	} catch {
		throw new Error(`缺少${label}: ${path}`);
	}
	if (!info.isFile() || info.size === 0) {
		throw new Error(`${label}为空或不是文件: ${path}`);
	}
}

async function sha256(path) {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(path)) hash.update(chunk);
	return hash.digest("hex");
}

function assertSafeOutputRoot(inputRoot, outputRoot) {
	const input = resolve(inputRoot);
	const output = resolve(outputRoot);
	if (
		output === parse(output).root ||
		output === ROOT ||
		input === output ||
		input.startsWith(`${output}${sep}`)
	) {
		throw new Error(`拒绝清理不安全的发布输出目录: ${output}`);
	}
}

export async function assembleRelease({
	inputRoot,
	outputRoot,
	version,
	tag,
	repository,
	publicKeyBase64,
	notes = "",
	pubDate = new Date().toISOString(),
	verifySignatures = false,
}) {
	parseStableVersion(version);
	if (tag !== `v${version}`) throw new Error(`tag ${tag} 与版本 ${version} 不一致`);
	if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
		throw new Error(`仓库名无效: ${repository}`);
	}
	assertSafeOutputRoot(inputRoot, outputRoot);

	const inputEntries = readdirSync(inputRoot, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name);
	const expectedTargets = Object.keys(TARGETS);
	const missing = expectedTargets.filter((target) => !inputEntries.includes(target));
	const unexpected = inputEntries.filter((entry) => !expectedTargets.includes(entry));
	if (missing.length > 0 || unexpected.length > 0) {
		throw new Error(
			`发布 artifact 目标不完整:\n缺少: ${missing.join(", ") || "无"}\n多余: ${unexpected.join(", ") || "无"}`,
		);
	}

	rmSync(outputRoot, { recursive: true, force: true });
	mkdirSync(outputRoot, { recursive: true });

	const platforms = {};
	const copiedFiles = [];
	for (const target of expectedTargets) {
		const definition = TARGETS[target];
		const targetRoot = join(inputRoot, target);
		const updaterName = definition.updaterName(version);
		const updaterPath = join(targetRoot, updaterName);
		const signatureName = `${updaterName}.sig`;
		const signaturePath = join(targetRoot, signatureName);
		assertFile(updaterPath, `${target} updater 包`);
		assertFile(signaturePath, `${target} updater 签名`);

		if (definition.installerName) {
			const installerName = definition.installerName(version);
			const installerPath = join(targetRoot, installerName);
			assertFile(installerPath, `${target} 安装包`);
			copyFileSync(installerPath, join(outputRoot, installerName));
			copiedFiles.push(installerName);
		}

		copyFileSync(updaterPath, join(outputRoot, updaterName));
		copyFileSync(signaturePath, join(outputRoot, signatureName));
		copiedFiles.push(updaterName, signatureName);

		if (verifySignatures) {
			try {
				verifyUpdaterSignature({
					filePath: updaterPath,
					signaturePath,
					publicKeyBase64,
				});
			} catch (error) {
				throw new Error(
					`${target} updater 签名无效: ${error instanceof Error ? error.message : error}`,
				);
			}
		}

		platforms[definition.platformKey] = {
			signature: readFileSync(signaturePath, "utf8").trim(),
			url: `https://github.com/${repository}/releases/download/${tag}/${encodeURIComponent(updaterName)}`,
		};
	}

	const manifest = {
		version,
		notes: notes.trim() || `FouTube ${tag}`,
		pub_date: pubDate,
		platforms,
	};
	writeFileSync(
		join(outputRoot, "latest.json"),
		`${JSON.stringify(manifest, null, 2)}\n`,
	);
	copiedFiles.push("latest.json");

	const sorted = [...copiedFiles].sort();
	const checksums = [];
	for (const file of sorted) {
		checksums.push(`${await sha256(join(outputRoot, file))}  ${file}`);
	}
	writeFileSync(join(outputRoot, "SHA256SUMS.txt"), `${checksums.join("\n")}\n`);

	return {
		manifest,
		files: [...sorted, "SHA256SUMS.txt"].sort(),
	};
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	try {
		const args = parseArgs(process.argv.slice(2));
		const required = ["input", "output", "version", "tag"];
		for (const name of required) {
			if (!args[name]) throw new Error(`缺少 --${name}`);
		}
		const tauri = readJson(join(ROOT, "src-tauri", "tauri.conf.json"));
		const result = await assembleRelease({
			inputRoot: resolve(args.input),
			outputRoot: resolve(args.output),
			version: args.version,
			tag: args.tag,
			repository: args.repository ?? process.env.GITHUB_REPOSITORY ?? "Darcrandex/foutube",
			publicKeyBase64: tauri.plugins?.updater?.pubkey,
			notes: process.env.RELEASE_NOTES ?? "",
			pubDate: args["pub-date"] ?? new Date().toISOString(),
			verifySignatures: args["verify-signatures"],
		});
		console.log(`已生成 ${result.files.length} 个发布文件:`);
		for (const file of result.files) console.log(`  ${basename(file)}`);
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	}
}
