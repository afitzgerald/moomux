use super::{encode_request, read_response, Endpoint};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{io, time::Duration};
use tokio::{io::AsyncWriteExt, time::timeout};

/// The core decodes this nested request by Go field name rather than the
/// snake_case keys used everywhere else on the wire.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "PascalCase", deny_unknown_fields)]
pub struct CreateSession {
    pub project: String,
    pub name: String,
    pub agent: String,
    #[serde(rename = "OpenCodeAgent", skip_serializing_if = "Option::is_none")]
    pub open_code_agent: Option<String>,
    pub branch: String,
    pub base_branch: String,
    pub ticket: String,
    #[serde(rename = "PR")]
    pub pr: String,
    pub model: String,
    pub thinking: String,
    pub prompt: String,
    pub auto_submit: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dangerous: Option<bool>,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ChangeRequest {
    Working {
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        include_ignored: bool,
    },
    Unpushed {
        offset: usize,
        head: Option<String>,
        unpushed_base: Option<UnpushedBase>,
    },
    History {
        offset: usize,
        head: Option<String>,
    },
    Commit {
        hash: String,
    },
    /// The changes between two commits, in either order. The reader puts them old to new.
    Range {
        from: String,
        to: String,
    },
    Context {
        base: String,
        revision: Option<String>,
        path: String,
        old_path: String,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", content = "hashes", rename_all = "snake_case")]
pub enum UnpushedBase {
    Upstream(String),
    Remotes(Vec<String>),
}

/// Deliberately closed set: web content doesn't get a generic socket tunnel.
#[derive(Deserialize, Serialize)]
#[serde(tag = "method", content = "args")]
pub enum Action {
    Config,
    Pair,
    AddProject {
        name: String,
        proj: serde_json::Map<String, Value>,
    },
    InitProjectAndAdd {
        name: String,
        proj: serde_json::Map<String, Value>,
    },
    AddPlainProject {
        name: String,
        proj: serde_json::Map<String, Value>,
    },
    UpdateProject {
        name: String,
        proj: serde_json::Map<String, Value>,
    },
    RemoveProject {
        name: String,
    },
    MoveProject {
        name: String,
        delta: i8,
    },
    RenameProject {
        name: String,
        new_name: String,
    },
    /// Setup scripts under the core's userscripts folder. An empty project
    /// is the scope that runs for every project.
    ListUserscripts {
        project: String,
    },
    ReadUserscript {
        project: String,
        event: String,
        name: String,
    },
    /// `data` is base64, like SaveFile's.
    WriteUserscript {
        project: String,
        event: String,
        name: String,
        data: String,
    },
    DeleteUserscript {
        project: String,
        event: String,
        name: String,
    },
    Themes,
    SetTheme {
        theme: String,
        appearance: String,
    },
    SetSortRecentFirst {
        on: bool,
    },
    SetAutoSubmitDefault {
        on: bool,
    },
    SetTerminalPane {
        on: bool,
    },
    AgentOptions,
    SetAgentExcluded {
        agent: String,
        on: bool,
    },
    SetModelExcluded {
        agent: String,
        model: String,
        on: bool,
    },
    OpenCodeModelCatalog,
    OpenCodeOptions {
        project: String,
    },
    SaveFile {
        name: String,
        data: String,
    },
    CreateSession {
        req: CreateSession,
    },
    RenameSession {
        id: String,
        name: String,
    },
    SelectWindow {
        id: String,
        delta: i8,
    },
    SetSessionAgent {
        id: String,
        agent: String,
        dangerous: bool,
    },
    SetSessionArchived {
        id: String,
        on: bool,
    },
    SetSessionPinned {
        id: String,
        on: bool,
    },
    SetSessionProtected {
        id: String,
        on: bool,
    },
    SetSessionFolder {
        id: String,
        name: String,
    },
    ReorderSessions {
        ids: Vec<String>,
    },
    SetFolderCollapsed {
        name: String,
        on: bool,
    },
    CreateFolder {
        name: String,
    },
    RenameFolder {
        name: String,
        new_name: String,
    },
    DeleteFolder {
        name: String,
    },
    SetProjectCollapsed {
        project: String,
        on: bool,
    },
    SetSessionTags {
        id: String,
        ticket: String,
        pr: String,
    },
    WorktreeStatus {
        id: String,
    },
    ChangeSummary {
        id: String,
    },
    DeleteSession {
        id: String,
    },
    EnsureTmux {
        id: String,
    },
    StartFresh {
        id: String,
        agent: String,
    },
    KillTmux {
        id: String,
    },
    Review {
        id: String,
    },
    Diff {
        id: String,
    },
    Changes {
        id: String,
        request: ChangeRequest,
    },
    ReadFile {
        id: String,
        path: String,
    },
    ResolveFile {
        id: String,
        path: String,
    },
    ReadBaseFile {
        id: String,
        path: String,
        commit: String,
    },
    /// The chat's menu reader: the panes' screens, read without attaching.
    Capture {
        ids: Vec<String>,
    },
    /// Read a Codex chat, optionally accepting a choice of live conversations.
    CodexMessages {
        id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        allow_choices: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        choice: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        check_reply: Option<bool>,
        #[serde(skip_serializing_if = "Option::is_none")]
        check_actions: Option<Vec<String>>,
        /// Also send what Codex did between its messages.
        #[serde(skip_serializing_if = "Option::is_none")]
        work: Option<bool>,
        /// The page the chat holds. The core sends its items only if they differ.
        #[serde(skip_serializing_if = "Option::is_none")]
        revision: Option<String>,
    },
    /// One text turn in the exact thread the core verified.
    SendCodexReply {
        id: String,
        thread: String,
        token: String,
        prompt: String,
    },
    /// One text message for the running turn identified by the core's action token.
    SteerChatTurn {
        id: String,
        thread: String,
        token: String,
        prompt: String,
    },
    /// Stop only the turn identified by the core's current action token.
    StopChatTurn {
        id: String,
        thread: String,
        token: String,
    },
    /// Look up the live question on the turn identified by the offer.
    OpenChatQuestion {
        id: String,
        thread: String,
        token: String,
    },
    /// Submit the exact choice the core verified for this pending question.
    AnswerChatQuestion {
        id: String,
        thread: String,
        token: String,
    },
    /// A page preceding the opaque cursor on a conversation frame.
    ConversationHistory {
        id: String,
        before: String,
        /// For a Codex cursor, as in `CodexMessages`.
        #[serde(skip_serializing_if = "Option::is_none")]
        work: Option<bool>,
    },
    /// The chat's composer: a message typed into Claude's input box.
    SendPrompt {
        id: String,
        prompt: String,
    },
    /// Read an unsent prompt. A preview token sets aside the same input.
    PendingPrompt {
        id: String,
        transcript: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        token: Option<String>,
    },
    /// The chat's menu buttons; the core allows only the keys a menu takes.
    SendKeys {
        id: String,
        keys: Vec<String>,
    },
    /// Stop Claude in the pane. This action cannot target a Codex turn.
    Interrupt {
        id: String,
    },
    /// A menu option's own text field: the answer typed into the option
    /// `key` names, then Enter.
    SendText {
        id: String,
        key: String,
        text: String,
    },
    /// The chat's mic: a recorded clip (base64) the core turns into text.
    Transcribe {
        data: String,
    },
}

enum ChatReceipt {
    Accepted,
    Resolved,
}

impl Endpoint {
    pub async fn action(&self, action: Action) -> io::Result<Value> {
        if matches!(action, Action::Pair) {
            match self {
                #[cfg(unix)]
                Endpoint::Unix(_) => {}
                _ => {
                    return Err(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        "Pair is served on this computer's local socket only",
                    ));
                }
            }
        }
        // Worktree creation and user scripts can legitimately take minutes.
        // Never retry a mutation: a lost reply isn't proof the write failed.
        let duration = Duration::from_secs(600);
        let message = json!(action);
        match action {
            Action::SendPrompt { .. }
            | Action::SendCodexReply { .. }
            | Action::SteerChatTurn { .. }
            | Action::StopChatTurn { .. } => {
                return self
                    .perform_chat_action(message, duration, ChatReceipt::Accepted)
                    .await;
            }
            Action::AnswerChatQuestion { .. } => {
                return self
                    .perform_chat_action(message, duration, ChatReceipt::Resolved)
                    .await;
            }
            _ => {}
        }
        let reply = self.call_with_timeout(message, duration).await?;
        if matches!(action, Action::AddProject { .. })
            && reply.code.as_deref() == Some("not_git_repo")
            && reply.err.as_ref().is_some_and(|err| !err.is_empty())
        {
            return Ok(json!({"code":"not_git_repo"}));
        }
        // Missing whisper.cpp, ffmpeg or model: the chat shows its setup note, not a failed clip.
        if matches!(action, Action::Transcribe { .. })
            && reply.code.as_deref() == Some("voice_setup")
        {
            return Ok(json!({"code":"voice_setup","err":reply.err}));
        }
        let mut result: Value = reply.into_result()?;
        let parse_patch = match action {
            Action::Diff { .. } => result["truncated"] != true,
            // Changes truncates at file boundaries, so even a limited patch can be parsed.
            Action::Changes {
                request: ChangeRequest::Working { .. } | ChangeRequest::Commit { .. } | ChangeRequest::Range { .. },
                ..
            } => result["hunkwork_files"].is_null(),
            _ => false,
        };
        if parse_patch && result["ok"] != false {
            if let Some(patch) = result["patch"].as_str() {
                let files = hunkwork::parse_git_diff(patch);
                // Older cores may send unified hunks without Git file headers.
                // Keep the raw-only reply when Hunkwork cannot identify files.
                if !files.is_empty() {
                    result["hunkwork_files"] = serde_json::to_value(files)?;
                }
            }
        }
        Ok(result)
    }

    async fn perform_chat_action(
        &self,
        message: Value,
        duration: Duration,
        receipt: ChatReceipt,
    ) -> io::Result<Value> {
        let bytes = encode_request(message)?;
        let mut wrote_request_bytes = false;
        let response = timeout(duration, async {
            let mut socket = self.connect().await?;
            let written = socket.write(&bytes).await?;
            if written == 0 {
                return Err(io::ErrorKind::WriteZero.into());
            }
            // The core can act on the complete JSON without the trailing newline.
            // A write failure after partial progress leaves delivery uncertain.
            wrote_request_bytes = true;
            socket.write_all(&bytes[written..]).await?;
            read_response(&mut socket).await
        })
        .await
        .unwrap_or_else(|err| Err(err.into()));

        let unconfirmed = || Ok(json!({"unconfirmed":true}));
        let mut reply: Value = match response {
            Ok(reply) => reply,
            Err(_) if wrote_request_bytes => return unconfirmed(),
            Err(err) => return Err(err),
        };

        let error = &reply["err"];
        if let Some(error) = error.as_str().filter(|error| !error.is_empty()) {
            return Err(io::Error::other(error.to_owned()));
        }
        if !error.is_null() && error != "" {
            return unconfirmed();
        }

        let Some(result) = reply.get_mut("result") else {
            return unconfirmed();
        };
        let ok = &result["ok"];
        let uncertain = &result["unconfirmed"];
        let valid = match receipt {
            ChatReceipt::Accepted => {
                (ok == true && (uncertain.is_null() || uncertain == false))
                    || (uncertain == true && (ok.is_null() || ok == false))
            }
            ChatReceipt::Resolved => {
                let resolved = &result["resolved"];
                ok.is_null()
                    && ((resolved == true && uncertain.is_null())
                        || (uncertain == true && resolved.is_null()))
            }
        };
        if valid {
            return Ok(result.take());
        }
        unconfirmed()
    }
}

#[cfg(test)]
mod pairing_tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, BufReader};

