<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from "vue";
import { core, call, load } from "../mac-core-settings.js";
import { settingsHooks as hooks } from "../mac-settings.js";
import { installProjectScripts } from "../project-scripts.js";

const dialog = ref();
const formEl = ref();
const repoInput = ref();
const mode = ref();
const target = ref("");
const plain = ref(false);
const nameLocked = ref(false);
const optionsOpen = ref(false);
const supportsSeparateCodex = ref(false);
const message = ref("");
const picking = ref(false);
const form = reactive({ repo: "", name: "", base_branch: "", branch_prefix: "", emoji: "",
  dangerous: false, no_worktree: false, codex_no_daemon: false });
let original, pending, opening, starting = false, scripts;
// Setup scripts and renaming come with the core's userscript methods; project-scripts.js drives that section by id.
onMounted(() => { scripts = installProjectScripts(call, formEl.value); });

const editing = computed(() => mode.value === "add" || mode.value === "edit");
const title = computed(() => ({ add: "Add project", edit: `Edit ${target.value}`,
  choose: "Path is not a git repository", remove: `Remove ${target.value}?` })[mode.value]);
const projects = () => core.cfg ? core.cfg.projects || {} : null;

function show(modeName, text = "") {
  mode.value = modeName;
  message.value = text;
}
async function open(modeName) {
  if (!projects() || core.projectBusy || dialog.value.open || starting) return;
  const name = modeName === "add" ? "" : core.selectedProject;
  if (modeName !== "add" && !Object.hasOwn(projects(), name)) return;
  target.value = name;
  original = name ? projects()[name] : {};
  opening = {};
  pending = null;
  core.projectStatus = "";
  Object.assign(form, { repo: original.repo || "", name, base_branch: original.base_branch || "",
    branch_prefix: original.branch_prefix || "", emoji: original.emoji || "",
    dangerous: !!original.dangerous, no_worktree: !!original.no_worktree });
  nameLocked.value = modeName !== "add";
  optionsOpen.value = false;
  supportsSeparateCodex.value = modeName === "edit" && Object.hasOwn(original, "codex_no_daemon");
  form.codex_no_daemon = original.codex_no_daemon === true;
  plain.value = original.kind === "plain";
  scripts.close();
  // Renaming and setup scripts need a core with the userscript methods; older cores hide both.
  if (modeName === "edit") {
    const current = opening;
    scripts.open(name, original.kind !== "plain").then(supported => {
      if (supported && current === opening && dialog.value.open && mode.value === "edit" && !core.projectBusy) nameLocked.value = false;
    });
  }
  show(modeName, modeName === "remove" ? `Remove “${name}” (${original.repo}) from the core configuration? Files stay on disk. Projects with sessions cannot be removed.` : "");
  starting = true;
  await nextTick(); // The mode's fields must be in place before the sheet takes focus.
  starting = false;
  dialog.value.showModal();
  if (modeName === "remove") document.getElementById("project-cancel").focus();
}
// Settings asks for a sheet by setting `core.projectMode`.
watch(() => core.projectMode, modeName => {
  if (!modeName) return;
  core.projectMode = "";
  open(modeName);
}, { flush: "sync" });
watch(() => core.cfg, cfg => { if (!cfg && dialog.value.open) dialog.value.close(); }, { flush: "sync" });

async function choose() {
  if (!hooks.chooseProjectFolder || picking.value || core.projectBusy || !dialog.value.open) return;
  const current = opening;
  picking.value = true;
  try {
    const path = await hooks.chooseProjectFolder();
    if (path && dialog.value.open && current === opening) {
      form.repo = path;
      message.value = "";
    }
  } catch (error) {
    if (dialog.value.open && current === opening) message.value = String(error);
  } finally {
    picking.value = false;
    if (dialog.value.open && current === opening) repoInput.value.focus();
  }
}

