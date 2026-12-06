use super::waiting_menu::WaitingMenu;
use moomux_client::Snapshot;
#[cfg(any(target_os = "windows", target_os = "linux", test))]
use std::collections::HashSet;
use std::{collections::HashMap, sync::OnceLock};
use tauri::{AppHandle, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();

#[derive(Default)]
pub(super) struct DockBadge {
    generation: u64,
    count: usize,
    menu: WaitingMenu,
    selection: Option<String>,
    // Waiting periods already notified (or suppressed while on screen): (watch, since, id).
    #[cfg(any(target_os = "windows", target_os = "linux", test))]
    seen: HashSet<(u64, u64, String)>,
}

impl DockBadge {
    pub(super) fn next_watch(&mut self) -> u64 {
        self.generation += 1;
        self.menu.disconnected();
        self.generation
    }

    pub(super) fn switch(&mut self, changed_host: bool) {
        self.next_watch();
        self.selection = None;
        if changed_host {
            self.count = 0;
            self.menu = WaitingMenu::default();
            #[cfg(any(target_os = "windows", target_os = "linux", test))]
            self.seen.clear();
        }
    }

    pub(super) fn adopt(&mut self, generation: u64, snapshot: &Snapshot) -> bool {
        let sessions = snapshot.sessions.as_deref().unwrap_or_default();
        // An error without a list is not an authoritative empty workspace.
        if generation != self.generation {
            return false;
        }
        let menu_changed = self.menu.adopt(snapshot);
        if snapshot.err.is_some() && sessions.is_empty() {
            return menu_changed;
        }
        let count = sessions
            .iter()
            .filter(|s| {
                !s.archived
                    && snapshot
                        .views
                        .get(&s.id)
                        .is_some_and(|v| v.state == "needs-input")
            })
            .count();
        let changed = self.count != count;
        self.count = count;
        changed || menu_changed
    }

    pub(super) fn disconnected(&mut self, generation: u64) -> bool {
        self.generation == generation && self.menu.disconnected()
    }

    /// Rows that started waiting and have not been notified yet. A session the user is
    /// looking at (`focused`, and selected) is marked seen without a notification, and
    /// stays quiet until its waiting period ends. The Mac's `MoomuxWaitingNotices`
    /// (mac_notifications.m) applies the same rule natively.
    #[cfg(any(target_os = "windows", target_os = "linux", test))]
    fn fresh_notices(&mut self, focused: bool) -> Vec<super::waiting_menu::Row> {
        let mut next = HashSet::new();
        let mut fresh = Vec::new();
        for row in self.menu.online_rows().iter().filter(|row| row.announce) {
            let key = (self.generation, row.since, row.id.clone());
            let on_screen = focused && self.selection.as_deref() == Some(&row.id);
            if !self.seen.contains(&key) && !on_screen {
                fresh.push(row.clone());
            }
            next.insert(key);
        }
        self.seen = next;
        fresh
    }

    fn selectable(&self, generation: u64, id: &str, since: u64) -> bool {
        generation == self.generation && self.menu.selectable(id, since)
    }
}

#[cfg(target_os = "macos")]
extern "C" {
    fn moomux_set_dock_waiting_count(count: usize);
    fn moomux_update_waiting_menu(json: *const u8, length: usize);
    fn moomux_update_waiting_notifications(json: *const u8, length: usize);
}

#[tauri::command]
pub fn set_waiting_selection(
    host: String,
    id: String,
    active: tauri::State<'_, super::ActiveComputer>,
) {
    let mut connections = active.connections.lock().unwrap();
    if connections.host.as_ref() == Some(&host) {
        connections.dock.selection = Some(id);
    }
}

pub(super) fn install(app: &AppHandle) {
    let _ = APP.set(app.clone());
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    desktop::install(app);
    refresh(app);
}

#[tauri::command]
pub async fn set_waiting_menu_emoji(
    app: AppHandle,
    host: String,
    emoji: HashMap<String, String>,
    active: tauri::State<'_, super::ActiveComputer>,
) -> Result<(), String> {
    {
        let mut connections = active.connections.lock().unwrap();
        if connections.host.as_ref() != Some(&host) {
            return Err("Computer has changed".into());
        }
        if connections.dock.menu.emoji == emoji {
            return Ok(());
        }
        connections.dock.menu.emoji = emoji;
    }
    refresh(&app);
    Ok(())
}

// Called by the native menu target on the main thread. Never attach or start
// a session here; selecting the existing pane/details is a frontend action.
#[cfg(target_os = "macos")]
#[no_mangle]
extern "C" fn moomux_select_waiting_session(
    generation: u64,
    since: u64,
    id: *const u8,
    length: usize,
) {
    if id.is_null() {
        return;
    }
    let Ok(id) = std::str::from_utf8(unsafe { std::slice::from_raw_parts(id, length) }) else {
        return;
    };
    select_waiting(None, generation, since, id);
}

#[cfg(target_os = "macos")]
#[no_mangle]
extern "C" fn moomux_select_waiting_notification(bytes: *const u8, length: usize) {
    #[derive(serde::Deserialize)]
    struct Target {
        host: String,
        generation: u64,
        since: u64,
        id: String,
    }
    if bytes.is_null() {
        return;
    }
    let Ok(target) =
        serde_json::from_slice::<Target>(unsafe { std::slice::from_raw_parts(bytes, length) })
    else {
        return;
    };
    select_waiting(
        Some(&target.host),
        target.generation,
        target.since,
        &target.id,
    );
}

fn select_waiting(host: Option<&str>, generation: u64, since: u64, id: &str) {
    let Some(app) = APP.get() else { return };
    let state = app.state::<super::ActiveComputer>();
    let payload = {
        let active = state.connections.lock().unwrap();
        if host.is_some_and(|h| Some(h) != active.host.as_deref())
            || !active.dock.selectable(generation, id, since)
        {
            return;
        }
        serde_json::json!({"host":active.host,"id":id})
    };
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        let _ = window.eval(format!(
            "window.dispatchEvent(new CustomEvent('moomux-select-waiting',{{detail:{payload}}}))"
        ));
    }
}

