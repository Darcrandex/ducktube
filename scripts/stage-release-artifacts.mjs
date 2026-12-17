#!/usr/bin/env node
// 从当前平台的 Tauri bundle 目录挑选安装包、updater 包和签名，并改成跨平台唯一的文件名。

import {
	copyFileSync,
	mkdirSync,
	readdirSync,
	rmSync,
	statSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	ROOT,
	TARGETS,
	parseStableVersion,
} from "./release-lib.mjs";

function parseArgs(argv) {
	const result = {};
	for (let index = 0; index < argv.length; index += 1) {
		const flag = argv[index];
		if (!flag.startsWith("--")) throw new Error(`无法识别的参数: ${flag}`);
		const value = argv[index + 1];
		if (!value || value.startsWith("--")) throw new Error(`${flag} 缺少值`);
		result[flag.slice(2)] = value;
		index += 1;
	}
	return result;
}

function listFiles(directory) {
	const files = [];
	const pending = [directory];
	while (pending.length > 0) {
		const current = pending.pop();
		for (const entry of readdirSync(current, { withFileTypes: true })) {
			const path = join(current, entry.name);
			if (entry.isDirectory()) pending.push(path);
			else if (entry.isFile()) files.push(path);
		}
	}
	return files.sort();
}

function selectOne(files, predicate, description) {
	const matches = files.filter(predicate);
	if (matches.length !== 1) {
		throw new Error(
			`预期恰好一个${description}，实际找到 ${matches.length} 个:\n${matches.join("\n")}`,
		);
	}
	return matches[0];
}

function selectArtifacts(target, bundleDir) {
	const files = listFiles(bundleDir);
	let updater;
	let installer = null;

	if (target.endsWith("-apple-darwin")) {
		updater = selectOne(
			files,
			(path) => basename(path).endsWith(".app.tar.gz"),
			" macOS updater 包",
		);
		installer = selectOne(
			files,
			(path) => path.endsWith(".dmg") && !basename(path).startsWith("rw."),
			" macOS DMG 安装包",
		);
	} else if (target === "x86_64-pc-windows-msvc") {
		updater = selectOne(
			files,
			(path) => path.includes(`${join("bundle", "nsis")}`) && path.endsWith(".exe"),
			" Windows NSIS 安装包",
		);
	} else if (target === "x86_64-unknown-linux-gnu") {
		updater = selectOne(
			files,
			(path) => path.endsWith(".AppImage"),
			" Linux AppImage",
		);
		installer = selectOne(
			files,
			(path) => path.endsWith(".deb"),
			" Linux deb 安装包",
		);
	} else {
		throw new Error(`不支持的发布目标: ${target}`);
	}

	const signature = `${updater}.sig`;
	if (!files.includes(signature)) {
		throw new Error(`updater 包缺少签名文件: ${signature}`);
	}
	return { updater, signature, installer };
}

export function stageReleaseArtifacts({ target, version, bundleDir, outputRoot }) {
	parseStableVersion(version);
	const definition = TARGETS[target];
	if (!definition) throw new Error(`不支持的发布目标: ${target}`);
	if (!statSync(bundleDir).isDirectory()) {
		throw new Error(`Tauri bundle 目录不存在: ${bundleDir}`);
	}

	const artifacts = selectArtifacts(target, bundleDir);
	const targetOutput = join(outputRoot, target);
	rmSync(targetOutput, { recursive: true, force: true });
	mkdirSync(targetOutput, { recursive: true });

	const updaterName = definition.updaterName(version);
	copyFileSync(artifacts.updater, join(targetOutput, updaterName));
	copyFileSync(artifacts.signature, join(targetOutput, `${updaterName}.sig`));

	if (definition.installerName) {
		if (!artifacts.installer) throw new Error(`${target} 缺少安装包`);
		copyFileSync(
			artifacts.installer,
			join(targetOutput, definition.installerName(version)),
		);
	}

	return {
		target,
		output: targetOutput,
		files: readdirSync(targetOutput).sort(),
	};
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	try {
		const args = parseArgs(process.argv.slice(2));
		if (!args.target || !args.version) {
			throw new Error(
				"用法: node scripts/stage-release-artifacts.mjs --target <triple> --version <X.Y.Z> [--output release-artifacts]",
			);
		}
		const target = args.target;
		const outputRoot = resolve(args.output ?? join(ROOT, "release-artifacts"));
		const bundleDir =
			args["bundle-dir"] ??
			join(ROOT, "src-tauri", "target", target, "release", "bundle");
		const staged = stageReleaseArtifacts({
			target,
			version: args.version,
			bundleDir,
			outputRoot,
		});
		console.log(`已整理 ${target}:`);
		for (const file of staged.files) console.log(`  ${file}`);
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	}
}