async function mutate(method, args, renameFrom) {
  if (core.projectBusy || !dialog.value.open || !projects()) return;
  core.projectBusy = true;
  try {
    // UpdateProject replaces the entire record. Don't overwrite edits made
    // since this sheet opened or confirm removal of a changed project.
    const { cfg } = await call("Config");
    if (!projects() || !dialog.value.open) return;
    const latest = cfg?.projects || {};
    if (!cfg || (target.value ? JSON.stringify(latest[target.value]) !== JSON.stringify(original) :
        Object.hasOwn(latest, args.name))) throw Error("Project configuration changed. Reopen the project to review it.");
    if (renameFrom) {
      if (Object.hasOwn(latest, args.name)) throw Error("That project name already exists.");
      await call("RenameProject", { name: renameFrom, new_name: args.name });
      core.selectedProject = args.name;
    }
    const reply = await call(method, args);
    if (!dialog.value.open) return;
    if (method === "AddProject" && reply?.code === "not_git_repo") {
      pending = args;
      show("choose", `${args.proj.repo}: initialize Git here and create an empty first commit, or use the folder directly without branches or worktrees.`);
      return;
    }
    dialog.value.close();
    core.projectStatus = `${args.name}: ${method === "RemoveProject" ? "removed from configuration" : "saved"}.`;
    await load();
  } catch (error) {
    // A lost reply can follow a successful write. Refresh rather than
    // offering an immediate replay, especially for git initialization.
    if (!dialog.value.open) return;
    dialog.value.close();
    core.projectStatus = `${args.name}: ${error}`;
    await load();
  } finally {
    core.projectBusy = false;
    if (dialog.value.open && mode.value === "choose") nextTick(() => document.getElementById("project-cancel").focus());
  }
}

function submit() {
  if (core.projectBusy || picking.value || !dialog.value.open || !editing.value) return;
  const repo = form.repo.trim();
  const folder = repo.replace(/\/+$/, "").split("/").at(-1);
  const typed = form.name.trim();
  const name = target.value ? (nameLocked.value ? target.value : typed)
    : typed || ([".", "..", "~"].includes(folder) ? "" : folder.replace(/\s+/g, "-"));
  if (!repo || !name || /[\s/\\]/.test(name)) {
    message.value = "Enter a repo path and a project name without whitespace or slashes.";
    return;
  }
  if (name !== target.value && Object.hasOwn(projects(), name)) {
    message.value = "That project name already exists.";
    return;
  }
  const proj = { ...original, repo };
  for (const key of ["emoji", "base_branch", "branch_prefix"]) {
    const value = form[key].trim();
    if (value) proj[key] = value;
    else delete proj[key];
  }
  for (const key of ["dangerous", "no_worktree"]) proj[key] = form[key];
  // The core preserves this option when omitted. Send a boolean only when the switch changed.
  delete proj.codex_no_daemon;
  if (supportsSeparateCodex.value && form.codex_no_daemon !== (original.codex_no_daemon === true)) {
    proj.codex_no_daemon = form.codex_no_daemon;
  }
  mutate(target.value ? "UpdateProject" : "AddProject", { name, proj }, target.value && name !== target.value ? target.value : undefined);
}
</script>

