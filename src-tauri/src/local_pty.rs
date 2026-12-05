//! The owned child is a tmux *client*. Killing it never targets the session
//! or any other client. Nonblocking PTY I/O lets cancellation interrupt a
//! quiet read or a backpressured paste without waiting for another redraw.
use std::{
    fs::File,
    io::{self, Read, Write},
    os::fd::{AsRawFd, FromRawFd},
    os::unix::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    ptr,
};
use tokio::io::{unix::AsyncFd, Interest};

pub struct Pane {
    master: AsyncFd<File>,
    child: Child,
}

fn size(cols: u16, rows: u16) -> libc::winsize {
    libc::winsize {
        ws_col: cols.max(1),
        ws_row: rows.max(1),
        ws_xpixel: 0,
        ws_ypixel: 0,
    }
}

impl Pane {
    pub fn open(name: &str, cols: u16, rows: u16) -> io::Result<Self> {
        let (mut master, mut slave) = (-1, -1);
        // On success openpty returns two new owned descriptors.
        if unsafe {
            libc::openpty(
                &mut master,
                &mut slave,
                ptr::null_mut(),
                ptr::null_mut(),
                &mut size(cols, rows),
            )
        } < 0
        {
            return Err(io::Error::last_os_error());
        }
        let (master, slave) = unsafe { (File::from_raw_fd(master), File::from_raw_fd(slave)) };
        for file in [&master, &slave] {
            if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC) } < 0 {
                return Err(io::Error::last_os_error());
            }
        }
        if unsafe { libc::fcntl(master.as_raw_fd(), libc::F_SETFL, libc::O_NONBLOCK) } < 0 {
            return Err(io::Error::last_os_error());
        }
        // File owns a stable descriptor until AsyncFd deregisters and drops it.
        let master = unsafe { AsyncFd::register(master)? };
        let mut cmd = Command::new("tmux");
        // Give the child its own controlling terminal so TIOCSWINSZ sends
        // SIGWINCH to this client, independent of the preview's launch tty.
        // Only async-signal-safe system calls between fork and exec.
        unsafe {
            cmd.pre_exec(|| {
                if libc::setsid() < 0 || libc::ioctl(0, libc::TIOCSCTTY.into(), 0) < 0 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
        // Finder-launched apps need Homebrew's bin directory in PATH.
        let path = std::env::var_os("PATH").unwrap_or_default();
        let paths = std::env::split_paths(&path)
            .chain(["/opt/homebrew/bin", "/usr/local/bin"].map(|p| Path::new(p).to_owned()));
        let path = std::env::join_paths(paths).map_err(io::Error::other)?;
        // A missing session (or a core on another tmux socket) would only show as an attach
        // that exits at once; checking first lets the caller fall back to the core's stream.
        let found = Command::new("tmux")
            .env("PATH", &path)
            .env_remove("TMUX")
            .args(["has-session", "-t", &format!("={name}")])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()?;
        if !found.success() {
            return Err(io::Error::new(io::ErrorKind::NotFound, format!("no tmux session {name}")));
        }
        let child = cmd
            .env("PATH", path)
            .env("TERM", "xterm-256color")
            .env_remove("TMUX")
            .env_remove("TMUX_PANE")
            // Finder may not supply a UTF-8 locale. Without -u, tmux can
            // substitute underscores for the TUI's Unicode glyphs.
            .args(["-u", "-N", "attach-session", "-t", &format!("={name}")])
            .stdin(slave.try_clone()?)
            .stdout(slave.try_clone()?)
            .stderr(slave)
            .spawn()?;
        Ok(Self { master, child })
    }

    pub async fn read(&self, buf: &mut [u8]) -> io::Result<usize> {
        self.master
            .async_io(Interest::READABLE, |mut file| file.read(buf))
            .await
    }

    pub async fn write(&self, mut bytes: &[u8]) -> io::Result<()> {
        while !bytes.is_empty() {
            let n = self
                .master
                .async_io(Interest::WRITABLE, |mut file| file.write(bytes))
                .await?;
            if n == 0 {
                return Err(io::ErrorKind::WriteZero.into());
            }
            bytes = &bytes[n..];
        }
        Ok(())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> io::Result<()> {
        if unsafe { libc::ioctl(self.master.as_raw_fd(), libc::TIOCSWINSZ, &size(cols, rows)) } < 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

impl Drop for Pane {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(test)]
mod tests {
    // The attach path falls back to the core's stream only when open() fails, so a session
    // tmux cannot see must fail here rather than as an attach that exits at once.
    #[tokio::test]
    async fn refuses_a_session_tmux_cannot_see() {
        let error = super::Pane::open("moomux-test-no-such-session", 80, 24)
            .err()
            .expect("open must fail for a missing session");
        assert_eq!(error.kind(), std::io::ErrorKind::NotFound);
    }

    // Attach to a live session on a private tmux socket and read its output through the PTY.
    // Runs wherever tmux is installed, which is how the Linux build of this module is checked.
    #[tokio::test]
    async fn attaches_and_reads_a_live_session() {
        if std::process::Command::new("tmux").arg("-V").output().is_err() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("moomux-pty-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // Pane::open uses tmux's default socket, which TMUX_TMPDIR moves out of the way.
        std::env::set_var("TMUX_TMPDIR", &dir);
        let tmux = |args: &[&str]| {
            std::process::Command::new("tmux").env_remove("TMUX").args(args).status().unwrap()
        };
        let script = "printf hello-pty; sleep 30";
        assert!(tmux(&["new-session", "-d", "-s", "moomux-pty-test", "-x", "80", "-y", "24", script]).success());
        let pane = super::Pane::open("moomux-pty-test", 80, 24).expect("attach a live session");
        let (mut seen, mut buf) = (Vec::new(), [0; 4096]);
        // Bounded by the session's own `sleep 30`: once it ends, the client exits and reads fail.
        while !String::from_utf8_lossy(&seen).contains("hello-pty") {
            match pane.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => seen.extend_from_slice(&buf[..n]),
            }
        }
        drop(pane);
        tmux(&["kill-server"]);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(String::from_utf8_lossy(&seen).contains("hello-pty"), "{}", String::from_utf8_lossy(&seen));
    }
}
