use std::fs::{File, TryLockError};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::MenuItem;
use tauri::{AppHandle, Emitter, EventTarget, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

const DEFAULT_SHORTCUT: &str = "Cmd+H";
const FALLBACK_SHORTCUT: &str = "Cmd+Shift+H";

#[derive(Default)]
struct RegisteredShortcut(Mutex<Option<ActiveShortcut>>);

struct GlobalShortcutToggle(AtomicBool);

struct ActiveShortcut {
    key: Shortcut,
    name: String,
    _reservation: File,
}

pub fn shortcut_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state == ShortcutState::Pressed {
                let toggle = app
                    .try_state::<GlobalShortcutToggle>()
                    .is_some_and(|s| s.0.load(Ordering::Relaxed));
                let quick_visible = window(app, "quick")
                    .is_ok_and(|q| q.is_visible().unwrap_or(false));
                if toggle && quick_visible {
                    hide_quick(app);
                } else {
                    show_quick(app);
                }
            }
        })
        .build()
}

#[cfg(target_os = "macos")]
fn workspace_in_dock(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    use tauri::ActivationPolicy::{Accessory, Regular};
    app.set_activation_policy(if visible { Regular } else { Accessory })
}

#[cfg(not(target_os = "macos"))]
fn workspace_in_dock(_: &AppHandle, _: bool) -> tauri::Result<()> {
    Ok(())
}

fn window(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    app.get_webview_window(label)
        .ok_or_else(|| tauri::Error::WindowNotFound)
}

pub fn show_main(app: &AppHandle) -> tauri::Result<()> {
    let main = window(app, "main")?;
    if let Some(quick) = app.get_webview_window("quick") {
        quick.hide()?;
    }
    workspace_in_dock(app, true)?;
    main.unminimize()?;
    main.show()?;
    main.set_focus()
}

/// Pure center calculation in physical pixels, handling negative monitor origins
/// (secondary displays) and windows larger than the target display without overflow.
fn centered_origin(
    mon_pos: (i32, i32),
    mon_size: (u32, u32),
    win_size: (u32, u32),
) -> (i32, i32) {
    let dx = (mon_size.0 as i64 - win_size.0 as i64) / 2;
    let dy = (mon_size.1 as i64 - win_size.1 as i64) / 2;
    (
        mon_pos.0.saturating_add(dx as i32),
        mon_pos.1.saturating_add(dy as i32),
    )
}

fn monitor_for_cursor(app: &AppHandle) -> Option<tauri::Monitor> {
    let cursor = app.cursor_position().ok()?;
    let monitors = app.available_monitors().ok()?;
    monitors.into_iter().find(|m| {
        let pos = m.position();
        let size = m.size();
        let x0 = pos.x as f64;
        let y0 = pos.y as f64;
        cursor.x >= x0
            && cursor.x < x0 + size.width as f64
            && cursor.y >= y0
            && cursor.y < y0 + size.height as f64
    })
}

fn center_window_exact(app: &AppHandle, win: &WebviewWindow) {
    let monitor = monitor_for_cursor(app)
        .or_else(|| win.current_monitor().ok().flatten())
        .or_else(|| win.primary_monitor().ok().flatten());
    if let (Some(monitor), Ok(size)) = (monitor, win.outer_size()) {
        let m_pos = monitor.position();
        let m_size = monitor.size();
        let (x, y) = centered_origin(
            (m_pos.x, m_pos.y),
            (m_size.width, m_size.height),
            (size.width, size.height),
        );
        let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    }
}

fn show_quick(app: &AppHandle) {
    let result = (|| {
        let quick = window(app, "quick")?;
        center_window_exact(app, &quick);
        quick.show()?;
        quick.set_focus()?;
        app.emit_to(EventTarget::webview_window("quick"), "noto:quick-fresh", ())
    })();
    if let Err(err) = result {
        eprintln!("Could not show quick search: {err}");
    }
}

fn hide_quick(app: &AppHandle) {
    if let Ok(quick) = window(app, "quick") {
        let _ = quick.hide();
    }
}

pub fn background_main(app: &AppHandle) -> tauri::Result<()> {
    app.emit_to(
        EventTarget::webview_window("main"),
        "noto:workspace-hidden",
        (),
    )?;
    window(app, "main")?.hide()?;
    workspace_in_dock(app, false)
}