<template>
<dialog id="project-sheet" ref="dialog" class="mac-compact-dialog" aria-labelledby="project-title" :data-mode="mode" @cancel="(core.projectBusy || scripts?.busy) && $event.preventDefault()" @close="scripts?.close()">
  <h2 id="project-title">{{ title }}</h2>
  <form id="project-form" ref="formEl" @submit.prevent="submit">
    <fieldset id="project-fields" :hidden="!editing" :disabled="!editing || core.projectBusy">
      <div class="project-field-group">
        <div class="project-path-row">
          <label><span>Repo path</span><input ref="repoInput" v-model="form.repo" name="repo" aria-label="Repo path on the core" required placeholder="~/src/example"></label>
          <button type="button" id="project-choose" :hidden="!hooks.chooseProjectFolder" :disabled="picking || core.projectBusy" @click="choose">Choose…</button>
        </div>
        <label><span>Name</span><input v-model="form.name" name="name" aria-label="Project name" placeholder="From the folder" :disabled="nameLocked"></label>
        <label data-git-project :hidden="plain"><span>Base branch</span><input v-model="form.base_branch" name="base_branch" placeholder="main"></label>
      </div>
      <div class="project-field-group">
        <label><input v-model="form.dangerous" type="checkbox" switch name="dangerous"> Skip permission prompts</label>
      </div>
      <details class="project-field-group" id="project-options" :open="optionsOpen" @toggle="optionsOpen = $event.target.open">
        <summary>More options</summary>
        <label data-git-project :hidden="plain"><span>Branch prefix</span><input v-model="form.branch_prefix" name="branch_prefix" placeholder="Optional, e.g. work/"></label>
        <label data-git-project :hidden="plain"><input v-model="form.no_worktree" type="checkbox" switch name="no_worktree"> One folder, no worktrees</label>
        <label><span>Emoji</span><input v-model="form.emoji" name="emoji" aria-label="Project emoji" placeholder="None"></label>
        <template v-if="supportsSeparateCodex">
          <label><input v-model="form.codex_no_daemon" type="checkbox" switch name="codex_no_daemon" aria-describedby="separate-codex-note"> Run Codex separately</label>
          <p id="separate-codex-note">Helps Chat identify the conversation in new or reopened sessions. Codex Remote Control is unavailable for those sessions.</p>
        </template>
      </details>
      <section class="project-field-group" id="project-scripts" aria-labelledby="project-scripts-title" data-git-project hidden>
        <h3 id="project-scripts-title">Setup scripts</h3>
        <p class="project-scripts-note">Run on the computer after a worktree is created or before one is removed.</p>
        <ul id="project-script-list" aria-labelledby="project-scripts-title"></ul>
        <div id="project-script-editor" role="group" aria-label="Script editor" hidden>
          <label><span>Name</span><input name="script_name" aria-label="Script name" placeholder="10-setup.sh" autocapitalize="off" autocorrect="off" spellcheck="false"></label>
          <label><span>Runs</span><select name="script_event" aria-label="When the script runs">
            <option value="worktree-create">After a worktree is created</option>
            <option value="worktree-delete">Before a worktree is removed</option>
          </select></label>
          <label><span>For</span><select name="script_scope" aria-label="Projects the script runs for">
            <option value="project">This project</option>
            <option value="">All projects</option>
          </select></label>
          <textarea name="script_body" aria-label="Script contents" rows="10" spellcheck="false" autocapitalize="off" autocorrect="off"></textarea>
          <div class="project-script-actions">
            <button type="button" id="project-script-cancel">Cancel</button>
            <button type="button" id="project-script-save">Save Script</button>
          </div>
        </div>
        <button type="button" id="project-script-add">Add Script…</button>
        <p id="project-script-status" role="status"></p>
      </section>
    </fieldset>
    <p id="project-message" role="status">{{ message }}</p>
    <div class="buttons wrap">
      <button type="button" id="project-cancel" :disabled="core.projectBusy" @click="!core.projectBusy && dialog.close()">Cancel</button>
      <button type="submit" id="project-submit" :hidden="!editing" :disabled="core.projectBusy">{{ mode === "add" ? "Add" : "Save" }}</button>
      <button type="button" id="project-init" :hidden="mode !== 'choose'" :disabled="core.projectBusy" @click="mode === 'choose' && mutate('InitProjectAndAdd', pending)">Init a git repo</button>
      <button type="button" id="project-plain" :hidden="mode !== 'choose'" :disabled="core.projectBusy" @click="mode === 'choose' && mutate('AddPlainProject', pending)">Add as plain folder</button>
      <button type="button" id="project-confirm-remove" :hidden="mode !== 'remove'" :disabled="core.projectBusy" @click="mode === 'remove' && mutate('RemoveProject', { name: target })">Remove project</button>
    </div>
  </form>
</dialog>
</template>

<style scoped>
#separate-codex-note { margin: 0 0 10px; color: var(--muted); font-size: .85em }
.ios #separate-codex-note { margin-inline: 16px }
</style>
