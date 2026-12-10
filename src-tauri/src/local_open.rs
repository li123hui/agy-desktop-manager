use std::path::Path;
use std::process::Command;

#[derive(Debug, PartialEq, Eq)]
struct LocalTarget {
    path: String,
    line: Option<u32>,
    col: Option<u32>,
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_line_fragment(fragment: &str) -> (Option<u32>, Option<u32>) {
    let f = fragment.trim();
    if f.is_empty() {
        return (None, None);
    }
    // Support formats like: L10-L18, L10, l10, 10, L10C5, L10:5, 10:5
    let first = f.split('-').next().unwrap_or(f).trim();
    let trimmed = first
        .strip_prefix('L')
        .or_else(|| first.strip_prefix('l'))
        .unwrap_or(first);

    if let Some((l_str, c_str)) = trimmed
        .split_once(':')
        .or_else(|| trimmed.split_once('C'))
        .or_else(|| trimmed.split_once('c'))
    {
        let line = l_str.parse::<u32>().ok().filter(|&n| n > 0);
        let col = c_str.parse::<u32>().ok().filter(|&n| n > 0);
        return (line, col);
    }
    let line = trimmed.parse::<u32>().ok().filter(|&n| n > 0);
    (line, None)
}

fn has_windows_drive_prefix(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
}

fn parse_local_target(raw: &str, is_windows: bool) -> Result<LocalTarget, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("文件路径不能为空".to_string());
    }

    let (without_frag, frag) = match trimmed.split_once('#') {
        Some((before, after)) => (before, Some(after)),
        None => (trimmed, None),
    };
    let (line, col) = frag.map(parse_line_fragment).unwrap_or((None, None));
    let before_query = without_frag
        .split_once('?')
        .map(|(p, _)| p)
        .unwrap_or(without_frag);

    let lower = before_query.to_ascii_lowercase();
    let mut path = if lower.starts_with("file://") {
        let rest = &before_query[7..];
        let rest_lower = rest.to_ascii_lowercase();
        let (is_unc, raw_path) = if rest_lower.starts_with("localhost/") {
            (false, &rest[9..])
        } else if rest.starts_with('/') {
            (false, rest)
        } else {
            (true, rest)
        };
        let decoded = percent_decode(raw_path);
        if is_unc {
            if is_windows {
                format!("\\\\{}", decoded.replace('/', "\\"))
            } else {
                format!("//{decoded}")
            }
        } else {
            let stripped = if decoded.starts_with('/') && has_windows_drive_prefix(&decoded[1..]) {
                &decoded[1..]
            } else {
                decoded.as_str()
            };
            if is_windows {
                stripped.replace('/', "\\")
            } else {
                stripped.to_string()
            }
        }
    } else {
        before_query.to_string()
    };

    if path.trim().is_empty() {
        return Err("无效的本地文件路径".to_string());
    }

    if is_windows && !path.starts_with("\\\\") {
        path = path.replace('/', "\\");
    }

    Ok(LocalTarget { path, line, col })
}

#[cfg(windows)]
fn command_exists(bin: &str) -> bool {
    use std::os::windows::process::CommandExt;
    Command::new("where")
        .arg(bin)
        .creation_flags(0x08000000)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

#[cfg(not(windows))]
fn resolve_unix_bin(bin: &str) -> Option<String> {
    if Path::new(bin).is_absolute() {
        return Path::new(bin).exists().then(|| bin.to_string());
    }
    if Command::new("which")
        .arg(bin)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
    {
        return Some(bin.to_string());
    }
    for prefix in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        let candidate = Path::new(prefix).join(bin);
        if candidate.exists() {
            return Some(candidate.to_string_lossy().into_owned());
        }
    }
    None
}

fn format_goto_arg(target: &LocalTarget) -> String {
    match (target.line, target.col) {
        (Some(l), Some(c)) => format!("{}:{l}:{c}", target.path),
        (Some(l), None) => format!("{}:{l}", target.path),
        _ => target.path.clone(),
    }
}

