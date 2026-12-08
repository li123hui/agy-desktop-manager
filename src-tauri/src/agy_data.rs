use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

pub fn get_agy_home() -> PathBuf {
    if let Ok(custom) = std::env::var("AGY_HOME") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join(".gemini").join("antigravity-cli")
}

pub fn is_valid_conversation_id(id: &str) -> bool {
    let len = id.len();
    (8..=128).contains(&len)
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let h1 = (bytes[i + 1] as char).to_digit(16);
            let h2 = (bytes[i + 2] as char).to_digit(16);
            if let (Some(a), Some(b)) = (h1, h2) {
                out.push(((a << 4) | b) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn normalize_workspace_path(raw: &str) -> String {
    let mut p = raw.trim().to_string();
    if p.is_empty() {
        return p;
    }

    #[cfg(windows)]
    {
        if let Some(rest) = p.strip_prefix("file:///") {
            p = percent_decode(rest);
            if p.starts_with('/') && p.len() >= 3 && p.as_bytes()[2] == b':' {
                p = p[1..].to_string();
            }
            p = p.replace('/', "\\");
        } else if let Some(rest) = p.strip_prefix("file://") {
            p = percent_decode(rest).replace('/', "\\");
        } else {
            p = p.replace('/', "\\");
        }
        while p.len() > 3 && p.ends_with('\\') {
            p.pop();
        }
        let bytes = p.as_bytes();
        if bytes.len() >= 3 && bytes[0].is_ascii_lowercase() && bytes[1] == b':' && bytes[2] == b'\\' {
            let upper = (bytes[0] as char).to_ascii_uppercase();
            p = format!("{}{}", upper, &p[1..]);
        }
        return p;
    }

    #[cfg(not(windows))]
    {
        if let Some(rest) = p.strip_prefix("file://") {
            p = percent_decode(rest);
        }
        p = p.replace('\\', "/");
        while p.len() > 1 && p.ends_with('/') {
            p.pop();
        }
        p
    }
}

fn parse_workspace_uris(json_str: &str) -> String {
    if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(json_str) {
        if let Some(Value::String(first)) = arr.first() {
            return normalize_workspace_path(first);
        }
    }
    String::new()
}

/// Convert YYYY-MM-DD[T ]HH:MM:SS[.fff][Z|+00:00] into epoch milliseconds.
fn parse_iso_to_ms(s: &str) -> i64 {
    let s = s.trim();
    if s.len() < 19 {
        return 0;
    }
    let b = s.as_bytes();
    let parse_num = |start: usize, end: usize| -> Option<i64> {
        s.get(start..end)?.parse::<i64>().ok()
    };
    let year = match parse_num(0, 4) { Some(v) => v, None => return 0 };
    let month = match parse_num(5, 7) { Some(v) => v, None => return 0 };
    let day = match parse_num(8, 10) { Some(v) => v, None => return 0 };
    if b[10] != b'T' && b[10] != b' ' {
        return 0;
    }
    let hour = match parse_num(11, 13) { Some(v) => v, None => return 0 };
    let min = match parse_num(14, 16) { Some(v) => v, None => return 0 };
    let sec = match parse_num(17, 19) { Some(v) => v, None => return 0 };

    // Howard Hinnant's days_from_civil
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m_adj = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * m_adj + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;

    (days * 86400 + hour * 3600 + min * 60 + sec) * 1000
}

fn clean_user_content(raw: &str) -> String {
    if let Some(start) = raw.find("<USER_REQUEST>") {
        let after = &raw[start + "<USER_REQUEST>".len()..];
        if let Some(end) = after.find("</USER_REQUEST>") {
            return after[..end].trim().to_string();
        }
    }
    let mut s = raw.to_string();
    for tag in ["ADDITIONAL_METADATA", "USER_SETTINGS_CHANGE"] {
        let open = format!("<{tag}>");
        let close = format!("</{tag}>");
        while let Some(a) = s.find(&open) {
            if let Some(b) = s[a..].find(&close) {
                s.replace_range(a..a + b + close.len(), "");
            } else {
                break;
            }
        }
    }
    s.trim().to_string()
}

struct HistoryRecord {
    workspace: String,
    first_prompt: String,
    fallback_prompt: String,
    last_timestamp: i64,
}

fn read_history_map(agy_home: &Path) -> HashMap<String, HistoryRecord> {
    let mut map: HashMap<String, HistoryRecord> = HashMap::new();
    let history_path = agy_home.join("history.jsonl");
    let Ok(file) = File::open(history_path) else {
        return map;
    };

    for line in BufReader::new(file).lines().flatten() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let Some(id) = v.get("conversationId").and_then(|x| x.as_str()) else {
            continue;
        };
        let rec = map.entry(id.to_string()).or_insert_with(|| HistoryRecord {
            workspace: String::new(),
            first_prompt: String::new(),
            fallback_prompt: String::new(),
            last_timestamp: 0,
        });

        if rec.workspace.is_empty() {
            if let Some(ws) = v.get("workspace").and_then(|x| x.as_str()) {
                rec.workspace = normalize_workspace_path(ws);
            }
        }
        if let Some(ts) = v.get("timestamp").and_then(|x| x.as_i64()) {
            if ts > rec.last_timestamp {
                rec.last_timestamp = ts;
            }
        }
        if let Some(disp) = v.get("display").and_then(|x| x.as_str()) {
            let d = disp.trim();
            if !d.is_empty() {
                let is_slash = v.get("type").and_then(|x| x.as_str()) == Some("slash_command");
                if !is_slash && rec.first_prompt.is_empty() {
                    rec.first_prompt = d.to_string();
                } else if rec.fallback_prompt.is_empty() {
                    rec.fallback_prompt = d.to_string();
                }
            }
        }
    }
    map
}

fn has_conversation_db(agy_home: &Path, id: &str) -> bool {
    is_valid_conversation_id(id) && agy_home.join("conversations").join(format!("{id}.db")).exists()
}

fn get_transcript_path(agy_home: &Path, id: &str) -> Option<PathBuf> {
    if !is_valid_conversation_id(id) {
        return None;
    }
    let p = agy_home
        .join("brain")
        .join(id)
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl");
    if p.exists() { Some(p) } else { None }
}

fn file_signature(path: &Path) -> Option<(u64, u128)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_nanos();
    Some((meta.len(), mtime))
}

struct CachedTranscriptText {
    size: u64,
    mtime_nanos: u128,
    lower_text: String,
    raw_text: String,
}


fn step_cache() -> &'static Mutex<HashMap<PathBuf, (u64, u128, i64)>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, (u64, u128, i64)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Fast tail reader matching statusline_adapter: reads the last 32KB of transcript.jsonl
/// and extracts the latest `step_index + 1` (cached by file size + mtime).
fn read_transcript_step_count(path: &Path) -> i64 {
    let Some((size, mtime_nanos)) = file_signature(path) else {
        return 0;
    };
    if let Ok(guard) = step_cache().lock() {
        if let Some(&(cs, cm, steps)) = guard.get(path) {
            if cs == size && cm == mtime_nanos {
                return steps;
            }
        }
    }

    let Ok(mut file) = File::open(path) else {
        return 0;
    };
    let tail_len = size.min(32 * 1024);
    let mut buf = Vec::with_capacity(tail_len as usize);
    if file.seek(SeekFrom::End(-(tail_len as i64))).is_ok() {
        let _ = file.read_to_end(&mut buf);
    }

    let key = b"\"step_index\":";
    let mut best_step: i64 = 0;
    for line in buf.split(|&b| b == b'\n').rev() {
        if let Some(pos) = line.windows(key.len()).position(|w| w == key) {
            let mut p = pos + key.len();
            while p < line.len() && (line[p] == b' ' || line[p] == b'\t') {
                p += 1;
            }
            let mut val: i64 = 0;
            let mut has_digit = false;
            while p < line.len() && line[p].is_ascii_digit() {
                val = val * 10 + (line[p] - b'0') as i64;
                has_digit = true;
                p += 1;
            }
            if has_digit {
                best_step = val + 1;
                break;
            }
        }
    }

    if let Ok(mut guard) = step_cache().lock() {
        if guard.len() > 1000 {
            guard.clear();
        }
        guard.insert(path.to_path_buf(), (size, mtime_nanos, best_step));
    }
    best_step
}

fn search_cache() -> &'static Mutex<HashMap<PathBuf, CachedTranscriptText>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedTranscriptText>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn extract_snippet(text: &str, lower: &str, query_lower: &str) -> Option<String> {
    let idx = lower.find(query_lower)?;
    let start = text
        .char_indices()
        .map(|(i, _)| i)
        .take_while(|&i| i <= idx.saturating_sub(40))
        .last()
        .unwrap_or(0);
    let end = text
        .char_indices()
        .map(|(i, _)| i)
        .find(|&i| i >= (idx + query_lower.len() + 60).min(text.len()))
        .unwrap_or(text.len());
    Some(text[start..end].split_whitespace().collect::<Vec<_>>().join(" "))
}

