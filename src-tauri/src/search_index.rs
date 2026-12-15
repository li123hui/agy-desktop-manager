use crate::agy_data::{get_agy_home, is_valid_conversation_id, ProjectGroup, ProjectsResponse, SessionSummary};
use serde_json::Value;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;

const MAX_CACHE_ENTRIES: usize = 200;
const MAX_PRIMARY_BYTES: usize = 512 * 1024;
const MAX_SECONDARY_BYTES: usize = 64 * 1024;
const MAX_TERMS: usize = 8;

struct CleanTranscriptEntry {
    size: u64,
    mtime_nanos: u128,
    primary_text: String,
    primary_lower: String,
    secondary_text: String,
    secondary_lower: String,
}

fn clean_search_cache() -> &'static Mutex<HashMap<PathBuf, CleanTranscriptEntry>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, CleanTranscriptEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn transcript_path_for(agy_home: &Path, id: &str) -> Option<PathBuf> {
    if !is_valid_conversation_id(id) {
        return None;
    }
    let p = agy_home
        .join("brain")
        .join(id)
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl");
    if p.exists() {
        Some(p)
    } else {
        None
    }
}

fn file_sig(path: &Path) -> Option<(u64, u128)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some((meta.len(), mtime))
}

fn strip_user_wrapper(raw: &str) -> &str {
    let trimmed = raw.trim();
    if let Some(start) = trimmed.find("<USER_REQUEST>") {
        let rest = &trimmed[start + "<USER_REQUEST>".len()..];
        if let Some(end) = rest.find("</USER_REQUEST>") {
            return rest[..end].trim();
        }
        return rest.trim();
    }
    trimmed
}

fn push_capped(buf: &mut String, text: &str, max_bytes: usize) {
    let t = text.trim();
    if t.is_empty() || buf.len() >= max_bytes {
        return;
    }
    if !buf.is_empty() {
        buf.push('\n');
    }
    let remain = max_bytes.saturating_sub(buf.len());
    if t.len() <= remain {
        buf.push_str(t);
    } else {
        let mut end = remain;
        while end > 0 && !t.is_char_boundary(end) {
            end -= 1;
        }
        buf.push_str(&t[..end]);
    }
}

