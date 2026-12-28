<template>
<dialog id="create-sheet" ref="dialog" class="mac-compact-dialog" :class="{ 'phone-create': f.phoneCreate }" aria-labelledby="create-title"
  @cancel="onCancel" @close="onClose">
  <form id="create-form" ref="form" @submit.prevent="submit" @dragover="onDragover" @drop="onDrop">
    <h2 id="create-title">New session</h2>
    <CreateActions v-if="f.phoneCreate" compact :uploading="uploading" :disabled="submitDisabled" @cancel="dismiss" />
    <div class="create-body" ref="body">
      <p class="error" role="alert"><template v-if="setup">{{ setup }}. Set it up on that computer (Mac, Windows or Linux) as <a href="https://github.com/erickgnclvs/moomux#voice-input">Voice input in the moomux README</a> says.</template><template v-else>{{ error }}</template></p>
      <div class="create-group create-project">
        <label><span id="create-project-label">Project</span>
          <select name="Project" v-model="fields.Project" aria-labelledby="create-project-label" required @change="projectChanged(); f.phoneCreate && saveDraft()">
            <option v-if="f.phoneCreate" value="">choose one</option>
            <option v-for="name in projectNames" :key="name" :value="name">{{ name }}</option>
          </select></label>
      </div>
      <small id="create-project-help" :hidden="!f.phoneCreate || !!fields.Project">Choose the project to start the session in.</small>
      <div class="create-group">
        <label><span class="prompt-caption">First prompt</span>
          <textarea name="Prompt" ref="prompt" v-model="fields.Prompt" rows="4" :placeholder="micStatus || 'What should the agent do?'"
            :readonly="uploading" @input="saveDraft" @paste="onPaste"></textarea></label>
        <p id="prompt-limit" role="alert" :hidden="!tooLong">{{ tooLong ? `The prompt is ${fields.Prompt.length} characters; the limit is ${promptLimit}. Attach long text as a file.` : "" }}</p>
        <div class="prompt-tools">
          <div class="prompt-pickers" :class="{ 'chrome-glass-button': compact }">
            <button type="button" id="prompt-attach" aria-label="Attach" title="Attach" :hidden="!useAttach" :disabled="uploading || paused" @click="picker.click()">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m8 15 8-8a2 2 0 1 0-3-3l-7 7a4 4 0 0 0 6 6L21 8"/></svg>
            </button>
            <button type="button" id="prompt-snippets" popovertarget="prompt-snippet-menu" aria-label="Snippets" aria-haspopup="menu" title="Snippets" hidden>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m14 2-10 12h7l-1 8 10-13h-7z"/></svg>
            </button>
            <button type="button" id="prompt-mic" :class="{ recording }" :aria-label="micLabel" :title="micLabel" :disabled="micBusy" v-on="micEvents">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/></svg>
            </button>
            <label :hidden="useAttach">
              <span>Attach files</span>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m8 15 8-8a2 2 0 1 0-3-3l-7 7a4 4 0 0 0 6 6L21 8"/></svg>
              <input type="file" id="files" ref="picker" multiple :disabled="uploading || paused" @change="onFiles">
            </label>
          </div>
          <div id="prompt-snippet-menu" popover></div>
          <label class="agent-model-picker" :hidden="f.macDesktop">
            <span id="agent-choice-face" :class="logo || null" aria-hidden="true">{{ logo ? "" : agent ? agentLabel(agent) : "Choose an agent" }}</span>
            <select name="Agent" v-model="choiceModel" :aria-label="f.macDesktop ? null : 'Agent and model'" :title="pickerTitle" :required="required">
              <option v-if="required" value="">Choose an agent…</option>
              <template v-for="entry in groups" :key="entry.name">
                <optgroup v-if="entry.options.length" :label="entry.label" :data-agent="entry.name">
                  <option v-for="o in entry.options" :key="o.value" :value="o.value">{{ o.label }}</option>
                </optgroup>
                <option v-else :value="entry.name">{{ entry.label }}</option>
              </template>
            </select>
          </label>
          <button type="button" id="mac-agent-model" ref="trigger" aria-haspopup="menu" popovertarget="mac-agent-model-menu"
            :hidden="!f.macDesktop" :aria-label="f.macDesktop ? 'Agent and model' : null" :aria-expanded="String(menuOpen)"
            :title="pickerTitle" :aria-description="pickerTitle" @keydown="onTriggerKey"><span :class="logo || null" aria-hidden="true">{{ logo ? "" : agent || "?" }}</span></button>
          <div id="mac-agent-model-menu" ref="menu" popover role="menu" :aria-label="f.macDesktop ? 'Agent and model choices' : null"
            @toggle="onToggle" @pointermove="onMenuPointer" @keydown="onMenuKey">
            <template v-for="entry in f.macDesktop ? groups : []" :key="entry.name">
              <div role="group" :aria-label="entry.label">
                <button v-for="o in (entry.options.length ? entry.options : [{ value: entry.name, label: entry.label }])" :key="o.value"
                  type="button" tabindex="-1" :data-value="o.value" role="menuitemradio" :aria-checked="String(o.value === choice)" @click="menuPick(o.value)"><span :class="agentMarkClass(entry.name) || 'agent-brand brand-terminal'" aria-hidden="true"></span>{{ o.label }}</button>
              </div>
            </template>
          </div>
          <select name="Thinking" v-model="fields.Thinking" aria-label="Thinking" :hidden="!levels.length">
            <option v-for="id in efforts" :key="id" :value="id">{{ levelLabel(id) }}</option>
          </select>
        </div>
        <label id="opencode-row" :hidden="agent !== 'opencode' || !nativeEntries.length">OpenCode agent
          <select name="OpenCodeAgent" v-model="fields.OpenCodeAgent" @change="nativeAgent = fields.OpenCodeAgent; normalize()">
            <option v-for="a in nativeEntries" :key="a.id" :value="a.id">{{ a.name || a.id }}</option>
          </select></label>
        <small id="opencode-note" role="status" :hidden="agent !== 'opencode' || nativeEntries.length > 0">{{ openCodeNote }}</small>
        <label id="permission" :hidden="!required"><input type="checkbox" switch name="Dangerous" v-model="fields.Dangerous"> Skip permissions for this session</label>
        <!-- The sheet is modal and covers the app notice, so it shows its own. -->
        <p id="prompt-mic-hint" :hidden="!recording">{{ micHint }}</p>
        <p id="upload-progress" role="status" :hidden="!uploading">{{ uploading ? `Uploading ${remaining[0]?.name ?? "files"}…` : "" }}</p>
        <div id="upload-recovery" :hidden="!paused">
          <p id="upload-error" role="alert">{{ uploadError }}</p>
          <p id="upload-remaining">{{ paused ? `Still to attach: ${remaining.map(file => file.name).join(", ")}` : "" }}</p>
          <button type="button" id="retry-upload" @click="uploadRemaining">Retry upload</button>
          <button type="button" id="skip-upload" @click="clearUploads">Skip remaining files</button>
        </div>
      </div>
      <div class="create-group">
        <label>Name<input name="Name" v-model="fields.Name" :placeholder="namePlaceholder"></label>
        <fieldset id="branches"><legend>Branch</legend>
          <label><span id="create-branch-label">{{ compact ? "Existing branch" : "Resume existing" }}</span><input name="Branch" v-model="fields.Branch" :placeholder="compact ? 'resume, don\'t cut' : 'Existing branch'"></label>
          <label>Base branch<input name="BaseBranch" ref="baseInput" v-model="fields.BaseBranch" :aria-invalid="blamed || null" :disabled="baseDisabled" :placeholder="compact ? 'the repo\'s default' : 'The repo’s default'"></label>
        </fieldset>
      </div>
      <div class="create-group">
        <label>Ticket<input name="Ticket" v-model="fields.Ticket"></label>
        <label><span id="create-pr-label">{{ compact ? "PR" : "Pull request" }}</span><input name="PR" v-model="fields.PR"></label>
      </div>
    </div>
    <CreateActions v-if="!f.phoneCreate" :compact="compact" :uploading="uploading" :disabled="submitDisabled" @cancel="dismiss" />
  </form>