/// Incremental cached transcript search (avoids re-reading unchanged files on every Ctrl+K keystroke).
/// For very large files (> 16MB), falls back to streaming BufReader scan to cap memory.
fn search_transcript_file(path: &Path, query_lower: &str) -> Option<String> {
    let (size, mtime_nanos) = file_signature(path)?;

    if size > 16 * 1024 * 1024 {
        let file = File::open(path).ok()?;
        for line in BufReader::new(file).lines().flatten() {
            let lower = line.to_lowercase();
            if let Some(snippet) = extract_snippet(&line, &lower, query_lower) {
                return Some(snippet);
            }
        }
        return None;
    }

    if let Ok(guard) = search_cache().lock() {
        if let Some(entry) = guard.get(path) {
            if entry.size == size && entry.mtime_nanos == mtime_nanos {
                return extract_snippet(&entry.raw_text, &entry.lower_text, query_lower);
            }
        }
    }

    let raw_text = fs::read_to_string(path).ok()?;
    let lower_text = raw_text.to_lowercase();
    let hit = extract_snippet(&raw_text, &lower_text, query_lower);

    if let Ok(mut guard) = search_cache().lock() {
        // Cap cache size to prevent unbounded RAM growth
        if guard.len() > 200 {
            guard.clear();
        }
        guard.insert(
            path.to_path_buf(),
            CachedTranscriptText {
                size,
                mtime_nanos,
                lower_text,
                raw_text,
            },
        );
    }

    hit
}

