use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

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
    let Ok(content) = fs::read_to_string(history_path) else {
        return map;
    };

    for line in content.lines() {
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

fn search_transcript_file(path: &Path, query_lower: &str) -> Option<String> {
    let Ok(text) = fs::read_to_string(path) else {
        return None;
    };
    let lower = text.to_lowercase();
    let idx = lower.find(query_lower)?;
    // Safely slice on char boundaries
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
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectGroup {
    pub key: String,
    pub name: String,
    pub path: String,
    pub exists: bool,
    pub last_active_ms: i64,
    pub sessions: Vec<SessionSummary>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectsStats {
    pub project_count: usize,
    pub session_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectsResponse {
    pub projects: Vec<ProjectGroup>,
    pub stats: ProjectsStats,
}

pub fn get_projects_and_sessions(search_query: &str) -> ProjectsResponse {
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

    for sess in session_map.into_values() {
        if sess.transcript_path.is_none() && sess.workspace.is_empty() {
            continue;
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
                sessions: Vec::new(),
            }
        });

        if sess.last_active_ms > proj.last_active_ms {
            proj.last_active_ms = sess.last_active_ms;
        }

        proj.sessions.push(SessionSummary {
            id: sess.id,
            title: sess.title,
            first_prompt: sess.first_prompt,
            step_count: sess.step_count,
            last_active_ms: sess.last_active_ms,
            has_transcript: sess.transcript_path.is_some(),
            match_snippet,
        });
    }

    let mut projects: Vec<ProjectGroup> = project_map.into_values().collect();
    for p in &mut projects {
        p.sessions.sort_by(|a, b| b.last_active_ms.cmp(&a.last_active_ms));
    }
    projects.sort_by(|a, b| b.last_active_ms.cmp(&a.last_active_ms));

    let session_count = projects.iter().map(|p| p.sessions.len()).sum();
    ProjectsResponse {
        stats: ProjectsStats {
            project_count: projects.len(),
            session_count,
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptResponse {
    pub messages: Vec<TranscriptMessage>,
    pub missing_transcript: bool,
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
        });
    };

    let raw = fs::read_to_string(&transcript_path).map_err(|e| e.to_string())?;
    let mut messages: Vec<TranscriptMessage> = Vec::new();
    let mut pending_outputs: Vec<ToolOutputItem> = Vec::new();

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

    for line in raw.lines() {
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
        let created_at = step.get("created_at").and_then(|x| x.as_str()).unwrap_or("").to_string();

        if step_type == "USER_INPUT" || source == "USER_EXPLICIT" {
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

    Ok(TranscriptResponse {
        messages,
        missing_transcript: false,
    })
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub close_action: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            close_action: "tray".to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_get_projects() {
        let res = get_projects_and_sessions("");
        println!("PROJECTS: {}, SESSIONS: {}", res.stats.project_count, res.stats.session_count);
        assert!(res.stats.project_count > 0);
    }
}
