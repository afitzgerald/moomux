use crate::{endpoint, ActiveComputer};
use moomux_client::{ChangeRequest, UnpushedBase};
use serde::Serialize;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::os::unix::ffi::OsStrExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};
use tauri::{State, WebviewWindow};

const PATCH_LIMIT: usize = 4 * 1024 * 1024;
// Ignored paths become literal argv entries. Bound both the command and the file list.
const IGNORED_PATH_BYTES: usize = 64 * 1024;
const IGNORED_FILE_LIMIT: usize = 250;
const PAGE_SIZE: usize = 40;
const CONTEXT_LIMIT: u64 = 1024 * 1024;
const WORKTREE_TTL: Duration = Duration::from_secs(30);

static WORKTREE: tokio::sync::Mutex<Option<(String, String, Instant)>> =
    tokio::sync::Mutex::const_new(None);

#[derive(Serialize)]
struct Commit {
    hash: String,
    parents: Vec<String>,
    refs: Vec<String>,
    author: String,
    email: String,
    timestamp: String,
    subject: String,
}

fn git(root: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(root)
        .args(["--no-pager", "--no-optional-locks"])
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null());
    command
}

fn output(command: &mut Command) -> Result<Vec<u8>, String> {
    let output = command.output().map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(format!(
            "Git: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(output.stdout)
}

// Write stdin from its own thread, so a long list cannot block on a full stdout pipe.
fn output_with_input(command: &mut Command, input: Vec<u8>) -> Result<Vec<u8>, String> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let mut stdin = child.stdin.take().unwrap();
    let writer = std::thread::spawn(move || stdin.write_all(&input));
    let output = child.wait_with_output().map_err(|error| error.to_string())?;
    let written = writer.join().unwrap_or(Ok(()));
    if !output.status.success() {
        return Err(format!("Git: {}", String::from_utf8_lossy(&output.stderr).trim()));
    }
    written.map_err(|error| error.to_string())?;
    Ok(output.stdout)
}

fn resolve(root: &Path, revision: &str) -> Option<String> {
    let bytes = output(git(root).args(["rev-parse", "--verify", "--quiet", revision])).ok()?;
    Some(String::from_utf8_lossy(&bytes).trim().to_owned())
}

fn patch_command(root: &Path) -> Command {
    let mut command = git(root);
    command.args([
        "-c",
        "diff.noprefix=false",
        "-c",
        "diff.mnemonicPrefix=false",
        "diff",
        "--patch",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        "--no-relative",
        "--find-renames",
        "--submodule=short",
        "--ignore-submodules=none",
        "--unified=3",
    ]);
    command
}

fn append_limited(command: &mut Command, bytes: &mut Vec<u8>, limit: usize) -> Result<bool, String> {
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    // Drain stderr on its own thread so a chatty git cannot block on a full pipe.
    let mut stderr = child.stderr.take().unwrap();
    let errors = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stderr.read_to_end(&mut bytes);
        bytes
    });
    let read = child
        .stdout
        .take()
        .unwrap()
        .take((limit - bytes.len() + 1) as u64)
        .read_to_end(bytes);
    let truncated = bytes.len() > limit;
    if truncated || read.is_err() {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|error| error.to_string())?;
    let errors = errors.join().unwrap_or_default();
    read.map_err(|error| error.to_string())?;
    if !truncated && !status.success() {
        let errors = String::from_utf8_lossy(&errors);
        let errors = errors.trim();
        return Err(if errors.is_empty() {
            format!("Git could not read the changes ({status}).")
        } else {
            format!("Git: {errors}")
        });
    }
    Ok(truncated)
}

// Stop at the byte budget and retain only complete file sections.
fn append_patch(command: &mut Command, patch: &mut Vec<u8>) -> Result<bool, String> {
    let start = patch.len();
    let truncated = append_limited(command, patch, PATCH_LIMIT)?;
    if truncated {
        let end = patch[start..PATCH_LIMIT]
            .windows(b"\ndiff --git ".len())
            .rposition(|bytes| bytes == b"\ndiff --git ")
            .map_or(start, |offset| start + offset + 1);
        patch.truncate(end);
    }
    Ok(truncated)
}

