/**
 * 发布脚本契约测试
 *
 * 验证版本递增规则、各平台产物规范化，以及汇总脚本只接受完整矩阵。
 * 这些测试不调用真实签名器和 GitHub，防止发布编排在重构后悄悄接受缺平台或覆盖文件的输入。
 */

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { assembleRelease } from "./assemble-release.mjs";
import { TARGETS, nextVersion } from "./release-lib.mjs";
import { stageReleaseArtifacts } from "./stage-release-artifacts.mjs";

function setup() {
	const root = mkdtempSync(join(tmpdir(), "foutube-release-test-"));
	const bundles = join(root, "bundles");
	const staged = join(root, "staged");
	const release = join(root, "release");
	const write = (path, content) => {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, content);
	};

	const fixtures = {
		"aarch64-apple-darwin": {
			updater: ["macos", "FouTube.app.tar.gz"],
			installer: ["dmg", "FouTube_0.1.5_aarch64.dmg"],
		},
		"x86_64-apple-darwin": {
			updater: ["macos", "FouTube.app.tar.gz"],
			installer: ["dmg", "FouTube_0.1.5_x64.dmg"],
		},
		"x86_64-pc-windows-msvc": {
			updater: ["nsis", "FouTube_0.1.5_x64-setup.exe"],
			installer: null,
		},
		"x86_64-unknown-linux-gnu": {
			updater: ["appimage", "foutube_0.1.5_amd64.AppImage"],
			installer: ["deb", "foutube_0.1.5_amd64.deb"],
		},
	};

	for (const [target, fixture] of Object.entries(fixtures)) {
		const bundleRoot = join(bundles, target);
		const updaterPath = join(bundleRoot, "bundle", ...fixture.updater);
		write(updaterPath, `${target} updater`);
		write(`${updaterPath}.sig`, `signature for ${target}`);
		if (fixture.installer) {
			write(
				join(bundleRoot, "bundle", ...fixture.installer),
				`${target} installer`,
			);
		}
	}

	write(
		join(
			bundles,
			"aarch64-apple-darwin",
			"bundle",
			"dmg",
			"rw.123.FouTube_0.1.5_aarch64.dmg",
		),
		"temporary dmg",
	);

	return { root, bundles, staged, release, write };
}

test("nextVersion accepts explicit upgrades and rejects downgrades", () => {
	assert.equal(nextVersion("0.1.5", "patch"), "0.1.6");
	assert.equal(nextVersion("0.1.5", "minor"), "0.2.0");
	assert.equal(nextVersion("0.1.5", "major"), "1.0.0");
	assert.equal(nextVersion("0.1.5", "0.2.0"), "0.2.0");
	assert.throws(() => nextVersion("0.1.5", "0.1.5"), /必须高于当前版本/);
});

test("stageReleaseArtifacts creates unique canonical names for every target", (t) => {
	const context = setup();
	t.after(() => rmSync(context.root, { recursive: true, force: true }));

	for (const [target, definition] of Object.entries(TARGETS)) {
		stageReleaseArtifacts({
			target,
			version: "0.1.5",
			bundleDir: join(context.bundles, target, "bundle"),
			outputRoot: context.staged,
		});
		const upstream = readFileSync(
			join(context.staged, target, definition.updaterName("0.1.5")),
			"utf8",
		);
		assert.equal(upstream, `${target} updater`);
	}
});

test("assembleRelease writes one manifest for all platforms and checksums", async (t) => {
	const context = setup();
	t.after(() => rmSync(context.root, { recursive: true, force: true }));

	for (const target of Object.keys(TARGETS)) {
		stageReleaseArtifacts({
			target,
			version: "0.1.5",
			bundleDir: join(context.bundles, target, "bundle"),
			outputRoot: context.staged,
		});
	}

	const result = await assembleRelease({
		inputRoot: context.staged,
		outputRoot: context.release,
		version: "0.1.5",
		tag: "v0.1.5",
		repository: "Darcrandex/foutube",
		publicKeyBase64: "",
		pubDate: "2026-12-17T12:00:00.000Z",
	});

	assert.deepEqual(Object.keys(result.manifest.platforms).sort(), [
		"darwin-aarch64",
		"darwin-x86_64",
		"linux-x86_64",
		"windows-x86_64",
	]);
	assert.match(
		result.manifest.platforms["darwin-aarch64"].url,
		/FouTube_0\.1\.5_aarch64\.app\.tar\.gz$/,
	);
	assert.match(
		readFileSync(join(context.release, "SHA256SUMS.txt"), "utf8"),
		/latest\.json/,
	);
});

test("assembleRelease rejects a partial platform matrix", async (t) => {
	const context = setup();
	t.after(() => rmSync(context.root, { recursive: true, force: true }));

	for (const target of Object.keys(TARGETS).slice(0, 3)) {
		stageReleaseArtifacts({
			target,
			version: "0.1.5",
			bundleDir: join(context.bundles, target, "bundle"),
			outputRoot: context.staged,
		});
	}

	await assert.rejects(
		assembleRelease({
			inputRoot: context.staged,
			outputRoot: context.release,
			version: "0.1.5",
			tag: "v0.1.5",
			repository: "Darcrandex/foutube",
			publicKeyBase64: "",
		}),
		/发布 artifact 目标不完整/,
	);
});

test("assembleRelease refuses an output directory that contains its input", async (t) => {
	const context = setup();
	t.after(() => rmSync(context.root, { recursive: true, force: true }));

	await assert.rejects(
		assembleRelease({
			inputRoot: context.staged,
			outputRoot: context.root,
			version: "0.1.5",
			tag: "v0.1.5",
			repository: "Darcrandex/foutube",
			publicKeyBase64: "",
		}),
		/拒绝清理不安全的发布输出目录/,
	);
});
