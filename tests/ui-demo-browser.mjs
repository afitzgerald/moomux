import { execFileSync } from "node:child_process";

let fixtureJSON;

// Shared by the original-UI browser comparison and the phone acceptance.
// All Git payloads come from the same functions used by the disposable core.
export function demoBrowserFixture({ desktop = false } = {}) {
  fixtureJSON ??= execFileSync("python3", ["-B", "-c", `
import json, sys
sys.path.insert(0, "tests")
import demo_core as d
git = {}
for s in d.SESSIONS:
    sid = s["id"]
    git[sid] = {m: d.git_reply(m, {"id": sid})["result"]
                for m in ("Diff", "ChangeSummary", "WorktreeStatus")}
    paths = [s["worktree_path"] + "/" + name for name in d.GIT[sid].files]
    git[sid]["ReadFile"] = {p: d.git_reply("ReadFile", {"id": sid, "path": p})["result"] for p in paths}
print(json.dumps(dict(sessions=d.SESSIONS, views=d.VIEWS, git=git)))
`]);
  // Decode a fresh copy for each page; desktop callers and fixtures mutate it.
  const fixture = JSON.parse(fixtureJSON);
  if (desktop) {
    for (const s of fixture.sessions) {
      s.tmux_session = `original-swift-fixture-${s.id}`;
      s.created_at = "2026-11-28T16:00:00Z";
      fixture.views[s.id].label = fixture.views[s.id].state;
    }
    fixture.sessions[1].agent = "codex";
  }
  return fixture;
}

export async function installDemoBrowser(page, { desktop = false, projectEmoji = {}, agents } = {}) {
  const fixture = demoBrowserFixture({ desktop });
  await page.addInitScript(({ fixture, desktop, projectEmoji, agents }) => {
    window.moomuxDesktop = desktop;
    localStorage.setItem("host", "127.0.0.1:52661");
    window.calls = [];
    const { sessions, views, git } = fixture;
    // Retain only the disposable demo's project order. Ignore an obsolete
    // ordering if the four visible rows or their archived siblings change.
    function reorder(ids) {
      if (!Array.isArray(ids) || !ids.length) return false;
      const project = sessions.find(s => s.id === ids[0])?.project;
      const members = sessions.filter(s => s.project === project);
      const byId = new Map(members.map(s => [s.id, s]));
      if (members.length !== ids.length || new Set(ids).size !== ids.length || !ids.every(id => byId.has(id))) return false;
      let next = 0;
      for (let i = 0; i < sessions.length; i++) {
        if (sessions[i].project === project) sessions[i] = byId.get(ids[next++]);
      }
      return true;
    }
    if (desktop) for (const project of new Set(sessions.map(s => s.project))) {
      try { reorder(JSON.parse(localStorage.getItem(`demo-order:${project}`))); } catch { /* Invalid demo preference. */ }
    }
    let publish;
    window.__TAURI__ = { core: { Channel: class {}, async invoke(method, args) {
      calls.push(args?.action || { method, request: args?.request, data: args?.data, instance: args?.instance });
      if (method === "watch") {
        publish = () => args.snapshots.onmessage(structuredClone({ sessions, views }));
        publish();
        return new Promise(() => {});
      }
      if (method === "take_pairing_links") return [];
      if (method === "refresh_watch") {
        if (window.refreshDemo) window.refreshDemo(sessions);
        publish();
        return;
      }
      if (method === "attach") {
        args.bytes.onmessage(new TextEncoder().encode(
          "\x1b[32mMoomux terminal trial\x1b[0m\r\nDisposable echo pane. Type to check input and rendering.\r\n\r\n> "));
        return new Promise(() => {});
      }
      if (method === "conversation") {
        // One frame with every kind of chat item.
        const at = (id, role, kind, fields) => ({ id, ts: "2026-12-04T10:00:00Z", role, kind, ...fields });
        args.frames.onmessage({ reset: true, more: true, items: [
          at("u:0", "user", "text", { text: "Why does the login test fail on CI only?" }),
          at("a:0", "assistant", "thinking", { text: "CI runs in UTC. Check the token expiry math." }),
          at("a:1", "assistant", "text", { text: "Checking the **expiry** check first." }),
          at("a:2", "assistant", "tool_call", { tool: "Bash", summary: "npm test -- auth.spec.ts", tool_id: "t1",
            text: '{"command":"npm test -- auth.spec.ts"}' }),
          at("r:0", "user", "tool_result", { tool_id: "t1", error: true,
            text: "auth.spec.ts:42 expected 200, got 401\n1 failing" }),
          at("a:3", "assistant", "tool_call", { tool: "Edit", summary: "src/auth.ts", tool_id: "t2" }),
          at("r:1", "user", "tool_result", { tool_id: "t2", text: "Updated src/auth.ts" }),
          at("n:0", "user", "note", { summary: "task-notification", text: "Background build finished." }),
          at("x:0", "assistant", "unknown", { summary: "server_tool_use", text: "{}" }),
          at("a:4", "assistant", "text", { text: "Fixed: the check used `<` where it needed `<=`.\n\n- `src/auth.ts:42`\n- tests pass" }),
        ] });
        return new Promise(() => {});
      }
      if (method !== "session_action") return;
      const action = args.action;
      if (action.method === "GhosttyConfig") return {};
      if (action.method === "Themes") return { themes: [] };
      const id = action.args?.id;
      if (desktop && action.method === "ReorderSessions") {
        const {ids} = action.args;
        if (!reorder(ids)) throw Error("Invalid demo project order");
        const project = sessions.find(s => s.id === ids[0]).project;
        localStorage.setItem(`demo-order:${project}`, JSON.stringify(ids));
        publish();
        return {};
      }
      if (action.method === "KillTmux" && views[id]) {
        views[id].state = "parked";
        publish();
        return {};
      }
      if (action.method === "ReadFile") {
        const file = git[id]?.ReadFile[action.args.path];
        if (!file) throw Error("Unknown demo file");
        return file;
      }
      if (git[id] && Object.hasOwn(git[id], action.method)) return git[id][action.method];
      if (action.method === "Config") return { project_emoji: projectEmoji, cfg: {
        projects: { Moomux: { base_branch: "main", agent: "claude" }, MergeRight: { prompt_agent: true } },
        order: ["Moomux", "MergeRight"], auto_submit_default: true,
      } };
      if (action.method === "AgentOptions") return { agents: agents || [
        { name: "claude", thinking: ["high"] }, { name: "codex" },
      ] };
      if (action.method === "Changes") throw 'unknown method "Changes"';
      throw Error(`Unsupported demo action: ${action.method}`);
    } } };
  }, { fixture, desktop, projectEmoji, agents });
  return fixture;
}
