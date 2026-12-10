<script setup>
import DrawerGrabber from "./DrawerGrabber.vue";
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { store } from "../store.js";
import { agentLabel } from "../labels.js";
import { appearanceSetting, setAppearance } from "../appearance.js";
import { solidChrome, systemSolid } from "../chrome-pref.js";
import { phoneUsesGhostty, ghosttyPreference } from "../phone-settings.js";
import { settingsHooks as hooks } from "../mac-settings.js";
import { showProjectConfig } from "../mac-core-settings.js";
import { applyPalette } from "../session-state.js";
import { openCodeModelIds, readOpenCodeCatalog } from "../model-catalog.js";
import ProjectList from "./ProjectList.vue";

const sheet = ref(null);
const body = ref(null);
const backButton = ref(null);
const agentsPage = ref(null);

const page = ref("root"); // "root", "agents", "models" or "projects"
const message = ref("");
const retryShown = ref(false);
const busy = ref(true); // shared controls wait for the computer's answer
const sendFirst = ref(false);
const terminalPane = ref(false);
const sortRecent = ref(false);
const themes = ref(["default"]);
const theme = ref("default");
let coreAppearance = "";
const agentsView = shallowRef(null); // { agents, cfg }
const modelsView = shallowRef(null); // { rows: [{ id, name, shown }], advice }
const version = ref(0); // a fresh load recreates the rows, so a refused toggle snaps back

const autofocusNew = ref(true);
const emoji = ref(localStorage.getItem("showProjectEmoji") === "true");
const mergeRight = ref(false);
const appearance = ref(appearanceSetting());
const glass = ref(solidChrome.level());
const ghostty = ref(phoneUsesGhostty());

const computer = computed(() => store.computerName?.(store.activeComputer) || "the connected computer");
const connected = computed(() => store.online && !store.switching);
const title = computed(() => page.value === "root" ? "Settings"
  : page.value === "projects" ? "Projects" : page.value === "agents" ? "Agents & Models" : `${agentLabel(selectedAgent.value)} Models`);
const selectedAgent = ref("");
const backHidden = () => page.value === "root" || (fromUsage && page.value === "agents");
const sharedAgents = computed(() => {
  const { agents, cfg } = agentsView.value || { agents: [], cfg: {} };
  const hidden = cfg.excluded_agents || [];
  const visible = agents.filter(a => !hidden.includes(a.name)).length;
  const names = agents.filter(a => a.name === "opencode" || a.models?.some(id => id !== "default")).map(a => a.name);
  if (cfg.excluded_models?.opencode?.length && !names.includes("opencode")) names.push("opencode");
  return {
    agents: agents.map(({ name }) => ({ name, shown: !hidden.includes(name), last: !hidden.includes(name) && visible <= 1 })),
    models: names,
  };
});

let generation = 0, write, previousConnection, fromUsage = false;
const call = (method, args) => store.dispatch(method, args);

function device(key, on) {
  localStorage.setItem(key, String(on));
}
function setEmoji() {
  device("showProjectEmoji", emoji.value);
  store.phoneEmoji = emoji.value;
}

function setPage(next, agent) {
  page.value = next;
  selectedAgent.value = agent;
  agentsView.value = modelsView.value = null;
  body.value.scrollTop = 0;
  return load();
}
async function showModels(agent, hidden, request) {
  let ids = agent?.models || [], advice = "";
  if (selectedAgent.value === "opencode") {
    const catalog = await readOpenCodeCatalog(call);
    ids = openCodeModelIds(catalog.models, hidden);
    advice = catalog.status;
  }
  if (request !== generation) return;
  const rows = ids.filter(id => id !== "default").map(id => ({
    id, name: agent?.model_names?.[id] || id, shown: !hidden.includes(id),
  }));
  if (!rows.length && !advice) advice = "No named models are available.";
  modelsView.value = { rows, advice };
}
// An older core may serve Config but not Themes. Keep its stored value.
function showThemes(selected, request) {
  themes.value = [...new Set(["default", selected])];
  theme.value = selected;
  hooks.readThemes().then(list => {
    if (request !== generation) return;
    themes.value = [...new Set([...(list.length ? list.map(t => t.name) : ["default"]), selected])];
    applyPalette(list, selected);
  });
}
async function load(warning = "", restore = "") {
  const request = ++generation;
  retryShown.value = false;
  busy.value = true;
  previousConnection = connected.value;
  if (!previousConnection) {
    message.value = `Connect to ${computer.value} to edit shared settings.`;
    return;
  }
  message.value = "Loading shared settings…";
  try {
    // Reopening while a mutation is in flight must read after it completes.
    if (write) await write.catch(() => {});
    if (request !== generation) return;
    const [{ cfg, project_emoji }, table] = await Promise.all([
      call("Config"), ["agents", "models"].includes(page.value) ? call("AgentOptions") : null,
    ]);
    if (request !== generation) return;
    if (!cfg) throw Error("No configuration in the core reply.");
    sendFirst.value = !!cfg.auto_submit_default;
    terminalPane.value = !cfg.no_terminal_pane;
    sortRecent.value = !!cfg.sort_recent_first;
    coreAppearance = cfg.appearance || "";
    showThemes(cfg.theme || "default", request);
    if (page.value === "projects") showProjectConfig(cfg, project_emoji || {});
    const agents = table?.agents || [];
    version.value++;
    if (page.value === "agents") agentsView.value = { agents, cfg };
    if (page.value === "models") {
      await showModels(agents.find(a => a.name === selectedAgent.value), cfg.excluded_models?.[selectedAgent.value] || [], request);
      if (request !== generation) return;
    }
    busy.value = false;
    message.value = warning;
    await nextTick();
    if (restore && [document.body, sheet.value].includes(document.activeElement)) {
      [...sheet.value.querySelectorAll("label")].find(l => l.textContent === restore)?.control?.focus();
    }
  } catch (error) {
    if (request !== generation) return;
    message.value = [warning, `Shared settings unavailable: ${error}`].filter(Boolean).join(" ");
    retryShown.value = true;
  }
}
async function save(method, args, restore) {
  if (write || !connected.value || !sheet.value.open) return;
  const request = ++generation;
  busy.value = true;
  message.value = `Saving to ${computer.value}…`;
  write = call(method, args);
  let warning = "";
  try { await write; }
  catch (error) { warning = `Couldn’t confirm setting: ${error}`; }
  finally { write = null; }
  if (request === generation) load(warning, restore);
}

