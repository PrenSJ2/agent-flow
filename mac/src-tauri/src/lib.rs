//! tare for macOS.
//!
//! The console UI already exists as a web page served by tare on
//! 127.0.0.1:3939, and it talks to the tare API on 4242. This app does not
//! fork that UI: it shows it in a native window, and adds what a browser tab
//! cannot do --
//!
//! - a menu bar icon that counts the sessions waiting for you, and lists them
//! - a notification when a session starts waiting
//! - a window that stays put between launches, and hides instead of quitting
//! - starting tare when it is not running, from a bundled page
//! - links to other sites open in the default browser, not in the app

use std::collections::{BTreeMap, BTreeSet};
use std::net::TcpStream;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{AboutMetadata, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, LogicalPosition, Manager, RunEvent, TitleBarStyle, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

const CONSOLE: &str = "http://127.0.0.1:3939/";
const CONSOLE_ADDR: &str = "127.0.0.1:3939";
const SESSIONS: &str = "http://127.0.0.1:4242/v1/sessions";
const OFFLINE: &str = "tauri://localhost/index.html";
const MAIN: &str = "main";
const TRAY: &str = "tare-tray";

/// Run before the console's own scripts: tells it it is in the Mac app, so
/// it lays itself out around the traffic lights and leaves the shortcuts to
/// the menu bar.
const MARK_PAGE: &str = "window.__TARE_MAC__ = true;";

/// Menu bar commands the page carries out: (id, label, shortcut).
const PAGE_COMMANDS: &[(&str, &str, &str)] = &[
    ("view:agents", "Agents", "CmdOrCtrl+1"),
    ("view:sessions", "Sessions", "CmdOrCtrl+2"),
    ("view:skills", "Skills", "CmdOrCtrl+3"),
    ("view:memory", "Memory", "CmdOrCtrl+4"),
    ("toggle:sidebar", "Show or Hide Sidebar", "CmdOrCtrl+\\"),
    ("toggle:dock", "Show or Hide Claude Code", "CmdOrCtrl+J"),
    ("focus:prompt", "Ask tare…", "CmdOrCtrl+K"),
];

fn send_to_page(app: &AppHandle, command: &str) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let script = format!(
            "window.dispatchEvent(new CustomEvent('tare:menu', {{ detail: {} }}))",
            serde_json::to_string(command).unwrap_or_default()
        );
        let _ = window.eval(script);
    }
}

fn app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let about = AboutMetadata {
        name: Some("tare".into()),
        comments: Some("The control plane for your Claude Code sessions.".into()),
        license: Some("Apache-2.0".into()),
        ..Default::default()
    };
    let tare = Submenu::with_items(app, "tare", true, &[
        &PredefinedMenuItem::about(app, Some("About tare"), Some(about))?,
        &PredefinedMenuItem::separator(app)?,
        &MenuItem::with_id(app, "start", "Start tare", true, None::<&str>)?,
        &PredefinedMenuItem::separator(app)?,
        &PredefinedMenuItem::services(app, None)?,
        &PredefinedMenuItem::separator(app)?,
        &PredefinedMenuItem::hide(app, None)?,
        &PredefinedMenuItem::hide_others(app, None)?,
        &PredefinedMenuItem::show_all(app, None)?,
        &PredefinedMenuItem::separator(app)?,
        &PredefinedMenuItem::quit(app, None)?,
    ])?;
    // The terminals need copy and paste, which a Mac app gets from its Edit
    // menu: without one, Cmd+C and Cmd+V do nothing.
    let edit = Submenu::with_items(app, "Edit", true, &[
        &PredefinedMenuItem::undo(app, None)?,
        &PredefinedMenuItem::redo(app, None)?,
        &PredefinedMenuItem::separator(app)?,
        &PredefinedMenuItem::cut(app, None)?,
        &PredefinedMenuItem::copy(app, None)?,
        &PredefinedMenuItem::paste(app, None)?,
        &PredefinedMenuItem::select_all(app, None)?,
    ])?;
    let mut view_items: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = Vec::new();
    for (index, (id, label, keys)) in PAGE_COMMANDS.iter().enumerate() {
        if index == 4 || index == 6 {
            view_items.push(Box::new(PredefinedMenuItem::separator(app)?));
        }
        view_items.push(Box::new(MenuItem::with_id(app, *id, *label, true, Some(*keys))?));
    }
    view_items.push(Box::new(PredefinedMenuItem::separator(app)?));
    view_items.push(Box::new(MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?));
    view_items.push(Box::new(PredefinedMenuItem::fullscreen(app, None)?));
    let view_refs: Vec<&dyn IsMenuItem<tauri::Wry>> = view_items.iter().map(|item| item.as_ref()).collect();
    let view = Submenu::with_items(app, "View", true, &view_refs)?;
    let window = Submenu::with_items(app, "Window", true, &[
        &PredefinedMenuItem::minimize(app, None)?,
        &PredefinedMenuItem::maximize(app, None)?,
        &PredefinedMenuItem::separator(app)?,
        &PredefinedMenuItem::close_window(app, None)?,
    ])?;
    Menu::with_items(app, &[&tare, &edit, &view, &window])
}

