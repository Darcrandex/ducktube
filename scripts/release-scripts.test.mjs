/**
 * 发布脚本契约测试
 * 验证版本递增规则、各平台产物规范化，以及 release 脚本创建提交/tag 并推送的完整流程。
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { TARGETS, nextVersion } from "./release-lib.mjs";
import { stageReleaseArtifacts } from "./stage-release-artifacts.mjs";

const SCRIPTS_DIR = dirname(fileURLToPath(import.meta.url));

test("nextVersion accepts explicit upgrades and rejects downgrades", () => {
	assert.equal(nextVersion("0.1.5", "patch"), "0.1.6");
	assert.equal(nextVersion("0.1.5", "minor"), "0.2.0");
	assert.equal(nextVersion("0.1.5", "major"), "1.0.0");
	assert.equal(nextVersion("0.1.5", "0.2.0"), "0.2.0");
	assert.throws(() => nextVersion("0.1.5", "0.1.5"), /必须高于当前版本/);
});

test("stageReleaseArtifacts creates unique canonical names for every target", (t) => {
	const root = mkdtempSync(join(tmpdir(), "ducktube-stage-test-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const staged = join(root, "staged");
	const write = (path, content) => {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, content);
	};

	for (const target of Object.keys(TARGETS)) {
		const bundleDir = join(root, "bundles", target, "bundle");
		const fixtures = {
			"aarch64-apple-darwin": [["dmg", "DuckTube_0.1.5_aarch64.dmg"]],
			"x86_64-apple-darwin": [["dmg", "DuckTube_0.1.5_x64.dmg"]],
			"x86_64-pc-windows-msvc": [["nsis", "DuckTube_0.1.5_x64-setup.exe"]],
			"x86_64-unknown-linux-gnu": [
				["deb", "ducktube_0.1.5_amd64.deb"],
				["appimage", "ducktube_0.1.5_amd64.AppImage"],
			],
		}[target];
		for (const [dir, name] of fixtures) {
			write(join(bundleDir, dir, name), `${target} ${dir}`);
		}
		if (target.endsWith("-apple-darwin")) {
			write(join(bundleDir, "dmg", "rw.123.tmp.dmg"), "temporary dmg");
		}
		if (target === "x86_64-unknown-linux-gnu") {
			// Tauri 会把 AppImage 打包工具放在 appimage/tools 子目录，不能被当作安装包。
			write(join(bundleDir, "appimage", "tools", "linuxdeploy-x86_64.AppImage"), "tool");
			write(
				join(bundleDir, "appimage", "tools", "linuxdeploy-plugin-appimage.AppImage"),
				"plugin",
			);
		}

		const result = stageReleaseArtifacts({ target, version: "0.1.5", bundleDir, outputRoot: staged });
		const expected = TARGETS[target].files.map((file) => file.name("0.1.5")).sort();
		assert.deepEqual(result.files, expected);
		for (const name of expected) {
			assert.ok(readFileSync(join(staged, target, name), "utf8").length > 0);
		}
	}
});

test("release script bumps versions, commits, tags and pushes atomically", (t) => {
	const root = mkdtempSync(join(tmpdir(), "ducktube-release-e2e-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const repo = join(root, "repo");
	const remote = join(root, "remote.git");
	const git = (cwd, args) =>
		execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

	mkdirSync(join(repo, "src-tauri"), { recursive: true });
	cpSync(SCRIPTS_DIR, join(repo, "scripts"), { recursive: true });
	writeFileSync(join(repo, "package.json"), '{\n  "name": "ducktube",\n  "version": "0.1.5"\n}\n');
	writeFileSync(join(repo, "src-tauri", "tauri.conf.json"), '{\n  "version": "0.1.5"\n}\n');
	writeFileSync(
		join(repo, "src-tauri", "Cargo.toml"),
		'[package]\nname = "ducktube"\nversion = "0.1.5"\n',
	);
	writeFileSync(
		join(repo, "src-tauri", "Cargo.lock"),
		'[[package]]\nname = "ducktube"\nversion = "0.1.5"\n',
	);

	git(root, ["init", "--bare", "-b", "main", remote]);
	git(repo, ["init", "-b", "main"]);
	git(repo, ["config", "user.email", "test@example.com"]);
	git(repo, ["config", "user.name", "Test"]);
	git(repo, ["add", "."]);
	git(repo, ["commit", "-m", "feat: init"]);
	git(repo, ["remote", "add", "origin", remote]);
	git(repo, ["push", "-u", "origin", "main"]);

	const dryRun = spawnSync("node", [join(repo, "scripts", "release.mjs"), "--dry-run"], {
		cwd: repo,
		encoding: "utf8",
	});
	assert.equal(dryRun.status, 0, dryRun.stderr);
	assert.match(dryRun.stdout, /0\.1\.5 -> 0\.1\.6/);

	const run = spawnSync("node", [join(repo, "scripts", "release.mjs")], {
		cwd: repo,
		encoding: "utf8",
	});
	assert.equal(run.status, 0, run.stderr);
	assert.equal(JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version, "0.1.6");
	assert.match(readFileSync(join(repo, "src-tauri", "tauri.conf.json"), "utf8"), /"version": "0\.1\.6"/);
	assert.match(readFileSync(join(repo, "src-tauri", "Cargo.toml"), "utf8"), /version = "0\.1\.6"/);
	assert.match(readFileSync(join(repo, "src-tauri", "Cargo.lock"), "utf8"), /name = "ducktube"\nversion = "0\.1\.6"/);
	assert.equal(git(repo, ["log", "-1", "--pretty=%s"]), "chore: release v0.1.6");
	assert.equal(git(repo, ["cat-file", "-t", "refs/tags/v0.1.6"]), "tag");
	assert.equal(git(remote, ["rev-parse", "refs/tags/v0.1.6^{commit}"]), git(repo, ["rev-parse", "HEAD"]));
	assert.equal(git(remote, ["rev-parse", "refs/heads/main"]), git(repo, ["rev-parse", "HEAD"]));
});

test("release script refuses to run with uncommitted changes", (t) => {
	const root = mkdtempSync(join(tmpdir(), "ducktube-release-dirty-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

	mkdirSync(join(root, "src-tauri"), { recursive: true });
	cpSync(SCRIPTS_DIR, join(root, "scripts"), { recursive: true });
	writeFileSync(join(root, "package.json"), '{ "version": "0.1.5" }\n');
	writeFileSync(join(root, "src-tauri", "tauri.conf.json"), '{ "version": "0.1.5" }\n');
	writeFileSync(join(root, "src-tauri", "Cargo.toml"), '[package]\nname = "ducktube"\nversion = "0.1.5"\n');
	writeFileSync(join(root, "src-tauri", "Cargo.lock"), '[[package]]\nname = "ducktube"\nversion = "0.1.5"\n');
	git(["init", "-b", "main"]);
	git(["config", "user.email", "test@example.com"]);
	git(["config", "user.name", "Test"]);
	git(["add", "."]);
	git(["commit", "-m", "feat: init"]);
	writeFileSync(join(root, "dirty.txt"), "x");

	const run = spawnSync("node", [join(root, "scripts", "release.mjs")], { cwd: root, encoding: "utf8" });
	assert.notEqual(run.status, 0);
	assert.match(run.stderr, /未提交的改动/);
});