async function openAgents() {
  setPage("agents");
  await nextTick();
  backButton.value.focus();
}
async function openProjects() {
  setPage("projects");
  await nextTick();
  backButton.value.focus();
}
async function openModels(agent) {
  setPage("models", agent);
  await nextTick();
  backButton.value.focus();
}
async function goBack() {
  if (page.value !== "models") {
    const from = page.value;
    setPage("root");
    document.getElementById(from === "projects" ? "phone-project-settings" : "phone-agent-settings").focus();
    return;
  }
  const agent = selectedAgent.value;
  const pending = setPage("agents");
  const request = generation;
  await pending;
  if (request !== generation || !sheet.value.open) return;
  await nextTick();
  if ([backButton.value, sheet.value, document.body].includes(document.activeElement)) {
    agentsPage.value.querySelector(`[data-model-agent="${CSS.escape(agent)}"]`)?.focus();
  }
}

// app.js asks for the screen through store.phoneSettings: "root", or "agents" from the usage sheet.
watch(() => store.phoneSettings, start => {
  if (!start) return;
  store.phoneSettings = null;
  autofocusNew.value = store.deviceDefaults.autofocusNewSession();
  mergeRight.value = store.deviceDefaults.mergeRightLinks();
  fromUsage = start === "agents";
  sheet.value.showModal();
  setPage(start);
});
watch(connected, () => {
  if (sheet.value.open && previousConnection !== connected.value) load();
});
</script>