/// How often the console's port is checked, and how many misses in a row it
/// takes to show the offline page. A restart of tare drops the port for a
/// few seconds; flipping to "tare isn't running" for that would be noise.
const TICK: Duration = Duration::from_secs(2);
const MISSES_BEFORE_OFFLINE: u32 = 4;

#[derive(Deserialize)]
struct Sessions {
    items: Vec<Session>,
}

#[derive(Deserialize, Clone)]
struct Session {
    id: String,
    state: String,
    #[serde(default)]
    project: Option<String>,
    #[serde(default)]
    title: Option<String>,
    /// The console tab the session runs in, when it has one.
    #[serde(default)]
    terminal_id: Option<String>,
}

impl Session {
    fn label(&self) -> String {
        let project = self.project.as_deref().unwrap_or("session");
        match self.title.as_deref().filter(|t| !t.is_empty()) {
            Some(title) => format!("{project} — {}", shorten(title, 48)),
            None => project.to_string(),
        }
    }
}

fn shorten(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let cut: String = text.chars().take(max - 1).collect();
    format!("{cut}…")
}

/// Sessions waiting for you, and which of them you have seen.
///
/// "Waiting" in tare is any session whose next move is yours -- including
/// ones that finished hours ago -- so counting them all made a number that
/// never went down. The count is of the ones that started waiting since you
/// last looked at the window, as mail counts unread messages.
#[derive(Default)]
struct Tracker {
    /// `None` until the first read, so what is already waiting at launch
    /// neither notifies nor counts.
    now: Option<BTreeMap<String, Session>>,
    seen: BTreeSet<String>,
}

struct Waiting(Mutex<Tracker>);

/// The most sessions listed under "Also waiting" in the menu bar menu.
const ALSO_WAITING_SHOWN: usize = 8;

fn console_up() -> bool {
    let addr = CONSOLE_ADDR.parse().expect("a valid socket address");
    TcpStream::connect_timeout(&addr, Duration::from_millis(400)).is_ok()
}

fn is_console(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"))
}

fn is_bundled(url: &Url) -> bool {
    matches!(url.scheme(), "tauri" | "asset")
        || (url.scheme() == "http" && url.host_str() == Some("tauri.localhost"))
}

fn read_waiting(agent: &ureq::Agent) -> Option<BTreeMap<String, Session>> {
    let mut response = agent.get(SESSIONS).call().ok()?;
    let body = response.body_mut().read_to_string().ok()?;
    let sessions: Sessions = serde_json::from_str(&body).ok()?;
    Some(
        sessions
            .items
            .into_iter()
            .filter(|s| s.state == "waiting")
            .map(|s| (s.id.clone(), s))
            .collect(),
    )
}

/// Where uv installs tare. A login shell can find another `tare` first: on
/// this Mac an old one in /opt/homebrew/bin, which has no `up` at all.
const TARE_PLACES: &[&str] = &[".local/bin/tare"];

