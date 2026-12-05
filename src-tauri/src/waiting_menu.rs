use moomux_client::Snapshot;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(super) struct Row {
    pub id: String,
    pub project: String,
    pub name: String,
    pub label: String,
    pub since: u64,
    pub announce: bool,
}

#[derive(Default, Serialize)]
pub(super) struct WaitingMenu {
    online: bool,
    rows: Vec<Row>,
    pub emoji: HashMap<String, String>,
    #[serde(skip)]
    periods: HashMap<String, (u64, bool)>,
    #[serde(skip)]
    nonwaiting: HashSet<String>,
    #[serde(skip)]
    tick: u64,
}

impl WaitingMenu {
    pub fn disconnected(&mut self) -> bool {
        self.periods.clear();
        self.nonwaiting.clear();
        std::mem::take(&mut self.online)
    }

    pub fn adopt(&mut self, snapshot: &Snapshot) -> bool {
        let sessions = snapshot.sessions.as_deref().unwrap_or_default();
        if sessions.is_empty() && snapshot.err.is_some() {
            return self.disconnected();
        }
        self.tick += 1;
        let previous = std::mem::take(&mut self.periods);
        let nonwaiting = std::mem::take(&mut self.nonwaiting);
        let mut rows = Vec::new();
        for session in sessions {
            let Some(view) = snapshot.views.get(&session.id) else {
                continue;
            };
            if view.state != "needs-input" {
                if !view.state.is_empty() {
                    self.nonwaiting.insert(session.id.clone());
                }
                continue;
            }
            let (since, started) = previous
                .get(&session.id)
                .copied()
                .unwrap_or((self.tick, nonwaiting.contains(&session.id)));
            // First sight seeds only. Archiving withdraws the banner; simply
            // unarchiving a still-waiting session isn't a new transition.
            let announce = started && !session.archived;
            self.periods.insert(session.id.clone(), (since, announce));
            if !session.archived {
                rows.push(Row {
                    id: session.id.clone(),
                    project: session.project.clone(),
                    name: session.name.clone(),
                    since,
                    announce,
                    label: if view.label.is_empty() {
                        "needs input".into()
                    } else {
                        view.label.clone()
                    },
                });
            }
        }
        // Stable for rows first observed waiting in the same snapshot.
        rows.sort_by_key(|row| row.since);
        let changed = !self.online || self.rows != rows;
        self.online = true;
        self.rows = rows;
        changed
    }

    /// The rows to show: none while offline.
    #[cfg(any(target_os = "windows", target_os = "linux", test))]
    pub fn online_rows(&self) -> &[Row] {
        if self.online { &self.rows } else { &[] }
    }

    pub fn selectable(&self, id: &str, since: u64) -> bool {
        self.online
            && self
                .rows
                .iter()
                .any(|row| row.id == id && row.since == since)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_known_nonwaiting_to_waiting_is_announceable() {
        let mut menu = WaitingMenu::default();
        let mut source = json!({"sessions":[{"id":"a","name":"A","project":"D"}],"views":{"a":{"state":"needs-input"}}});
        let mut publish = |m: &mut WaitingMenu, state: &str, archived: bool| {
            source["views"]["a"]["state"] = json!(state);
            source["sessions"][0]["archived"] = json!(archived);
            m.adopt(&serde_json::from_value(source.clone()).unwrap());
            m.rows.first().is_some_and(|row| row.announce)
        };
        assert!(!publish(&mut menu, "needs-input", false)); // first sight
        assert!(!publish(&mut menu, "working", false));
        assert!(publish(&mut menu, "needs-input", false));
        assert!(publish(&mut menu, "needs-input", false)); // same token; sink deduplicates
        assert!(!publish(&mut menu, "needs-input", true));
        assert!(!publish(&mut menu, "needs-input", false)); // unarchive is not a start
        assert!(!publish(&mut menu, "working", false));
        menu.disconnected();
        assert!(!publish(&mut menu, "needs-input", false)); // reconnect seeds
        assert!(!publish(&mut menu, "parked", false));
        assert!(publish(&mut menu, "needs-input", false));
    }

    #[test]
    fn waiting_order_and_selection_follow_observed_transitions() {
        let mut source = json!({
            "sessions":[{"id":"a","name":"Alpha","project":"One"},{"id":"b","name":"Beta","project":"Two"},
                        {"id":"c","name":"Archived","project":"One","archived":true}],
            "views":{"a":{"state":"working"},"b":{"state":"needs-input","label":"Waiting for approval"},
                     "c":{"state":"needs-input"},"missing":{"state":"needs-input"}}
        });
        let mut menu = WaitingMenu::default();
        let parse = |value: &serde_json::Value| serde_json::from_value(value.clone()).unwrap();
        menu.adopt(&parse(&source));
        let original = menu.rows[0].since;
        assert!(menu.selectable("b", original));
        assert!(!menu.selectable("missing", original));
        source["views"]["a"]["state"] = json!("needs-input");
        menu.adopt(&parse(&source));
        assert_eq!(
            menu.rows.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            ["b", "a"]
        );
        assert_eq!(menu.rows[0].label, "Waiting for approval");
        source["views"]["b"]["state"] = json!("parked");
        menu.adopt(&parse(&source));
        assert!(!menu.selectable("b", original));
        source["views"]["b"]["state"] = json!("needs-input");
        menu.adopt(&parse(&source));
        assert!(!menu.selectable("b", original));
        let current = menu.rows[1].since;
        assert!(menu.selectable("b", current));
        menu.disconnected();
        assert!(!menu.selectable("b", current));
        source["sessions"] = json!([]);
        menu.adopt(&parse(&source));
        assert!(menu.online && menu.rows.is_empty());
    }
}