#[tauri::command]
pub fn background_window(app: AppHandle) -> Result<(), String> {
    background_main(&app).map_err(|err| err.to_string())
}

fn dispatch_action(
    app: &AppHandle,
    action: &str,
    id: Option<String>,
    title: Option<String>,
) -> tauri::Result<()> {
    show_main(app)?;
    app.emit_to(
        EventTarget::webview_window("main"),
        "noto:quick-action",
        serde_json::json!({ "action": action, "id": id, "title": title }),
    )
}

#[tauri::command]
pub fn quick_action(
    app: AppHandle,
    action: String,
    id: Option<String>,
    title: Option<String>,
) -> Result<(), String> {
    dispatch_action(&app, &action, id, title).map_err(|err| err.to_string())
}

fn display_shortcut(accelerator: &str) -> String {
    accelerator
        .replace("Cmd", "⌘")
        .replace("Control", "⌃")
        .replace("Alt", "⌥")
        .replace("Shift", "⇧")
        .replace('+', "")
}

// macOS can accept multiple non-exclusive registrations of one accelerator.
// Reserve each key across Noteworthy and Aer, and let the OS release it on exit.
fn reserve_shortcut(directory: &Path, shortcut: Shortcut) -> Result<File, String> {
    std::fs::create_dir_all(directory).map_err(|err| err.to_string())?;
    let file = File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(directory.join(shortcut.id().to_string()))
        .map_err(|err| err.to_string())?;
    file.try_lock().map_err(|err| match err {
        TryLockError::WouldBlock => "Shortcut is already in use by Noteworthy or Aer".into(),
        other => other.to_string(),
    })?;
    Ok(file)
}

fn update_shortcut(
    app: &AppHandle,
    accelerator: &str,
    allow_fallback: bool,
) -> Result<String, String> {
    let state = app.state::<RegisteredShortcut>();
    let mut current = state.0.lock().map_err(|err| err.to_string())?;
    let shortcuts = app.global_shortcut();
    let accelerator = accelerator.trim();

    let register = |name: &str, key: Shortcut| -> Result<ActiveShortcut, String> {
        let directory = app
            .path()
            .cache_dir()
            .map_err(|err| err.to_string())?
            .join("Noteworthy/shortcuts");
        let reservation = reserve_shortcut(&directory, key)?;
        shortcuts.register(key).map_err(|err| err.to_string())?;
        Ok(ActiveShortcut {
            key,
            name: name.to_owned(),
            _reservation: reservation,
        })
    };

    let replacement = if accelerator.is_empty() {
        None
    } else {
        let requested: Shortcut = accelerator
            .parse()
            .map_err(|err| format!("Invalid shortcut: {err}"))?;
        if let Some(active) = current.as_ref().filter(|active| active.key == requested) {
            return Ok(active.name.clone());
        }
        match register(accelerator, requested) {
            Ok(active) => Some(active),
            Err(_) if allow_fallback && accelerator == DEFAULT_SHORTCUT => {
                let fallback: Shortcut =
                    FALLBACK_SHORTCUT.parse().map_err(|err| format!("{err}"))?;
                if let Some(active) = current.as_ref().filter(|active| active.key == fallback) {
                    return Ok(active.name.clone());
                }
                Some(register(FALLBACK_SHORTCUT, fallback)?)
            }
            Err(err) => return Err(err),
        }
    };

    if let Some(previous) = current.as_ref() {
        if let Err(err) = shortcuts.unregister(previous.key) {
            if let Some(new) = replacement {
                let _ = shortcuts.unregister(new.key);
            }
            return Err(err.to_string());
        }
    }
    let active = replacement
        .as_ref()
        .map(|shortcut| shortcut.name.clone())
        .unwrap_or_default();
    *current = replacement;
    drop(current);

    if let Some(menu_item) = app.try_state::<SearchMenuItem>() {
        let title = if active.is_empty() {
            "Search Notes".to_owned()
        } else {
            format!("Search Notes   {}", display_shortcut(&active))
        };
        let _ = menu_item.0.set_text(title);
    }
    Ok(active)
}

