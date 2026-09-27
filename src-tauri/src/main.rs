#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/*
 * Noteworthy macOS shell (Tauri 2).
 *
 * Local-first SQLite schema — the single source of truth on this Mac.
 * The frontend mirrors it (see src/lib/store.ts `BOOTSTRAP_SQL` + mirrorToSqlite).
 * Full-text search uses FTS5 so ⌘K stays instant with thousands of notes.
 *
 * Global quick-open (Notion-style ⌘H): a system-wide hotkey registered via
 * tauri-plugin-global-shortcut. It works even when another app is focused or
 * Noto has no visible window (closing hides instead of quitting). The
 * accelerator is user-configurable in Settings → Keyboard and applied live
 * through the `set_global_shortcut` command.
 *
 * Phase 6 (multi-Mac sync) builds on this exact schema by adding:
 *   notes.rev (lamport clock), notes.updated_by (device id),
 *   notes.deleted (tombstone), and an outbox table for the offline op-log.
 * See README "Sync roadmap". No schema rewrite needed — additive columns.
 */

use std::sync::Mutex;
use tauri::{Emitter, Manager, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// Link unfurling (Notion-style mentions): fetch a page's title without any
/// tracking or third-party service — plain GET with a browser UA, first
/// ~100k chars only, 8s timeout. Offline or unreachable → clean error and
/// the UI falls back to the domain name.
#[derive(serde::Serialize)]
struct Unfurled {
    title: String,
    site: String,
    /// Absolute favicon URL when the page declares one (best candidate first).
    icon: Option<String>,
}

fn decode_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&nbsp;", " ")
}

fn collapse_ws(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// value of attr `name="..."` (or '...') inside a tag slice.
fn attr_value(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_lowercase();
    let pat = format!("{name}=");
    let i = lower.find(&pat)?;
    let rest = tag.get(i + pat.len()..)?.trim_start();
    let q = rest.chars().next()?;
    if q == '"' || q == '\'' {
        rest.get(1..)?.split(q).next().map(|v| v.to_string())
    } else {
        None
    }
}

/// content="..." of the first <meta> tag carrying key="val" (e.g. property="og:title").
fn meta_content(head_lower: &str, head: &str, key: &str, val: &str) -> Option<String> {
    let mut search = 0;
    while let Some(rel) = head_lower.get(search..)?.find("<meta") {
        let start = search + rel;
        let end = head_lower.get(start..)?.find('>')? + start;
        let tag_lower = head_lower.get(start..end)?;
        let tag = head.get(start..end)?;
        if tag_lower.contains(key) && tag_lower.contains(val) {
            if let Some(v) = attr_value(tag, "content") {
                return Some(v);
            }
        }
        search = end + 1;
    }
    None
}

fn title_tag(head_lower: &str, head: &str) -> Option<String> {
    let i = head_lower.find("<title")?;
    let start = head_lower.get(i..)?.find('>')? + i + 1;
    let end = head_lower.get(start..)?.find("</title>")? + start;
    head.get(start..end).map(|s| s.to_string())
}

/// Best favicon candidate: apple-touch-icon (usually large PNG), else any
/// rel=icon. Returns an absolute URL; data: URLs pass through untouched.
fn favicon(head_lower: &str, head: &str, page: &reqwest::Url) -> Option<String> {
    let mut fallback: Option<String> = None;
    let mut search = 0;
    while let Some(rel) = head_lower.get(search..)?.find("<link") {
        let start = search + rel;
        let end = head_lower.get(start..)?.find('>')? + start;
        let tag_lower = head_lower.get(start..end)?;
        let tag = head.get(start..end)?;
        if tag_lower.contains("rel=") && tag_lower.contains("icon") {
            if let Some(href) = attr_value(tag, "href") {
                let href = href.trim().to_string();
                if href.is_empty() {
                    // keep scanning
                } else if href.starts_with("data:image/") {
                    if fallback.is_none() {
                        fallback = Some(href);
                    }
                } else if let Ok(abs) = page.join(&href) {
                    let is_touch = tag_lower.contains("apple-touch-icon");
                    if is_touch {
                        return Some(abs.to_string());
                    }
                    if fallback.is_none() {
                        fallback = Some(abs.to_string());
                    }
                }
            }
        }
        search = end + 1;
    }
    fallback
}

#[tauri::command]
async fn unfurl_url(url: String) -> Result<Unfurled, String> {
    let parsed = reqwest::Url::parse(url.trim()).map_err(|e| e.to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("only http(s) URLs can be unfurled".into());
    }
    let site = parsed.host_str().unwrap_or("").to_string();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;
    let html = client
        .get(parsed.clone())
        .send()
        .await
        .map_err(|e| e.to_string())?
        .text()
        .await
        .map_err(|e| e.to_string())?;
    // Bound the parse window; chars() keeps UTF-8 boundaries intact.
    let head: String = html.chars().take(100_000).collect();
    let head_lower = head.to_lowercase();
    let raw = meta_content(&head_lower, &head, "property", "og:title")
        .or_else(|| meta_content(&head_lower, &head, "name", "twitter:title"))
        .or_else(|| title_tag(&head_lower, &head));
    let title = raw
        .map(|t| collapse_ws(&decode_entities(&t)))
        .filter(|t| !t.is_empty());
    Ok(Unfurled {
        title: title.unwrap_or_else(|| site.clone()),
        site,
        icon: favicon(&head_lower, &head, &parsed),
    })
}

struct CurrentShortcut(Mutex<Option<Shortcut>>);

/// (Re)register the system-wide quick-open hotkey. Empty string = disabled.
#[tauri::command]
fn set_global_shortcut(app: tauri::AppHandle, accelerator: String) -> Result<(), String> {
    let state = app.state::<CurrentShortcut>();
    let mut current = state.0.lock().map_err(|e| e.to_string())?;
    let shortcuts = app.global_shortcut();
    if let Some(prev) = current.take() {
        let _ = shortcuts.unregister(prev);
    }
    let trimmed = accelerator.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    let shortcut: Shortcut = trimmed
        .parse()
        .map_err(|e| format!("invalid shortcut “{trimmed}”: {e}"))?;
    shortcuts.register(shortcut.clone()).map_err(|e| e.to_string())?;
    *current = Some(shortcut);
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(CurrentShortcut(Mutex::new(None)))
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(
                    "sqlite:noto.db",
                    vec![tauri_plugin_sql::Migration {
                        version: 1,
                        description: "noto initial schema",
                        sql: include_str!("../migrations/001_init.sql"),
                        kind: tauri_plugin_sql::MigrationKind::Up,
                    }],
                )
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                        }
                        let _ = app.emit("noto:quick-open", ());
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|window, event| {
            // Stay alive with zero windows: hide instead of closing so the
            // global shortcut can always bring Noto back.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![set_global_shortcut, unfurl_url])
        .run(tauri::generate_context!())
        .expect("error while running Noteworthy");
}