<template>
<dialog id="phone-settings" ref="sheet" aria-labelledby="phone-settings-title" @close="generation++">
  <DrawerGrabber />
  <header>
    <button id="phone-settings-back" ref="backButton" :hidden="backHidden()" @click="goBack">Back</button>
    <h2 id="phone-settings-title">{{ title }}</h2>
    <form method="dialog"><button autofocus data-close>Done</button></form>
  </header>
  <div class="phone-settings-body" ref="body">
    <section id="phone-settings-root" :hidden="page !== 'root'">
      <button id="phone-agent-settings" class="destination" @click="openAgents">Agents &amp; Models</button>
      <button id="phone-project-settings" class="destination" @click="openProjects">Projects</button>
      <fieldset id="phone-new-defaults">
        <legend>New Sessions</legend>
        <label><input id="phone-autofocus-new" type="checkbox" switch v-model="autofocusNew" @change="device('autoFocusNewSession', autofocusNew)">Open New Sessions</label>
        <label><input id="phone-send-first" type="checkbox" switch :checked="sendFirst" :disabled="busy"
          @change="sendFirst = $event.target.checked; save('SetAutoSubmitDefault', { on: sendFirst }, 'Send First Prompt by Default')">Send First Prompt by Default</label>
        <label><input id="phone-terminal-pane" type="checkbox" switch :checked="terminalPane" :disabled="busy"
          @change="terminalPane = $event.target.checked; save('SetTerminalPane', { on: terminalPane }, 'Include a Terminal Pane')">Include a Terminal Pane</label>
      </fieldset>
      <p>Opening new sessions is a device preference. The prompt and terminal pane defaults are shared on <span class="settings-computer">{{ computer }}</span>.</p>
      <fieldset id="phone-core-prefs">
        <legend>Session List</legend>
        <label><input id="phone-sort-recent" type="checkbox" switch :checked="sortRecent" :disabled="busy"
          @change="sortRecent = $event.target.checked; save('SetSortRecentFirst', { on: sortRecent }, 'Sort Sessions by Last Opened')">Sort Sessions by Last Opened</label>
      </fieldset>
      <fieldset id="phone-theme-prefs">
        <legend>Theme</legend>
        <label><select id="phone-core-theme" aria-label="Theme" :value="theme" :disabled="busy"
          @change="theme = $event.target.value; save('SetTheme', { theme, appearance: coreAppearance }, 'Theme')"><option v-for="name in themes" :key="name" :value="name">{{ name }}</option></select>Theme</label>
      </fieldset>
      <p>Sorting and theme are shared with every device connected to this computer.</p>
      <fieldset id="phone-device-prefs">
        <legend>This Device</legend>
        <label><input id="phone-list-emoji" type="checkbox" switch v-model="emoji" @change="setEmoji">Show Project Emoji</label>
        <label><input id="phone-mergeright-links" type="checkbox" switch v-model="mergeRight" @change="device('mergeRightLinks', mergeRight)">Open PRs in MergeRight</label>
        <label><select id="phone-app-appearance" aria-label="Appearance" v-model="appearance" @change="setAppearance(appearance)">
          <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
        </select>Appearance</label>
        <label><select id="phone-chrome-level" aria-label="Transparency" v-model="glass" @change="solidChrome.setLevel(glass)">
          <option value="default">Default</option><option value="tinted">More Opaque</option><option value="solid">Solid</option>
        </select>Transparency</label>
      </fieldset>
      <p v-if="systemSolid" id="phone-chrome-note">Solid while the system reduces transparency.</p>
      <fieldset id="phone-renderer-prefs" :hidden="!store.phoneGhostty">
        <legend>Terminal Renderer</legend>
        <label><input id="phone-use-ghostty" type="checkbox" switch role="switch" aria-describedby="phone-renderer-help" v-model="ghostty" @change="device(ghosttyPreference, ghostty)">Use Ghostty</label>
        <p id="phone-renderer-help">Turn off to use xterm.js. Both use the same colors, from the Ghostty config file on the computer. Applies the next time you open a terminal.</p>
      </fieldset>
      <button id="list-usage-settings" class="destination" type="button" @click="store.usageSettingsOpen = true">Usage Settings</button>
    </section>
    <section id="phone-settings-projects" :hidden="page !== 'projects'"><ProjectList v-if="page === 'projects'" phone /></section>
    <section id="phone-settings-agents" ref="agentsPage" :hidden="page === 'root' || page === 'projects'">
      <template v-if="page === 'agents' && agentsView">
        <fieldset :key="version">
          <legend>Agents Shared on {{ computer }}</legend>
          <div class="phone-settings-rows">
            <label v-for="a in sharedAgents.agents" :key="a.name"><input type="checkbox" switch :checked="a.shown" :disabled="busy || a.last"
              @change="save('SetAgentExcluded', { agent: a.name, on: !$event.target.checked }, agentLabel(a.name))">{{ agentLabel(a.name) }}</label>
          </div>
          <p>Choose which agents appear in session pickers on this computer and its connected devices. Keep at least one visible.</p>
        </fieldset>
        <fieldset :key="'m' + version">
          <legend>Models Shared on {{ computer }}</legend>
          <div class="phone-settings-rows">
            <button v-for="name in sharedAgents.models" :key="name" class="destination" :data-model-agent="name" :disabled="busy"
              @click="openModels(name)">{{ agentLabel(name) }}</button>
            <p v-if="!sharedAgents.models.length">No model lists are available yet.</p>
          </div>
          <p>Choose which named models appear in Moomux’s pickers. The agent’s default stays available.</p>
        </fieldset>
      </template>
      <fieldset v-else-if="page === 'models' && modelsView" :key="version">
        <div class="phone-settings-rows">
          <p v-if="modelsView.advice">{{ modelsView.advice }}</p>
          <label v-for="m in modelsView.rows" :key="m.id"><input type="checkbox" switch :checked="m.shown" :disabled="busy"
            @change="save('SetModelExcluded', { agent: selectedAgent, model: m.id, on: !$event.target.checked }, m.name)">{{ m.name }}</label>
        </div>
        <p>Model visibility is shared across projects on {{ computer }}.</p>
      </fieldset>
    </section>
    <p id="phone-settings-message" role="status">{{ message }}</p>
    <button id="phone-settings-retry" :hidden="!retryShown" @click="load()">Reload Shared Settings</button>
  </div>
</dialog>
</template>
