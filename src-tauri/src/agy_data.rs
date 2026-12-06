use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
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
    p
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

                        session_map.insert(
                            id.clone(),
                            RawSession {
                                id,
                                title,
                                first_prompt,
                                workspace,
                                step_count,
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
        session_map.insert(
            id.clone(),
            RawSession {
                id: id.clone(),
                title: first_prompt.clone(),
                first_prompt,
                workspace: hist.workspace.clone(),
                step_count: 0,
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptResponse {
    pub messages: Vec<TranscriptMessage>,
    pub missing_transcript: bool,
    pub telemetry: SessionTelemetry,
    pub total_messages: usize,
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
        });
    };

    let file = File::open(&transcript_path).map_err(|e| e.to_string())?;
    let mut messages: Vec<TranscriptMessage> = Vec::new();
    let mut pending_outputs: Vec<ToolOutputItem> = Vec::new();
    let mut telemetry = SessionTelemetry::default();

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

    let total_messages = messages.len();
    Ok(TranscriptResponse {
        messages,
        missing_transcript: false,
        telemetry,
        total_messages,
    })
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
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            close_action: default_close_action(),
            terminal_mode: default_terminal_mode(),
            shell: default_shell(),
            auto_refresh: default_auto_refresh(),
        }
    }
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
