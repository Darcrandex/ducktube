#!/usr/bin/env node
// 从当前平台的 Tauri bundle 目录挑选安装包，并改成跨平台唯一的文件名。

import {
	copyFileSync,
	mkdirSync,
	readdirSync,
	rmSync,
	statSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, TARGETS, parseStableVersion } from "./release-lib.mjs";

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

// 只读取指定子目录下的直接文件；不能递归，否则会把 appimage/tools 里的
// linuxdeploy 等打包工具误当成安装包。
function listDirectFiles(directory) {
	let entries;
	try {
		entries = readdirSync(directory, { withFileTypes: true });
	} catch {
		throw new Error(`Tauri 产物目录不存在: ${directory}`);
	}
	return entries
		.filter((entry) => entry.isFile() && !entry.name.startsWith("rw."))
		.map((entry) => join(directory, entry.name))
		.sort();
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
	if (target.endsWith("-apple-darwin")) {
		return {
			dmg: selectOne(
				listDirectFiles(join(bundleDir, "dmg")),
				(path) => path.endsWith(".dmg"),
				" macOS DMG 安装包",
			),
		};
	}
	if (target === "x86_64-pc-windows-msvc") {
		return {
			nsis: selectOne(
				listDirectFiles(join(bundleDir, "nsis")),
				(path) => path.endsWith(".exe"),
				" Windows NSIS 安装包",
			),
		};
	}
	if (target === "x86_64-unknown-linux-gnu") {
		return {
			appimage: selectOne(
				listDirectFiles(join(bundleDir, "appimage")),
				(path) => path.endsWith(".AppImage"),
				" Linux AppImage",
			),
			deb: selectOne(
				listDirectFiles(join(bundleDir, "deb")),
				(path) => path.endsWith(".deb"),
				" Linux deb 安装包",
			),
		};
	}
	throw new Error(`不支持的发布目标: ${target}`);
}

export function stageReleaseArtifacts({ target, version, bundleDir, outputRoot }) {
	parseStableVersion(version);
	const definition = TARGETS[target];
	if (!definition) throw new Error(`不支持的发布目标: ${target}`);
	if (!statSync(bundleDir).isDirectory()) {
		throw new Error(`Tauri bundle 目录不存在: ${bundleDir}`);
	}

	const selected = selectArtifacts(target, bundleDir);
	const expectedNames = definition.files.map((file) => file.name(version)).sort();

	const targetOutput = join(outputRoot, target);
	rmSync(targetOutput, { recursive: true, force: true });
	mkdirSync(targetOutput, { recursive: true });

	for (const file of definition.files) {
		const source = selected[file.kind];
		if (!source) throw new Error(`${target} 缺少 ${file.kind} 安装包`);
		copyFileSync(source, join(targetOutput, file.name(version)));
	}

	return {
		target,
		output: targetOutput,
		files: expectedNames,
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