</dialog>
</template>

<script setup>
import { computed, nextTick, reactive, ref, shallowRef, triggerRef, watch } from "vue";
import CreateActions from "./CreateActions.vue";
import { store } from "../store.js";
import { agentLabel, agentMarkClass, levelLabel } from "../labels.js";
import { attachmentPayload } from "../prepare-attachment.js";
import { useVoiceInput } from "../voice-input.js";

const f = store.forms;
const promptLimit = 4000;
const modelOrder = new Intl.Collator("en", { numeric: true });
const blank = () => ({ Project: "", Prompt: "", Name: "", Branch: "", BaseBranch: "", Ticket: "", PR: "", Thinking: "", OpenCodeAgent: "", Dangerous: false });

const dialog = ref(), form = ref(), body = ref(), prompt = ref(), picker = ref(), trigger = ref(), menu = ref();
const fields = reactive(blank());
const error = ref("");
// The core says what is missing for voice input; the line that tells how to set it up has a link.
const setup = ref("");
const say = message => { setup.value = ""; error.value = message; };
// Every client outlines the Base branch field and focuses it when the core blames it.
const baseInput = ref();
const blamed = computed(() => error.value.includes("fix the base branch field"));
watch(blamed, b => { if (b) baseInput.value?.focus(); });
const projectNames = ref([]);
const version = ref(0); // bumped when the app's state changes under an open sheet
const bump = () => { version.value++; };