fn extract_clean_texts(path: &Path) -> Option<(String, String)> {
    let file = File::open(path).ok()?;
    let mut primary = String::new();
    let mut secondary = String::new();

    for line in BufReader::new(file).lines().flatten() {
        if primary.len() >= MAX_PRIMARY_BYTES && secondary.len() >= MAX_SECONDARY_BYTES {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(step) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let step_type = step.get("type").and_then(|x| x.as_str()).unwrap_or("");
        let source = step.get("source").and_then(|x| x.as_str()).unwrap_or("");

        if step_type == "USER_INPUT" || source == "USER_EXPLICIT" {
            if let Some(c) = step.get("content").and_then(|x| x.as_str()) {
                push_capped(&mut primary, strip_user_wrapper(c), MAX_PRIMARY_BYTES);
            }
        } else if step_type == "PLANNER_RESPONSE" {
            if let Some(c) = step.get("content").and_then(|x| x.as_str()) {
                push_capped(&mut primary, c, MAX_PRIMARY_BYTES);
            }
            if let Some(th) = step.get("thinking").and_then(|x| x.as_str()) {
                push_capped(&mut secondary, th, MAX_SECONDARY_BYTES);
            }
            if let Some(calls) = step.get("tool_calls").and_then(|x| x.as_array()) {
                for tc in calls {
                    if let Some(name) = tc.get("name").and_then(|x| x.as_str()) {
                        push_capped(&mut secondary, name, MAX_SECONDARY_BYTES);
                    }
                }
            }
        } else if step_type == "ERROR_MESSAGE" {
            if let Some(c) = step.get("content").and_then(|x| x.as_str()) {
                push_capped(&mut primary, c, MAX_PRIMARY_BYTES);
            }
        }
    }

    Some((primary, secondary))
}

fn ensure_cached_entry(path: &Path) -> bool {
    let Some((size, mtime_nanos)) = file_sig(path) else {
        return false;
    };

    if let Ok(guard) = clean_search_cache().lock() {
        if let Some(entry) = guard.get(path) {
            if entry.size == size && entry.mtime_nanos == mtime_nanos {
                return true;
            }
        }
    }

    let Some((primary_text, secondary_text)) = extract_clean_texts(path) else {
        return false;
    };
    let primary_lower = primary_text.to_lowercase();
    let secondary_lower = secondary_text.to_lowercase();

    if let Ok(mut guard) = clean_search_cache().lock() {
        if guard.len() >= MAX_CACHE_ENTRIES {
            guard.clear();
        }
        guard.insert(
            path.to_path_buf(),
            CleanTranscriptEntry {
                size,
                mtime_nanos,
                primary_text,
                primary_lower,
                secondary_text,
                secondary_lower,
            },
        );
    }
    true
}

/// Unicode-safe snippet extraction around a byte offset in `lower`.
/// Slices `lower` safely when byte lengths differ between `orig` and `lower` (rare Unicode case-folding),
/// otherwise slices `orig` to preserve original casing.
fn safe_snippet(orig: &str, lower: &str, query_lower: &str) -> Option<String> {
    let idx = lower.find(query_lower)?;
    let source = if orig.len() == lower.len()
        && orig.is_char_boundary(idx)
        && orig.is_char_boundary((idx + query_lower.len()).min(orig.len()))
    {
        orig
    } else {
        lower
    };

    let target_start = idx.saturating_sub(36);
    let mut start = target_start.min(source.len());
    while start > 0 && !source.is_char_boundary(start) {
        start -= 1;
    }

    let target_end = (idx + query_lower.len() + 72).min(source.len());
    let mut end = target_end;
    while end < source.len() && !source.is_char_boundary(end) {
        end += 1;
    }

    let cleaned = source[start..end]
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if cleaned.is_empty() {
        None
    } else {
        let mut out = String::new();
        if start > 0 {
            out.push_str("…");
        }
        out.push_str(&cleaned);
        if end < source.len() {
            out.push_str("…");
        }
        Some(out)
    }
}

fn search_cached_transcript(
    path: &Path,
    needed_terms: &[&str],
    all_terms: &[String],
) -> Option<(u32, String)> {
    if !ensure_cached_entry(path) {
        return None;
    }
    let guard = clean_search_cache().lock().ok()?;
    let entry = guard.get(path)?;

    let mut bonus_score: u32 = 0;
    let mut best_snippet: Option<String> = None;

    for &term in needed_terms {
        if entry.primary_lower.contains(term) {
            bonus_score += 30;
            if best_snippet.is_none() {
                best_snippet = safe_snippet(&entry.primary_text, &entry.primary_lower, term);
            }
        } else if entry.secondary_lower.contains(term) {
            bonus_score += 10;
            if best_snippet.is_none() {
                best_snippet = safe_snippet(&entry.secondary_text, &entry.secondary_lower, term);
            }
        } else {
            return None;
        }
    }

    // Even if all terms matched metadata, try extracting a clean snippet for context if needed
    if best_snippet.is_none() {
        for term in all_terms {
            if let Some(s) = safe_snippet(&entry.primary_text, &entry.primary_lower, term) {
                best_snippet = Some(s);
                break;
            }
        }
    }

    Some((bonus_score, best_snippet.unwrap_or_default()))
}

fn tokenize_query(query: &str) -> Vec<String> {
    let mut terms: Vec<String> = Vec::new();
    for part in query.split_whitespace() {
        let t = part.trim().to_lowercase();
        if !t.is_empty() && !terms.contains(&t) {
            terms.push(t);
            if terms.len() >= MAX_TERMS {
                break;
            }
        }
    }
    terms
}

pub fn filter_and_rank_projects(mut resp: ProjectsResponse, search_query: &str) -> ProjectsResponse {
    let terms = tokenize_query(search_query);
    if terms.is_empty() {
        return resp;
    }

    let agy_home = get_agy_home();
    let mut scored_projects: Vec<(u32, ProjectGroup)> = Vec::new();
    let mut total_sessions: usize = 0;

    for proj in resp.projects {
        let proj_name_lower = proj.name.to_lowercase();
        let proj_path_lower = proj.path.to_lowercase();
        let mut scored_sessions: Vec<(u32, SessionSummary)> = Vec::new();
        let mut max_proj_score: u32 = 0;

        for mut sess in proj.sessions {
            let alias_lower = sess.alias.to_lowercase();
            let title_lower = sess.title.to_lowercase();
            let prompt_lower = sess.first_prompt.to_lowercase();
            let id_lower = sess.id.to_lowercase();

            let mut score: u32 = 0;
            let mut missing_terms: Vec<&str> = Vec::new();

            for term in &terms {
                let mut term_score: u32 = 0;
                if !alias_lower.is_empty() && alias_lower.contains(term.as_str()) {
                    term_score = term_score.max(120);
                }
                if proj_name_lower.contains(term.as_str()) {
                    term_score = term_score.max(100);
                }
                if title_lower.contains(term.as_str()) {
                    term_score = term_score.max(80);
                }
                if prompt_lower.contains(term.as_str()) {
                    term_score = term_score.max(70);
                }
                if id_lower.contains(term.as_str()) {
                    term_score = term_score.max(50);
                }
                if proj_path_lower.contains(term.as_str()) {
                    term_score = term_score.max(40);
                }

                if term_score > 0 {
                    score += term_score;
                } else {
                    missing_terms.push(term.as_str());
                }
            }

            if !missing_terms.is_empty() {
                if let Some(tp) = transcript_path_for(&agy_home, &sess.id) {
                    if let Some((tx_score, snippet)) =
                        search_cached_transcript(&tp, &missing_terms, &terms)
                    {
                        score += tx_score;
                        sess.match_snippet = snippet;
                    } else {
                        continue;
                    }
                } else {
                    continue;
                }
            } else {
                // All terms matched metadata; clear any raw snippet
                sess.match_snippet.clear();
            }

            if score > max_proj_score {
                max_proj_score = score;
            }
            scored_sessions.push((score, sess));
        }

        if scored_sessions.is_empty() {
            continue;
        }

        scored_sessions.sort_by(|(sa, a), (sb, b)| {
            b.pinned
                .cmp(&a.pinned)
                .then_with(|| sb.cmp(sa))
                .then_with(|| b.last_active_ms.cmp(&a.last_active_ms))
        });

        let sessions: Vec<SessionSummary> = scored_sessions.into_iter().map(|(_, s)| s).collect();
        total_sessions += sessions.len();

        let has_pinned = sessions.iter().any(|s| s.pinned);
        let last_active_ms = sessions
            .iter()
            .map(|s| s.last_active_ms)
            .max()
            .unwrap_or(proj.last_active_ms);

        scored_projects.push((
            max_proj_score,
            ProjectGroup {
                key: proj.key,
                name: proj.name,
                path: proj.path,
                exists: proj.exists,
                last_active_ms,
                has_pinned,
                sessions,
            },
        ));
    }

    scored_projects.sort_by(|(sa, a), (sb, b)| {
        sb.cmp(sa)
            .then_with(|| b.has_pinned.cmp(&a.has_pinned))
            .then_with(|| b.last_active_ms.cmp(&a.last_active_ms))
    });

    resp.projects = scored_projects.into_iter().map(|(_, p)| p).collect();
    resp.stats.project_count = resp.projects.len();
    resp.stats.session_count = total_sessions;
    resp
}
