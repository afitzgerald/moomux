use crate::{endpoint, ActiveComputer};
use moomux_client::Endpoint;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use tauri::{State, WebviewWindow};

fn resolve(tool: &str) -> Result<PathBuf, String> {
    fn executable(path: &Path) -> bool {
        path.metadata().is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    let path = Path::new(tool);
    if tool.is_empty() {
        return Err("Set a diff tool in Mac Settings first.".into());
    }
    if path.is_absolute() {
        if executable(path) {
            return Ok(path.into());
        }
    } else if !tool.contains('/') {
        let env = std::env::var_os("PATH").unwrap_or_default();
        let fallback = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/usr/bin", "/bin"];
        if let Some(found) = std::env::split_paths(&env)
            .chain(fallback.map(PathBuf::from))
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(tool))
            .find(|path| executable(path))
        {
            return Ok(found);
        }
    }
    Err(format!("Diff tool not found or not executable: {tool}"))
}

fn launch(tool: &str, arguments: &[String], worktree: &Path) -> Result<Child, String> {
    if !worktree.is_absolute() || !worktree.is_dir() {
        return Err("The session has no available local worktree.".into());
    }
    Command::new(resolve(tool)?)
        .args(arguments)
        .arg(worktree)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not launch diff tool {tool}: {e}"))
}

#[tauri::command]
pub async fn open_local_diff_tool(
    window: WebviewWindow,
    active: State<'_, ActiveComputer>,
    id: String,
    executable: String,
    arguments: Vec<String>,
) -> Result<(), String> {
    let origin = window.url().map_err(|e| e.to_string())?;
    if window.label() != "main" || origin.scheme() != "tauri" || origin.host_str() != Some("localhost") {
        return Err("Only the local inspector can launch a diff tool.".into());
    }
    open_for_session(&active, endpoint("")?, &id, &executable, &arguments).await
}

async fn open_for_session(
    active: &ActiveComputer,
    local: Endpoint,
    id: &str,
    executable: &str,
    arguments: &[String],
) -> Result<(), String> {
    // Hold the computer-switch barrier through spawn. Look the ID up on the
    // Unix core rather than accepting a filesystem path from a Watch frame.
    let _operation = active.operations.read().await;
    if active.connections.lock().unwrap().host.as_deref() != Some("") || !matches!(local, Endpoint::Unix(_)) {
        return Err("A Mac diff tool can only open a local session.".into());
    }
    let worktree = local.sessions().await.map_err(|e| e.to_string())?
        .into_iter().find(|s| s.id == id).and_then(|s| s.worktree_path)
        .ok_or("The selected local session has no worktree.")?;
    let mut child = launch(executable, arguments, Path::new(&worktree))?;
    // A GUI launcher may stay alive until the user quits the tool.
    tokio::task::spawn_blocking(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    #[tokio::test]
    async fn local_session_only_and_literal_argv() {
        // Short Unix socket path (Darwin's sockaddr_un limit is 104 bytes).
        let temp = Command::new("mktemp").args(["-d", "/tmp/moomux-diff.XXXXXXXX"]).output().unwrap();
        assert!(temp.status.success());
        let root = PathBuf::from(std::str::from_utf8(&temp.stdout).unwrap().trim());
        let work = root.join("fixture worktree; $HOME");
        assert!(Command::new("git").args(["init", "-q"]).arg(&work).status().unwrap().success());
        let helper = root.join("record argv");
        fs::write(&helper, "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$1\"\n").unwrap();
        fs::set_permissions(&helper, fs::Permissions::from_mode(0o700)).unwrap();
        let record = root.join("argv");
        let args = vec![record.display().to_string(), "--label".into(), "two words; $(ignored)".into()];
        let socket = root.join("core");
        let listener = tokio::net::UnixListener::bind(&socket).unwrap();
        let active = ActiveComputer::default();
        let open = |exe| open_for_session(&active, Endpoint::Unix(socket.clone()), "s", exe, &args);
        active.connections.lock().unwrap().host = Some("remote.invalid".into());
        assert!(open(helper.to_str().unwrap()).await.unwrap_err().contains("only open a local session"));
        assert!(!record.exists());
        active.connections.lock().unwrap().host = Some(String::new());
        let reply = serde_json::json!({"result":{"sessions":[{"id":"s","name":"fixture","project":"test","worktree_path":work}]}});
        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let (stream, _) = listener.accept().await.unwrap();
                let mut stream = BufReader::new(stream);
                let mut request = String::new();
                stream.read_line(&mut request).await.unwrap();
                assert_eq!(serde_json::from_str::<serde_json::Value>(&request).unwrap()["method"], "Sessions");
                stream.get_mut().write_all(reply.to_string().as_bytes()).await.unwrap();
            }
        });
        assert!(open("moomux-missing-test-diff-tool").await.unwrap_err().contains("not executable"));
        open(helper.to_str().unwrap()).await.unwrap();
        server.await.unwrap();
        let mut expected = args.clone();
        expected.push(work.display().to_string());
        let expected = expected.join("\n") + "\n";
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while fs::read_to_string(&record).ok().as_ref() != Some(&expected) {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        }).await.unwrap();
        println!("Recorded literal helper argv:\n{expected}");
        fs::remove_dir_all(root).unwrap();
    }
}