#[tauri::command]
pub fn set_global_shortcut(
    app: AppHandle,
    accelerator: String,
    allow_fallback: Option<bool>,
) -> Result<String, String> {
    update_shortcut(&app, &accelerator, allow_fallback.unwrap_or(false))
}

#[tauri::command]
pub fn set_global_shortcut_toggle(app: AppHandle, enabled: bool) {
    if let Some(state) = app.try_state::<GlobalShortcutToggle>() {
        state.0.store(enabled, Ordering::Relaxed);
    }
}

struct SearchMenuItem(MenuItem<tauri::Wry>);

pub fn setup(app: &AppHandle, fixed_shortcut: bool) -> tauri::Result<()> {
    app.manage(RegisteredShortcut::default());
    app.manage(GlobalShortcutToggle(AtomicBool::new(true)));
    #[cfg(target_os = "macos")]
    menu_bar::install(app)?;
    if fixed_shortcut {
        if let Err(err) = update_shortcut(app, DEFAULT_SHORTCUT, true) {
            eprintln!("Could not register quick search shortcut: {err}");
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
mod menu_bar {
    use super::{
        dispatch_action, show_main, show_quick, AppHandle, Manager, MenuItem, SearchMenuItem,
    };
    use tauri::image::Image;
    use tauri::menu::{IconMenuItem, Menu, PredefinedMenuItem, Submenu};
    use tauri::tray::TrayIconBuilder;

    const ICON_SIZE: u32 = 36;
    const PIXELS: usize = (ICON_SIZE * ICON_SIZE) as usize;

    struct MenuIcon {
        id: &'static str,
        label: &'static str,
        alpha: &'static [u8; PIXELS],
    }

    impl MenuIcon {
        fn image(&self, ink: u8) -> Image<'static> {
            let rgba = self
                .alpha
                .iter()
                .flat_map(|&alpha| [ink, ink, ink, alpha])
                .collect();
            Image::new_owned(rgba, ICON_SIZE, ICON_SIZE)
        }

        fn title(&self, selected: bool) -> String {
            if selected {
                format!("{}  ✓", self.label)
            } else {
                self.label.to_owned()
            }
        }
    }

    macro_rules! icon {
        ($id:literal, $label:literal) => {
            MenuIcon {
                id: concat!("tray-icon-", $id),
                label: $label,
                alpha: include_bytes!(concat!("../icons/menu/", $id, ".alpha")),
            }
        };
    }

    const ICONS: &[MenuIcon] = &[
        icon!("apps", "Grid"),
        icon!("squares", "Squares"),
        icon!("sparkles", "Sparkles"),
        icon!("coffee", "Coffee"),
        icon!("moon", "Moon"),
    ];

    fn selected_icon(saved: Option<&str>, is_aer: bool) -> usize {
        let default = if is_aer {
            "tray-icon-squares"
        } else {
            "tray-icon-apps"
        };
        let saved = saved.map(str::trim).map(|id| {
            if id == "tray-grid" {
                "tray-icon-apps"
            } else {
                id
            }
        });
        ICONS
            .iter()
            .position(|icon| Some(icon.id) == saved)
            .or_else(|| ICONS.iter().position(|icon| icon.id == default))
            .unwrap_or_default()
    }

    pub fn install(app: &AppHandle) -> tauri::Result<()> {
        let path = app.path().app_config_dir()?.join("menu-bar-icon");
        let saved = std::fs::read_to_string(&path).ok();
        let selected = selected_icon(saved.as_deref(), app.config().identifier == "com.noto.lite");

        let open = MenuItem::with_id(app, "tray-open", "Open Window", true, None::<&str>)?;
        let search = MenuItem::with_id(app, "tray-find", "Search Notes", true, None::<&str>)?;
        let new = MenuItem::with_id(app, "tray-new", "New Note", true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "tray-quit", "Quit", true, None::<&str>)?;
        let icon_menu = Submenu::new(app, "Menu Bar Icon", true)?;
        let icons = ICONS
            .iter()
            .enumerate()
            .map(|(index, icon)| {
                IconMenuItem::with_id(
                    app,
                    icon.id,
                    icon.title(index == selected),
                    true,
                    Some(icon.image(130)),
                    None::<&str>,
                )
            })
            .collect::<tauri::Result<Vec<_>>>()?;
        for item in &icons {
            icon_menu.append(item)?;
        }
        let menu = Menu::with_items(
            app,
            &[
                &open,
                &search,
                &new,
                &PredefinedMenuItem::separator(app)?,
                &icon_menu,
                &PredefinedMenuItem::separator(app)?,
                &quit,
            ],
        )?;
        app.manage(SearchMenuItem(search));
        TrayIconBuilder::with_id("workspace-menu")
            // Leave the image non-template so macOS keeps the white pixels.
            .icon(ICONS[selected].image(255))
            .tooltip(app.config().product_name.as_deref().unwrap_or("Noteworthy"))
            .menu(&menu)
            .on_menu_event(move |app, event| {
                let result = match event.id().as_ref() {
                    "tray-open" => show_main(app),
                    "tray-find" => {
                        show_quick(app);
                        Ok(())
                    }
                    "tray-new" => dispatch_action(app, "create", None, None),
                    "tray-quit" => {
                        app.exit(0);
                        Ok(())
                    }
                    id => {
                        if let Some(index) = ICONS.iter().position(|icon| icon.id == id) {
                            if let Some(tray) = app.tray_by_id("workspace-menu") {
                                if tray.set_icon(Some(ICONS[index].image(255))).is_ok() {
                                    for (i, (item, icon)) in icons.iter().zip(ICONS).enumerate() {
                                        let _ = item.set_text(icon.title(i == index));
                                    }
                                    if let Some(dir) = path.parent() {
                                        let _ = std::fs::create_dir_all(dir);
                                    }
                                    if let Err(err) = std::fs::write(&path, id) {
                                        eprintln!("Could not save menu bar icon: {err}");
                                    }
                                }
                            }
                        }
                        Ok(())
                    }
                };
                if let Err(err) = result {
                    eprintln!("Menu bar action failed: {err}");
                }
            })
            .build(app)?;
        Ok(())
    }

    #[test]
    fn icon_choices_render_white_and_existing_selections_resolve() {
        assert_eq!(ICONS.len(), 5);
        assert_eq!(
            ICONS[selected_icon(Some("tray-grid"), true)].id,
            "tray-icon-apps"
        );
        assert_eq!(
            ICONS[selected_icon(Some("tray-search"), false)].id,
            "tray-icon-apps"
        );
        assert_eq!(
            ICONS[selected_icon(Some("tray-note"), true)].id,
            "tray-icon-squares"
        );
        assert_eq!(
            ICONS[selected_icon(Some("tray-icon-coffee"), false)].id,
            "tray-icon-coffee"
        );
        assert_eq!(
            ICONS[selected_icon(Some("tray-icon-dot"), true)].id,
            "tray-icon-squares"
        );
        for icon in ICONS {
            let image = icon.image(255);
            assert!(image
                .rgba()
                .chunks_exact(4)
                .all(|pixel| pixel[..3] == [255; 3]));
            assert!(icon.alpha.contains(&0) && icon.alpha.contains(&255));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn centers_window_on_primary_and_secondary_monitors() {
        // Retina 2880x1800 primary monitor, 1360x1080 physical window.
        assert_eq!(centered_origin((0, 0), (2880, 1800), (1360, 1080)), (760, 360));
        // Secondary monitor to the left with negative origin.
        assert_eq!(
            centered_origin((-1920, -200), (1920, 1080), (680, 540)),
            (-1300, 70)
        );
        // Window larger than monitor still centers symmetrically without overflow.
        assert_eq!(centered_origin((0, 0), (640, 480), (680, 540)), (-20, -30));
    }

    #[test]
    fn releases_the_shortcut_reservation_when_the_owner_exits() {
        let directory =
            std::env::temp_dir().join(format!("noteworthy-key-test-{}", std::process::id()));
        let primary = DEFAULT_SHORTCUT.parse().unwrap();
        let alternate = FALLBACK_SHORTCUT.parse().unwrap();

        let owner = reserve_shortcut(&directory, primary).unwrap();
        assert!(reserve_shortcut(&directory, primary).is_err());
        assert!(reserve_shortcut(&directory, alternate).is_ok());
        drop(owner);
        assert!(reserve_shortcut(&directory, primary).is_ok());
        std::fs::remove_dir_all(directory).unwrap();
    }
}
