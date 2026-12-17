#!/usr/bin/env node
// 直接把 Secret 交给 Tauri 签名器，并用仓库公钥验证测试签名。这里绝不修改私钥内容。

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	ROOT,
	assertReleaseVersions,
	verifyUpdaterSignature,
} from "./release-lib.mjs";

const privateKey = process.env.TAURI_SIGNING_PRIVATE_KEY;
if (!privateKey) throw new Error("未配置 TAURI_SIGNING_PRIVATE_KEY");

const env = { ...process.env };
if (!env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD) {
	delete env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD;
}

const { tauri } = assertReleaseVersions();
const publicKeyBase64 = tauri.plugins?.updater?.pubkey;
if (!publicKeyBase64) throw new Error("tauri.conf.json 中没有 updater.pubkey");

const tempRoot = mkdtempSync(join(tmpdir(), "foutube-signing-check-"));
try {
	const payloadPath = join(tempRoot, "foutube-updater-check");
	const signaturePath = `${payloadPath}.sig`;
	writeFileSync(payloadPath, "FouTube updater signing preflight\n");

	const sign = spawnSync(
		"pnpm",
		["tauri", "signer", "sign", payloadPath, "--app-version", tauri.version],
		{
			cwd: ROOT,
			env,
			encoding: "utf8",
		},
	);
	if (sign.error) throw sign.error;
	if (sign.status !== 0) {
		throw new Error(
			`Tauri 无法用当前私钥签名:\n${(sign.stderr || sign.stdout).trim()}`,
		);
	}

	try {
		verifyUpdaterSignature({
			filePath: payloadPath,
			signaturePath,
			publicKeyBase64,
		});
	} catch (error) {
		throw new Error(
			`无法用仓库 updater.pubkey 验证私钥生成的签名: ${error instanceof Error ? error.message : error}`,
		);
	}

	console.log(`updater 私钥、密码和公钥匹配，且可签署 ${tauri.version}`);
} finally {
	rmSync(tempRoot, { recursive: true, force: true });
}