/// Lightweight directory mtime fingerprint for background auto-refresh polling.
pub fn compute_agy_fingerprint() -> String {
    let agy_home = get_agy_home();
    let db_sig = file_signature(&agy_home.join("conversation_summaries.db")).unwrap_or((0, 0));
    let hist_sig = file_signature(&agy_home.join("history.jsonl")).unwrap_or((0, 0));
    let mut latest_brain_mtime: u128 = 0;
    if let Ok(entries) = fs::read_dir(agy_home.join("brain")) {
        for entry in entries.flatten() {
            let tp = entry
                .path()
                .join(".system_generated")
                .join("logs")
                .join("transcript.jsonl");
            if let Some((_, mt)) = file_signature(&tp) {
                if mt > latest_brain_mtime {
                    latest_brain_mtime = mt;
                }
            }
        }
    }
    format!(
        "{}:{}:{}:{}:{}",
        db_sig.0, db_sig.1, hist_sig.0, hist_sig.1, latest_brain_mtime
    )
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionMetaEntry {
    #[serde(default)]
    pub alias: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub hidden: bool,
}

pub type SessionMetadataMap = HashMap<String, SessionMetaEntry>;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub id: String,
    pub title: String,
    pub first_prompt: String,
    pub step_count: i64,
    pub last_active_ms: i64,
    pub has_transcript: bool,
    pub match_snippet: String,
    pub alias: String,
    pub pinned: bool,
    pub hidden: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectGroup {
    pub key: String,
    pub name: String,
    pub path: String,
    pub exists: bool,
    pub last_active_ms: i64,
    pub has_pinned: bool,
    pub sessions: Vec<SessionSummary>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectsStats {
    pub project_count: usize,
    pub session_count: usize,
    pub hidden_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectsResponse {
    pub projects: Vec<ProjectGroup>,
    pub stats: ProjectsStats,
}

pub fn get_projects_and_sessions(
    search_query: &str,
    metadata: &SessionMetadataMap,
    include_hidden: bool,
) -> ProjectsResponse {
    let agy_home = get_agy_home();
    let history_map = read_history_map(&agy_home);

    struct RawSession {
        id: String,
        title: String,
        first_prompt: String,
        workspace: String,
        step_count: i64,
        last_active_ms: i64,
        transcript_path: Option<PathBuf>,
    }

    let mut session_map: HashMap<String, RawSession> = HashMap::new();
    let db_path = agy_home.join("conversation_summaries.db");

    if db_path.exists() {
        if let Ok(conn) = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
            let _ = conn.busy_timeout(Duration::from_millis(2000));
            if let Ok(mut stmt) = conn.prepare(
                "SELECT conversation_id, title, preview, step_count, last_modified_time, \
                 last_user_input_time, workspace_uris, parent_conversation_id, nesting_depth, killed \
                 FROM conversation_summaries",
            ) {
                if let Ok(rows) = stmt.query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1).unwrap_or_default(),
                        row.get::<_, String>(2).unwrap_or_default(),
                        row.get::<_, i64>(3).unwrap_or(0),
                        row.get::<_, String>(4).unwrap_or_default(),
                        row.get::<_, String>(5).unwrap_or_default(),
                        row.get::<_, String>(6).unwrap_or_default(),
                        row.get::<_, String>(7).unwrap_or_default(),
                        row.get::<_, i64>(8).unwrap_or(0),
                        row.get::<_, i64>(9).unwrap_or(0),
                    ))
                }) {
                    for r in rows.flatten() {
                        let (id, title_raw, preview, step_count, last_mod, last_user, ws_uris, parent_id, depth, killed) = r;
                        if !parent_id.is_empty() || depth > 0 || killed != 0 {
                            continue;
                        }
                        if !has_conversation_db(&agy_home, &id) {
                            continue;
                        }
                        let hist = history_map.get(&id);
                        let mut workspace = parse_workspace_uris(&ws_uris);
                        if workspace.is_empty() {
                            if let Some(h) = hist {
                                workspace = h.workspace.clone();
                            }
                        }
                        let last_active_ms = parse_iso_to_ms(&last_mod)
                            .max(parse_iso_to_ms(&last_user))
                            .max(hist.map(|h| h.last_timestamp).unwrap_or(0));

                        let clean_title = if title_raw != "(untitled)" { title_raw } else { String::new() };
                        let first_prompt = hist
                            .and_then(|h| if !h.first_prompt.is_empty() { Some(h.first_prompt.clone()) } else { None })
                            .or_else(|| if !clean_title.is_empty() { Some(clean_title.clone()) } else { None })
                            .or_else(|| if !preview.is_empty() { Some(preview.clone()) } else { None })
                            .or_else(|| hist.map(|h| h.fallback_prompt.clone()).filter(|s| !s.is_empty()))
                            .unwrap_or_else(|| "(无标题会话)".to_string());

                        let title = if clean_title.is_empty() { first_prompt.clone() } else { clean_title };
                        let transcript_path = get_transcript_path(&agy_home, &id);
                        let actual_steps = transcript_path
                            .as_deref()
                            .map(read_transcript_step_count)
                            .unwrap_or(0)
                            .max(step_count);

                        session_map.insert(
                            id.clone(),
                            RawSession {
                                id,
                                title,
                                first_prompt,
                                workspace,
                                step_count: actual_steps,
                                last_active_ms,
                                transcript_path,
                            },
                        );
                    }
                }
            }
        }
    }

    for (id, hist) in &history_map {
        if session_map.contains_key(id) || !has_conversation_db(&agy_home, id) {
            continue;
        }
        let first_prompt = if !hist.first_prompt.is_empty() {
            hist.first_prompt.clone()
        } else if !hist.fallback_prompt.is_empty() {
            hist.fallback_prompt.clone()
        } else {
            "(无标题会话)".to_string()
        };
        let transcript_path = get_transcript_path(&agy_home, id);
        let actual_steps = transcript_path
            .as_deref()
            .map(read_transcript_step_count)
            .unwrap_or(0);
        session_map.insert(
            id.clone(),
            RawSession {
                id: id.clone(),
                title: first_prompt.clone(),
                first_prompt,
                workspace: hist.workspace.clone(),
                step_count: actual_steps,
                last_active_ms: hist.last_timestamp,
                transcript_path,
            },
        );
    }

    let query = search_query.trim().to_lowercase();
    let mut project_map: HashMap<String, ProjectGroup> = HashMap::new();
    let mut hidden_count: usize = 0;

    for sess in session_map.into_values() {
        if sess.transcript_path.is_none() && sess.workspace.is_empty() {
            continue;
        }

        let meta = metadata.get(&sess.id);
        let alias = meta.map(|m| m.alias.clone()).unwrap_or_default();
        let pinned = meta.map(|m| m.pinned).unwrap_or(false);
        let hidden = meta.map(|m| m.hidden).unwrap_or(false);

        if hidden {
            hidden_count += 1;
            if !include_hidden {
                continue;
            }
        }

        let project_path = if sess.workspace.is_empty() {
            "__NO_WORKSPACE__".to_string()
        } else {
            sess.workspace.clone()
        };
        let project_key = project_path.to_lowercase();
        let project_name = if project_path == "__NO_WORKSPACE__" {
            "未绑定目录的会话".to_string()
        } else {
            Path::new(&project_path)
                .file_name()
                .and_then(|s| s.to_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| project_path.clone())
        };

        let mut match_snippet = String::new();
        if !query.is_empty() {
            let meta_match = project_name.to_lowercase().contains(&query)
                || project_path.to_lowercase().contains(&query)
                || sess.title.to_lowercase().contains(&query)
                || sess.first_prompt.to_lowercase().contains(&query)
                || alias.to_lowercase().contains(&query)
                || sess.id.to_lowercase().contains(&query);
            if !meta_match {
                if let Some(ref tp) = sess.transcript_path {
                    if let Some(hit) = search_transcript_file(tp, &query) {
                        match_snippet = hit;
                    } else {
                        continue;
                    }
                } else {
                    continue;
                }
            }
        }

        let proj = project_map.entry(project_key.clone()).or_insert_with(|| {
            let real_path = if project_path == "__NO_WORKSPACE__" {
                String::new()
            } else {
                project_path.clone()
            };
            let exists = !real_path.is_empty() && Path::new(&real_path).exists();
            ProjectGroup {
                key: project_key,
                name: project_name,
                path: real_path,
                exists,
                last_active_ms: 0,
                has_pinned: false,
                sessions: Vec::new(),
            }
        });

        if sess.last_active_ms > proj.last_active_ms {
            proj.last_active_ms = sess.last_active_ms;
        }
        if pinned {
            proj.has_pinned = true;
        }

        proj.sessions.push(SessionSummary {
            id: sess.id,
            title: sess.title,
            first_prompt: sess.first_prompt,
            step_count: sess.step_count,
            last_active_ms: sess.last_active_ms,
            has_transcript: sess.transcript_path.is_some(),
            match_snippet,
            alias,
            pinned,
            hidden,
        });
    }

    let mut projects: Vec<ProjectGroup> = project_map.into_values().collect();
    for p in &mut projects {
        p.sessions.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then_with(|| b.last_active_ms.cmp(&a.last_active_ms))
        });
    }
    projects.sort_by(|a, b| {
        b.has_pinned
            .cmp(&a.has_pinned)
            .then_with(|| b.last_active_ms.cmp(&a.last_active_ms))
    });

    let session_count = projects.iter().map(|p| p.sessions.len()).sum();
    ProjectsResponse {
        stats: ProjectsStats {
            project_count: projects.len(),
            session_count,
            hidden_count,
        },
        projects,
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ToolOutputItem {
    pub step_index: i64,
    #[serde(rename = "type")]
    pub kind: String,
    pub created_at: String,
    pub content: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptMessage {
    pub role: String,
    pub step_index: i64,
    pub created_at: String,
    pub model: String,
    pub content: String,
    pub thinking: String,
    pub tool_calls: Vec<Value>,
    pub tool_outputs: Vec<ToolOutputItem>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionTelemetry {
    pub turns: usize,
    pub steps: i64,
    pub total_tokens: i64,
    pub total_input_tokens: i64,
    pub total_cache_tokens: i64,
    pub total_output_tokens: i64,
    pub last_context_tokens: i64,
    pub cache_hit_pct: Option<f64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointItem {
    pub step_index: i64,
    pub created_at: String,
    pub kind: String,
    pub tokens: i64,
    pub preview: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TouchedFileItem {
    pub path: String,
    pub actions: Vec<String>,
    pub count: usize,
    pub last_step_index: i64,
    pub last_created_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptResponse {
    pub messages: Vec<TranscriptMessage>,
    pub missing_transcript: bool,
    pub telemetry: SessionTelemetry,
    pub total_messages: usize,
    pub checkpoints: Vec<CheckpointItem>,
    pub touched_files: Vec<TouchedFileItem>,
}

fn extract_i64_field(v: &Value, keys: &[&str]) -> i64 {
    for k in keys {
        if let Some(n) = v.get(*k).and_then(|x| x.as_i64()) {
            return n;
        }
    }
    if let Some(usage) = v.get("usage").or_else(|| v.get("token_usage")) {
        for k in keys {
            if let Some(n) = usage.get(*k).and_then(|x| x.as_i64()) {
                return n;
            }
        }
    }
    0
}

pub fn get_session_transcript(conversation_id: &str) -> Result<TranscriptResponse, String> {
    if !is_valid_conversation_id(conversation_id) {
        return Err("无效的会话 ID".to_string());
    }
    let agy_home = get_agy_home();
    let Some(transcript_path) = get_transcript_path(&agy_home, conversation_id) else {
        return Ok(TranscriptResponse {
            messages: Vec::new(),
            missing_transcript: true,
            telemetry: SessionTelemetry::default(),
            total_messages: 0,
            checkpoints: Vec::new(),
            touched_files: Vec::new(),
        });
    };

    let file = File::open(&transcript_path).map_err(|e| e.to_string())?;
    let mut messages: Vec<TranscriptMessage> = Vec::new();
    let mut pending_outputs: Vec<ToolOutputItem> = Vec::new();
    let mut telemetry = SessionTelemetry::default();
    let mut checkpoints: Vec<CheckpointItem> = Vec::new();
    let mut file_map: HashMap<String, TouchedFileItem> = HashMap::new();

    let flush_outputs = |msgs: &mut Vec<TranscriptMessage>, pending: &mut Vec<ToolOutputItem>| {
        if pending.is_empty() {
            return;
        }
        if let Some(last) = msgs.last_mut() {
            if last.role == "assistant" {
                last.tool_outputs.append(pending);
                return;
            }
        }
        let first = pending[0].clone();
        msgs.push(TranscriptMessage {
            role: "system".to_string(),
            step_index: first.step_index,
            created_at: first.created_at,
            model: String::new(),
            content: String::new(),
            thinking: String::new(),
            tool_calls: Vec::new(),
            tool_outputs: std::mem::take(pending),
        });
    };

    for line in BufReader::new(file).lines().flatten() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(step) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };

        let step_type = step.get("type").and_then(|x| x.as_str()).unwrap_or("");
        let source = step.get("source").and_then(|x| x.as_str()).unwrap_or("");
        let step_index = step.get("step_index").and_then(|x| x.as_i64()).unwrap_or(0);
        if step_index + 1 > telemetry.steps {
            telemetry.steps = step_index + 1;
        }
        let created_at = step
            .get("created_at")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();

        // Accumulate token telemetry (matching statusline_adapter semantics)
        let inp = extract_i64_field(&step, &["input_tokens"]);
        let cread = extract_i64_field(&step, &["cache_read_tokens", "cache_read_input_tokens"]);
        let out = extract_i64_field(&step, &["output_tokens"]);
        if inp > 0 || cread > 0 || out > 0 {
            telemetry.total_input_tokens += inp;
            telemetry.total_cache_tokens += cread;
            telemetry.total_output_tokens += out;
            if inp + cread > 0 {
                telemetry.last_context_tokens = inp + cread;
            }
        }

        if step_type == "USER_INPUT" || source == "USER_EXPLICIT" {
            telemetry.turns += 1;
            flush_outputs(&mut messages, &mut pending_outputs);
            let content = clean_user_content(step.get("content").and_then(|x| x.as_str()).unwrap_or(""));
            if !content.is_empty() {
                messages.push(TranscriptMessage {
                    role: "user".to_string(),
                    step_index,
                    created_at,
                    model: String::new(),
                    content,
                    thinking: String::new(),
                    tool_calls: Vec::new(),
                    tool_outputs: Vec::new(),
                });
            }
            continue;
        }

        if step_type == "CHECKPOINT" || step_type.contains("COMPACT") || step_type.contains("SUMMARY") {
            let preview_raw = step
                .get("content")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim();
            let preview: String = preview_raw.chars().take(80).collect();
            checkpoints.push(CheckpointItem {
                step_index,
                created_at: created_at.clone(),
                kind: step_type.to_string(),
                tokens: inp + cread + out,
                preview,
            });
        }

        if step_type == "PLANNER_RESPONSE" {
            flush_outputs(&mut messages, &mut pending_outputs);
            let model = step.get("model").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let content = step.get("content").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
            let thinking = step.get("thinking").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
            let tool_calls = step
                .get("tool_calls")
                .and_then(|x| x.as_array())
                .cloned()
                .unwrap_or_default();

            collect_touched_files(&tool_calls, step_index, &created_at, &mut file_map);

            messages.push(TranscriptMessage {
                role: "assistant".to_string(),
                step_index,
                created_at,
                model,
                content,
                thinking,
                tool_calls,
                tool_outputs: Vec::new(),
            });
            continue;
        }

        if step_type == "ERROR_MESSAGE" {
            flush_outputs(&mut messages, &mut pending_outputs);
            let content = step.get("content").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
            messages.push(TranscriptMessage {
                role: "error".to_string(),
                step_index,
                created_at,
                model: String::new(),
                content,
                thinking: String::new(),
                tool_calls: Vec::new(),
                tool_outputs: Vec::new(),
            });
            continue;
        }

        if let Some(c) = step.get("content").and_then(|x| x.as_str()) {
            let trimmed_c = c.trim();
            if !trimmed_c.is_empty() {
                pending_outputs.push(ToolOutputItem {
                    step_index,
                    kind: step_type.to_string(),
                    created_at,
                    content: trimmed_c.to_string(),
                });
            }
        }
    }

    flush_outputs(&mut messages, &mut pending_outputs);

    let cum_prompt = telemetry.total_input_tokens + telemetry.total_cache_tokens;
    telemetry.total_tokens = cum_prompt + telemetry.total_output_tokens;
    if cum_prompt > 0 {
        telemetry.cache_hit_pct = Some((telemetry.total_cache_tokens as f64 / cum_prompt as f64) * 100.0);
    }

    let mut touched_files: Vec<TouchedFileItem> = file_map.into_values().collect();
    touched_files.sort_by(|a, b| b.last_step_index.cmp(&a.last_step_index));

    let total_messages = messages.len();
    Ok(TranscriptResponse {
        messages,
        missing_transcript: false,
        telemetry,
        total_messages,
        checkpoints,
        touched_files,
    })
}

fn classify_file_tool_action(name: &str) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    let base = lower.rsplit(':').next().unwrap_or(&lower);
    match base {
        "write_file" | "write_to_file" | "create_file" => Some("写入"),
        "edit_file" | "replace_file_content" | "multi_replace_file_content" | "patch_file" | "apply_patch" | "str_replace" => Some("修改"),
        "delete_file" | "remove_file" => Some("删除"),
        "move_file" | "rename_file" => Some("移动"),
        _ => None,
    }
}

fn extract_path_from_args(args: &Value) -> Option<String> {
    let parsed_storage;
    let obj = if let Some(o) = args.as_object() {
        o
    } else if let Some(s) = args.as_str() {
        parsed_storage = serde_json::from_str::<Value>(s).ok()?;
        parsed_storage.as_object()?
    } else {
        return None;
    };
    for key in ["TargetFile", "target_file", "file_path", "filePath", "AbsolutePath", "absolute_path", "path", "file", "filename"] {
        if let Some(p) = obj.get(key).and_then(|v| v.as_str()) {
            let trimmed = p.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

fn collect_touched_files(
    tool_calls: &[Value],
    step_index: i64,
    created_at: &str,
    file_map: &mut HashMap<String, TouchedFileItem>,
) {
    for tc in tool_calls {
        let name = tc
            .get("name")
            .or_else(|| tc.get("function").and_then(|f| f.get("name")))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let Some(action) = classify_file_tool_action(name) else {
            continue;
        };
        let args = tc
            .get("arguments")
            .or_else(|| tc.get("args"))
            .or_else(|| tc.get("input"))
            .or_else(|| tc.get("function").and_then(|f| f.get("arguments")));
        let Some(raw_path) = args.and_then(extract_path_from_args) else {
            continue;
        };
        let entry = file_map.entry(raw_path.clone()).or_insert_with(|| TouchedFileItem {
            path: raw_path,
            actions: Vec::new(),
            count: 0,
            last_step_index: step_index,
            last_created_at: created_at.to_string(),
        });
        entry.count += 1;
        if !entry.actions.iter().any(|a| a == action) {
            entry.actions.push(action.to_string());
        }
        if step_index >= entry.last_step_index {
            entry.last_step_index = step_index;
            entry.last_created_at = created_at.to_string();
        }
    }
}

fn default_close_action() -> String {
    "tray".to_string()
}

fn default_terminal_mode() -> String {
    "new_tab".to_string()
}

fn default_shell() -> String {
    "auto".to_string()
}

fn default_auto_refresh() -> bool {
    true
}

fn default_theme() -> String {
    "liquid".to_string()
}

fn default_font_size() -> u8 {
    14
}

fn default_proxy_enabled() -> bool {
    false
}

fn default_proxy_url() -> String {
    "http://127.0.0.1:7890".to_string()
}

fn default_no_proxy() -> String {
    "localhost,127.0.0.1,::1".to_string()
}

fn default_boot_anim_enabled() -> bool {
    true
}

fn default_live_bg_enabled() -> bool {
    true
}

fn default_bg_opacity() -> u8 {
    28
}

fn default_boot_duration_ms() -> u32 {
    2000
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_close_action")]
    pub close_action: String, // "tray" | "exit"
    #[serde(default = "default_terminal_mode")]
    pub terminal_mode: String, // "new_tab" | "new_window"
    #[serde(default = "default_shell")]
    pub shell: String, // "auto" | "pwsh" | "powershell" | "cmd"
    #[serde(default = "default_auto_refresh")]
    pub auto_refresh: bool,
    #[serde(default = "default_theme")]
    pub theme: String, // "liquid" | "oled" | "frost" | "nord"
    #[serde(default = "default_font_size")]
    pub font_size: u8, // 12..=18
    #[serde(default = "default_proxy_enabled")]
    pub proxy_enabled: bool,
    #[serde(default = "default_proxy_url")]
    pub proxy_url: String,
    #[serde(default = "default_no_proxy")]
    pub no_proxy: String,
    #[serde(default = "default_boot_anim_enabled")]
    pub boot_anim_enabled: bool,
    #[serde(default = "default_live_bg_enabled")]
    pub live_bg_enabled: bool,
    #[serde(default = "default_bg_opacity")]
    pub bg_opacity: u8, // 0..=60
    #[serde(default = "default_boot_duration_ms")]
    pub boot_duration_ms: u32, // 500..=10000
    #[serde(default)]
    pub intro_video_path: String,
    #[serde(default)]
    pub loop_video_path: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            close_action: default_close_action(),
            terminal_mode: default_terminal_mode(),
            shell: default_shell(),
            auto_refresh: default_auto_refresh(),
            theme: default_theme(),
            font_size: default_font_size(),
            proxy_enabled: default_proxy_enabled(),
            proxy_url: default_proxy_url(),
            no_proxy: default_no_proxy(),
            boot_anim_enabled: default_boot_anim_enabled(),
            live_bg_enabled: default_live_bg_enabled(),
            bg_opacity: default_bg_opacity(),
            boot_duration_ms: default_boot_duration_ms(),
            intro_video_path: String::new(),
            loop_video_path: String::new(),
        }
    }
}

// ===== Usage Analytics Dashboard =====

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DaySplitUsage {
    pub day: String,
    pub input_tokens: i64,
    pub cache_tokens: i64,
    pub output_tokens: i64,
    pub tokens: i64,
    pub models: Vec<ModelUsage>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModelUsage {
    pub model: String,
    pub tokens: i64,
    pub calls: usize,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionAnalyticsItem {
    pub id: String,
    pub title: String,
    pub alias: String,
    pub project_key: String,
    pub project_name: String,
    pub project_path: String,
    pub last_active_ms: i64,
    pub day: String,
    pub turns: usize,
    pub steps: i64,
    pub input_tokens: i64,
    pub cache_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
    pub peak_context_tokens: i64,
    pub models: Vec<ModelUsage>,
    pub daily: Vec<DaySplitUsage>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsageAnalytics {
    pub total_sessions: usize,
    pub total_turns: usize,
    pub total_steps: i64,
    pub total_tokens: i64,
    pub total_input_tokens: i64,
    pub total_cache_tokens: i64,
    pub total_output_tokens: i64,
    pub peak_context_tokens: i64,
    pub avg_cache_hit_pct: Option<f64>,
    pub sessions: Vec<SessionAnalyticsItem>,
}

#[derive(Clone, Default)]
struct DailyBucket {
    input_tokens: i64,
    cache_tokens: i64,
    output_tokens: i64,
    models: HashMap<String, (i64, usize)>,
}

#[derive(Clone)]
struct CachedFileStats {
    size: u64,
    mtime_nanos: u128,
    turns: usize,
    steps: i64,
    input_tokens: i64,
    cache_tokens: i64,
    output_tokens: i64,
    peak_context_tokens: i64,
    models: HashMap<String, (i64, usize)>,
    daily: HashMap<String, DailyBucket>,
}

fn analytics_cache() -> &'static Mutex<HashMap<PathBuf, CachedFileStats>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedFileStats>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn extract_model_name(step: &Value) -> String {
    for k in ["model", "model_name", "modelName"] {
        if let Some(s) = step.get(k).and_then(|x| x.as_str()) {
            let t = s.trim();
            if !t.is_empty() {
                return t.to_string();
            }
        }
    }
    if let Some(meta) = step.get("metadata") {
        for k in ["model", "model_name", "modelName"] {
            if let Some(s) = meta.get(k).and_then(|x| x.as_str()) {
                let t = s.trim();
                if !t.is_empty() {
                    return t.to_string();
                }
            }
        }
    }
    "未记录模型".to_string()
}

fn scan_transcript_stats(path: &Path, fallback_day: &str) -> Option<CachedFileStats> {
    let (size, mtime_nanos) = file_signature(path)?;
    if let Ok(guard) = analytics_cache().lock() {
        if let Some(c) = guard.get(path) {
            if c.size == size && c.mtime_nanos == mtime_nanos {
                return Some(c.clone());
            }
        }
    }

    let file = File::open(path).ok()?;
    let mut stats = CachedFileStats {
        size,
        mtime_nanos,
        turns: 0,
        steps: 0,
        input_tokens: 0,
        cache_tokens: 0,
        output_tokens: 0,
        peak_context_tokens: 0,
        models: HashMap::new(),
        daily: HashMap::new(),
    };

    for line in BufReader::new(file).lines().flatten() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(step) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        if let Some(si) = step.get("step_index").and_then(|x| x.as_i64()) {
            if si + 1 > stats.steps {
                stats.steps = si + 1;
            }
        }
        let step_type = step.get("type").and_then(|x| x.as_str()).unwrap_or("");
        let source = step.get("source").and_then(|x| x.as_str()).unwrap_or("");
        if step_type == "USER_INPUT" || source == "USER_EXPLICIT" {
            stats.turns += 1;
        }
        let inp = extract_i64_field(&step, &["input_tokens"]);
        let cread = extract_i64_field(&step, &["cache_read_tokens", "cache_read_input_tokens"]);
        let out = extract_i64_field(&step, &["output_tokens"]);
        if inp > 0 || cread > 0 || out > 0 {
            stats.input_tokens += inp;
            stats.cache_tokens += cread;
            stats.output_tokens += out;
            let ctx = inp + cread;
            if ctx > stats.peak_context_tokens {
                stats.peak_context_tokens = ctx;
            }

            let model_name = extract_model_name(&step);
            let step_total = inp + cread + out;
            let me = stats.models.entry(model_name.clone()).or_insert((0, 0));
            me.0 += step_total;
            me.1 += 1;

            let step_ms = step
                .get("created_at")
                .and_then(|x| x.as_str())
                .map(parse_iso_to_ms)
                .unwrap_or(0);
            let day = if step_ms > 0 {
                ms_to_day_string(step_ms)
            } else {
                fallback_day.to_string()
            };
            if day != "未知" {
                let de = stats.daily.entry(day).or_default();
                de.input_tokens += inp;
                de.cache_tokens += cread;
                de.output_tokens += out;
                let dme = de.models.entry(model_name).or_insert((0, 0));
                dme.0 += step_total;
                dme.1 += 1;
            }
        }
    }

    if let Ok(mut guard) = analytics_cache().lock() {
        if guard.len() > 500 {
            guard.clear();
        }
        guard.insert(path.to_path_buf(), stats.clone());
    }
    Some(stats)
}

/// Convert epoch milliseconds to YYYY-MM-DD (UTC+8 day bucketing).
fn ms_to_day_string(ms: i64) -> String {
    if ms <= 0 {
        return "未知".to_string();
    }
    let secs = (ms / 1000) + 8 * 3600;
    let z = secs.div_euclid(86400) + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}", year, m, d)
}

pub fn get_usage_analytics(metadata: &SessionMetadataMap) -> UsageAnalytics {
    let agy_home = get_agy_home();
    let res = get_projects_and_sessions("", metadata, true);
    let mut analytics = UsageAnalytics::default();

    for proj in res.projects {
        for sess in proj.sessions {
            analytics.total_sessions += 1;
            let day = ms_to_day_string(sess.last_active_ms);
            let mut item = SessionAnalyticsItem {
                id: sess.id.clone(),
                title: if !sess.first_prompt.is_empty() {
                    sess.first_prompt.clone()
                } else {
                    sess.title.clone()
                },
                alias: sess.alias.clone(),
                project_key: proj.key.clone(),
                project_name: proj.name.clone(),
                project_path: proj.path.clone(),
                last_active_ms: sess.last_active_ms,
                day: day.clone(),
                turns: 0,
                steps: sess.step_count,
                input_tokens: 0,
                cache_tokens: 0,
                output_tokens: 0,
                total_tokens: 0,
                peak_context_tokens: 0,
                models: Vec::new(),
                daily: Vec::new(),
            };

            if let Some(tp) = get_transcript_path(&agy_home, &sess.id) {
                if let Some(st) = scan_transcript_stats(&tp, &day) {
                    item.turns = st.turns;
                    item.steps = item.steps.max(st.steps);
                    item.input_tokens = st.input_tokens;
                    item.cache_tokens = st.cache_tokens;
                    item.output_tokens = st.output_tokens;
                    item.total_tokens = st.input_tokens + st.cache_tokens + st.output_tokens;
                    item.peak_context_tokens = st.peak_context_tokens;

                    let mut mlist: Vec<ModelUsage> = st
                        .models
                        .into_iter()
                        .map(|(model, (tokens, calls))| ModelUsage { model, tokens, calls })
                        .collect();
                    mlist.sort_by(|a, b| b.tokens.cmp(&a.tokens));
                    item.models = mlist;

                    let mut dlist: Vec<DaySplitUsage> = st
                        .daily
                        .into_iter()
                        .map(|(d, b)| {
                            let mut dmodels: Vec<ModelUsage> = b
                                .models
                                .into_iter()
                                .map(|(model, (tokens, calls))| ModelUsage { model, tokens, calls })
                                .collect();
                            dmodels.sort_by(|a, b| b.tokens.cmp(&a.tokens));
                            DaySplitUsage {
                                day: d,
                                input_tokens: b.input_tokens,
                                cache_tokens: b.cache_tokens,
                                output_tokens: b.output_tokens,
                                tokens: b.input_tokens + b.cache_tokens + b.output_tokens,
                                models: dmodels,
                            }
                        })
                        .collect();
                    dlist.sort_by(|a, b| a.day.cmp(&b.day));
                    item.daily = dlist;

                    analytics.total_turns += item.turns;
                    analytics.total_steps += item.steps;
                    analytics.total_input_tokens += item.input_tokens;
                    analytics.total_cache_tokens += item.cache_tokens;
                    analytics.total_output_tokens += item.output_tokens;
                    if item.peak_context_tokens > analytics.peak_context_tokens {
                        analytics.peak_context_tokens = item.peak_context_tokens;
                    }
                }
            }
            analytics.sessions.push(item);
        }
    }

    let cum_prompt = analytics.total_input_tokens + analytics.total_cache_tokens;
    analytics.total_tokens = cum_prompt + analytics.total_output_tokens;
    if cum_prompt > 0 {
        analytics.avg_cache_hit_pct =
            Some((analytics.total_cache_tokens as f64 / cum_prompt as f64) * 100.0);
    }
    analytics
}

// ===== Git Status Badge =====

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusInfo {
    pub is_git: bool,
    pub branch: String,
    pub dirty_count: usize,
    pub ahead: usize,
    pub behind: usize,
}

pub fn get_project_git_status(project_path: &str) -> GitStatusInfo {
    let p = Path::new(project_path);
    if project_path.trim().is_empty() || !p.is_dir() {
        return GitStatusInfo::default();
    }
    let mut cmd = std::process::Command::new("git");
    cmd.args(["-C", project_path, "status", "--porcelain", "-b"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let Ok(out) = cmd.output() else {
        return GitStatusInfo::default();
    };
    if !out.status.success() {
        return GitStatusInfo::default();
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut info = GitStatusInfo {
        is_git: true,
        ..Default::default()
    };
    for (idx, line) in text.lines().enumerate() {
        if idx == 0 && line.starts_with("## ") {
            let rest = &line[3..];
            // Format: branch...origin/branch [ahead 1, behind 2] or "No commits yet on main"
            let branch_part = rest.split("...").next().unwrap_or(rest);
            let branch_clean = branch_part
                .strip_prefix("No commits yet on ")
                .unwrap_or(branch_part)
                .split(' ')
                .next()
                .unwrap_or("")
                .trim();
            info.branch = branch_clean.to_string();
            if let Some(bracket_start) = rest.find('[') {
                if let Some(bracket_end) = rest[bracket_start..].find(']') {
                    let inside = &rest[bracket_start + 1..bracket_start + bracket_end];
                    for part in inside.split(',') {
                        let p = part.trim();
                        if let Some(num) = p.strip_prefix("ahead ") {
                            info.ahead = num.trim().parse().unwrap_or(0);
                        } else if let Some(num) = p.strip_prefix("behind ") {
                            info.behind = num.trim().parse().unwrap_or(0);
                        }
                    }
                }
            }
        } else if !line.trim().is_empty() {
            info.dirty_count += 1;
        }
    }
    info
}

// ===== MCP Server Config Management =====

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct McpConfigResponse {
    pub config_path: String,
    pub mcp_servers: Value,
}

fn resolve_mcp_settings_path() -> PathBuf {
    let agy_home = get_agy_home();
    let gemini_root = agy_home.parent().unwrap_or(&agy_home);
    let global_cfg = gemini_root.join("config").join("mcp_config.json");
    if global_cfg.exists() {
        return global_cfg;
    }
    let cli_cfg = agy_home.join("mcp_config.json");
    if cli_cfg.exists() {
        return cli_cfg;
    }
    let ide_cfg = gemini_root.join("antigravity").join("mcp_config.json");
    if ide_cfg.exists() {
        return ide_cfg;
    }
    let legacy_settings = agy_home.join("settings.json");
    if let Ok(text) = fs::read_to_string(&legacy_settings) {
        if let Ok(root) = serde_json::from_str::<Value>(&text) {
            if root.get("mcpServers").and_then(|v| v.as_object()).is_some_and(|m| !m.is_empty()) {
                return legacy_settings;
            }
        }
    }
    global_cfg
}

pub fn read_mcp_config() -> McpConfigResponse {
    let path = resolve_mcp_settings_path();
    let mut servers = Value::Object(serde_json::Map::new());
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(root) = serde_json::from_str::<Value>(&text) {
            if let Some(m) = root.get("mcpServers").and_then(|v| v.as_object()) {
                servers = Value::Object(m.clone());
            }
        }
    }
    McpConfigResponse {
        config_path: path.to_string_lossy().into_owned(),
        mcp_servers: servers,
    }
}

pub fn write_mcp_config(mcp_servers: Value) -> Result<McpConfigResponse, String> {
    if !mcp_servers.is_object() {
        return Err("mcpServers 必须是 JSON 对象".to_string());
    }
    let path = resolve_mcp_settings_path();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let mut root = if let Ok(text) = fs::read_to_string(&path) {
        serde_json::from_str::<Value>(&text).unwrap_or_else(|_| Value::Object(serde_json::Map::new()))
    } else {
        Value::Object(serde_json::Map::new())
    };
    if let Some(obj) = root.as_object_mut() {
        obj.insert("mcpServers".to_string(), mcp_servers.clone());
    } else {
        let mut map = serde_json::Map::new();
        map.insert("mcpServers".to_string(), mcp_servers.clone());
        root = Value::Object(map);
    }
    let json = serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| format!("写入 MCP 配置失败: {e}"))?;
    Ok(McpConfigResponse {
        config_path: path.to_string_lossy().into_owned(),
        mcp_servers,
    })
}


// ===== Antigravity Config Center (Skills / Hooks / Rules / Settings) =====

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SkillFileItem {
    pub scope: String,
    pub name: String,
    pub path: String,
    pub description: String,
    pub content: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConfigFileDoc {
    pub path: String,
    pub exists: bool,
    pub content: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgyConfigHubResponse {
    pub skills_dir_global: String,
    pub skills: Vec<SkillFileItem>,
    pub hooks: ConfigFileDoc,
    pub settings: ConfigFileDoc,
    pub global_prompt: ConfigFileDoc,
    pub project_prompt: Option<ConfigFileDoc>,
}

fn extract_skill_description(content: &str) -> String {
    for line in content.lines().take(20) {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("description:") {
            return rest.trim().trim_matches('"').trim_matches('\'').to_string();
        }
    }
    for line in content.lines() {
        let trimmed = line.trim();
        if !trimmed.is_empty() && !trimmed.starts_with("---") && !trimmed.starts_with('#') {
            return trimmed.chars().take(80).collect();
        }
    }
    String::new()
}

fn scan_skills_in_dir(dir: &Path, scope: &str, out: &mut Vec<SkillFileItem>, seen: &mut HashSet<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for ent in entries.flatten() {
        let p = ent.path();
        if !p.is_dir() {
            continue;
        }
        let skill_md = p.join("SKILL.md");
        if !skill_md.exists() {
            continue;
        }
        let key = skill_md.to_string_lossy().into_owned();
        if !seen.insert(key.clone()) {
            continue;
        }
        let name = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("unknown")
            .to_string();
        let content = fs::read_to_string(&skill_md).unwrap_or_default();
        let description = extract_skill_description(&content);
        out.push(SkillFileItem {
            scope: scope.to_string(),
            name,
            path: key,
            description,
            content,
        });
    }
}

fn read_config_doc(path: PathBuf, default_content: &str) -> ConfigFileDoc {
    let exists = path.exists();
    let content = if exists {
        fs::read_to_string(&path).unwrap_or_default()
    } else {
        default_content.to_string()
    };
    ConfigFileDoc {
        path: path.to_string_lossy().into_owned(),
        exists,
        content,
    }
}

pub fn read_agy_config_hub(project_path: Option<&str>) -> AgyConfigHubResponse {
    let agy_home = get_agy_home();
    let gemini_root = agy_home.parent().unwrap_or(&agy_home).to_path_buf();

    let mut skills = Vec::new();
    let mut seen = HashSet::new();
    let global_skills_cli = agy_home.join("skills");
    let global_skills_cfg = gemini_root.join("config").join("skills");
    let global_skills_root = gemini_root.join("skills");
    scan_skills_in_dir(&global_skills_cli, "global", &mut skills, &mut seen);
    scan_skills_in_dir(&global_skills_cfg, "global", &mut skills, &mut seen);
    scan_skills_in_dir(&global_skills_root, "global", &mut skills, &mut seen);

    let mut project_prompt = None;
    if let Some(proj) = project_path {
        let trimmed = proj.trim();
        if !trimmed.is_empty() {
            let proj_dir = PathBuf::from(trimmed);
            if proj_dir.is_dir() {
                scan_skills_in_dir(&proj_dir.join(".agents").join("skills"), "project", &mut skills, &mut seen);
                let agents_md = proj_dir.join("AGENTS.md");
                let gemini_md = proj_dir.join("GEMINI.md");
                let chosen = if agents_md.exists() {
                    agents_md
                } else if gemini_md.exists() {
                    gemini_md
                } else {
                    agents_md
                };
                project_prompt = Some(read_config_doc(chosen, ""));
            }
        }
    }
    skills.sort_by(|a, b| a.scope.cmp(&b.scope).then_with(|| a.name.cmp(&b.name)));

    let hooks_path = gemini_root.join("config").join("hooks.json");
    let settings_path = agy_home.join("settings.json");
    let global_prompt_path = gemini_root.join("GEMINI.md");

    AgyConfigHubResponse {
        skills_dir_global: global_skills_cli.to_string_lossy().into_owned(),
        skills,
        hooks: read_config_doc(hooks_path, "{\n  \"hooks\": {}\n}\n"),
        settings: read_config_doc(settings_path, "{\n}\n"),
        global_prompt: read_config_doc(global_prompt_path, ""),
        project_prompt,
    }
}

pub fn write_agy_config_file(target_path: &str, content: &str, is_json: bool) -> Result<(), String> {
    let trimmed = target_path.trim();
    if trimmed.is_empty() {
        return Err("目标文件路径不能为空".to_string());
    }
    let path = PathBuf::from(trimmed);
    let agy_home = get_agy_home();
    let gemini_root = agy_home.parent().unwrap_or(&agy_home).to_path_buf();

    let fname = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
    let under_gemini = path.starts_with(&gemini_root);
    let allowed_project_file = matches!(fname, "AGENTS.md" | "GEMINI.md" | "SKILL.md" | "hooks.json");
    if !under_gemini && !allowed_project_file {
        return Err("安全限制：仅允许写入 Antigravity 配置目录或项目规则文件".to_string());
    }

    if is_json {
        serde_json::from_str::<Value>(content).map_err(|e| format!("JSON 格式有误: {e}"))?;
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
    }
    fs::write(&path, content).map_err(|e| format!("写入配置文件失败: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_get_projects() {
        let meta = SessionMetadataMap::new();
        let res = get_projects_and_sessions("", &meta, false);
        println!("PROJECTS: {}, SESSIONS: {}", res.stats.project_count, res.stats.session_count);
    }
}
