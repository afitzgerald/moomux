//! Client for the existing `moomux serve` daemon. No UI or renderer dependencies.
mod actions;
mod tailnet;
pub use actions::{Action, ChangeRequest, UnpushedBase};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{io, time::Duration};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::{TcpSocket, TcpStream};
use tokio::time::timeout;

pub enum Endpoint {
    #[cfg(unix)]
    Unix(std::path::PathBuf),
    Tcp {
        host: String,
        port: u16,
    },
}

/// Resolves `host`, refuses any address that is neither loopback nor
/// Tailscale, and sends tailnet traffic from the tailnet's own source address.
async fn connect_tailnet(host: &str, port: u16) -> io::Result<TcpStream> {
    let addrs: Vec<_> = tokio::net::lookup_host((host, port)).await?.collect();
    let mut plans = Vec::new();
    for addr in &addrs {
        plans.push((
            *addr,
            tailnet::plan(addr.ip(), || tailnet::route_source(addr.ip()))?,
        ));
    }
    let mut last = io::Error::other("no address for host");
    for (addr, source) in plans {
        let attempt = async {
            let Some(source) = source else {
                return TcpStream::connect(addr).await;
            };
            let socket = if addr.is_ipv4() {
                TcpSocket::new_v4()?
            } else {
                TcpSocket::new_v6()?
            };
            socket.bind((source, 0).into())?;
            socket.connect(addr).await
        };
        match attempt.await {
            Ok(stream) => return Ok(stream),
            Err(err) => last = err,
        }
    }
    Err(last)
}

pub trait Socket: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Socket for T {}
type Stream = Box<dyn Socket>;