/// Run `tare up` through a login shell, so it gets the PATH (uv, node) the
/// user's terminal has; an app launched from Finder has almost none.
#[tauri::command]
fn start_tare() -> Result<(), String> {
    let home = std::env::var("HOME").unwrap_or_default();
    let tare = TARE_PLACES
        .iter()
        .map(|place| std::path::Path::new(&home).join(place))
        .find(|path| path.is_file())
        .map(|path| format!("'{}'", path.display().to_string().replace('\'', "'\\''")))
        .unwrap_or_else(|| "tare".to_string());
    let mut child = Command::new("/bin/zsh")
        .args(["-lc", &format!("{tare} up --no-open")])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not run tare up: {e}"))?;
    thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The window's size, in points, from the last run.
///
/// Not left to the window-state plugin: it saves pixels, and restores them
/// before the window is back on its screen. Saved on a 1x external display
/// and restored on the 2x built-in one, the window came back half the size,
/// and every terminal in it was resized to match.
const SIZE_FILE: &str = "window-size.json";
const DEFAULT_SIZE: (f64, f64) = (1440.0, 900.0);
const MIN_SIZE: (f64, f64) = (720.0, 480.0);

fn size_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(SIZE_FILE))
}

fn saved_size(app: &AppHandle) -> (f64, f64) {
    let read = size_path(app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|value| Some((value.get("width")?.as_f64()?, value.get("height")?.as_f64()?)));
    match read {
        Some((width, height)) if width >= MIN_SIZE.0 && height >= MIN_SIZE.1 => (width, height),
        _ => DEFAULT_SIZE,
    }
}

fn save_size(window: &tauri::Window) {
    if window.is_fullscreen().unwrap_or(false) || window.is_maximized().unwrap_or(false) {
        return;
    }
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else { return };
    let logical = size.to_logical::<f64>(scale);
    if logical.width < MIN_SIZE.0 || logical.height < MIN_SIZE.1 {
        return;
    }
    if let Some(path) = size_path(window.app_handle()) {
        if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let body = serde_json::json!({ "width": logical.width.round(), "height": logical.height.round() });
        let _ = std::fs::write(path, body.to_string());
    }
}

fn build_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let (width, height) = saved_size(app);
    let start = if console_up() {
        WebviewUrl::External(CONSOLE.parse().expect("a valid url"))
    } else {
        WebviewUrl::App("index.html".into())
    };
    let opener = app.clone();
    let popup_opener = app.clone();
    WebviewWindowBuilder::new(app, MAIN, start)
        .title("tare")
        .inner_size(width, height)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .background_color(tauri::window::Color(11, 16, 32, 255))
        // The page's toolbar is the title bar: the traffic lights sit in its
        // corner, and the page marks where it can be dragged.
        .title_bar_style(TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(LogicalPosition::new(18.0, 26.0))
        .initialization_script(MARK_PAGE)
        .on_navigation(move |url| {
            if is_console(url) || is_bundled(url) || url.scheme() == "about" {
                return true;
            }
            // Any other site belongs in the browser, not in this window.
            let _ = opener.opener().open_url(url.as_str(), None::<&str>);
            false
        })
        .on_new_window(move |url, _features| {
            let _ = popup_opener.opener().open_url(url.as_str(), None::<&str>);
            NewWindowResponse::Deny
        })
        .build()
}