    #[tokio::test]
    async fn pair_wire_request_and_replies_without_a_listener() {
        let (client, peer) = tokio::io::duplex(128);
        let mut client: crate::Stream = Box::new(client);
        crate::request(&mut client, json!(Action::Pair))
            .await
            .unwrap();
        let mut request = String::new();
        BufReader::new(peer).read_line(&mut request).await.unwrap();
        assert_eq!(request, "{\"method\":\"Pair\"}\n");

        let pairing = json!({"link":"moomux://connect?host=fixture.ts.net", "name":"Lab",
            "owner":"fixture@example.invalid","turned_on":true});
        let reply: crate::Response<Value> =
            serde_json::from_value(json!({"result":{"pairing":pairing}})).unwrap();
        assert_eq!(reply.into_result().unwrap()["pairing"], pairing);
        let refused: crate::Response<Value> =
            serde_json::from_value(json!({"err":"server cannot pair"})).unwrap();
        assert_eq!(
            refused.into_result().unwrap_err().to_string(),
            "server cannot pair"
        );
        let remote = Endpoint::Tcp {
            host: "unused.invalid".into(),
            port: 0,
        };
        assert_eq!(
            remote.action(Action::Pair).await.unwrap_err().kind(),
            io::ErrorKind::PermissionDenied
        );
    }
}

