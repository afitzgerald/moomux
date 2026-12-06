//! Which sessions on which computers newly need input, and which stopped needing it.
//! Both phones notify by these rules: Android through phone_refresh.rs's JNI functions, the
//! iPhone through its C functions (PhoneRefresh.swift).

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// One session row from a computer's snapshot (`phone_refresh::rows`).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Row {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub project: String,
    #[serde(default)]
    pub archived: bool,
    pub waiting: bool,
}

#[derive(Default, Serialize, Deserialize)]
pub struct Ledger {
    /// The rows each computer had at its last read.
    previous: HashMap<String, HashMap<String, Row>>,
}

pub struct Change {
    /// Rows that went from not waiting to waiting: one notification each.
    pub started: Vec<Row>,
    /// Sessions whose notification should go: they stopped waiting or were archived.
    pub ended: Vec<String>,
}

impl Ledger {
    /// Forget computers that are no longer saved. Returns the tags of their notifications.
    pub fn keep(&mut self, hosts: &HashSet<String>) -> Vec<String> {
        let mut gone = Vec::new();
        self.previous.retain(|host, rows| {
            let keep = hosts.contains(host);
            if !keep {
                gone.extend(rows.values().filter(|row| row.waiting && !row.archived).map(|row| tag(host, &row.id)));
            }
            keep
        });
        gone.sort();
        gone
    }

    /// Record a computer's rows. A session notifies only after it was seen not waiting, so
    /// the first read of a computer (or after a cold start) never sends a burst of stale banners.
    pub fn apply(&mut self, host: &str, rows: Vec<Row>) -> Change {
        let old = self.previous.remove(host).unwrap_or_default();
        let now: HashMap<String, Row> = rows.into_iter().map(|row| (row.id.clone(), row)).collect();
        let shown = |row: &Row| row.waiting && !row.archived;
        let mut started: Vec<Row> = now
            .values()
            .filter(|row| shown(row) && old.get(&row.id).is_some_and(|before| !before.waiting))
            .cloned()
            .collect();
        let mut ended: Vec<String> = old
            .values()
            .filter(|before| shown(before) && !now.get(&before.id).is_some_and(shown))
            .map(|before| before.id.clone())
            .collect();
        started.sort_by(|a, b| a.id.cmp(&b.id));
        ended.sort();
        self.previous.insert(host.to_owned(), now);
        Change { started, ended }
    }

    /// Sessions waiting across all computers: the badge count.
    pub fn waiting(&self) -> usize {
        self.previous.values().flat_map(|rows| rows.values()).filter(|row| row.waiting && !row.archived).count()
    }
}

/// The phone's saved computers and ledger: what a background poll starts from.
#[derive(Default, Serialize, Deserialize)]
pub struct Store {
    pub hosts: Vec<String>,
    #[serde(default)]
    pub names: HashMap<String, String>,
    #[serde(default)]
    pub ledger: Ledger,
    /// Bumped when a computer is added and by each foreground snapshot. A background read
    /// begun before the bump is stale: it must not overwrite a newer foreground snapshot or
    /// bring back a forgotten computer.
    #[serde(default)]
    revisions: HashMap<String, u64>,
    #[serde(default)]
    serial: u64,
}

/// One notification to post, keyed by `tag` so a later poll can cancel it.
#[derive(Debug, PartialEq, Serialize)]
pub struct Post {
    pub tag: String,
    pub host: String,
    pub id: String,
    pub title: String,
    pub subtitle: String,
}

/// What a poll asks the platform to do.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Poll {
    pub post: Vec<Post>,
    pub cancel: Vec<String>,
    /// Sessions waiting across all computers: the badge.
    pub waiting: usize,
}

pub fn tag(host: &str, id: &str) -> String {
    format!("phone-wait\n{host}\n{id}")
}

impl Store {
    /// Save the computers. Returns the forgotten computers' notifications to cancel.
    pub fn save_hosts(&mut self, hosts: Vec<String>, names: HashMap<String, String>) -> Poll {
        let cancel = self.ledger.keep(&hosts.iter().cloned().collect());
        self.revisions.retain(|host, _| hosts.contains(host));
        for host in &hosts {
            if !self.revisions.contains_key(host) {
                self.serial += 1;
                self.revisions.insert(host.clone(), self.serial);
            }
        }
        self.hosts = hosts;
        self.names = names;
        Poll { post: Vec::new(), cancel, waiting: self.ledger.waiting() }
    }