fn tray_menu(app: &AppHandle, tracker: &Tracker) -> tauri::Result<Menu<tauri::Wry>> {
    let empty = BTreeMap::new();
    let waiting = tracker.now.as_ref().unwrap_or(&empty);
    let (new, old): (Vec<_>, Vec<_>) = waiting.iter().partition(|(id, _)| !tracker.seen.contains(*id));
    let mut owned: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = Vec::new();
    owned.push(Box::new(MenuItem::with_id(app, "tray:open", "Open tare", true, None::<&str>)?));
    owned.push(Box::new(PredefinedMenuItem::separator(app)?));
    if waiting.is_empty() {
        owned.push(Box::new(MenuItem::with_id(app, "none", "Nothing is waiting for you", false, None::<&str>)?));
    }
    if !new.is_empty() {
        let heading = match new.len() {
            1 => "New: 1 session waiting for you".to_string(),
            n => format!("New: {n} sessions waiting for you"),
        };
        owned.push(Box::new(MenuItem::with_id(app, "heading:new", heading, false, None::<&str>)?));
        for (id, session) in &new {
            owned.push(Box::new(MenuItem::with_id(app, format!("session:{id}"), session.label(), true, None::<&str>)?));
        }
    }
    if !old.is_empty() {
        if !new.is_empty() {
            owned.push(Box::new(PredefinedMenuItem::separator(app)?));
        }
        owned.push(Box::new(MenuItem::with_id(app, "heading:old", "Also waiting", false, None::<&str>)?));
        for (id, session) in old.iter().take(ALSO_WAITING_SHOWN) {
            owned.push(Box::new(MenuItem::with_id(app, format!("session:{id}"), session.label(), true, None::<&str>)?));
        }
        if old.len() > ALSO_WAITING_SHOWN {
            let more = format!("and {} more", old.len() - ALSO_WAITING_SHOWN);
            owned.push(Box::new(MenuItem::with_id(app, "heading:more", more, false, None::<&str>)?));
        }
    }
    owned.push(Box::new(PredefinedMenuItem::separator(app)?));
    owned.push(Box::new(MenuItem::with_id(app, "tray:reload", "Reload console", true, None::<&str>)?));
    owned.push(Box::new(MenuItem::with_id(app, "tray:start", "Start tare", true, None::<&str>)?));
    owned.push(Box::new(PredefinedMenuItem::separator(app)?));
    owned.push(Box::new(MenuItem::with_id(app, "tray:quit", "Quit tare", true, Some("Cmd+Q"))?));
    let items: Vec<&dyn IsMenuItem<tauri::Wry>> = owned.iter().map(|item| item.as_ref()).collect();
    Menu::with_items(app, &items)
}

/// The menu bar title, its menu and the Dock badge, from the tracker.
fn show_count(app: &AppHandle, tracker: &Tracker) {
    let unseen = tracker
        .now
        .as_ref()
        .map(|now| now.keys().filter(|id| !tracker.seen.contains(*id)).count())
        .unwrap_or(0);
    if let Some(tray) = app.tray_by_id(TRAY) {
        let _ = tray.set_title(Some(if unseen == 0 { String::new() } else { unseen.to_string() }));
        let _ = tray.set_tooltip(Some(match unseen {
            0 => "tare".to_string(),
            1 => "tare — 1 session started waiting for you".to_string(),
            n => format!("tare — {n} sessions started waiting for you"),
        }));
        if let Ok(menu) = tray_menu(app, tracker) {
            let _ = tray.set_menu(Some(menu));
        }
    }
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.set_badge_count(if unseen == 0 { None } else { Some(unseen as i64) });
    }
}

/// Show the window on the session's own Claude Code tab, when it has one.
fn open_session(app: &AppHandle, session_id: &str) {
    show_main(app);
    let terminal = {
        let state = app.state::<Waiting>();
        let tracker = state.0.lock().expect("waiting lock");
        tracker.now.as_ref().and_then(|now| now.get(session_id)).and_then(|s| s.terminal_id.clone())
    };
    if let (Some(terminal), Some(window)) = (terminal, app.get_webview_window(MAIN)) {
        let script = format!(
            "window.dispatchEvent(new CustomEvent('tare:open-term', {{ detail: {} }}))",
            serde_json::to_string(&terminal).unwrap_or_default()
        );
        let _ = window.eval(script);
    }
}

/// Looking at the window is seeing what is waiting.
fn mark_seen(app: &AppHandle) {
    let state = app.state::<Waiting>();
    let mut tracker = state.0.lock().expect("waiting lock");
    let Some(now) = tracker.now.as_ref() else { return };
    let all: BTreeSet<String> = now.keys().cloned().collect();
    if all.is_subset(&tracker.seen) {
        return;
    }
    tracker.seen = all;
    show_count(app, &tracker);
}

