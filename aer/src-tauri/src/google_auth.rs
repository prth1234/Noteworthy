use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

fn home_config_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".noteworthy"))
}

fn pointer_file_path() -> Option<PathBuf> {
    home_config_dir().map(|d| d.join("data_dir.txt"))
}

fn is_dir_writable(dir: &PathBuf) -> bool {
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".noto_write_probe");
    if std::fs::write(&probe, b"ok").is_ok() {
        let _ = std::fs::remove_file(&probe);
        true
    } else {
        false
    }
}

fn default_shared_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(base) = app.path().data_dir() {
        let candidate = base.join("com.noto.notes");
        if is_dir_writable(&candidate) {
            return Ok(candidate);
        }
    }
    if let Ok(dir) = app.path().app_data_dir() {
        let candidate = dir.parent().map(|p| p.join("com.noto.notes")).unwrap_or(dir);
        if is_dir_writable(&candidate) {
            return Ok(candidate);
        }
    }
    if let Some(home) = home_config_dir() {
        let fallback = home.join("data");
        if is_dir_writable(&fallback) {
            return Ok(fallback);
        }
    }
    Err("No writable data directory found".to_string())
}

pub fn resolve_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(ptr) = pointer_file_path() {
        if let Ok(raw) = std::fs::read_to_string(&ptr) {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                let custom = PathBuf::from(trimmed);
                if is_dir_writable(&custom) {
                    return Ok(custom);
                }
            }
        }
    }
    default_shared_dir(app)
}

fn shared_auth_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(resolve_data_dir(app)?.join("google_auth.json"))
}