// Agent and model choice. `agent` "" means the project asks the user to choose.
const config = shallowRef(), agents = shallowRef([]);
const agent = ref(""), model = ref("default"), required = ref(false);
const cache = reactive(new Map()); // OpenCode choices by project
const nativeAgent = ref(""), extra = ref(null);
let seededBase = "", loadingToken;
const menuOpen = ref(false);

const compact = computed(() => f.phoneCreate || f.desktop);
const choiceValue = (name, id) => id === "default" ? name : JSON.stringify([name, id]);
const openCode = () => cache.get(fields.Project)?.options;
const openCodeVisible = () => agents.value.some(a => a.name === "opencode");
const currentProject = () => config.value?.projects[fields.Project] ?? {};
const nativeEntries = computed(() => agent.value === "opencode" ? openCode()?.agents || [] : []);
const baseDisabled = computed(() => currentProject().kind === "plain" || !!fields.Branch);

function models(entry) {
  const ids = entry.name === "opencode"
    ? ["default", ...(openCode()?.models ?? []).slice().sort((a, b) => modelOrder.compare(b, a))]
    : entry.models || [];
  const shown = ids.filter(id => id === "default" || !config.value.excluded_models?.[entry.name]?.includes(id));
  if (entry.name === "opencode" && extra.value?.project === fields.Project && !shown.includes(extra.value.model)) {
    shown.splice(1, 0, extra.value.model);
  }
  return shown;
}
// An entry with no models is a plain option; `name` keys the option groups for the Mac menu.
const groups = computed(() => agents.value.map(entry => ({
  name: entry.name, label: agentLabel(entry.name),
  options: models(entry).map(id => ({ value: choiceValue(entry.name, id), id,
    label: entry.model_names?.[id] || (id === "default" ? "Default" : id) })),
})));
const choice = computed(() => choiceValue(agent.value, model.value));
const optionValues = computed(() => new Set([...(required.value ? [""] : []),
  ...groups.value.flatMap(g => g.options.length ? g.options.map(o => o.value) : [g.name])]));
const choiceModel = computed({
  get: () => choice.value,
  set(value) {
    const previous = agent.value;
    const entry = groups.value.find(g => g.name === value || g.options.some(o => o.value === value));
    agent.value = entry?.name ?? "";
    model.value = !entry || value === entry.name ? "default" : JSON.parse(value)[1];
    normalize();
    if (agent.value === "opencode" && agent.value !== previous) discover();
  },
});
const pickerTitle = computed(() => {
  const label = groups.value.flatMap(g => g.options.length ? g.options : [{ value: g.name, label: g.label }])
    .find(o => o.value === choice.value)?.label;
  return agent.value ? `${agentLabel(agent.value)}, ${label || model.value}` : "Choose an agent";
});
const logo = computed(() => agentMarkClass(agent.value));

