#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop;
mod google_auth;

/*
 * Noteworthy macOS shell (Tauri 2).
 *
 * SQLite schema for the local Google Drive cache.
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

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::{Emitter, LogicalPosition, LogicalSize, Manager, WindowEvent};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn window_state_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    google_auth::resolve_data_dir(app)
        .ok()
        .map(|d| d.join("window-state.json"))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn save_window_state(window: &tauri::Window) {
    if window.label() != "main" {
        return;
    }
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let (Ok(size), Ok(pos)) = (window.inner_size(), window.outer_position()) else {
        return;
    };
    let size = size.to_logical::<u32>(scale);
    let pos = pos.to_logical::<i32>(scale);
    if size.width < 820 || size.height < 600 {
        return;
    }
    if let Some(path) = window_state_path(window.app_handle()) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let json = serde_json::json!({
            "x": pos.x,
            "y": pos.y,
            "width": size.width,
            "height": size.height
        });
        let _ = std::fs::write(path, json.to_string());
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn restore_window_state(window: &tauri::WebviewWindow) {
    let Some(path) = window_state_path(window.app_handle()) else {
        return;
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return;
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return;
    };
    let (Some(x), Some(y), Some(w), Some(h)) = (
        val.get("x").and_then(|v| v.as_i64()),
        val.get("y").and_then(|v| v.as_i64()),
        val.get("width").and_then(|v| v.as_u64()),
        val.get("height").and_then(|v| v.as_u64()),
    ) else {
        return;
    };
    let width = (w as u32).max(820);
    let height = (h as u32).max(600);
    let _ = window.set_size(LogicalSize::new(width, height));
    let _ = window.set_position(LogicalPosition::new(x as i32, y as i32));
}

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
    /// Short page summary (og:description / twitter:description / meta description).
    description: Option<String>,
    /// Absolute preview image URL (og:image / twitter:image) for bookmark cards.
    image: Option<String>,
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

/// Minimal percent-encoding for query values (oEmbed passthrough).
fn pct_encode(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            o.push(b as char);
        } else {
            o.push_str(&format!("%{b:02X}"));
        }
    }
    o
}

/// YouTube serves consent/bot pages to scrapers, so page-HTML discovery
/// fails there — but its oEmbed endpoint answers directly for any watch URL.
fn is_youtube(host: &str) -> bool {
    matches!(
        host.to_lowercase().as_str(),
        "youtube.com"
            | "www.youtube.com"
            | "m.youtube.com"
            | "music.youtube.com"
            | "youtu.be"
            | "youtube-nocookie.com"
            | "www.youtube-nocookie.com"
    )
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

/// First <h1> text — rescues pages whose <title> is generic but body has one.
fn first_h1(head_lower: &str, head: &str) -> Option<String> {
    let i = head_lower.find("<h1")?;
    let start = head_lower.get(i..)?.find('>')? + i + 1;
    let end = head_lower.get(start..)?.find("</h1>")? + start;
    let raw = head.get(start..end)?;
    // Strip any nested tags, keep text.
    let mut out = String::new();
    let mut inside = false;
    for c in raw.chars() {
        if c == '<' {
            inside = true;
        } else if c == '>' {
            inside = false;
        } else if !inside {
            out.push(c);
        }
    }
    Some(out)
}

/// oEmbed discovery: <link rel="alternate" type="application/json+oembed" href="...">.
/// This is how YouTube/Vimeo/etc. expose exact video titles to bots.
fn oembed_href(head_lower: &str, head: &str) -> Option<String> {
    let mut search = 0;
    while let Some(rel) = head_lower.get(search..)?.find("<link") {
        let start = search + rel;
        let end = head_lower.get(start..)?.find('>')? + start;
        let tag_lower = head_lower.get(start..end)?;
        let tag = head.get(start..end)?;
        if tag_lower.contains("alternate") && tag_lower.contains("oembed") {
            if let Some(href) = attr_value(tag, "href") {
                if !href.trim().is_empty() {
                    return Some(href.trim().to_string());
                }
            }
        }
        search = end + 1;
    }
    None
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

/// Resolve an og:image value against the page URL; only http(s) images are kept
/// so cards never try to load arbitrary schemes.
fn absolute_image(page: &reqwest::Url, raw: &str) -> Option<String> {
    let value = decode_entities(raw.trim());
    if value.is_empty() {
        return None;
    }
    let abs = page.join(&value).ok()?;
    if abs.scheme() == "http" || abs.scheme() == "https" {
        Some(abs.to_string())
    } else {
        None
    }
}

#[tauri::command]
async fn unfurl_url(url: String) -> Result<Unfurled, String> {
    let parsed = reqwest::Url::parse(url.trim()).map_err(|e| e.to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("only http(s) URLs can be unfurled".into());
    }
    let site_raw = parsed.host_str().unwrap_or("").to_string();
    let site = site_raw
        .strip_prefix("www.")
        .unwrap_or(&site_raw)
        .to_string();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")
        .build()
        .map_err(|e| e.to_string())?;
    // YouTube serves consent/bot pages to scrapers, so skip its HTML entirely
    // and ask oEmbed directly — exact video titles, first try.
    if is_youtube(parsed.host_str().unwrap_or("")) {
        let endpoint = format!(
            "https://www.youtube.com/oembed?url={}&format=json",
            pct_encode(parsed.as_str())
        );
        if let Ok(resp) = client.get(&endpoint).send().await {
            if let Ok(text) = resp.text().await {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
                    if let Some(t) = json
                        .get("title")
                        .and_then(|v| v.as_str())
                        .and_then(|t| {
                            let c = collapse_ws(&decode_entities(t));
                            if c.is_empty() {
                                None
                            } else {
                                Some(c)
                            }
                        })
                    {
                        let image = json
                            .get("thumbnail_url")
                            .and_then(|v| v.as_str())
                            .map(|v| v.to_string());
                        return Ok(Unfurled {
                            title: t,
                            site,
                            icon: Some("https://www.youtube.com/favicon.ico".to_string()),
                            description: json
                                .get("author_name")
                                .and_then(|v| v.as_str())
                                .map(|a| a.to_string()),
                            image,
                        });
                    }
                }
            }
        }
        // fall through to the generic page fetch below (favicon etc.)
    }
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
    let clean = |s: String| {
        let t = collapse_ws(&decode_entities(&s));
        if t.is_empty() {
            None
        } else {
            Some(t)
        }
    };
    // oEmbed first for exact media titles (YouTube etc.), then meta tags,
    // then <title>, then first <h1> — generic brand-only titles lose.
    let mut oembed_title: Option<String> = None;
    if let Some(href) = oembed_href(&head_lower, &head) {
        if let Ok(oembed_url) = parsed.join(&href) {
            if let Ok(resp) = client.get(oembed_url).send().await {
                if let Ok(text) = resp.text().await {
                    if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
                        oembed_title = json
                            .get("title")
                            .and_then(|v| v.as_str())
                            .and_then(|t| clean(t.to_string()));
                    }
                }
            }
        }
    }
    let raw = oembed_title
        .or_else(|| meta_content(&head_lower, &head, "property", "og:title").and_then(|t| clean(t)))
        .or_else(|| meta_content(&head_lower, &head, "name", "twitter:title").and_then(|t| clean(t)))
        .or_else(|| title_tag(&head_lower, &head).and_then(|t| clean(t)))
        .or_else(|| first_h1(&head_lower, &head).and_then(|t| clean(t)));
    // Drop brand-only titles ("YouTube", "Amazon.in") — domain fallback reads better.
    let title = raw.filter(|t| {
        let low = t.to_lowercase();
        !(low == site.to_lowercase()
            || low == format!("www.{}", site.to_lowercase())
            || low.len() < 3)
    });
    let description = meta_content(&head_lower, &head, "property", "og:description")
        .or_else(|| meta_content(&head_lower, &head, "name", "twitter:description"))
        .or_else(|| meta_content(&head_lower, &head, "name", "description"))
        .and_then(|d| clean(d))
        .map(|d| d.chars().take(320).collect::<String>());
    let image = meta_content(&head_lower, &head, "property", "og:image")
        .or_else(|| meta_content(&head_lower, &head, "name", "twitter:image"))
        .and_then(|i| absolute_image(&parsed, &i));
    Ok(Unfurled {
        title: title.unwrap_or_else(|| site.clone()),
        site,
        icon: favicon(&head_lower, &head, &parsed)
            .or_else(|| parsed.join("/favicon.ico").ok().map(|u| u.to_string())),
        description,
        image,
    })
}

#[cfg(target_os = "macos")]
extern "C" {
    fn noto_disable_macos_autocorrect();
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn run() {
    #[cfg(target_os = "macos")]
    unsafe {
        noto_disable_macos_autocorrect();
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(desktop::shortcut_plugin())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .menu(|app| {
            let about = MenuItem::with_id(app, "about", "About Noteworthy", true, None::<&str>)?;
            let check_updates = MenuItem::with_id(app, "check_updates", "Check for Updates...", true, None::<&str>)?;
            let app_menu = Submenu::with_items(
                app,
                app.package_info().name.clone(),
                true,
                &[
                    &about,
                    &check_updates,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::show_all(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::quit(app, None)?,
                ],
            )?;
            let edit_menu = Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                ],
            )?;
            let window_menu = Submenu::with_items(
                app,
                "Window",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, None)?,
                    &PredefinedMenuItem::close_window(app, None)?,
                ],
            )?;
            Menu::with_items(app, &[&app_menu, &edit_menu, &window_menu])
        })
        .on_menu_event(|app, event| {
            if event.id() == "about" {
                let _ = desktop::show_main(app);
                let _ = app.emit("noto:open-about", ());
            }
            if event.id() == "check_updates" {
                let _ = desktop::show_main(app);
                let _ = app.emit("noto:check-updates", ());
            }
        })
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                restore_window_state(&window);
            }
            desktop::setup(app.handle(), false)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => save_window_state(window),
                // Stay alive with zero windows: hide instead of closing so the
                // global shortcut can always bring Noto back.
                WindowEvent::CloseRequested { api, .. } => {
                    save_window_state(window);
                    api.prevent_close();
                    if window.label() == "main" {
                        let _ = desktop::background_main(window.app_handle());
                    } else {
                        let _ = window.hide();
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            desktop::quick_action,
            desktop::background_window,
            desktop::set_global_shortcut,
            desktop::set_global_shortcut_toggle,
            unfurl_url,
            google_auth::google_auth_read,
            google_auth::google_auth_write,
            google_auth::google_auth_clear,
            google_auth::google_oauth_listen,
            google_auth::shared_db_url,
            google_auth::data_dir_get,
            google_auth::data_dir_pick,
            google_auth::data_dir_set
        ])
        .build(tauri::generate_context!())
        .expect("error while building Noteworthy")
        .run(|app, event| {
            // macOS Dock click with zero visible windows (we hide instead of
            // quitting so the global shortcut stays alive): show the window.
            if let tauri::RunEvent::Reopen { .. } = event {
                let _ = desktop::show_main(app);
            }
        });
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            unfurl_url,
            google_auth::google_auth_read,
            google_auth::google_auth_write,
            google_auth::google_auth_clear,
            google_auth::google_oauth_listen,
            google_auth::shared_db_url,
            google_auth::data_dir_get,
            google_auth::data_dir_pick,
            google_auth::data_dir_set
        ])
        .run(tauri::generate_context!())
        .expect("error while running Noteworthy");
}

#[cfg(test)]
mod unfurl_tests {
    use super::*;

    const FIXTURE: &str = r#"<!doctype html><html><head>
<meta property="og:title" content="Exact Video Title">
<meta name="twitter:title" content="Other">
<link rel="alternate" type="application/json+oembed" href="https://www.youtube.com/oembed?url=x">
<title>Generic - Brand</title>
</head><body><h1>Body <b>Heading</b></h1></body></html>"#;

    fn lower(s: &str) -> String {
        s.to_lowercase()
    }

    #[test]
    fn discovers_oembed() {
        let h = FIXTURE.to_string();
        let l = lower(&h);
        assert_eq!(
            oembed_href(&l, &h).as_deref(),
            Some("https://www.youtube.com/oembed?url=x")
        );
    }

    #[test]
    fn reads_og_title() {
        let h = FIXTURE.to_string();
        let l = lower(&h);
        assert_eq!(
            meta_content(&l, &h, "property", "og:title").as_deref(),
            Some("Exact Video Title")
        );
    }

    #[test]
    fn strips_nested_h1_tags() {
        let h = FIXTURE.to_string();
        let l = lower(&h);
        assert_eq!(first_h1(&l, &h).map(|t| collapse_ws(&t)).as_deref(), Some("Body Heading"));
    }

    #[test]
    fn resolves_relative_preview_images() {
        let page = reqwest::Url::parse("https://example.com/a/b").unwrap();
        assert_eq!(
            absolute_image(&page, "/img/card.png").as_deref(),
            Some("https://example.com/img/card.png")
        );
        assert_eq!(absolute_image(&page, "data:image/png;base64,AAAA"), None);
        assert_eq!(absolute_image(&page, "  "), None);
    }

    #[test]
    fn decodes_entities() {
        assert_eq!(decode_entities("A &amp; B &#39;C&#39;"), "A & B 'C'");
    }
}