#[derive(Debug, Deserialize, Serialize)]
pub struct Session {
    pub id: String,
    pub name: String,
    pub project: String,
    pub branch: Option<String>,
    pub agent: Option<String>,
    pub prompt: Option<String>,
    #[serde(default, deserialize_with = "optional_metadata")]
    pub created_at: Option<String>,
    #[serde(default, deserialize_with = "optional_metadata")]
    pub last_opened: Option<String>,
    #[serde(default)]
    pub dangerous: bool,
    pub worktree_path: Option<String>,
    #[serde(default)]
    pub tmux_session: String,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub protected: bool,
    #[serde(default)]
    pub ticket: String,
    #[serde(default)]
    pub pr: String,
    #[serde(default)]
    pub folder: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct SessionView {
    #[serde(
        default,
        deserialize_with = "optional_metadata",
        skip_serializing_if = "Option::is_none"
    )]
    pub chat: Option<String>,
    #[serde(
        default,
        deserialize_with = "optional_metadata",
        skip_serializing_if = "Option::is_none"
    )]
    pub check_chat_reply: Option<bool>,
    pub quip: Option<String>,
    pub prompt: Option<String>,
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub label: String,
    pub git_ok: Option<bool>,
    pub dirty: Option<bool>,
    pub unpushed: Option<bool>,
    pub pr: Option<PullRequestStatus>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct PullRequestStatus {
    pub state: Option<String>,
    pub mergeable: Option<String>,
    pub ci: Option<String>,
    pub unresolved: Option<u64>,
    #[serde(
        default,
        deserialize_with = "optional_metadata",
        skip_serializing_if = "Option::is_none"
    )]
    pub checks: Option<Vec<CheckTiming>>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct CheckTiming {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workflow: Option<String>,
    pub started_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed_at: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Snapshot {
    #[serde(default, deserialize_with = "optional_metadata")]
    pub whats_new: Option<CoreReleaseNotes>,
    #[serde(default, deserialize_with = "optional_metadata")]
    pub update_available: Option<CoreUpdate>,
    // Usage evolves independently of the session protocol. Pass its object
    // through losslessly; a malformed optional field must not break Watch.
    #[serde(default, deserialize_with = "optional_metadata")]
    pub usage: Option<serde_json::Map<String, Value>>,
    #[serde(default, deserialize_with = "optional_metadata")]
    pub codex_usage: Option<serde_json::Map<String, Value>>,
    #[serde(default, deserialize_with = "optional_metadata")]
    pub antigravity_usage: Option<serde_json::Map<String, Value>>,
    #[serde(default, deserialize_with = "optional_metadata")]
    pub usage_setup: Option<String>,
    pub sessions: Option<Vec<Session>>,
    pub rows: Option<std::collections::HashMap<String, Vec<LayoutRow>>>,
    pub folder_rows: Option<Vec<LayoutRow>>,
    #[serde(deserialize_with = "snapshot_views")]
    pub views: std::collections::HashMap<String, SessionView>,
    pub err: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct CoreReleaseNotes {
    pub version: String,
    pub releases: Vec<Release>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Release {
    pub version: String,
    pub sections: Vec<ReleaseSection>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ReleaseSection {
    pub title: String,
    pub items: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct CoreUpdate {
    pub current: String,
    pub latest: String,
}

fn optional_metadata<'de, D, T>(d: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    Ok(serde_json::from_value(Value::deserialize(d)?).ok())
}

#[derive(Debug, Deserialize, Serialize)]
pub struct LayoutRow {
    #[serde(default)]
    pub collapsed: bool,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub project: String,
    #[serde(default)]
    pub folder: String,
}

#[cfg(test)]
mod snapshot_metadata_tests {
    use super::*;

    #[test]
    fn watch_chat_access_is_optional_and_preserved() {
        for flag in [json!(true), json!(false), json!(null), json!("yes")] {
            let view: SessionView =
                serde_json::from_value(json!({"check_chat_reply":flag})).unwrap();
            assert_eq!(json!(view)["check_chat_reply"].as_bool(), flag.as_bool());
        }
        for access in [
            json!("interactive"),
            json!("read-only"),
            json!(null),
            json!({}),
        ] {
            let view: SessionView = serde_json::from_value(json!({"chat":access})).unwrap();
            assert_eq!(json!(view)["chat"].as_str(), access.as_str());
        }
    }

    #[test]
    fn watch_preserves_stored_and_recovered_prompt_when_present() {
        let snapshot: Snapshot = serde_json::from_value(json!({
            "sessions":[{"id":"a","project":"p","name":"A","prompt":"Stored"},
                        {"id":"b","project":"p","name":"B"}],
            "views":{"a":{"prompt":"Recovered\nline two"},"b":{}}
        }))
        .unwrap();
        let wire = serde_json::to_value(snapshot).unwrap();
        assert_eq!(wire["sessions"][0]["prompt"], "Stored");
        assert_eq!(wire["views"]["a"]["prompt"], "Recovered\nline two");
        assert!(wire["sessions"][1]["prompt"].is_null());
        assert!(wire["views"]["b"]["prompt"].is_null());
    }

    #[test]
    fn watch_git_metadata_survives_the_webview_round_trip() {
        let view = json!({
            "git_ok": true, "dirty": true, "unpushed": true,
            "pr": {
                "state": "OPEN", "mergeable": "MERGEABLE", "ci": "PENDING", "unresolved": 1,
                "checks": [
                    {"name":"build","workflow":"CI","started_at":"2026-12-06T03:21:00Z","completed_at":"2026-12-06T03:22:30Z"},
                    {"name":"test","started_at":"2026-12-06T03:22:30Z"}
                ]
            }
        });
        let snapshot: Snapshot = serde_json::from_value(json!({
            "sessions":[{"id":"0","name":"Compare terminal renderers","project":"Moomux",
                "branch":"terminal/render-trial"}],
            "views":{"0":view,"legacy":{},"partial":{"git_ok":null,"pr":{"state":"OPEN"}},
                "malformed":{"pr":{"ci":"PASSING","checks":true}}}
        }))
        .unwrap();
        let wire = serde_json::to_value(snapshot).unwrap();
        assert_eq!(wire["sessions"][0]["branch"], "terminal/render-trial");
        for key in ["git_ok", "dirty", "unpushed", "pr"] {
            assert_eq!(wire["views"]["0"][key], view[key]);
        }
        assert!(wire["views"]["legacy"]["git_ok"].is_null());
        assert!(wire["views"]["partial"]["pr"]["ci"].is_null());
        assert!(wire["views"]["partial"]["pr"].get("checks").is_none());
        assert_eq!(wire["views"]["malformed"]["pr"]["ci"], "PASSING");
        assert!(wire["views"]["malformed"]["pr"].get("checks").is_none());
    }
}

// A nil Go map is `null` when there are no sessions. Keep the key required:
// Watch frames from before derived session status had no `views` key at all.
fn snapshot_views<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<std::collections::HashMap<String, SessionView>, D::Error> {
    Ok(Option::deserialize(deserializer)?.unwrap_or_default())
}

pub struct Watch(tokio::io::Lines<BufReader<Stream>>);

impl Watch {
    pub async fn nudge(&mut self) -> io::Result<()> {
        timeout(Duration::from_secs(2), async {
            let socket = self.0.get_mut().get_mut();
            socket.write_all(b"{\"nudge\":true}\n").await?;
            socket.flush().await
        })
        .await?
    }

    pub async fn next_snapshot(&mut self) -> io::Result<Snapshot> {
        while let Some(line) = self.0.next_line().await? {
            if line.is_empty() {
                continue;
            }
            // `err` alongside views is a watcher warning, not a transport
            // failure. The snapshot remains usable and the socket stays open.
            return Ok(serde_json::from_str(&line)?);
        }
        Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "status stream ended",
        ))
    }
}

/// A session's chat. Frames stay JSON: only the core and the UI know the
/// message model, so the client and the host just pass them through.
pub struct Conversation(tokio::io::Lines<BufReader<Stream>>);

impl Conversation {
    pub async fn next_frame(&mut self) -> io::Result<Value> {
        while let Some(line) = self.0.next_line().await? {
            if !line.is_empty() {
                return Ok(serde_json::from_str(&line)?);
            }
        }
        Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "chat stream ended",
        ))
    }
}

