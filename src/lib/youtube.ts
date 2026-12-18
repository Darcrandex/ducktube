// DuckTube 只服务 YouTube：与后端 src-tauri/src/youtube.rs 保持同一套判定规则。
const YOUTUBE_HOSTS = ["youtube.com", "youtube-nocookie.com"];
const YOUTUBE_SHORT_HOST = "youtu.be";

export const NOT_YOUTUBE_MESSAGE = "仅支持 YouTube 链接，其他平台的链接无法使用。";
export const INVALID_FORMAT_MESSAGE = "链接格式不正确：请粘贴完整的 YouTube 视频链接。";

export type UrlCheck = { ok: true; url: string } | { ok: false; message: string };

/** host 是否属于 YouTube：相等或以 `.域名` 结尾，避免 notyoutube.com 之类仿冒写法通过。 */
export function isYouTubeHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.$/, "");
  if (normalized === YOUTUBE_SHORT_HOST) return true;
  return YOUTUBE_HOSTS.some((base) => normalized === base || normalized.endsWith(`.${base}`));
}

/** 校验输入是否为 YouTube 链接；不合法时返回可直接展示的中文原因。 */
export function checkYouTubeUrl(input: string): UrlCheck {
  const trimmed = input.trim();
  if (!trimmed || /\s/.test(trimmed)) return { ok: false, message: INVALID_FORMAT_MESSAGE };

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  if (hasScheme && !/^https?:\/\//i.test(trimmed)) {
    return { ok: false, message: INVALID_FORMAT_MESSAGE };
  }

  let parsed: URL;
  try {
    parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    return { ok: false, message: INVALID_FORMAT_MESSAGE };
  }

  // 连域名都拼不出来（裸视频 ID、纯文本）按格式错误处理。
  if (!parsed.hostname.includes(".")) return { ok: false, message: INVALID_FORMAT_MESSAGE };

  return isYouTubeHost(parsed.hostname)
    ? { ok: true, url: trimmed }
    : { ok: false, message: NOT_YOUTUBE_MESSAGE };
}

/** 是否已经像一条链接（用于决定要不要在输入时就给提示，避免打字过程中一直报错）。 */
export function looksLikeUrl(input: string): boolean {
  const trimmed = input.trim();
  return trimmed.length > 0 && !/\s/.test(trimmed) && trimmed.includes(".");
}
