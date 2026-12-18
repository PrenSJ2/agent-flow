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

use std::collections::BTreeMap;
use std::net::TcpStream;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{IsMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

const CONSOLE: &str = "http://127.0.0.1:3939/";
const CONSOLE_ADDR: &str = "127.0.0.1:3939";
const SESSIONS: &str = "http://127.0.0.1:4242/v1/sessions";
const OFFLINE: &str = "tauri://localhost/index.html";
const MAIN: &str = "main";
const TRAY: &str = "tare-tray";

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

/// Sessions waiting for you, by id. `None` until the first successful read,
/// so sessions already waiting at launch do not each raise a notification.
struct Waiting(Mutex<Option<BTreeMap<String, Session>>>);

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

/// Run `tare up` through a login shell, so it gets the PATH (uv, node) the
/// user's terminal has; an app launched from Finder has almost none.
#[tauri::command]
fn start_tare() -> Result<(), String> {
    let mut child = Command::new("/bin/zsh")
        .args(["-lc", "tare up"])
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

fn build_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let start = if console_up() {
        WebviewUrl::External(CONSOLE.parse().expect("a valid url"))
    } else {
        WebviewUrl::App("index.html".into())
    };
    let opener = app.clone();
    let popup_opener = app.clone();
    WebviewWindowBuilder::new(app, MAIN, start)
        .title("tare")
        .inner_size(1440.0, 900.0)
        .min_inner_size(720.0, 480.0)
        .background_color(tauri::window::Color(11, 16, 32, 255))
        .title_bar_style(tauri::TitleBarStyle::Visible)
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

fn tray_menu(app: &AppHandle, waiting: &BTreeMap<String, Session>) -> tauri::Result<Menu<tauri::Wry>> {
    let mut owned: Vec<Box<dyn IsMenuItem<tauri::Wry>>> = Vec::new();
    owned.push(Box::new(MenuItem::with_id(app, "open", "Open tare", true, None::<&str>)?));
    owned.push(Box::new(PredefinedMenuItem::separator(app)?));
    if waiting.is_empty() {
        owned.push(Box::new(MenuItem::with_id(app, "none", "Nothing is waiting for you", false, None::<&str>)?));
    } else {
        let heading = match waiting.len() {
            1 => "1 session is waiting for you".to_string(),
            n => format!("{n} sessions are waiting for you"),
        };
        owned.push(Box::new(MenuItem::with_id(app, "heading", heading, false, None::<&str>)?));
        for (id, session) in waiting {
            owned.push(Box::new(MenuItem::with_id(app, format!("session:{id}"), session.label(), true, None::<&str>)?));
        }
    }
    owned.push(Box::new(PredefinedMenuItem::separator(app)?));
    owned.push(Box::new(MenuItem::with_id(app, "reload", "Reload console", true, None::<&str>)?));
    owned.push(Box::new(MenuItem::with_id(app, "start", "Start tare", true, None::<&str>)?));
    owned.push(Box::new(PredefinedMenuItem::separator(app)?));
    owned.push(Box::new(MenuItem::with_id(app, "quit", "Quit tare", true, Some("Cmd+Q"))?));
    let items: Vec<&dyn IsMenuItem<tauri::Wry>> = owned.iter().map(|item| item.as_ref()).collect();
    Menu::with_items(app, &items)
}

fn update_tray(tray: &TrayIcon, app: &AppHandle, waiting: &BTreeMap<String, Session>) {
    let title = if waiting.is_empty() { String::new() } else { waiting.len().to_string() };
    let _ = tray.set_title(Some(title));
    let _ = tray.set_tooltip(Some(match waiting.len() {
        0 => "tare".to_string(),
        1 => "tare — 1 session waiting".to_string(),
        n => format!("tare — {n} sessions waiting"),
    }));
    if let Ok(menu) = tray_menu(app, waiting) {
        let _ = tray.set_menu(Some(menu));
    }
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
                let mut guard = state.0.lock().expect("waiting lock");
                let changed = guard.as_ref().map(|before| before.keys().ne(now.keys())).unwrap_or(true);
                if let Some(before) = guard.as_ref() {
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
                if changed {
                    if let Some(tray) = app.tray_by_id(TRAY) {
                        update_tray(&tray, &app, &now);
                    }
                }
                *guard = Some(now);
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
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Waiting(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![start_tare])
        .setup(|app| {
            let handle = app.handle().clone();
            build_window(&handle)?;

            let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;
            TrayIconBuilder::with_id(TRAY)
                .icon_templated(icon)
                .tooltip("tare")
                .menu(&tray_menu(&handle, &BTreeMap::new())?)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    "reload" => {
                        reload(app);
                        show_main(app);
                    }
                    "start" => {
                        let _ = start_tare();
                    }
                    "quit" => app.exit(0),
                    id if id.starts_with("session:") => show_main(app),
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
            RunEvent::Reopen { .. } => show_main(app),
            _ => {}
        });
}