#[derive(Deserialize)]
struct Response<T> {
    result: Option<T>,
    err: Option<String>,
    code: Option<String>,
}

impl<T> Response<T> {
    fn into_result(self) -> io::Result<T> {
        if let Some(error) = self.err.filter(|message| !message.is_empty()) {
            return Err(io::Error::other(error));
        }
        self.result
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing core result"))
    }
}

fn encode_request(value: Value) -> io::Result<Vec<u8>> {
    let mut line = serde_json::to_vec(&value)?;
    line.push(b'\n');
    Ok(line)
}

async fn request(socket: &mut Stream, value: Value) -> io::Result<()> {
    socket.write_all(&encode_request(value)?).await
}

async fn read_response<T: serde::de::DeserializeOwned>(socket: &mut Stream) -> io::Result<T> {
    let mut reply = Vec::new();
    socket.read_to_end(&mut reply).await?;
    match serde_json::from_slice(&reply) {
        Err(err) if err.is_eof() => Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "The computer disconnected before sending a complete reply.",
        )),
        result => Ok(result?),
    }
}

/// 1, 2, 4, 8 seconds, then every 8 seconds.
pub fn reconnect_delay(attempt: u32) -> Duration {
    Duration::from_secs(1 << attempt.min(3))
}

// The core's own refusals are `Other`, `Unsupported` or `InvalidData`;
// everything else is the network failing and worth another try.
fn is_transport_error(err: &io::Error) -> bool {
    !matches!(
        err.kind(),
        io::ErrorKind::Other | io::ErrorKind::Unsupported | io::ErrorKind::InvalidData
    )
}

pub struct Attachment {
    /// Buffered bytes after the response newline belong to the terminal.
    pub stream: BufReader<Stream>,
    /// Absent on older cores without in-place resize.
    pub resize_token: Option<String>,
}

impl Endpoint {
    /// Capture never attaches a tmux client, revives a session, or changes
    /// its window size. A missing id is different from an empty screen.
    pub async fn capture(
        &self,
        ids: &[String],
    ) -> io::Result<std::collections::HashMap<String, String>> {
        #[derive(Deserialize)]
        struct Capture {
            screens: Option<std::collections::HashMap<String, String>>,
        }
        let reply: Capture = self
            .call(json!({"method":"Capture","args":{"ids":ids}}))
            .await?;
        Ok(reply.screens.unwrap_or_default())
    }
    pub async fn watch(&self) -> io::Result<Watch> {
        timeout(Duration::from_secs(15), async {
            let mut socket = self.connect().await?;
            request(&mut socket, json!({"method":"Watch"})).await?;
            // Without a nudge the first snapshot waits for the core's next
            // tick, up to 2 s. Cores before v0.6.25 could lose a nudge that
            // arrives with the request and drop the stream; later ones read it.
            socket.write_all(b"{\"nudge\":true}\n").await?;
            Ok(Watch(BufReader::new(socket).lines()))
        })
        .await?
    }

