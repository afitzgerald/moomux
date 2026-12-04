use super::mac_waiting_menu::WaitingMenu;
use moomux_client::Snapshot;
use std::{collections::HashMap, sync::OnceLock};
use tauri::{AppHandle, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();

#[derive(Default)]
pub(super) struct DockBadge {
    generation: u64,
    count: usize,
    menu: WaitingMenu,
    selection: Option<String>,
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

    fn selectable(&self, generation: u64, id: &str, since: u64) -> bool {
        generation == self.generation && self.menu.selectable(id, since)
    }
}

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
    }) {
        eprintln!("Could not update Dock badge: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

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