#[tauri::command]
pub fn data_dir_get(app: tauri::AppHandle) -> Result<String, String> {
    Ok(resolve_data_dir(&app)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn shared_db_url(app: tauri::AppHandle) -> Result<String, String> {
    let db_path = resolve_data_dir(&app)?.join("noto.db");
    Ok(format!("sqlite:{}", db_path.to_string_lossy()))
}

#[tauri::command]
pub async fn data_dir_pick() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let out = std::process::Command::new("osascript")
            .args([
                "-e",
                r#"POSIX path of (choose folder with prompt "Choose Noteworthy data folder")"#,
            ])
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&out.stdout).trim().trim_end_matches('/').to_string();
        if chosen.is_empty() { Ok(None) } else { Ok(Some(chosen)) }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn data_dir_set(app: tauri::AppHandle, path: Option<String>) -> Result<String, String> {
    let old_dir = resolve_data_dir(&app).ok();
    let ptr = pointer_file_path().ok_or_else(|| "HOME directory unavailable".to_string())?;
    let next_dir = match path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => {
            let custom = PathBuf::from(p);
            if !is_dir_writable(&custom) {
                return Err(format!("Folder is not writable: {}", custom.display()));
            }
            if let Some(parent) = ptr.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(&ptr, custom.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
            custom
        }
        None => {
            let _ = std::fs::remove_file(&ptr);
            default_shared_dir(&app)?
        }
    };
    if let Some(old) = old_dir {
        if old != next_dir {
            for name in ["google_auth.json", "noto.db"] {
                let src = old.join(name);
                let dst = next_dir.join(name);
                if src.exists() && !dst.exists() {
                    let _ = std::fs::copy(&src, &dst);
                }
            }
        }
    }
    Ok(next_dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn google_auth_read(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = shared_auth_path(&app)?;
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn google_auth_write(app: tauri::AppHandle, json: String) -> Result<(), String> {
    let path = shared_auth_path(&app)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, json).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[tauri::command]
pub fn google_auth_clear(app: tauri::AppHandle) -> Result<(), String> {
    let path = shared_auth_path(&app)?;
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn url_encode_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command]
pub async fn google_oauth_listen(
    app: tauri::AppHandle,
    auth_url_template: String,
) -> Result<String, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect_uri = format!("http://127.0.0.1:{}/callback", port);
    let auth_url = auth_url_template.replace("{REDIRECT_URI}", &url_encode_component(&redirect_uri));

    app.opener()
        .open_url(&auth_url, None::<&str>)
        .map_err(|e| e.to_string())?;

    let code = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let deadline = Instant::now() + Duration::from_secs(180);
        let mut stream = loop {
            match listener.accept() {
                Ok((s, _)) => break s,
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    if Instant::now() >= deadline {
                        return Err("Google sign-in timed out".into());
                    }
                    std::thread::sleep(Duration::from_millis(80));
                }
                Err(e) => return Err(e.to_string()),
            }
        };

        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let mut buf = [0u8; 8192];
        let n = stream.read(&mut buf).unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]);
        let path = req
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .unwrap_or("");
        let query = path.split_once('?').map(|x| x.1).unwrap_or("");

        let mut code: Option<String> = None;
        let mut err: Option<String> = None;
        for pair in query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                if k == "code" {
                    code = Some(percent_decode(v));
                } else if k == "error" {
                    err = Some(percent_decode(v));
                }
            }
        }

        let ok = code.is_some() && err.is_none();
        let body = if ok {
            r##"<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Signed in — Noteworthy Aer</title><style>*{box-sizing:border-box}html,body{margin:0;height:100%;background:#000;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Inter",sans-serif;overflow:hidden}body{display:grid;place-items:center;position:relative}.dots{position:fixed;inset:0;pointer-events:none;background-image:radial-gradient(rgba(59,130,246,.35) 1px,transparent 1px);background-size:6px 6px;-webkit-mask-image:radial-gradient(ellipse 70% 65% at 50% 85%,#000 10%,transparent 80%);mask-image:radial-gradient(ellipse 70% 65% at 50% 85%,#000 10%,transparent 80%)}.glow{position:fixed;inset:0;pointer-events:none;background:radial-gradient(ellipse 55% 45% at 50% 55%,rgba(29,78,216,.22),transparent 70%)}.card{position:relative;z-index:1;width:min(380px,90vw);padding:32px 28px;border-radius:18px;border:1px solid rgba(255,255,255,.12);background:rgba(10,14,25,.65);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);text-align:center}.badge{width:44px;height:44px;margin:0 auto 18px;border-radius:12px;border:1px solid rgba(59,130,246,.35);background:rgba(59,130,246,.12);display:grid;place-items:center}h1{margin:0 0 8px;font-size:22px;font-weight:700;letter-spacing:-.02em}p{margin:0;color:rgba(255,255,255,.68);font-size:13.5px;line-height:1.5}.hint{margin-top:18px;font-size:11.5px;color:rgba(255,255,255,.4)}</style></head><body><div class="dots"></div><div class="glow"></div><div class="card"><div class="badge"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div><h1>Signed in to Noteworthy Aer</h1><p>You can close this tab and return to the app.</p><div class="hint">Closing automatically…</div></div><script>try{history.replaceState(null,"","/callback")}catch{};setTimeout(()=>window.close(),1200)</script></body></html>"##
        } else {
            r##"<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign-in cancelled — Noteworthy Aer</title><style>*{box-sizing:border-box}html,body{margin:0;height:100%;background:#000;color:#fff;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Inter",sans-serif;overflow:hidden}body{display:grid;place-items:center;position:relative}.dots{position:fixed;inset:0;pointer-events:none;background-image:radial-gradient(rgba(255,255,255,.14) 1px,transparent 1px);background-size:6px 6px;-webkit-mask-image:radial-gradient(ellipse 70% 65% at 50% 85%,#000 10%,transparent 80%);mask-image:radial-gradient(ellipse 70% 65% at 50% 85%,#000 10%,transparent 80%)}.card{position:relative;z-index:1;width:min(380px,90vw);padding:32px 28px;border-radius:18px;border:1px solid rgba(255,255,255,.12);background:rgba(10,14,25,.65);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);text-align:center}.badge{width:44px;height:44px;margin:0 auto 18px;border-radius:12px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);display:grid;place-items:center}h1{margin:0 0 8px;font-size:22px;font-weight:700;letter-spacing:-.02em}p{margin:0;color:rgba(255,255,255,.68);font-size:13.5px;line-height:1.5}</style></head><body><div class="dots"></div><div class="card"><div class="badge"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></div><h1>Sign-in cancelled</h1><p>Return to Noteworthy Aer and try again.</p></div><script>try{history.replaceState(null,"","/callback")}catch{}</script></body></html>"##
        };
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let _ = stream.write_all(resp.as_bytes());
        let _ = stream.flush();

        if let Some(e) = err {
            return Err(format!("Google sign-in failed: {}", e));
        }
        code.ok_or_else(|| "Missing authorization code".to_string())
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(serde_json::json!({ "code": code, "redirect_uri": redirect_uri }).to_string())
}