    /// The saved computers and their revisions, taken as a background poll begins.
    pub fn begin(&self) -> Vec<(String, u64)> {
        self.hosts.iter().map(|host| (host.clone(), self.revisions.get(host).copied().unwrap_or(0))).collect()
    }

    /// Whether a background read of `host` begun at `revision` may still be recorded.
    pub fn current(&self, host: &str, revision: u64) -> bool {
        self.hosts.iter().any(|saved| saved == host) && self.revisions.get(host).copied().unwrap_or(0) == revision
    }

    /// A foreground snapshot while the app is on screen: record it, so a later poll does not
    /// notify what was seen, and notify sessions that start waiting, except the one on screen.
    pub fn foreground(&mut self, host: &str, rows: Vec<Row>, visible: Option<&str>) -> Poll {
        let mut revision = 0;
        if self.hosts.iter().any(|saved| saved == host) {
            self.serial += 1;
            self.revisions.insert(host.to_owned(), self.serial);
            revision = self.serial;
        }
        let mut poll = self.apply_reads(vec![(host.to_owned(), revision, Some(rows))]);
        poll.post.retain(|post| post.host != host || Some(post.id.as_str()) != visible);
        poll
    }

    /// A background poll's reads: each saved computer with the revision `begin` gave it,
    /// and its rows (None: it did not answer).
    pub fn apply_reads(&mut self, reads: Vec<(String, u64, Option<Vec<Row>>)>) -> Poll {
        let mut poll = Poll::default();
        for (host, revision, rows) in reads {
            // Did not answer, removed while the poll ran, or seen in the foreground since.
            let Some(rows) = rows.filter(|_| self.current(&host, revision)) else { continue };
            let change = self.ledger.apply(&host, rows);
            let computer = self.names.get(&host).cloned().unwrap_or_else(|| host.clone());
            poll.cancel.extend(change.ended.iter().map(|id| tag(&host, id)));
            poll.post.extend(change.started.into_iter().map(|row| Post {
                tag: tag(&host, &row.id),
                host: host.clone(),
                subtitle: subtitle(&row.project, &computer, self.hosts.len()),
                title: row.name,
                id: row.id,
            }));
        }
        poll.waiting = self.ledger.waiting();
        poll
    }
}