#[cfg(test)]
mod chat_tests {
    use super::*;

    /// The chat's composer, menu buttons and menu reader, as the webview
    /// sends them and as they cross the wire.
    #[test]
    fn chat_actions_keep_their_wire_shape() {
        for wire in [
            json!({"method":"SendPrompt","args":{"id":"p:a","prompt":"fix it"}}),
            json!({"method":"SendKeys","args":{"id":"p:a","keys":["2","Tab"]}}),
            json!({"method":"Interrupt","args":{"id":"p:a"}}),
            json!({"method":"PendingPrompt","args":{"id":"p:a","transcript":"one"}}),
            json!({"method":"PendingPrompt","args":{"id":"p:a","transcript":"one","token":"preview"}}),
            json!({"method":"SendText","args":{"id":"p:a","key":"3","text":"2 days"}}),
            json!({"method":"Capture","args":{"ids":["p:a"]}}),
            json!({"method":"CodexMessages","args":{"id":"p:a"}}),
            json!({"method":"CodexMessages","args":{"id":"p:a","allow_choices":true,"check_reply":true}}),
            json!({"method":"CodexMessages","args":{"id":"p:a","allow_choices":true,"check_reply":true,"check_actions":["stop"]}}),
            json!({"method":"StopChatTurn","args":{"id":"p:a","thread":"one","token":"observed-turn"}}),
            json!({"method":"SendCodexReply","args":{"id":"p:a","thread":"one","token":"observed","prompt":"check it"}}),
            json!({"method":"CodexMessages","args":{"id":"p:a","allow_choices":true}}),
            json!({"method":"CodexMessages","args":{"id":"p:a","allow_choices":true,"choice":"example"}}),
            json!({"method":"CodexMessages","args":{"id":"p:a","allow_choices":true,"check_reply":true,"check_actions":["stop"],"work":true,"revision":"seen"}}),
            json!({"method":"ConversationHistory","args":{"id":"p:a","before":"cursor"}}),
            json!({"method":"ConversationHistory","args":{"id":"p:a","before":"cursor","work":true}}),
            json!({"method":"Transcribe","args":{"data":"Y2xpcA=="}}),
        ] {
            let action: Action = serde_json::from_value(wire.clone()).unwrap();
            assert_eq!(json!(action), wire);
        }
    }