fn open_with_system_default(path: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        Command::new("cmd")
            .args(["/C", "start", "", path])
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("无法使用系统默认程序打开文件: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("无法使用系统默认程序打开文件: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("无法使用系统默认程序打开文件: {e}"))?;
        Ok(())
    }
}

fn try_open_in_editor(target: &LocalTarget) -> bool {
    let goto_arg = format_goto_arg(target);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        for candidate in ["antigravity.cmd", "antigravity", "code.cmd", "code"] {
            if command_exists(candidate) {
                let mut cmd = Command::new(candidate);
                cmd.args(["--goto", &goto_arg]).creation_flags(0x08000000);
                if cmd.spawn().is_ok() {
                    return true;
                }
            }
        }
        return false;
    }

    #[cfg(target_os = "macos")]
    {
        let candidates = [
            "antigravity",
            "/Applications/Antigravity.app/Contents/Resources/app/bin/antigravity",
            "code",
            "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
        ];
        for candidate in candidates {
            if let Some(bin) = resolve_unix_bin(candidate) {
                if Command::new(&bin).args(["--goto", &goto_arg]).spawn().is_ok() {
                    return true;
                }
            }
        }
        for app_name in ["Antigravity", "Visual Studio Code"] {
            if Command::new("open")
                .args(["-a", app_name, &target.path])
                .status()
                .map(|s| s.success())
                .unwrap_or(false)
            {
                return true;
            }
        }
        return false;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        for candidate in ["antigravity", "code"] {
            if let Some(bin) = resolve_unix_bin(candidate) {
                if Command::new(&bin).args(["--goto", &goto_arg]).spawn().is_ok() {
                    return true;
                }
            }
        }
        false
    }
}

pub fn open_local_file(url_or_path: &str) -> Result<(), String> {
    let target = parse_local_target(url_or_path, cfg!(windows))?;
    let p = Path::new(&target.path);
    if !p.exists() {
        return Err(format!("本地路径不存在: {}", target.path));
    }

    if p.is_dir() {
        #[cfg(windows)]
        {
            Command::new("explorer.exe")
                .arg(&target.path)
                .spawn()
                .map_err(|e| format!("无法打开资源管理器: {e}"))?;
            return Ok(());
        }
        #[cfg(not(windows))]
        {
            return open_with_system_default(&target.path);
        }
    }

    if try_open_in_editor(&target) {
        return Ok(());
    }

    open_with_system_default(&target.path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_windows_file_uri_with_chinese_and_line_range() {
        let uri = "file:///D:/work/%E8%85%BE%E8%AE%AF%E8%AF%AD%E9%9F%B3%E5%AF%B9%E6%8E%A52/voice-relay-service/src/main/java/com/tencent/voice/relay/util/VoiceIdGenerator.java#L10-L18";
        let target = parse_local_target(uri, true).unwrap();
        assert_eq!(
            target.path,
            r"D:\work\腾讯语音对接2\voice-relay-service\src\main\java\com\tencent\voice\relay\util\VoiceIdGenerator.java"
        );
        assert_eq!(target.line, Some(10));
        assert_eq!(target.col, None);
        assert_eq!(
            format_goto_arg(&target),
            r"D:\work\腾讯语音对接2\voice-relay-service\src\main\java\com\tencent\voice\relay\util\VoiceIdGenerator.java:10"
        );
    }

    #[test]
    fn parses_macos_file_uri_with_line_and_col() {
        let uri = "file:///Users/hui/my%20project/src/main.rs#L42:7";
        let target = parse_local_target(uri, false).unwrap();
        assert_eq!(target.path, "/Users/hui/my project/src/main.rs");
        assert_eq!(target.line, Some(42));
        assert_eq!(target.col, Some(7));
        assert_eq!(
            format_goto_arg(&target),
            "/Users/hui/my project/src/main.rs:42:7"
        );
    }
}
