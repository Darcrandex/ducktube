#!/usr/bin/env node
// 按 target triple 准备当前平台所需的 sidecar 二进制。
// CI 中通过环境变量 TARGET_TRIPLE 指定目标；本地不指定时自动探测当前机器。

import { createWriteStream, existsSync } from "node:fs";
import { chmod, copyFile, mkdir, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { execFileSync } from "node:child_process";

if (typeof fetch !== "function") {
  console.error("需要 Node.js 18 或更高版本");
  process.exit(1);
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN_DIR = process.env.BIN_DIR ? resolve(process.env.BIN_DIR) : join(ROOT, "src-tauri", "binaries");

const YTDLP_BASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/";
const FFMPEG_BASE = "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/";
const DENO_BASE = "https://github.com/denoland/deno/releases/latest/download/";

// ffmpeg-static b6.1.1 覆盖四个目标平台，且 macOS 版本不依赖 Homebrew 动态库。
const TARGETS = {
  "aarch64-apple-darwin": {
    ytdlp: `${YTDLP_BASE}yt-dlp_macos`,
    ffmpeg: `${FFMPEG_BASE}ffmpeg-darwin-arm64`,
    ffprobe: `${FFMPEG_BASE}ffprobe-darwin-arm64`,
    denoZip: `${DENO_BASE}deno-aarch64-apple-darwin.zip`,
    windows: false,
  },
  "x86_64-apple-darwin": {
    ytdlp: `${YTDLP_BASE}yt-dlp_macos`,
    ffmpeg: `${FFMPEG_BASE}ffmpeg-darwin-x64`,
    ffprobe: `${FFMPEG_BASE}ffprobe-darwin-x64`,
    denoZip: `${DENO_BASE}deno-x86_64-apple-darwin.zip`,
    windows: false,
  },
  "x86_64-pc-windows-msvc": {
    ytdlp: `${YTDLP_BASE}yt-dlp.exe`,
    ffmpeg: `${FFMPEG_BASE}ffmpeg-win32-x64`,
    ffprobe: `${FFMPEG_BASE}ffprobe-win32-x64`,
    denoZip: `${DENO_BASE}deno-x86_64-pc-windows-msvc.zip`,
    windows: true,
  },
  "x86_64-unknown-linux-gnu": {
    ytdlp: `${YTDLP_BASE}yt-dlp_linux`,
    ffmpeg: `${FFMPEG_BASE}ffmpeg-linux-x64`,
    ffprobe: `${FFMPEG_BASE}ffprobe-linux-x64`,
    denoZip: `${DENO_BASE}deno-x86_64-unknown-linux-gnu.zip`,
    windows: false,
  },
};

function detectTarget() {
  const arch = process.arch === "x64" ? "x86_64" : process.arch === "arm64" ? "aarch64" : null;
  if (process.platform === "darwin" && arch) return `${arch}-apple-darwin`;
  if (process.platform === "win32" && arch === "x86_64") return "x86_64-pc-windows-msvc";
  if (process.platform === "linux" && arch === "x86_64") return "x86_64-unknown-linux-gnu";
  return null;
}

function sidecarName(tool, target, windows) {
  return windows ? `${tool}-${target}.exe` : `${tool}-${target}`;
}

async function download(url, dest) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`下载失败 ${url}: HTTP ${response.status} ${response.statusText}`);
  }
  await mkdir(dirname(dest), { recursive: true });
  await pipeline(Readable.fromWeb(response.body), createWriteStream(dest));
}