fn reload(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let target = if console_up() { CONSOLE } else { OFFLINE };
        let _ = window.navigate(target.parse().expect("a valid url"));
    }
}

/// Keep the window on the console while it is up and on the offline page
/// while it is not, and keep the menu bar count current.
fn watch(app: AppHandle) {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(3)))
        .build()
        .into();
    let mut misses = 0u32;
    let mut tick = 0u64;
    loop {
        let up = console_up();
        misses = if up { 0 } else { misses + 1 };
        if let Some(window) = app.get_webview_window(MAIN) {
            if let Ok(current) = window.url() {
                if up && !is_console(&current) {
                    let _ = window.navigate(CONSOLE.parse().expect("a valid url"));
                } else if misses == MISSES_BEFORE_OFFLINE && is_console(&current) {
                    let _ = window.navigate(OFFLINE.parse().expect("a valid url"));
                }
            }
        }

        // The session list every other tick: it is a real request, the port
        // probe is not.
        if tick % 2 == 0 {
            let now = if up { read_waiting(&agent) } else { Some(BTreeMap::new()) };
            if let Some(now) = now {
                let state = app.state::<Waiting>();
                let mut tracker = state.0.lock().expect("waiting lock");
                let first = tracker.now.is_none();
                let changed = tracker.now.as_ref().map(|before| before.keys().ne(now.keys())).unwrap_or(true);
                if first {
                    tracker.seen = now.keys().cloned().collect();
                } else if let Some(before) = tracker.now.as_ref() {
                    for (id, session) in &now {
                        if !before.contains_key(id) {
                            let _ = app
                                .notification()
                                .builder()
                                .title(format!("{} is waiting", session.project.as_deref().unwrap_or("A session")))
                                .body(session.title.clone().unwrap_or_default())
                                .show();
                        }
                    }
                }
                // A session that stops waiting and later waits again is new
                // again.
                tracker.seen.retain(|id| now.contains_key(id));
                tracker.now = Some(now);
                if changed {
                    show_count(&app, &tracker);
                }
            }
        }
        tick += 1;
        thread::sleep(TICK);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        // Position, maximised and full screen from the plugin; the size is
        // kept here (see `saved_size`).
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::SIZE)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Waiting(Mutex::new(Tracker::default())))
        .on_window_event(|window, event| {
            if window.label() == MAIN && matches!(event, WindowEvent::Resized(_)) {
                save_size(window);
            }
        })
        .invoke_handler(tauri::generate_handler![start_tare])
        .menu(app_menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "reload" => reload(app),
            "start" => {
                let _ = start_tare();
            }
            id if PAGE_COMMANDS.iter().any(|(command, _, _)| *command == id) => {
                show_main(app);
                send_to_page(app, id);
            }
            _ => {}
        })
        .setup(|app| {
            let handle = app.handle().clone();
            build_window(&handle)?;

            let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;
            TrayIconBuilder::with_id(TRAY)
                .icon_templated(icon)
                .tooltip("tare")
                .menu(&tray_menu(&handle, &Tracker::default())?)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "tray:open" => show_main(app),
                    "tray:reload" => {
                        reload(app);
                        show_main(app);
                    }
                    "tray:start" => {
                        let _ = start_tare();
                    }
                    "tray:quit" => app.exit(0),
                    id if id.starts_with("session:") => open_session(app, &id["session:".len()..]),
                    _ => {}
                })
                .build(app)?;

            thread::spawn(move || watch(handle));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("tare failed to start")
        .run(|app, event| match event {
            // Closing the window hides it: the menu bar icon and the
            // notifications keep working. Quit from the menu, or Cmd+Q.
            RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } if label == MAIN => {
                api.prevent_close();
                if let Some(window) = app.get_webview_window(MAIN) {
                    let _ = window.hide();
                }
            }
            RunEvent::WindowEvent { label, event: WindowEvent::Focused(true), .. } if label == MAIN => mark_seen(app),
            RunEvent::Reopen { .. } => show_main(app),
            _ => {}
        });
}