function effectiveModel() {
  if (model.value !== "default") return model.value;
  const options = openCode();
  const own = options?.agents?.find(a => a.id === fields.OpenCodeAgent)?.model;
  return options?.models?.includes(own) ? own : options?.default_model;
}
const levels = computed(() => {
  const entry = agents.value.find(a => a.name === agent.value);
  return agent.value === "opencode"
    ? ["default", ...(openCode()?.variants?.[effectiveModel()] ?? [])]
    : entry?.model_thinking?.[model.value] ?? entry?.thinking ?? [];
});
const efforts = computed(() => levels.value.length ? [...new Set(["default", ...levels.value])] : []);
const openCodeNote = computed(() => {
  const failure = cache.get(fields.Project)?.error;
  return !fields.Project ? "Choose a project to load OpenCode choices."
    : failure ? `OpenCode choices unavailable: ${failure} It will use its own defaults.`
    : openCode() ? "OpenCode listed no agents for this project — it will use its default."
    : "Loading OpenCode choices…";
});

// Keep the dependent selections valid after any change to the agent, model or project.
function normalize() {
  if (!optionValues.value.has(choice.value)) {
    const entry = agents.value.find(a => a.name === agent.value);
    model.value = entry ? models(entry)[0] || "default" : "default";
  }
  const entries = nativeEntries.value;
  if (entries.some(a => a.id === nativeAgent.value)) fields.OpenCodeAgent = nativeAgent.value;
  else if (!entries.some(a => a.id === fields.OpenCodeAgent)) fields.OpenCodeAgent = entries[0]?.id ?? "";
  if (agent.value === "opencode" && entries.length) nativeAgent.value = fields.OpenCodeAgent;
  if (!efforts.value.includes(fields.Thinking)) fields.Thinking = efforts.value[0] ?? "";
  if (menu.value?.matches(":popover-open")) nextTick(() => {
    const items = menuItems();
    (items.find(i => i === document.activeElement) || items.find(i => i.getAttribute("aria-checked") === "true") || items[0])?.focus();
  });
}
async function discover() {
  const key = fields.Project;
  const token = loadingToken = Symbol();
  if (!openCodeVisible() || !key) return;
  if (cache.get(key)?.error) {
    cache.delete(key);
    normalize();
  }
  try {
    const reply = await f.call("OpenCodeOptions", { project: key });
    if (token !== loadingToken) return;
    const options = reply.opencode || {};
    // A refresh may withdraw a model while the draft is open. Keep the
    // selected entry in this draft only, as Swift's extra model choice.
    cache.set(key, { options });
    if (agent.value === "opencode" && model.value !== "default" && !options.models?.includes(model.value)) {
      extra.value = { project: key, model: model.value };
    }
    normalize();
  } catch (e) {
    if (token !== loadingToken || openCode()) return;
    const message = /unknown method/i.test(String(e)) ? "This core is too old to list OpenCode’s choices." : String(e);
    cache.set(key, { error: message });
    normalize();
  }
}
function projectChanged() {
  const p = currentProject();
  const next = p.kind === "plain" ? "" : p.base_branch || "";
  if (fields.BaseBranch === seededBase) fields.BaseBranch = next;
  seededBase = next;
  // Older cores exposed per-project agent policy.
  required.value = !!p.prompt_agent;
  const desired = required.value ? "" : p.agent || agent.value || config.value.last_agent;
  agent.value = required.value ? "" : agents.value.find(a => a.name === desired)?.name || agents.value[0].name;
  fields.Dangerous = !required.value && !!p.dangerous;
  normalize();
  discover();
}
function request() {
  const req = Object.fromEntries(["Project", "Name", "Branch", "Ticket", "PR", "Prompt"].map(key => [key, fields[key]]));
  req.Name = req.Name.trim();
  req.BaseBranch = !fields.Branch && fields.BaseBranch !== seededBase ? fields.BaseBranch : "";
  req.Agent = agent.value;
  req.Model = model.value;
  req.Thinking = fields.Thinking || "default";
  if (agent.value === "opencode") {
    if (fields.Thinking && fields.Thinking !== "default") req.Model = `${effectiveModel()}#${fields.Thinking}`;
    req.Thinking = "";
    if (fields.OpenCodeAgent) req.OpenCodeAgent = fields.OpenCodeAgent;
  }
  req.AutoSubmit = !!config.value.auto_submit_default;
  if (required.value) req.Dangerous = fields.Dangerous;
  return req;
}