    /// Only a voice_setup refusal comes back as a reply the chat reads; any
    /// other failure is that clip's error.
    #[tokio::test]
    async fn transcribe_setup_refusal_is_a_reply() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = Endpoint::Tcp {
            host: "127.0.0.1".into(),
            port: listener.local_addr().unwrap().port(),
        };
        let setup = "Transcribe: voice input isn't set up on the computer running moomux: whisper-cli is not installed";
        for (reply, expected) in [
            (
                json!({"result":{"text":"check the logs"}}),
                Ok(json!({"text":"check the logs"})),
            ),
            (
                json!({"err":setup,"code":"voice_setup"}),
                Ok(json!({"code":"voice_setup","err":setup})),
            ),
            (
                json!({"err":"Transcribe: could not read the recording"}),
                Err("Transcribe: could not read the recording"),
            ),
        ] {
            let serve = async {
                let mut peer = BufReader::new(listener.accept().await.unwrap().0);
                let mut line = String::new();
                peer.read_line(&mut line).await.unwrap();
                let sent: Value = serde_json::from_str(&line).unwrap();
                assert_eq!(
                    sent,
                    json!({"method":"Transcribe","args":{"data":"Y2xpcA=="}})
                );
                peer.write_all(reply.to_string().as_bytes()).await.unwrap();
            };
            let action = Action::Transcribe {
                data: "Y2xpcA==".into(),
            };
            let (got, ()) = tokio::join!(endpoint.action(action), serve);
            assert_eq!(
                got.map_err(|e| e.to_string()),
                expected.map_err(String::from)
            );
        }
    }
}

#[cfg(test)]
mod project_admin_tests {
    use super::*;

    #[test]
    fn project_admin_actions_keep_their_wire_shape() {
        let script = json!({"project":"p","event":"worktree-create","name":"seed.sh"});
        let mut write = script.clone();
        write["data"] = json!("IyEvYmluL3NoCg==");
        for wire in [
            json!({"method":"RenameProject","args":{"name":"p","new_name":"q"}}),
            json!({"method":"ListUserscripts","args":{"project":""}}),
            json!({"method":"ReadUserscript","args":script}),
            json!({"method":"WriteUserscript","args":write}),
            json!({"method":"DeleteUserscript","args":script}),
        ] {
            let action: Action = serde_json::from_value(wire.clone()).unwrap();
            assert_eq!(json!(action), wire);
        }
    }
}
