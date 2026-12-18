use crate::error::AppResult;

/// DuckTube 只服务 YouTube：允许的域名（精确匹配或作为其子域）。
const YOUTUBE_HOSTS: [&str; 2] = ["youtube.com", "youtube-nocookie.com"];
/// YouTube 短链域名。
const YOUTUBE_SHORT_HOST: &str = "youtu.be";

/// 非链接 / 非 http(s) 协议。
const INVALID_FORMAT: &str = "链接格式不正确：请粘贴完整的 YouTube 视频链接。";
/// 是链接但不属于 YouTube。
const NOT_YOUTUBE: &str = "仅支持 YouTube 链接，其他平台的链接无法使用。";

/// 取出链接的 host（小写、去掉末尾点），无法识别时返回 None。
///
/// 兼容三种写法：`https://www.youtube.com/watch?v=xxx`、`youtube.com/watch?v=xxx`、
/// `www.youtube.com:443/watch?v=xxx`。协议非 http/https（如 `javascript:`）一律视为无效。
fn host_of(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed.contains(char::is_whitespace) {
        return None;
    }

    let rest = match trimmed.find("://") {
        Some(index) => {
            let scheme = &trimmed[..index];
            if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
                return None;
            }
            &trimmed[index + 3..]
        }
        None => trimmed,
    };

    // 只取 authority 段：路径 / 查询 / 片段之前的部分。
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    // 去掉可能存在的 userinfo（user:pass@host）。
    let authority = authority.rsplit('@').next().unwrap_or(authority);
    // 去掉端口。
    let host = authority.split(':').next().unwrap_or("").trim();
    let host = host.trim_end_matches('.').to_ascii_lowercase();

    if host.is_empty() {
        None
    } else {
        Some(host)
    }
}

/// 判断 host 是否属于 YouTube。
///
/// 用「相等或以 `.域名` 结尾」匹配，避免把 `notyoutube.com`、`evil.com/youtube.com`
/// 这类仿冒写法误判为 YouTube。
pub fn is_youtube_host(host: &str) -> bool {
    if host == YOUTUBE_SHORT_HOST {
        return true;
    }
    YOUTUBE_HOSTS.iter().any(|base| {
        host == *base || host.ends_with(&format!(".{}", base))
    })
}

/// 校验用户输入的链接必须是 YouTube，否则视为失效链接直接拒绝。
pub fn ensure_youtube_url(url: &str) -> AppResult<()> {
    match host_of(url) {
        // 连域名都拼不出来（纯文本、裸 ID、javascript: 等）按格式错误处理。
        None => Err(INVALID_FORMAT.into()),
        Some(host) => {
            if !host.contains('.') {
                return Err(INVALID_FORMAT.into());
            }
            if is_youtube_host(&host) {
                Ok(())
            } else {
                Err(NOT_YOUTUBE.into())
            }
        }
    }
}

/// 校验 yt-dlp 解析结果确实来自 YouTube 提取器（字段缺失时放行，避免误伤）。
///
/// 用于解析成功后的二次确认：防止输入是 YouTube 域名、但实际被重定向到其他站点。
pub fn ensure_youtube_extractor(extractor: &str) -> AppResult<()> {
    let name = extractor.trim().to_ascii_lowercase();
    if name.is_empty() || name.contains("youtube") {
        Ok(())
    } else {
        Err(NOT_YOUTUBE.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_youtube_links() {
        for url in [
            "https://www.youtube.com/watch?v=jNQXAC9IVRw",
            "http://youtube.com/watch?v=jNQXAC9IVRw",
            "https://m.youtube.com/watch?v=jNQXAC9IVRw",
            "https://music.youtube.com/watch?v=jNQXAC9IVRw",
            "https://youtu.be/jNQXAC9IVRw",
            "https://www.youtube-nocookie.com/embed/jNQXAC9IVRw",
            "youtube.com/watch?v=jNQXAC9IVRw",
            "www.youtube.com:443/watch?v=jNQXAC9IVRw",
            "  https://www.youtube.com/shorts/abc123  ",
            "https://user:pass@www.youtube.com/watch?v=jNQXAC9IVRw",
            "https://WWW.YouTube.COM/watch?v=jNQXAC9IVRw",
        ] {
            assert!(ensure_youtube_url(url).is_ok(), "应通过: {url}");
        }
    }

    #[test]
    fn rejects_other_platforms() {
        for url in [
            "https://www.bilibili.com/video/BV1xx411c7mD",
            "https://vimeo.com/123456",
            "https://www.tiktok.com/@user/video/123",
            "https://twitter.com/i/status/123",
            "https://x.com/i/status/123",
            "https://www.douyin.com/video/123",
            "https://www.youtube.com.evil.com/watch?v=abc",
            "https://notyoutube.com/watch?v=abc",
            "https://evil.com/youtube.com/watch?v=abc",
            "https://youtu.be.evil.com/abc",
        ] {
            let err = ensure_youtube_url(url).unwrap_err();
            assert_eq!(err, NOT_YOUTUBE, "应拒绝: {url}");
        }
    }

    #[test]
    fn rejects_invalid_input() {
        for url in ["", "   ", "abc123", "jNQXAC9IVRw", "javascript:alert(1)", "ftp://youtube.com/x", "看这个视频 https://www.bilibili.com/x"] {
            let err = ensure_youtube_url(url).unwrap_err();
            assert_eq!(err, INVALID_FORMAT, "应判为格式错误: {url}");
        }
    }

    #[test]
    fn extractor_check_is_tolerant() {
        assert!(ensure_youtube_extractor("youtube").is_ok());
        assert!(ensure_youtube_extractor("Youtube").is_ok());
        assert!(ensure_youtube_extractor("youtube:tab").is_ok());
        // 字段缺失时不拦，避免误伤正常解析
        assert!(ensure_youtube_extractor("").is_ok());
        assert!(ensure_youtube_extractor("bilibili").is_err());
        assert!(ensure_youtube_extractor("generic").is_err());
    }
}