// The Mac agent menu keeps arrow-key focus and returns it to its trigger.
const menuItems = () => [...menu.value.querySelectorAll("button")];
function onToggle(event) {
  menuOpen.value = event.newState === "open";
  if (menuOpen.value) (menu.value.querySelector("[aria-checked=true]") || menuItems()[0])?.focus();
}
function onMenuPointer(event) {
  const item = event.target.closest("button");
  if (item && item !== document.activeElement) item.focus({ preventScroll: true });
}
function onTriggerKey(event) {
  if (!["ArrowDown", "ArrowUp"].includes(event.key) || menu.value.matches(":popover-open")) return;
  event.preventDefault();
  menu.value.showPopover();
}
function onMenuKey(event) {
  if (event.key === "Escape" || event.key === "Tab") {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
    menu.value.hidePopover();
    trigger.value.focus();
    return;
  }
  const items = menuItems();
  const index = items.indexOf(document.activeElement);
  const target = { ArrowDown: (index + 1) % items.length,
    ArrowUp: (index - 1 + items.length) % items.length, Home: 0, End: items.length - 1 }[event.key];
  if (target === undefined) return;
  event.preventDefault();
  items[target]?.focus();
}
function menuPick(value) {
  menu.value.hidePopover();
  choiceModel.value = value;
  trigger.value.focus();
}

// Drafts, uploads and submission.
const draftKey = () => f.host === "local" ? "prompt:tcp/local" : `prompt:${f.host || "local"}`; // `local` is also a valid TCP hostname
const remaining = shallowRef([]);
const uploading = ref(false), uploadError = ref("");
let pending = false, opening = false, createFromPane = false;
const paused = computed(() => !uploading.value && remaining.value.length > 0);
const useAttach = computed(() => f.inspectFiles || f.desktop);
const tooLong = computed(() => fields.Prompt.length > promptLimit);
const namePlaceholder = computed(() => !compact.value ? "From branch or prompt" : fields.Branch ? "from the branch"
  : fields.Prompt.trim() ? "from the prompt" : "assigned");
// The mic (voice-input.js): the words go into the prompt at the cursor, and the draft keeps them.
const { recording, busy: micBusy, status: micStatus, label: micLabel, hint: micHint, events: micEvents, cancel: cancelMic } = useVoiceInput({
  action: (method, args) => f.call(method, args), invoke: (command, args) => f.invoke(command, args), box: () => prompt.value, text: () => fields.Prompt,
  write: value => { fields.Prompt = value; saveDraft(); }, live: () => !!dialog.value?.open, say,
  setup: note => { error.value = ""; setup.value = note; },
});
const submitDisabled = computed(() => (version.value, !f.canCreate?.()) || uploading.value || paused.value ||
  !fields.Project || !choice.value || tooLong.value || recording.value || micBusy.value);

function saveDraft() {
  localStorage.setItem(draftKey(), fields.Prompt);
  if (!f.phoneCreate) return;
  if (fields.Prompt && fields.Project) localStorage.setItem(`${draftKey()}:project`, fields.Project);
  else localStorage.removeItem(`${draftKey()}:project`);
}
function clearUploads() {
  remaining.value = [];
  uploading.value = false;
  uploadError.value = "";
}
async function uploadRemaining() {
  if (uploading.value || !remaining.value.length) return;
  const batch = remaining.value;
  const el = prompt.value;
  let cursor = el.selectionStart;
  uploading.value = true;
  say("");
  try {
    while (batch.length) {
      const payload = await attachmentPayload(batch[0], f.inspectFiles || f.macDesktop);
      if (remaining.value !== batch) return;
      const { path } = await f.call("SaveFile", payload);
      if (remaining.value !== batch) return;
      if (!path) throw Error(`No uploaded path returned for ${payload.name}`);
      el.setRangeText(` ${path} `, cursor, cursor, "end");
      cursor = el.selectionEnd;
      batch.shift();
      triggerRef(remaining);
      fields.Prompt = el.value;
      saveDraft();
    }
  } catch (e) {
    if (remaining.value === batch) {
      if (batch.length) uploadError.value = String(e);
      else say(String(e));
    }
  } finally {
    if (remaining.value === batch) uploading.value = false;
  }
}
function attachFiles(files) {
  const start = !remaining.value.length;
  remaining.value.push(...files);
  triggerRef(remaining);
  if (start) uploadRemaining();
}
function onFiles() {
  attachFiles([...picker.value.files]);
  picker.value.value = "";
}
const onDragover = event => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); };
function onDrop(event) {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  attachFiles([...event.dataTransfer.files]);
}
function onPaste(event) {
  if (!event.clipboardData.files.length) return;
  event.preventDefault();
  attachFiles([...event.clipboardData.files]);
}