pub(super) fn refresh(app: &AppHandle) {
    let handle = app.clone();
    // Read at delivery, not when enqueued: a switch or a newer snapshot
    // may already have superseded the notification to the main thread.
    if let Err(error) = app.run_on_main_thread(move || {
        #[cfg(any(target_os = "windows", target_os = "linux"))]
        desktop::update(&handle);
        #[cfg(target_os = "macos")]
        update_mac(&handle);
    }) {
        eprintln!("Could not update the waiting count: {error}");
    }
}

#[cfg(target_os = "macos")]
fn update_mac(handle: &AppHandle) {
    let state = handle.state::<super::ActiveComputer>();
    let (count, menu) = {
        let active = state.connections.lock().unwrap();
        let dock = &active.dock;
        (
            dock.count,
            serde_json::to_vec(&serde_json::json!({
                "count":dock.count, "generation":dock.generation, "menu":dock.menu,
                "host":active.host, "selected":dock.selection
            }))
            .expect("serializable menu"),
        )
    };
    unsafe {
        moomux_set_dock_waiting_count(count);
        moomux_update_waiting_menu(menu.as_ptr(), menu.len());
        moomux_update_waiting_notifications(menu.as_ptr(), menu.len());
    }
}

/// Windows and Ubuntu: a tray icon whose menu lists the waiting sessions (the Mac's menu bar
/// item), and a notification when a session starts waiting (the Mac's banner).
#[cfg(any(target_os = "windows", target_os = "linux"))]
mod desktop {
    use super::*;
    use std::sync::{
        atomic::{AtomicI32, Ordering},
        Mutex,
    };
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::TrayIconBuilder;
    use tauri_plugin_notification::NotificationExt;

    const TRAY: &str = "waiting";
    static NEXT_ID: AtomicI32 = AtomicI32::new(1);
    // Notification id -> (host, watch, since, session id), for the click.
    static TARGETS: Mutex<Vec<(i32, Option<String>, u64, u64, String)>> = Mutex::new(Vec::new());

