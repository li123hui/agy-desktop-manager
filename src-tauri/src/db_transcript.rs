use crate::agy_data::{
    get_agy_home, is_valid_conversation_id, TranscriptMessage, TranscriptResponse,
};
use rusqlite::{Connection, OpenFlags};
use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

struct DbStepText {
    step_type: i64,
    content: String,
    thinking: String,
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

fn pb_read_varint(data: &[u8], pos: &mut usize) -> Option<u64> {
    let mut result: u64 = 0;
    let mut shift: u32 = 0;
    while *pos < data.len() {
        let byte = data[*pos];
        *pos += 1;
        if shift >= 64 {
            return None;
        }
        result |= ((byte & 0x7f) as u64) << shift;
        if (byte & 0x80) == 0 {
            return Some(result);
        }
        shift += 7;
    }
    None
}

fn pb_iter_bytes_fields<'a>(data: &'a [u8]) -> Vec<(u32, &'a [u8])> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos < data.len() {
        let Some(tag) = pb_read_varint(data, &mut pos) else {
            break;
        };
        let field_num = (tag >> 3) as u32;
        let wire_type = (tag & 0x07) as u8;
        match wire_type {
            0 => {
                if pb_read_varint(data, &mut pos).is_none() {
                    break;
                }
            }
            1 => {
                if pos + 8 > data.len() {
                    break;
                }
                pos += 8;
            }
            2 => {
                let Some(len_u64) = pb_read_varint(data, &mut pos) else {
                    break;
                };
                let len = len_u64 as usize;
                if pos.saturating_add(len) > data.len() {
                    break;
                }
                let slice = &data[pos..pos + len];
                pos += len;
                out.push((field_num, slice));
            }
            5 => {
                if pos + 4 > data.len() {
                    break;
                }
                pos += 4;
            }
            _ => break,
        }
    }
    out
}

fn decode_db_step_text(step_type: i64, payload: &[u8]) -> Option<DbStepText> {
    let top_fields = pb_iter_bytes_fields(payload);
    if step_type == 14 {
        // USER_INPUT: top-level field 19 -> field 2 (user_response) or repeated field 3 -> field 1
        let sub = top_fields.iter().find(|(f, _)| *f == 19).map(|(_, b)| *b)?;
        let inner = pb_iter_bytes_fields(sub);
        let mut text = inner
            .iter()
            .find(|(f, _)| *f == 2)
            .and_then(|(_, b)| std::str::from_utf8(b).ok())
            .unwrap_or("")
            .trim()
            .to_string();
        if text.is_empty() {
            let mut parts: Vec<String> = Vec::new();
            for (f, b) in &inner {
                if *f == 3 {
                    for (sf, sb) in pb_iter_bytes_fields(b) {
                        if sf == 1 {
                            if let Ok(s) = std::str::from_utf8(sb) {
                                let t = s.trim();
                                if !t.is_empty() {
                                    parts.push(t.to_string());
                                }
                            }
                        }
                    }
                }
            }
            text = parts.join("\n");
        }
        if text.is_empty() {
            return None;
        }
        return Some(DbStepText {
            step_type,
            content: text,
            thinking: String::new(),
        });
    }
    if step_type == 15 {
        // PLANNER_RESPONSE: top-level field 20 -> field 8 (modified_response) / field 1 (response), field 3 (thinking)
        let sub = top_fields.iter().find(|(f, _)| *f == 20).map(|(_, b)| *b)?;
        let inner = pb_iter_bytes_fields(sub);
        let f1 = inner
            .iter()
            .find(|(f, _)| *f == 1)
            .and_then(|(_, b)| std::str::from_utf8(b).ok())
            .unwrap_or("")
            .trim();
        let f8 = inner
            .iter()
            .find(|(f, _)| *f == 8)
            .and_then(|(_, b)| std::str::from_utf8(b).ok())
            .unwrap_or("")
            .trim();
        let content = if !f8.is_empty() { f8 } else { f1 }.to_string();
        let thinking = inner
            .iter()
            .find(|(f, _)| *f == 3)
            .and_then(|(_, b)| std::str::from_utf8(b).ok())
            .unwrap_or("")
            .trim()
            .to_string();
        if content.is_empty() && thinking.is_empty() {
            return None;
        }
        return Some(DbStepText {
            step_type,
            content,
            thinking,
        });
    }
    None
}

