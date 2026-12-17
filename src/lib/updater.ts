import { getVersion } from "@tauri-apps/api/app";
import pkg from "../../package.json";

// 更新清单来源：GitHub 正式发布（latest 自动排除草稿与预发布）。
const REPO = "Darcrandex/DuckTube";
const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
const REQUEST_TIMEOUT_MS = 8000;

export interface UpdateInfo {
  /** 原始 tag，如 v0.1.13 */
  tag: string;
  /** 纯版本号，如 0.1.13 */
  version: string;
  /** Release 标题 */
  name: string;
  /** Release 说明（正文，已做轻量清理） */
  notes: string;
  /** Release 页面地址 */
  url: string;
  /** 发布日期（ISO 字符串） */
  publishedAt: string;
}

/** 读取当前应用版本：Tauri 运行时取真实版本，浏览器预览模式回退到 package.json。 */
export async function currentVersion(): Promise<string> {
  try {
    const v = await getVersion();
    if (v) return v;
  } catch {
    // 浏览器预览 / Tauri API 不可用时静默降级
  }
  return pkg.version;
}

/** 比较版本号大小：a > b 返回正数，a < b 返回负数，相等返回 0。 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, "")
      .split(/[-+]/)[0]
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const va = parse(a);
  const vb = parse(b);
  const len = Math.max(va.length, vb.length);
  for (let i = 0; i < len; i++) {
    const diff = (va[i] ?? 0) - (vb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 把 Release 正文的 Markdown 做轻量清理，便于在卡片里以纯文本展示。 */
function cleanNotes(body: string): string {
  return body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // 图片
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // 链接保留文字
    .replace(/^#{1,6}\s*/gm, "") // 标题符号
    .replace(/^\s*[-*+]\s+/gm, "· ") // 列表符号
    .replace(/[*_`>]/g, "") // 强调 / 引用符号
    .replace(/\r/g, "")
    .trim();
}

/**
 * 检查是否有新版本。任何网络 / 解析异常都静默返回 null，不打扰用户。
 * releases/latest 端点只会返回最新的「正式发布」，草稿与预发布不可见。
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const [current, response] = await Promise.all([
      currentVersion(),
      fetch(LATEST_RELEASE_API, {
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal,
      }),
    ]);
    if (!response.ok) return null;

    const data = (await response.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      html_url?: string;
      published_at?: string;
      draft?: boolean;
      prerelease?: boolean;
    };
    if (!data.tag_name || data.draft || data.prerelease) return null;

    const tag = data.tag_name;
    const version = tag.replace(/^v/i, "");
    if (compareVersions(version, current) <= 0) return null;

    return {
      tag,
      version,
      name: data.name?.trim() || tag,
      notes: cleanNotes(data.body ?? ""),
      url: data.html_url || `https://github.com/${REPO}/releases/latest`,
      publishedAt: data.published_at ?? "",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
