import "./iphone-editing.css";

export function installSessionEdit({ $, mac, lookup, call, hideSurface }) {
  const sheet = $("edit-session-sheet"), form = $("apple-session-fields");
  const { name, agent, dangerous, ticket, pr } = form.elements;
  const save = $("save-session-edit"), cancel = $("cancel-session-edit");
  const error = sheet.querySelector(".error");
  if (mac) {
    for (const [field, label] of [[ticket, "Ticket"], [pr, "PR"]]) {
      field.labels[0].querySelector("span").textContent = label;
      field.removeAttribute("placeholder");
    }
  }
  let draft;
  const gone = "This session is no longer available on this computer.";
  function positionPhoneAlert() {
    const viewport = window.visualViewport;
    if (mac || !viewport || !sheet.open) return;
    const center = viewport.offsetTop + viewport.height / 2;
    sheet.style.setProperty("--edit-center", `${center}px`);
    // A software keyboard excludes WebKit's accessory bar from the visible
    // viewport. Pinch zoom also shrinks the viewport, without a keyboard.
    sheet.toggleAttribute("data-keyboard", window.innerHeight - viewport.height * viewport.scale > 100);
  }

  function update() {
    if (!draft) return;
    // Re-checked on every update: a short Watch drop must not strand the sheet.
    draft.unavailable = !lookup(draft.id);
    if (draft.unavailable) error.textContent = gone;
    else if (error.textContent === gone) error.textContent = "";
    save.disabled = draft.unavailable || draft.busy || draft.loading || (!draft.tags && !name.value.trim());
    cancel.disabled = draft.busy;
    for (const field of [name, ticket, pr]) field.disabled = draft.busy;
    agent.disabled = draft.busy || draft.loading;
    dangerous.disabled = agent.disabled || agent.value === "opencode";
  }

  async function open(id, tags = false) {
    const s = lookup(id);
    if (!s || draft) return;
    const editingAgent = mac && !tags;
    const current = draft = { id, tags, busy: false, loading: editingAgent,
      name: s.name, agent: s.agent || "claude", dangerous: !!s.dangerous, ticket: s.ticket || "", pr: s.pr || "" };
    name.value = current.name;
    ticket.value = current.ticket;
    pr.value = current.pr;
    agent.replaceChildren(new Option(current.agent, current.agent));
    dangerous.checked = current.dangerous;
    $("edit-session-title").textContent = mac ? `${tags ? "Tags for" : "Edit"} “${s.name}”`
      : tags ? "Tags" : "Rename session";
    $("edit-identity").hidden = tags;
    $("edit-agent-fields").hidden = !editingAgent;
    $("edit-session-help").hidden = !editingAgent;
    $("edit-tag-fields").hidden = !tags;
    sheet.toggleAttribute("data-tags", tags);
    save.textContent = !mac && !tags ? "Rename" : "Save";
    error.textContent = "";
    update();
    hideSurface(true);
    sheet.showModal();
    const first = tags ? ticket : name;
    if (mac) {
      first.focus();
      first.select();
    } else {
      first.focus();
      first.setSelectionRange(first.value.length, first.value.length);
      window.visualViewport?.addEventListener("resize", positionPhoneAlert);
      window.visualViewport?.addEventListener("scroll", positionPhoneAlert);
      positionPhoneAlert();
    }
    if (editingAgent) {
      let names = [];
      try { names = (await call("AgentOptions")).agents.map(a => a.name).filter(Boolean); } catch {}
      if (draft !== current) return;
      // Retain a stored agent even if the catalogue is unavailable on an older core.
      agent.replaceChildren(...Array.from(new Set([...(names.length ? names : ["claude"]), current.agent]), n => new Option(n, n)));
      agent.value = current.agent;
      current.loading = false;
      update();
    }
  }
  form.oninput = update;
  agent.onchange = () => {
    if (agent.value === "opencode") dangerous.checked = false;
    update();
  };
  cancel.onclick = () => sheet.close();
  sheet.oncancel = e => { if (draft?.busy) e.preventDefault(); };
  sheet.onclose = () => {
    window.visualViewport?.removeEventListener("resize", positionPhoneAlert);
    window.visualViewport?.removeEventListener("scroll", positionPhoneAlert);
    draft = null;
    if (!document.querySelector("dialog[open]")) hideSurface(false);
  };
  form.onsubmit = async e => {
    e.preventDefault();
    update();
    if (!draft || save.disabled) return;
    const current = draft;
    const send = (method, args) => {
      if (!lookup(current.id)) throw Error(gone);
      return call(method, { id: current.id, ...args });
    };
    current.busy = true;
    error.textContent = "";
    update();
    try {
      if (current.tags) {
        const t = ticket.value.trim(), p = pr.value.trim();
        if (t !== current.ticket || p !== current.pr) await send("SetSessionTags", { ticket: t, pr: p });
      } else {
        const n = name.value.trim();
        if (n !== current.name) {
          await send("RenameSession", { name: n });
          current.name = n; // A refused agent change must not replay a successful rename.
        }
        const a = agent.value, flag = a !== "opencode" && dangerous.checked;
        if (mac && (a !== current.agent || flag !== current.dangerous)) {
          await send("SetSessionAgent", { agent: a, dangerous: flag });
        }
      }
      sheet.close();
    } catch (e) { error.textContent = String(e); }
    finally { current.busy = false; update(); }
  };
  return { open, update };
}