fn read_full_texts_from_db(agy_home: &Path, conversation_id: &str) -> HashMap<i64, DbStepText> {
    let mut map = HashMap::new();
    let db_path = agy_home.join("conversations").join(format!("{conversation_id}.db"));
    if !db_path.exists() {
        return map;
    }
    let Ok(conn) = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY) else {
        return map;
    };
    let _ = conn.busy_timeout(Duration::from_millis(1200));
    let Ok(mut stmt) = conn.prepare(
        "SELECT idx, step_type, step_payload FROM steps WHERE step_type IN (14, 15) ORDER BY idx ASC",
    ) else {
        return map;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, Option<Vec<u8>>>(2)?,
        ))
    }) else {
        return map;
    };
    for row in rows.flatten() {
        let (idx, step_type, payload_opt) = row;
        if let Some(payload) = payload_opt {
            if let Some(decoded) = decode_db_step_text(step_type, &payload) {
                map.insert(idx, decoded);
            }
        }
    }
    map
}

fn prefer_untruncated(transcript_text: &str, db_text: Option<&str>) -> String {
    let Some(db) = db_text else {
        return transcript_text.to_string();
    };
    if db.is_empty() {
        return transcript_text.to_string();
    }
    if transcript_text.is_empty()
        || transcript_text.contains("<truncated ")
        || db.len() > transcript_text.len()
    {
        db.to_string()
    } else {
        transcript_text.to_string()
    }
}

pub fn enrich_transcript_from_db(
    conversation_id: &str,
    mut res: TranscriptResponse,
) -> TranscriptResponse {
    if !is_valid_conversation_id(conversation_id) {
        return res;
    }
    let agy_home = get_agy_home();
    let db_texts = read_full_texts_from_db(&agy_home, conversation_id);
    if db_texts.is_empty() {
        return res;
    }

    if res.missing_transcript && res.messages.is_empty() {
        let mut entries: Vec<(i64, &DbStepText)> = db_texts.iter().map(|(k, v)| (*k, v)).collect();
        entries.sort_by_key(|(idx, _)| *idx);
        for (idx, item) in entries {
            if idx + 1 > res.telemetry.steps {
                res.telemetry.steps = idx + 1;
            }
            if item.step_type == 14 {
                res.telemetry.turns += 1;
                let content = clean_user_content(&item.content);
                if !content.is_empty() {
                    res.messages.push(TranscriptMessage {
                        role: "user".to_string(),
                        step_index: idx,
                        created_at: String::new(),
                        model: String::new(),
                        content,
                        thinking: String::new(),
                        tool_calls: Vec::new(),
                        tool_outputs: Vec::new(),
                    });
                }
            } else if item.step_type == 15 {
                res.messages.push(TranscriptMessage {
                    role: "assistant".to_string(),
                    step_index: idx,
                    created_at: String::new(),
                    model: String::new(),
                    content: item.content.clone(),
                    thinking: item.thinking.clone(),
                    tool_calls: Vec::new(),
                    tool_outputs: Vec::new(),
                });
            }
        }
        res.total_messages = res.messages.len();
        res.missing_transcript = false;
        return res;
    }

    for msg in &mut res.messages {
        if msg.role == "user" {
            if let Some(db) = db_texts.get(&msg.step_index).filter(|d| d.step_type == 14) {
                let cleaned = clean_user_content(&db.content);
                msg.content = prefer_untruncated(&msg.content, Some(&cleaned));
            }
        } else if msg.role == "assistant" {
            if let Some(db) = db_texts.get(&msg.step_index).filter(|d| d.step_type == 15) {
                msg.content = prefer_untruncated(&msg.content, Some(&db.content));
                msg.thinking = prefer_untruncated(&msg.thinking, Some(&db.thinking));
            }
        }
    }

    res
}