// Each parsed file carries its own patch text, so send the whole patch only as
// the fallback for output the parser could not split into files.
fn patch_response(patch: Vec<u8>, truncated: bool, base: &str, revision: Option<&str>) -> Value {
    let patch = String::from_utf8_lossy(&patch);
    let files = hunkwork::parse_git_diff(&patch);
    let patch = if files.is_empty() { Some(patch) } else { None };
    json!({ "ok": true, "hunkwork_files": files,
        "patch": patch, "truncated": truncated, "base_commit": base, "revision": revision })
}

fn empty_tree(root: &Path) -> Result<String, String> {
    let bytes = output(git(root).args(["hash-object", "-t", "tree", "--stdin"]))?;
    Ok(String::from_utf8_lossy(&bytes).trim().to_owned())
}

fn working(root: &Path, include_ignored: bool) -> Result<Value, String> {
    let head = match resolve(root, "HEAD") {
        Some(head) => head,
        None => empty_tree(root)?,
    };
    let untracked = output(git(root).args(["ls-files", "--others", "--exclude-standard", "-z"]))?;
    let mut paths = Vec::new();
    for path in untracked.split(|&byte| byte == 0).filter(|path| !path.is_empty()) {
        // Embedded repositories and submodules are never traversed as untracked files.
        if root
            .join(std::ffi::OsStr::from_bytes(path))
            .symlink_metadata()
            .is_ok_and(|meta| meta.is_file() || meta.is_symlink())
        {
            paths.extend_from_slice(path);
            paths.push(0);
        }
    }
    // Mark untracked files intent-to-add in a throwaway copy of the index, so a
    // single `git diff` shows them as new files without touching the real index.
    let index = if paths.is_empty() { None } else { Some(TempIndex::new(root, paths, false)?) };
    let mut command = patch_command(root);
    if let Some(index) = &index {
        command.env("GIT_INDEX_FILE", &index.0);
    }
    let mut patch = Vec::new();
    let mut truncated = append_patch(command.args([&head, "--"]), &mut patch)?;
    // Generated trees can be huge. Give ordinary changes the full patch budget first.
    let mut ignored = Vec::new();
    if include_ignored && !truncated {
        let mut names = Vec::new();
        truncated = append_limited(
            git(root).args(["ls-files", "--others", "--ignored", "--exclude-standard", "-z"]),
            &mut names,
            IGNORED_PATH_BYTES,
        )?;
        // A partial final path could name a different file or directory.
        if truncated {
            names.truncate(names[..IGNORED_PATH_BYTES].iter().rposition(|&b| b == 0).map_or(0, |i| i + 1));
        }
        // Preserve the ordinary deletion when an ignored copy remains after git rm --cached.
        let deleted = output(git(root).args([
            "diff", "--cached", "--name-only", "--no-renames", "--diff-filter=D", "-z", "--",
        ]))?;
        let deleted: std::collections::HashSet<_> = deleted.split(|&b| b == 0).collect();
        let mut paths = Vec::new();
        for name in names.split(|&byte| byte == 0).filter(|name| !name.is_empty()) {
            if deleted.contains(name) {
                continue;
            }
            if ignored.len() >= IGNORED_FILE_LIMIT {
                truncated = true;
                break;
            }
            let path = std::ffi::OsStr::from_bytes(name);
            if root.join(path).symlink_metadata().is_ok_and(|m| m.is_file() || m.is_symlink()) {
                ignored.push(path.to_owned());
                paths.extend_from_slice(name);
                paths.push(0);
            }
        }
        if !paths.is_empty() {
            let index = TempIndex::new(root, paths, true)?;
            truncated |= append_patch(
                patch_command(root)
                    .env("GIT_INDEX_FILE", &index.0)
                    .env("GIT_LITERAL_PATHSPECS", "1")
                    .arg("--")
                    .args(&ignored),
                &mut patch,
            )?;
        }
    }
    let mut result = patch_response(patch, truncated, &head, None);
    result["supports_ignored"] = json!(true);
    result["ignored_paths"] = json!(ignored.iter().map(|path| path.to_string_lossy()).collect::<Vec<_>>());
    Ok(result)
}

struct TempIndex(PathBuf);