    /// Opens the session's chat stream. The core answers one line first, so
    /// an older core's `unknown method` arrives here as an error. `draft` asks
    /// for the reply while it is written (core v0.6.167); an older core ignores it.
    pub async fn conversation(&self, id: &str) -> io::Result<Conversation> {
        #[derive(Deserialize)]
        struct Ack {}
        timeout(Duration::from_secs(15), async {
            let mut socket = self.connect().await?;
            request(
                &mut socket,
                json!({"method":"Conversation","args":{"id":id,"draft":true}}),
            )
            .await?;
            let mut lines = BufReader::new(socket).lines();
            let first = lines.next_line().await?.ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "incomplete Conversation response",
                )
            })?;
            serde_json::from_str::<Response<Ack>>(&first)?.into_result()?;
            Ok(Conversation(lines))
        })
        .await?
    }

    pub async fn resize(&self, token: &str, cols: u16, rows: u16) -> io::Result<()> {
        let _: Value = self
            .call(json!({"method":"ResizeAttach","args":{
                "attach":token,"cols":cols.max(1),"rows":rows.max(1)
            }}))
            .await?;
        Ok(())
    }
    async fn connect(&self) -> io::Result<Stream> {
        match self {
            #[cfg(unix)]
            Self::Unix(path) => Ok(Box::new(tokio::net::UnixStream::connect(path).await?)),
            Self::Tcp { host, port } => {
                let socket = connect_tailnet(host, *port).await?;
                // A silently dead path (sleep, NAT, tailnet change) must surface
                // as a read error within about a minute, not leave Watch stale.
                let keepalive = socket2::TcpKeepalive::new()
                    .with_time(Duration::from_secs(20))
                    .with_interval(Duration::from_secs(10))
                    .with_retries(3);
                socket2::SockRef::from(&socket).set_tcp_keepalive(&keepalive)?;
                Ok(Box::new(socket))
            }
        }
    }

    pub async fn sessions(&self) -> io::Result<Vec<Session>> {
        #[derive(Deserialize)]
        struct List {
            sessions: Option<Vec<Session>>,
        }
        let reply: List = self.call(json!({"method":"Sessions"})).await?;
        Ok(reply.sessions.unwrap_or_default())
    }

    async fn call<T: serde::de::DeserializeOwned>(&self, message: Value) -> io::Result<T> {
        self.call_with_timeout(message, Duration::from_secs(15))
            .await?
            .into_result()
    }

    async fn call_with_timeout<T: serde::de::DeserializeOwned>(
        &self,
        message: Value,
        duration: Duration,
    ) -> io::Result<Response<T>> {
        timeout(duration, async {
            let mut socket = self.connect().await?;
            // No half-close: the core reads one JSON value without EOF (v0.6.25+),
            // and a bridge (socat, WSL's localhost relay) may drop the reply after one.
            request(&mut socket, message).await?;
            read_response(&mut socket).await
        })
        .await?
    }

    /// Ordinary Attach may revive a parked session. Only for explicit user intent.
    pub async fn attach(&self, id: &str, cols: u16, rows: u16) -> io::Result<Attachment> {
        self.open_stream("Attach", id, cols, rows).await
    }

    /// Attach only if Capture still lists the session. A session parked between
    /// the Capture and the Attach is revived; that race is accepted.
    async fn attach_live(&self, id: &str, cols: u16, rows: u16) -> io::Result<Attachment> {
        if !self.capture(&[id.to_string()]).await?.contains_key(id) {
            return Err(io::Error::other("Session is no longer live"));
        }
        self.attach(id, cols, rows).await
    }

    /// A distinct method fails closed even on cores that ignore unknown arguments.
    /// Older cores without it get `attach_live`, which shares its revive race.
    pub async fn attach_existing(&self, id: &str, cols: u16, rows: u16) -> io::Result<Attachment> {
        match self.open_stream("AttachExisting", id, cols, rows).await {
            Err(err) if err.to_string() == "unknown method \"AttachExisting\"" => {
                self.attach_live(id, cols, rows).await
            }
            result => result,
        }
    }

    /// Reconnect a dropped terminal without ever reviving a parked session.
    /// Retries transport failures with `delay(attempt)` between tries. A core
    /// answer (session gone, parked, unsupported) ends the retries.
    pub async fn reattach(
        &self,
        id: &str,
        cols: u16,
        rows: u16,
        delay: impl Fn(u32) -> Duration,
    ) -> io::Result<Attachment> {
        for attempt in 0.. {
            tokio::time::sleep(delay(attempt)).await;
            match self.attach_existing(id, cols, rows).await {
                Err(err) if is_transport_error(&err) => {}
                result => return result,
            }
        }
        unreachable!()
    }

    async fn open_stream(
        &self,
        method: &str,
        id: &str,
        cols: u16,
        rows: u16,
    ) -> io::Result<Attachment> {
        #[derive(Deserialize)]
        struct Ack {
            ok: Option<bool>,
            attach: Option<String>,
        }
        timeout(Duration::from_secs(15), async {
            let mut socket = self.connect().await?;
            request(
                &mut socket,
                json!({"method":method,"args":{
                    "id":id,"cols":cols.max(1),"rows":rows.max(1)
                }}),
            )
            .await?;
            let mut stream = BufReader::new(socket);
            let mut line = Vec::new();
            stream.read_until(b'\n', &mut line).await?;
            if !line.ends_with(b"\n") {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "incomplete Attach response",
                ));
            }
            let ack = serde_json::from_slice::<Response<Ack>>(&line)?.into_result()?;
            if ack.ok != Some(true) {
                return Err(io::Error::other("attach refused"));
            }
            Ok(Attachment {
                stream,
                resize_token: ack.attach.filter(|s| !s.is_empty()),
            })
        })
        .await?
    }
}