async function extractZip(zipPath, outDir) {
  await mkdir(outDir, { recursive: true });
  if (process.platform === "win32") {
    // 不用 Expand-Archive：PowerShell 7 + 新版 Microsoft.PowerShell.Archive 在部分 .NET
    // 版本上会调用已移除的 ExtractToDirectory 三参数重载而崩溃。
    // 直接用 .NET ZipArchive API 逐条目解压并显式覆盖，两个 PowerShell 版本都可用。
    // 路径通过环境变量传入，避免命令字符串拼接带来的转义问题。
    const ps = `
$ErrorActionPreference = 'Stop'
try { Add-Type -AssemblyName System.IO.Compression.FileSystem } catch { Add-Type -AssemblyName System.IO.Compression.ZipFile }
$root = [System.IO.Path]::GetFullPath($env:YTFUL_ZIP_OUT)
$archive = [System.IO.Compression.ZipFile]::OpenRead($env:YTFUL_ZIP_SRC)
try {
  foreach ($entry in $archive.Entries) {
    if ([string]::IsNullOrEmpty($entry.Name)) { continue }
    $dest = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($root, $entry.FullName))
    if (-not $dest.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw "unsafe zip entry: $($entry.FullName)"
    }
    $parent = [System.IO.Path]::GetDirectoryName($dest)
    if (-not [System.IO.Directory]::Exists($parent)) {
      [System.IO.Directory]::CreateDirectory($parent) | Out-Null
    }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
  }
} finally {
  $archive.Dispose()
}
`;
    execFileSync("powershell", ["-NoProfile", "-Command", ps], {
      stdio: "inherit",
      env: { ...process.env, YTFUL_ZIP_SRC: zipPath, YTFUL_ZIP_OUT: outDir },
    });
  } else {
    execFileSync("unzip", ["-o", zipPath, "-d", outDir], { stdio: "inherit" });
  }
}

async function install(src, dest, makeExecutable) {
  const info = await stat(src);
  if (info.size === 0) {
    throw new Error(`下载结果为空: ${src}`);
  }
  await mkdir(dirname(dest), { recursive: true });
  await copyFile(src, dest);
  if (makeExecutable && process.platform !== "win32") {
    await chmod(dest, 0o755);
  }
  console.log(`  -> ${dest}`);
}

async function main() {
  const target = process.env.TARGET_TRIPLE || detectTarget();
  if (!target || !TARGETS[target]) {
    const supported = Object.keys(TARGETS).join(", ");
    throw new Error(`不支持的 target: ${target || "未知"}。支持: ${supported}`);
  }
  const cfg = TARGETS[target];
  const tmpRoot = process.env.RUNNER_TEMP
    ? join(process.env.RUNNER_TEMP, `foutube-binaries-${target}`)
    : join(ROOT, ".tmp-binaries", target);
  const installed = [];

  console.log(`准备 sidecar: ${target}`);
  await rm(tmpRoot, { recursive: true, force: true });
  await mkdir(tmpRoot, { recursive: true });
  await mkdir(BIN_DIR, { recursive: true });

  try {
    console.log("下载 yt-dlp ...");
    const ytdlpSrc = join(tmpRoot, cfg.windows ? "yt-dlp.exe" : "yt-dlp");
    await download(cfg.ytdlp, ytdlpSrc);
    await install(ytdlpSrc, join(BIN_DIR, sidecarName("yt-dlp", target, cfg.windows)), true);
    installed.push("yt-dlp");

    console.log("下载 ffmpeg ...");
    const ffmpegSrc = join(tmpRoot, "ffmpeg");
    await download(cfg.ffmpeg, ffmpegSrc);
    await install(ffmpegSrc, join(BIN_DIR, sidecarName("ffmpeg", target, cfg.windows)), true);
    installed.push("ffmpeg");

    console.log("下载 ffprobe ...");
    const ffprobeSrc = join(tmpRoot, "ffprobe");
    await download(cfg.ffprobe, ffprobeSrc);
    await install(ffprobeSrc, join(BIN_DIR, sidecarName("ffprobe", target, cfg.windows)), true);
    installed.push("ffprobe");

    console.log("下载 deno ...");
    const denoZip = join(tmpRoot, "deno.zip");
    await download(cfg.denoZip, denoZip);
    const denoDir = join(tmpRoot, "deno-extracted");
    await extractZip(denoZip, denoDir);
    const denoBin = join(denoDir, cfg.windows ? "deno.exe" : "deno");
    if (!existsSync(denoBin)) {
      throw new Error(`解压后未找到 deno 可执行文件: ${denoBin}`);
    }
    await install(denoBin, join(BIN_DIR, sidecarName("deno", target, cfg.windows)), true);
    installed.push("deno");

    console.log(`完成: ${installed.join(", ")}`);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