impl TempIndex {
    fn new(root: &Path, nul_paths: Vec<u8>, ignored: bool) -> Result<Self, String> {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let index = Self(std::env::temp_dir().join(format!(
            "moomux-changes-index-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        )));
        let real = output(git(root).args(["rev-parse", "--git-path", "index"]))?;
        let real = root.join(std::ffi::OsStr::from_bytes(real.trim_ascii_end()));
        if real.is_file() {
            std::fs::copy(&real, &index.0).map_err(|error| error.to_string())?;
        }
        output_with_input(
            git(root).env("GIT_INDEX_FILE", &index.0).args([
                "--literal-pathspecs",
                "-c",
                "core.splitIndex=false",
                "add",
                "--intent-to-add",
                "--pathspec-from-file=-",
                "--pathspec-file-nul",
            ]).args(ignored.then_some("--force")),
            nul_paths,
        )?;
        Ok(index)
    }
}

impl Drop for TempIndex {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn commits(
    root: &Path,
    offset: usize,
    unpushed: bool,
    pinned: Option<&str>,
    unpushed_base: Option<UnpushedBase>,
) -> Result<Value, String> {
    if pinned.is_some_and(|hash| !valid_hash(hash)) {
        return Err("Invalid history revision.".into());
    }
    let Some(head) = resolve(root, &format!("{}^{{commit}}", pinned.unwrap_or("HEAD"))) else {
        if pinned.is_some() {
            return Err("History revision is no longer available.".into());
        }
        return Ok(json!({ "commits": [], "more": false, "basis": "No commits yet." }));
    };
    let mut command = git(root);
    command
        .args([
            "log",
            "--no-show-signature",
            "--topo-order",
            "--decorate=full",
            "-z",
            "--format=%H%x00%P%x00%D%x00%an%x00%ae%x00%at%x00%s",
        ])
        .arg(format!("--skip={offset}"))
        .arg(format!("--max-count={}", PAGE_SIZE + 1))
        .arg(&head);
    let base = if unpushed {
        Some(match unpushed_base {
            Some(base) => base,
            None => match resolve(root, "@{upstream}") {
                Some(upstream) => UnpushedBase::Upstream(upstream),
                None => {
                    let refs = output(git(root).args([
                        "for-each-ref",
                        "--format=%(objectname)",
                        "refs/remotes",
                    ]))?;
                    let mut hashes: Vec<_> = String::from_utf8_lossy(&refs)
                        .lines()
                        .map(String::from)
                        .collect();
                    hashes.sort_unstable();
                    hashes.dedup();
                    UnpushedBase::Remotes(hashes)
                }
            },
        })
    } else {
        None
    };
    let (exclude, basis): (&[String], _) = match &base {
        None => (&[], "Commits reachable from this worktree’s HEAD."),
        Some(UnpushedBase::Upstream(hash)) => (
            std::slice::from_ref(hash),
            "Commits absent from the configured upstream, as of the last fetch.",
        ),
        Some(UnpushedBase::Remotes(hashes)) if hashes.is_empty() => {
            (&[], "No remote-tracking refs. Showing all local commits.")
        }
        Some(UnpushedBase::Remotes(hashes)) => (
            hashes,
            "No upstream is available. Showing commits absent from all local remote-tracking refs.",
        ),
    };
    if exclude.iter().any(|hash| !valid_hash(hash)) {
        return Err("Invalid unpushed comparison revision.".into());
    }
    // Exclusions go on stdin: one per remote branch can pass the argument size limit.
    let exclusions = exclude.iter().map(|hash| format!("^{hash}\n")).collect::<String>();
    let bytes = output_with_input(command.args(["--stdin", "--"]), exclusions.into_bytes())?;
    let fields = bytes
        .strip_suffix(&[0])
        .unwrap_or(&bytes)
        .split(|&byte| byte == 0)
        .collect::<Vec<_>>();
    let (records, _) = fields.as_chunks::<7>();
    let commits = records
        .iter()
        .take(PAGE_SIZE)
        .map(
            |[hash, parents, refs, author, email, timestamp, subject]| Commit {
                hash: String::from_utf8_lossy(hash).into_owned(),
                parents: String::from_utf8_lossy(parents)
                    .split_whitespace()
                    .map(String::from)
                    .collect(),
                refs: String::from_utf8_lossy(refs)
                    .split(", ")
                    .filter(|name| !name.is_empty())
                    .map(String::from)
                    .collect(),
                author: String::from_utf8_lossy(author).into_owned(),
                email: String::from_utf8_lossy(email).into_owned(),
                timestamp: String::from_utf8_lossy(timestamp).into_owned(),
                subject: String::from_utf8_lossy(subject).into_owned(),
            },
        )
        .collect::<Vec<_>>();
    Ok(
        json!({ "commits": commits, "more": records.len() > PAGE_SIZE, "basis": basis,
        "head": head, "unpushed_base": base }),
    )
}

fn valid_hash(hash: &str) -> bool {
    matches!(hash.len(), 40 | 64) && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn commit_patch(root: &Path, hash: &str) -> Result<Value, String> {
    if !valid_hash(hash) {
        return Err("Invalid commit ID.".into());
    }
    let commit = resolve(root, &format!("{hash}^{{commit}}")).ok_or("Commit unavailable.")?;
    let parent = match resolve(root, &format!("{commit}^1")) {
        Some(parent) => parent,
        None => {
            let object = output(git(root).args(["cat-file", "commit", &commit]))?;
            if object
                .split(|&byte| byte == b'\n')
                .take_while(|line| !line.is_empty())
                .any(|line| line.starts_with(b"parent "))
            {
                return Err("The commit’s parent is unavailable in this repository.".into());
            }
            empty_tree(root)?
        }
    };
    let mut patch = Vec::new();
    let truncated = append_patch(
        patch_command(root).args([&parent, &commit, "--"]),
        &mut patch,
    )?;
    let mut result = patch_response(patch, truncated, &parent, Some(&commit));
    if let Ok(message) = output(git(root).args(["log", "-1", "--no-show-signature", "--format=%b", &commit, "--"])) {
        let body: String = String::from_utf8_lossy(&message)
            .trim()
            .chars()
            .take(8000)
            .collect();
        result["message"] = json!(body);
    }
    Ok(result)
}

// The diff between two commits, always old to new. One that descends from the
// other is the newer; unrelated commits go by committer date.
fn range_patch(root: &Path, first: &str, second: &str) -> Result<Value, String> {
    if !valid_hash(first) || !valid_hash(second) {
        return Err("Invalid commit ID.".into());
    }
    let find = |hash: &str| resolve(root, &format!("{hash}^{{commit}}")).ok_or("Commit unavailable.");
    let (a, b) = (find(first)?, find(second)?);
    if a == b {
        return Err("Choose two different commits.".into());
    }
    let descends = |old: &str, new: &str| {
        output(git(root).args(["merge-base", "--is-ancestor", old, new])).is_ok()
    };
    let time = |hash: &str| -> i64 {
        output(git(root).args(["log", "-1", "--no-show-signature", "--format=%ct", hash, "--"]))
            .ok()
            .and_then(|bytes| String::from_utf8_lossy(&bytes).trim().parse().ok())
            .unwrap_or(0)
    };
    let swapped = if descends(&a, &b) {
        false
    } else if descends(&b, &a) {
        true
    } else {
        time(&b) < time(&a)
    };
    let (from, to) = if swapped { (b, a) } else { (a, b) };
    let mut patch = Vec::new();
    let truncated = append_patch(patch_command(root).args([&from, &to, "--"]), &mut patch)?;
    Ok(patch_response(patch, truncated, &from, Some(&to)))
}

fn context_blob(root: &Path, object: &str) -> Result<Vec<u8>, String> {
    let size = output(git(root).args(["cat-file", "-s", object]))?;
    let size = String::from_utf8_lossy(&size)
        .trim()
        .parse::<u64>()
        .map_err(|error| error.to_string())?;
    if size > CONTEXT_LIMIT {
        return Err("File is too large to reveal context.".into());
    }
    output(git(root).args(["cat-file", "blob", object]))
}

fn context(
    root: &Path,
    base: &str,
    revision: Option<&str>,
    path: &str,
    old_path: &str,
) -> Result<Value, String> {
    let valid_path = |value: &str| {
        !value.is_empty()
            && value.split('/').all(|part| {
                !part.is_empty()
                    && matches!(
                        Path::new(part).components().next(),
                        Some(Component::Normal(_))
                    )
                    && !part.contains('\0')
            })
    };
    if !valid_hash(base)
        || revision.is_some_and(|hash| !valid_hash(hash))
        || !valid_path(path)
        || !valid_path(old_path)
    {
        return Err("Invalid context file or revision.".into());
    }
    let before = context_blob(root, &format!("{base}:{old_path}"))?;
    let after = if let Some(hash) = revision {
        context_blob(root, &format!("{hash}:{path}"))?
    } else {
        let root = root.canonicalize().map_err(|error| error.to_string())?;
        let full = root.join(path);
        if !full.is_file() || full.canonicalize().ok().as_ref() != Some(&full) {
            return Err("Worktree file is unavailable.".into());
        }
        if full.metadata().map_err(|error| error.to_string())?.len() > CONTEXT_LIMIT {
            return Err("File is too large to reveal context.".into());
        }
        // The diff compares Git's clean-filtered content (eol conversion, LFS
        // pointers), so store the file through the same filters and read it back.
        let hash = output(git(&root).args(["hash-object", "-w", "--", path]))?;
        context_blob(&root, String::from_utf8_lossy(&hash).trim())?
    };
    if after.len() as u64 > CONTEXT_LIMIT {
        return Err("File is too large to reveal context.".into());
    }
    let text =
        |bytes| String::from_utf8(bytes).map_err(|_| "Context is only available for UTF-8 text.");
    Ok(json!({ "before": text(before)?, "after": text(after)? }))
}

#[tauri::command]
pub async fn local_changes(
    window: WebviewWindow,
    active: State<'_, ActiveComputer>,
    id: String,
    request: ChangeRequest,
) -> Result<Value, String> {
    crate::require_main_window(&window, "Only the local desktop can read Git changes.")?;
    // Hold the computer-switch barrier only while the session ID is resolved on the
    // local core. The Git reads below touch only this Mac's filesystem.
    let operation = active.operations.read().await;
    if active.connections.lock().unwrap().host.as_deref() != Some("") {
        return Err("Changes can only read a session on this Mac.".into());
    }
    let worktree = {
        // Opening Changes sends three requests at once. Holding this lock across the
        // lookup lets them share one Sessions call, and later clicks reuse it. The
        // cache holds one session for WORKTREE_TTL; a worktree removed meanwhile
        // fails the is_dir check below.
        let mut cached = WORKTREE.lock().await;
        match &*cached {
            Some((cached_id, path, at)) if *cached_id == id && at.elapsed() < WORKTREE_TTL => {
                path.clone()
            }
            _ => {
                let path = endpoint("")?
                    .sessions()
                    .await
                    .map_err(|error| error.to_string())?
                    .into_iter()
                    .find(|session| session.id == id)
                    .and_then(|session| session.worktree_path)
                    .ok_or("The selected session has no local worktree.")?;
                *cached = Some((id.clone(), path.clone(), Instant::now()));
                path
            }
        }
    };
    drop(operation);
    tokio::task::spawn_blocking(move || {
        let root = Path::new(&worktree);
        if !root.is_absolute() || !root.is_dir() {
            return Err("The local worktree is unavailable.".into());
        }
        match request {
            ChangeRequest::Working { include_ignored } => working(root, include_ignored),
            ChangeRequest::Unpushed {
                offset,
                head,
                unpushed_base,
            } => commits(root, offset, true, head.as_deref(), unpushed_base),
            ChangeRequest::History { offset, head } => {
                commits(root, offset, false, head.as_deref(), None)
            }
            ChangeRequest::Commit { hash } => commit_patch(root, &hash),
            ChangeRequest::Range { from, to } => range_patch(root, &from, &to),
            ChangeRequest::Context {
                base,
                revision,
                path,
                old_path,
            } => context(root, &base, revision.as_deref(), &path, &old_path),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn patch_text(result: &Value) -> String {
        result["hunkwork_files"].as_array().unwrap().iter()
            .map(|file| file["patch"].as_str().unwrap()).collect()
    }

    #[test]
    fn separates_working_changes_from_commit_history() {
        let temp =
            output(Command::new("mktemp").args(["-d", "/tmp/moomux-changes.XXXXXXXX"])).unwrap();
        let root = PathBuf::from(String::from_utf8(temp).unwrap().trim());
        struct TempDir(PathBuf);
        impl Drop for TempDir {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let temp = TempDir(root);
        let root = temp.0.as_path();
        let run = |args: &[&str]| {
            let bytes = output(git(root).args(args)).unwrap();
            String::from_utf8(bytes).unwrap().trim().to_owned()
        };
        run(&["init", "-q", "-b", "topic"]);
        run(&["config", "user.name", "Fixture"]);
        run(&["config", "user.email", "fixture@example.invalid"]);
        let write = |path: &str, text: &str| fs::write(root.join(path), text).unwrap();
        write("config.toml", "timeout = 10\n");
        run(&["add", "config.toml"]);
        assert!(patch_text(&working(root, false).unwrap()).contains("+timeout = 10"));
        let tree = run(&["write-tree"]);
        let seed = run(&["commit-tree", &tree, "-m", "Initial configuration"]);
        run(&["update-ref", "HEAD", &seed]);
        run(&["update-ref", "refs/remotes/origin/topic", &seed]);
        run(&["update-ref", "refs/tags/v1", &seed]);
        run(&[
            "config",
            "remote.origin.fetch",
            "+refs/heads/*:refs/remotes/origin/*",
        ]);
        run(&["config", "branch.topic.remote", "origin"]);
        run(&["config", "branch.topic.merge", "refs/heads/topic"]);
        write("config.toml", "timeout = 20\n");
        run(&["add", "config.toml"]);
        let tree = run(&["write-tree"]);
        let local = run(&[
            "commit-tree",
            &tree,
            "-p",
            &seed,
            "-m",
            "Increase timeout",
            "-m",
            "Keep slower connections from timing out.",
        ]);
        run(&["update-ref", "HEAD", &local]);
        write("config.toml", "timeout = 30\n");
        run(&["add", "config.toml"]);
        write("config.toml", "timeout = 40\n");
        write("notes to review.md", "# New notes\n");

        let index = fs::read(root.join(".git/index")).unwrap();
        write(".git/info/exclude", "*.local\ncache/\n");
        write(".env.local", "ignored setting\n");
        fs::create_dir(root.join("cache")).unwrap();
        write("cache/a [1]", "ignored cache\n");
        let patch = working(root, false).unwrap();
        assert!(!patch_text(&patch).contains("ignored"));
        let with_ignored = working(root, true).unwrap();
        assert_eq!(with_ignored["ignored_paths"], json!([".env.local", "cache/a [1]"]));
        assert!(patch_text(&with_ignored).contains("+ignored setting"));
        assert!(patch_text(&with_ignored).contains("+ignored cache"));
        assert!(patch_text(&with_ignored).starts_with(&patch_text(&patch)));
        for i in 0..IGNORED_FILE_LIMIT {
            write(&format!("cache/generated-{i}"), "generated\n");
        }
        let limited = working(root, true).unwrap();
        assert_eq!(limited["truncated"], true);
        assert_eq!(limited["ignored_paths"].as_array().unwrap().len(), IGNORED_FILE_LIMIT);
        assert!(patch_text(&limited).starts_with(&patch_text(&patch)));
        assert_eq!(fs::read(root.join(".git/index")).unwrap(), index);
        assert!(patch_text(&patch).contains("-timeout = 20\n+timeout = 40"));
        assert_eq!(patch["hunkwork_files"][1]["path"], "notes to review.md");
        assert_eq!(patch["hunkwork_files"][1]["status"], "added");
        // Parsed files carry their own patch text; the raw patch is only a fallback.
        assert!(patch["patch"].is_null());
        let history = commits(root, 0, false, None, None).unwrap();
        assert_eq!(history["head"], local);
        assert_eq!(history["commits"][0]["hash"], local);
        assert_eq!(history["commits"][0]["parents"], json!([seed]));
        assert_eq!(history["commits"][0]["email"], "fixture@example.invalid");
        assert!(history["commits"][0]["refs"]
            .as_array()
            .unwrap()
            .contains(&json!("HEAD -> refs/heads/topic")));
        assert_eq!(history["commits"][1]["hash"], seed);
        assert!(history["commits"][1]["refs"]
            .as_array()
            .unwrap()
            .contains(&json!("tag: refs/tags/v1")));
        assert_eq!(
            commits(root, 0, false, Some(&seed), None).unwrap()["commits"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            commits(root, 0, true, None, None).unwrap()["commits"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let local_patch = commit_patch(root, &local).unwrap();
        assert!(patch_text(&local_patch).contains("-timeout = 10\n+timeout = 20"));
        assert_eq!(patch["base_commit"], local);
        assert_eq!(local_patch["base_commit"], seed);
        assert_eq!(local_patch["revision"], local);
        assert_eq!(
            local_patch["message"],
            "Keep slower connections from timing out."
        );
        // A range reads old to new whichever way round the two commits are given.
        for (first, second) in [(&seed, &local), (&local, &seed)] {
            let range = range_patch(root, first, second).unwrap();
            assert_eq!((range["base_commit"].as_str(), range["revision"].as_str()), (Some(seed.as_str()), Some(local.as_str())));
            assert!(patch_text(&range).contains("-timeout = 10\n+timeout = 20"));
        }
        assert!(range_patch(root, &local, &local).is_err());
        assert!(range_patch(root, "HEAD", &seed).is_err());
        assert_eq!(
            context(root, &seed, Some(&local), "config.toml", "config.toml").unwrap(),
            json!({ "before": "timeout = 10\n", "after": "timeout = 20\n" })
        );
        assert_eq!(
            context(root, &local, None, "config.toml", "config.toml").unwrap(),
            json!({ "before": "timeout = 20\n", "after": "timeout = 40\n" })
        );
        assert!(context(root, &local, None, "../config.toml", "config.toml").is_err());
        // The worktree side matches the diff's clean-filtered text, not the CRLF bytes.
        run(&["config", "core.autocrlf", "true"]);
        write("config.toml", "timeout = 40\r\n");
        assert_eq!(
            context(root, &local, None, "config.toml", "config.toml").unwrap()["after"],
            "timeout = 40\n"
        );
        run(&["config", "--unset", "core.autocrlf"]);
        write("config.toml", "timeout = 40\n");
        assert_eq!(
            commit_patch(root, &seed).unwrap()["hunkwork_files"][0]["status"],
            "added"
        );
        assert_eq!(fs::read(root.join(".git/index")).unwrap(), index);

        let shallow = root.join("shallow");
        output(
            git(root)
                .args(["clone", "-q", "--depth=1"])
                .arg(format!("file://{}", root.display()))
                .arg(&shallow),
        )
        .unwrap();
        assert!(commit_patch(&shallow, &local)
            .unwrap_err()
            .contains("parent is unavailable"));

        let mut tip = local.clone();
        for _ in 0..PAGE_SIZE {
            tip = run(&["commit-tree", &tree, "-p", &tip, "-m", "Local edit"]);
        }
        run(&["update-ref", "HEAD", &tip]);
        let upstream_page = commits(root, 0, true, None, None).unwrap();
        run(&["branch", "--unset-upstream"]);
        let remote_page = commits(root, 0, true, None, None).unwrap();
        run(&["update-ref", "refs/remotes/origin/topic", &tip]);
        assert_eq!(
            commits(root, 0, true, None, None).unwrap()["commits"],
            json!([])
        );
        for page in [upstream_page, remote_page] {
            assert_eq!(page["head"], tip);
            assert_eq!(page["more"], true);
            let base = serde_json::from_value(page["unpushed_base"].clone()).unwrap();
            let older = commits(root, PAGE_SIZE, true, Some(&tip), Some(base)).unwrap();
            assert_eq!(older["commits"][0]["hash"], local);
            assert_eq!(older["commits"].as_array().unwrap().len(), 1);
            assert_eq!(older["more"], false);
        }

        // A staged deletion can leave an ignored copy at the same path.
        run(&["update-index", "--force-remove", "config.toml"]);
        write(".git/info/exclude", "config.toml\n");
        let removed = working(root, true).unwrap();
        let rows: Vec<_> = removed["hunkwork_files"].as_array().unwrap().iter()
            .filter(|file| file["path"] == "config.toml").collect();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["status"], "removed");
    }
}