function onClose() {
  cancelMic();
  if (!document.querySelector("dialog[open]")) f.hideSurface(false);
  clearUploads();
}
function dismiss() {
  if (uploading.value) return;
  dialog.value.close();
  // WKWebView needs the Cancel gesture to reopen the pane's keyboard.
  if (createFromPane) f.hideSurface(false);
}
function onCancel(event) {
  if (uploading.value || event.target === dialog.value) event.preventDefault();
  if (!uploading.value && event.target === dialog.value) dismiss();
}

async function submit() {
  if (!dialog.value.open || pending || submitDisabled.value || remaining.value.length) return;
  const req = request();
  const sessionCreated = f.prepareSessionCreated(createFromPane);
  pending = true;
  dialog.value.close();
  if (createFromPane) f.hideSurface(false);
  try {
    const result = await f.call("CreateSession", { req });
    if (!result.session) throw Error("No session in the reply. Check the list before retrying.");
    if (localStorage.getItem(draftKey()) === req.Prompt) {
      localStorage.removeItem(draftKey());
      if (f.phoneCreate) localStorage.removeItem(`${draftKey()}:project`);
    }
    if (result.session.id) sessionCreated(result.session.id, result.hint);
    f.notice(result.hint || `Created ${result.session.name}`);
  } catch (e) {
    say(String(e));
    f.show(dialog.value);
    body.value.scrollTop = 0;
  } finally { pending = false; }
}

async function openCreate(fromPane) {
  const manage = document.getElementById("manage-sheet");
  if (opening || pending || dialog.value.open || !f.canCreate()) return;
  opening = true;
  try {
    const [cfg, options] = await Promise.all([f.call("Config"), f.call("AgentOptions")]);
    if (!f.canCreate()) return;
    if (fromPane && (!manage.open || f.selection()?.id !== fromPane || document.getElementById("pane-new").hidden)) return;
    const c = cfg.cfg;
    const projects = Object.keys(c.projects || {});
    if (!projects.length) throw Error(f.desktop ? "Add a project in Settings before creating a session." : "Add a project in Moomux on your Mac — Settings → Projects — and it appears here.");
    const names = [...new Set([...(c.order || []), ...projects.sort()])].filter(n => projects.includes(n));
    Object.assign(fields, blank());
    fields.Prompt = localStorage.getItem(draftKey()) || "";
    projectNames.value = names;
    if (f.phoneCreate) {
      const saved = fields.Prompt && localStorage.getItem(`${draftKey()}:project`);
      fields.Project = projects.includes(saved) ? saved : "";
    } else fields.Project = projects.includes(f.selection()?.project) ? f.selection().project : names[0];
    config.value = c;
    const all = options.agents?.length ? options.agents : [{ name: "claude" }];
    agents.value = all.filter(a => !c.excluded_agents?.includes(a.name));
    if (!agents.value.length) agents.value = all.slice(0, 1);
    agent.value = c.last_agent === "agy" ? "antigravity" : c.last_agent || "claude";
    model.value = "default";
    extra.value = null;
    seededBase = "";
    nativeAgent.value = "";
    projectChanged();
    say("");
    createFromPane = Boolean(fromPane);
    if (fromPane) manage.close();
    await nextTick();
    f.show(dialog.value);
    if (f.desktop) {
      dialog.value.tabIndex = -1;
      dialog.value.focus({ preventScroll: true });
    }
    body.value.scrollTop = 0;
  } catch (e) {
    if (fromPane && manage.open) f.manageError(String(e));
    else f.alert(String(e));
  }
  finally { opening = false; }
}

Object.assign(f, { openCreate, refreshCreate: bump, createAgent: () => agent.value });
</script>