    pub(super) fn install(app: &AppHandle) {
        let mut tray = TrayIconBuilder::with_id(TRAY).tooltip("Moomux").on_menu_event(|_, event| {
            // Item ids are "<watch>:<since>:<session id>".
            let mut parts = event.id.as_ref().splitn(3, ':');
            if let (Some(generation), Some(since), Some(id)) = (parts.next(), parts.next(), parts.next()) {
                if let (Ok(generation), Ok(since)) = (generation.parse(), since.parse()) {
                    select_waiting(None, generation, since, id);
                }
            }
        });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        if let Err(error) = tray.build(app) {
            eprintln!("Could not create the tray icon: {error}");
        }
        // A click on a notification selects its session. The plugin reports it as a `tap`.
        let _ = app.notification().on_action(|performed| {
            let Some(shown) = performed.notification() else { return };
            if performed.action_id() != "tap" {
                return;
            }
            let mut targets = TARGETS.lock().unwrap();
            if let Some(at) = targets.iter().position(|t| t.0 == shown.id()) {
                let (_, host, generation, since, id) = targets.remove(at);
                drop(targets);
                select_waiting(host.as_deref(), generation, since, &id);
            }
        });
    }

    pub(super) fn update(app: &AppHandle) {
        let state = app.state::<super::super::ActiveComputer>();
        let focused = app
            .get_webview_window("main")
            .is_some_and(|window| window.is_focused().unwrap_or(false));
        let (count, generation, host, rows, emoji, fresh) = {
            let mut active = state.connections.lock().unwrap();
            let host = active.host.clone().filter(|host| !host.is_empty());
            let dock = &mut active.dock;
            let fresh = dock.fresh_notices(focused);
            (
                dock.count,
                dock.generation,
                host,
                dock.menu.online_rows().to_vec(),
                dock.menu.emoji.clone(),
                fresh,
            )
        };
        if let Some(tray) = app.tray_by_id(TRAY) {
            let built = (|| {
                let menu = Menu::new(app)?;
                menu.append(&MenuItem::new(app, format!("{count} waiting"), false, None::<&str>)?)?;
                for row in &rows {
                    let title = match emoji.get(&row.project).filter(|e| !e.is_empty()) {
                        Some(emoji) => format!("{emoji} {} — {}", row.name, row.label),
                        None => format!("{} · {} — {}", row.project, row.name, row.label),
                    };
                    let id = format!("{generation}:{}:{}", row.since, row.id);
                    menu.append(&MenuItem::with_id(app, id, title, true, None::<&str>)?)?;
                }
                menu.append(&PredefinedMenuItem::separator(app)?)?;
                menu.append(&PredefinedMenuItem::quit(app, Some("Quit Moomux"))?)?;
                tray.set_menu(Some(menu))
            })();
            let tooltip = if count == 0 {
                "Moomux".to_owned()
            } else {
                format!("Moomux: {count} waiting")
            };
            if let Err(error) = built.and_then(|_| tray.set_tooltip(Some(tooltip))) {
                eprintln!("Could not update the tray menu: {error}");
            }
            // Ubuntu's tray shows no tooltip, so it shows the count beside the icon instead.
            #[cfg(target_os = "linux")]
            let _ = tray.set_title((count > 0).then(|| count.to_string()));
        }
        // Unity launchers show this badge; other Linux desktops ignore it.
        #[cfg(target_os = "linux")]
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_badge_count((count > 0).then_some(count as i64));
        }
        // Windows: a drawn taskbar overlay with the count, cleared at zero.
        #[cfg(windows)]
        if let Some(window) = app.get_webview_window("main") {
            use crate::waiting_menu::{badge_rgba, BADGE_SIZE};
            let icon = (count > 0)
                .then(|| tauri::image::Image::new_owned(badge_rgba(count), BADGE_SIZE, BADGE_SIZE));
            let _ = window.set_overlay_icon(icon);
        }
        for row in fresh {
            let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
            let place = host.as_deref().map_or(row.project.clone(), |h| format!("{} · {h}", row.project));
            let shown = app
                .notification()
                .builder()
                .id(id)
                .title(&row.name)
                .body(format!("{place} — needs input"))
                .show();
            match shown {
                Ok(()) => {
                    let mut targets = TARGETS.lock().unwrap();
                    // Old entries (never clicked) must not pile up.
                    if targets.len() >= 64 {
                        targets.remove(0);
                    }
                    targets.push((id, host.clone(), generation, row.since, row.id));
                }
                Err(error) => eprintln!("Could not post a notification: {error}"),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn a_waiting_start_notifies_once_and_never_while_on_screen() {
        let mut badge = DockBadge::default();
        let watch = badge.next_watch();
        let mut source = json!({
            "sessions":[{"id":"a","name":"A","project":"P"},{"id":"b","name":"B","project":"P"}],
            "views":{"a":{"state":"needs-input"},"b":{"state":"working"}}
        });
        let adopt = |badge: &mut DockBadge, source: &Value| {
            badge.adopt(watch, &serde_json::from_value(source.clone()).unwrap());
        };
        let ids = |rows: Vec<crate::waiting_menu::Row>| rows.into_iter().map(|r| r.id).collect::<Vec<_>>();
        adopt(&mut badge, &source); // "a" was already waiting: seeded, no notice.
        assert!(ids(badge.fresh_notices(false)).is_empty());
        badge.selection = Some("b".into());
        source["views"]["b"]["state"] = json!("needs-input");
        adopt(&mut badge, &source);
        // "b" is selected and the window is focused: suppressed, and stays suppressed.
        assert!(ids(badge.fresh_notices(true)).is_empty());
        assert!(ids(badge.fresh_notices(false)).is_empty());
        // "a" restarts while the window is in the background: one notice, not two.
        source["views"]["a"]["state"] = json!("working");
        adopt(&mut badge, &source);
        source["views"]["a"]["state"] = json!("needs-input");
        adopt(&mut badge, &source);
        assert_eq!(ids(badge.fresh_notices(false)), ["a"]);
        assert!(ids(badge.fresh_notices(false)).is_empty());
    }

    #[test]
    fn switching_hosts_rejects_a_click_from_an_old_menu_with_identical_ids() {
        let mut attention = DockBadge::default();
        let old = attention.next_watch();
        let snapshot = serde_json::from_value(json!({
            "sessions":[{"id":"same","name":"Session","project":"Demo"}],
            "views":{"same":{"state":"needs-input"}}
        }))
        .unwrap();
        attention.adopt(old, &snapshot);
        assert!(attention.selectable(old, "same", 1));
        attention.switch(true);
        let new = attention.next_watch();
        attention.adopt(new, &snapshot);
        assert!(attention.selectable(new, "same", 1));
        assert!(!attention.selectable(old, "same", 1));
    }

    #[test]
    fn watch_and_host_transitions_drive_only_the_current_dock_count() {
        let mut badge = DockBadge::default();
        let mut watch = badge.next_watch();
        let mut waiting = json!({
            "sessions":[{"id":"a","name":"Selected","project":"One"},
                        {"id":"b","name":"Other","project":"Two"},
                        {"id":"c","name":"Archived","project":"One","archived":true}],
            "views":{"a":{"state":"needs-input"},"b":{"state":"working"},
                     "c":{"state":"needs-input"},"removed":{"state":"needs-input"}}
        });
        fn snapshot(v: &Value) -> Snapshot {
            serde_json::from_value(v.clone()).unwrap()
        }
        let mut updates = Vec::new();
        let record = |badge: &mut DockBadge, watch, v: &Value, updates: &mut Vec<usize>| {
            let previous = badge.count;
            badge.adopt(watch, &snapshot(v));
            if previous != badge.count {
                updates.push(badge.count);
            }
        };
        record(&mut badge, watch, &waiting, &mut updates); // Cold launch already waiting.
        record(&mut badge, watch, &waiting, &mut updates);
        waiting["views"]["b"]["state"] = json!("needs-input");
        record(&mut badge, watch, &waiting, &mut updates);
        waiting["sessions"][0]["archived"] = json!(true);
        record(&mut badge, watch, &waiting, &mut updates); // Views unchanged.
        record(
            &mut badge,
            watch,
            &json!({"views":{},"err":"offline"}),
            &mut updates,
        );
        assert_eq!(updates, [1, 2, 1]);
        assert_eq!(badge.count, 1); // Same-host disconnect/retry retains the last known count.
        let old = watch;
        badge.switch(true);
        assert_eq!(badge.count, 0);
        watch = badge.next_watch();
        assert!(!badge.adopt(old, &snapshot(&waiting)));
        record(&mut badge, watch, &waiting, &mut updates); // Colliding IDs on a second host.
        badge.switch(false);
        assert_eq!(badge.count, 1);
        watch = badge.next_watch();
        waiting["views"]["b"]["state"] = json!("parked");
        record(&mut badge, watch, &waiting, &mut updates);
        waiting["views"]["b"]["state"] = json!("needs-input");
        record(&mut badge, watch, &waiting, &mut updates);
        record(
            &mut badge,
            watch,
            &json!({"views":{}, "sessions":[]}),
            &mut updates,
        );
        assert_eq!(updates, [1, 2, 1, 1, 0, 1, 0]);
    }
}
