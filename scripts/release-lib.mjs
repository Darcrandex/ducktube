import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const VERSION_FILES = {
	package: join(ROOT, "package.json"),
	tauri: join(ROOT, "src-tauri", "tauri.conf.json"),
	cargoToml: join(ROOT, "src-tauri", "Cargo.toml"),
	cargoLock: join(ROOT, "src-tauri", "Cargo.lock"),
};

export const TARGETS = {
	"aarch64-apple-darwin": {
		platform: "macos-15",
		bundles: "dmg",
		files: [{ kind: "dmg", name: (version) => `DuckTube_${version}_aarch64.dmg` }],
	},
	"x86_64-apple-darwin": {
		platform: "macos-15-intel",
		bundles: "dmg",
		files: [{ kind: "dmg", name: (version) => `DuckTube_${version}_x86_64.dmg` }],
	},
	"x86_64-pc-windows-msvc": {
		platform: "windows-2022",
		bundles: "nsis",
		files: [{ kind: "nsis", name: (version) => `DuckTube_${version}_x64-setup.exe` }],
	},
	"x86_64-unknown-linux-gnu": {
		platform: "ubuntu-22.04",
		bundles: "deb,appimage",
		files: [
			{ kind: "appimage", name: (version) => `DuckTube_${version}_amd64.AppImage` },
			{ kind: "deb", name: (version) => `DuckTube_${version}_amd64.deb` },
		],
	},
};

export function artifactNames(target, version) {
	const definition = TARGETS[target];
	if (!definition) throw new Error(`不支持的发布目标: ${target}`);
	return definition.files.map((file) => file.name(version));
}

export function readText(path) {
	return readFileSync(path, "utf8");
}

export function readJson(path) {
	return JSON.parse(readText(path));
}

export function parseStableVersion(value) {
	const normalized = value.trim().replace(/^v/, "");
	const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(normalized);
	if (!match) {
		throw new Error(`需要无前缀的稳定版本号，例如 0.2.0；收到: ${value}`);
	}
	return {
		value: normalized,
		parts: match.slice(1).map(Number),
	};
}

function compareVersions(left, right) {
	for (let index = 0; index < 3; index += 1) {
		if (left[index] !== right[index]) return left[index] - right[index];
	}
	return 0;
}

export function nextVersion(current, requested) {
	const parsedCurrent = parseStableVersion(current);
	if (["patch", "minor", "major"].includes(requested)) {
		const [major, minor, patch] = parsedCurrent.parts;
		if (requested === "major") return `${major + 1}.0.0`;
		if (requested === "minor") return `${major}.${minor + 1}.0`;
		return `${major}.${minor}.${patch + 1}`;
	}

	const parsedRequested = parseStableVersion(requested);
	if (compareVersions(parsedRequested.parts, parsedCurrent.parts) <= 0) {
		throw new Error(
			`发布版本必须高于当前版本 ${parsedCurrent.value}，收到 ${parsedRequested.value}`,
		);
	}
	return parsedRequested.value;
}

export function replaceVersion(text, pattern, version, label) {
	if (!pattern.test(text)) {
		throw new Error(`未在 ${label} 中找到版本号字段`);
	}
	return text.replace(pattern, (_match, prefix, suffix) => `${prefix}${version}${suffix}`);
}

export function readReleaseVersions() {
	const pkg = readJson(VERSION_FILES.package);
	const tauri = readJson(VERSION_FILES.tauri);
	const cargoToml = readText(VERSION_FILES.cargoToml);
	const cargoLock = readText(VERSION_FILES.cargoLock);

	const cargoTomlVersion =
		/\[package\][\s\S]*?^version\s*=\s*"([^"]+)"/m.exec(cargoToml)?.[1] ?? null;
	const cargoLockVersion =
		/\[\[package\]\]\r?\nname = "ducktube"\r?\nversion = "([^"]+)"/.exec(cargoLock)?.[1] ?? null;

	return {
		pkg,
		tauri,
		packageVersion: pkg.version ?? null,
		tauriVersion: tauri.version ?? null,
		cargoTomlVersion,
		cargoLockVersion,
	};
}

export function assertReleaseVersions(expectedVersion) {
	const versions = readReleaseVersions();
	const actual = {
		"package.json": versions.packageVersion,
		"src-tauri/tauri.conf.json": versions.tauriVersion,
		"src-tauri/Cargo.toml": versions.cargoTomlVersion,
		"src-tauri/Cargo.lock": versions.cargoLockVersion,
	};
	const unique = new Set(Object.values(actual));

	if (unique.size !== 1 || unique.has(null)) {
		const detail = Object.entries(actual)
			.map(([file, version]) => `  ${file}: ${version ?? "未找到"}`)
			.join("\n");
		throw new Error(`发布版本不一致:\n${detail}`);
	}

	const version = [...unique][0];
	parseStableVersion(version);
	if (expectedVersion && version !== expectedVersion) {
		throw new Error(`构建版本应为 ${expectedVersion}，仓库版本是 ${version}`);
	}
	return { ...versions, version };
}

export function runGit(args, cwd = ROOT) {
	return spawnSync("git", args, { cwd, encoding: "utf8" });
}

export function gitOrThrow(args, cwd = ROOT) {
	const result = runGit(args, cwd);
	if (result.error) throw result.error;
	if (result.status !== 0) {
		throw new Error(`git ${args.join(" ")} 失败:\n${result.stderr.trim()}`);
	}
	return result.stdout.trim();
}