/// The notification subtitle: the project, plus the computer's name once more than one
/// computer is saved.
pub fn subtitle(project: &str, computer: &str, computers: usize) -> String {
    match (computers > 1, project.is_empty()) {
        (false, _) => project.to_owned(),
        (true, true) => computer.to_owned(),
        (true, false) => format!("{project} · {computer}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, waiting: bool) -> Row {
        Row { id: id.into(), name: id.to_uppercase(), project: "Demo".into(), archived: false, waiting }
    }

    #[test]
    fn notifies_only_a_transition_into_waiting() {
        let mut ledger = Ledger::default();
        // First read: already waiting, but never seen otherwise, so no banner.
        let first = ledger.apply("studio", vec![row("a", true), row("b", false)]);
        assert!(first.started.is_empty() && first.ended.is_empty());
        // b starts waiting; a keeps waiting.
        let second = ledger.apply("studio", vec![row("a", true), row("b", true)]);
        assert_eq!(second.started.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["b"]);
        assert!(second.ended.is_empty());
        assert_eq!(ledger.waiting(), 2);
        // a is answered, b is archived, c appears waiting (new rows do not notify).
        let mut archived = row("b", true);
        archived.archived = true;
        let third = ledger.apply("studio", vec![row("a", false), archived, row("c", true)]);
        assert!(third.started.is_empty());
        assert_eq!(third.ended, ["a", "b"]);
        assert_eq!(ledger.waiting(), 1);
    }

    #[test]
    fn computers_are_independent_and_forgotten_ones_drop_out() {
        let mut ledger = Ledger::default();
        ledger.apply("studio", vec![row("a", false)]);
        ledger.apply("laptop", vec![row("a", false)]);
        assert_eq!(ledger.apply("laptop", vec![row("a", true)]).started.len(), 1);
        assert!(ledger.apply("studio", vec![row("a", false)]).started.is_empty());
        ledger.keep(&HashSet::from(["studio".to_owned()]));
        // laptop was forgotten: its next read is a first read again.
        assert!(ledger.apply("laptop", vec![row("a", true)]).started.is_empty());
    }

    #[test]
    fn a_poll_posts_new_waits_cancels_answered_ones_and_skips_missing_computers() {
        let mut store = Store::default();
        store.save_hosts(vec!["studio".into(), "laptop".into()], HashMap::from([("studio".into(), "Studio".into())]));
        // The app saw both computers in the foreground first.
        store.foreground("studio", vec![row("a", false), row("b", true)], None);
        store.foreground("laptop", vec![row("c", false)], None);
        store.foreground("forgotten", vec![row("z", false)], None);
        let begun = store.begin();
        assert_eq!(begun.iter().map(|(host, _)| host.as_str()).collect::<Vec<_>>(), ["studio", "laptop"]);
        let poll = store.apply_reads(vec![
            ("studio".into(), begun[0].1, Some(vec![row("a", true), row("b", false)])),
            ("laptop".into(), begun[1].1, None), // did not answer
            ("forgotten".into(), 0, Some(vec![row("z", true)])),
        ]);
        assert_eq!(poll.post, vec![Post {
            tag: tag("studio", "a"), host: "studio".into(), id: "a".into(),
            title: "A".into(), subtitle: "Demo · Studio".into(),
        }]);
        assert_eq!(poll.cancel, vec![tag("studio", "b")]);
        assert_eq!(poll.waiting, 1);
        // Store round-trips through JSON, as both phones keep it in a file.
        let mut saved: Store = serde_json::from_str(&serde_json::to_string(&store).unwrap()).unwrap();
        assert_eq!(saved.hosts, store.hosts);
        assert_eq!(saved.ledger.waiting(), 1);
        // The rows survive a cold start: a session that starts waiting while the app was not
        // running notifies on the first poll after it (the iPhone used to forget them).
        let begun = saved.begin();
        let poll = saved.apply_reads(vec![("laptop".into(), begun[1].1, Some(vec![row("c", true)]))]);
        assert_eq!(poll.post.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["c"]);
    }

    #[test]
    fn a_stale_background_read_is_dropped() {
        let mut store = Store::default();
        store.save_hosts(vec!["studio".into()], HashMap::new());
        store.foreground("studio", vec![row("a", false)], None);
        let begun = store.begin();
        // The app came back and saw a waiting while the poll ran.
        store.foreground("studio", vec![row("a", true)], None);
        let late = store.apply_reads(vec![("studio".into(), begun[0].1, Some(vec![row("a", false)]))]);
        assert!(late.post.is_empty() && late.cancel.is_empty());
        assert_eq!(late.waiting, 1);
        // Forgotten and saved again while the poll ran: still stale.
        let begun = store.begin();
        store.save_hosts(Vec::new(), HashMap::new());
        store.save_hosts(vec!["studio".into()], HashMap::new());
        assert!(!store.current("studio", begun[0].1));
        let fresh = store.begin();
        assert!(store.current("studio", fresh[0].1));
    }

    #[test]
    fn forgetting_a_computer_cancels_its_notifications() {
        let mut store = Store::default();
        store.save_hosts(vec!["studio".into(), "laptop".into()], HashMap::new());
        let mut archived = row("c", true);
        archived.archived = true;
        store.foreground("studio", vec![row("a", true), row("b", false), archived], None);
        store.foreground("laptop", vec![row("d", true)], None);
        let poll = store.save_hosts(vec!["laptop".into()], HashMap::new());
        assert_eq!(poll.cancel, vec![tag("studio", "a")]);
        assert!(poll.post.is_empty());
        assert_eq!(poll.waiting, 1);
    }

    #[test]
    fn a_foreground_snapshot_notifies_except_the_session_on_screen() {
        let mut store = Store::default();
        store.save_hosts(vec!["studio".into()], HashMap::new());
        store.foreground("studio", vec![row("a", false), row("b", false)], None);
        let poll = store.foreground("studio", vec![row("a", true), row("b", true)], Some("b"));
        assert_eq!(poll.post.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["a"]);
        // b is recorded as waiting all the same: a later poll does not notify it either.
        let begun = store.begin();
        assert!(store.apply_reads(vec![("studio".into(), begun[0].1, Some(vec![row("a", true), row("b", true)]))]).post.is_empty());
        // An unsaved computer is not recorded and posts nothing.
        let other = store.foreground("other", vec![row("x", true)], None);
        assert!(other.post.is_empty() && other.cancel.is_empty());
    }

    #[test]
    fn subtitle_names_the_computer_only_when_several_are_saved() {
        assert_eq!(subtitle("Demo", "Studio", 1), "Demo");
        assert_eq!(subtitle("Demo", "Studio", 2), "Demo · Studio");
        assert_eq!(subtitle("", "Studio", 2), "Studio");
    }
}
