<script setup>
import { core, moveProject, projectNames } from "../mac-core-settings.js";

// The core's projects, as a list with Add, Edit, Remove and ordering. ProjectSheet.vue opens for `core.projectMode`.
// A phone edits and orders existing projects only: a new project needs a repo path on the computer,
// and removal stays a computer-side decision.
defineProps({ phone: Boolean });
const projectFlags = name => {
  const project = core.cfg.projects[name];
  const flags = [project.kind === "plain" ? "plain" : project.no_worktree ? "no worktree" : "",
    project.dangerous ? "⚠ dangerous" : ""].filter(Boolean);
  return flags.length ? `  ${flags.join(" · ")}` : "";
};
const cannotMove = delta => {
  const index = projectNames.value.indexOf(core.selectedProject);
  return core.projectBusy || index < 0 || index + delta < 0 || index + delta >= projectNames.value.length;
};
</script>

<template>
  <fieldset id="project-settings" aria-label="Projects on this core" :hidden="!core.cfg">
    <div id="settings-project" role="radiogroup" aria-label="Project">
      <label v-for="name in projectNames" :key="name">
        <input v-model="core.selectedProject" type="radio" name="settings-project-choice" :value="name" :aria-label="name">
        <span aria-hidden="true">{{ core.cfg.projects[name].emoji || core.projectEmoji[name] || "" }}</span>
        <span>{{ name }}<small v-if="projectFlags(name)">{{ projectFlags(name) }}</small><small class="project-path">{{ core.cfg.projects[name].repo || "" }}</small></span>
      </label>
    </div>
    <p class="empty-projects">{{ phone ? "No projects yet. Add a project in Moomux on your Mac." : "No projects. Add a repository to get started." }}</p>
    <div class="buttons">
      <button id="project-add" type="button" aria-label="Add project…" :hidden="phone" :disabled="core.projectBusy" @click="core.projectMode = 'add'"><span aria-hidden="true">＋</span> Add</button>
      <button id="project-edit" type="button" aria-label="Edit project…" :disabled="core.projectBusy || !core.selectedProject" @click="core.projectMode = 'edit'">Edit</button>
      <button id="project-remove" type="button" aria-label="Remove project…" :hidden="phone" :disabled="core.projectBusy || !core.selectedProject" @click="core.projectMode = 'remove'">Remove</button>
      <button id="project-up" type="button" aria-label="Move project up" title="Move project up" :disabled="cannotMove(-1)" @click="moveProject(-1)">↑</button>
      <button id="project-down" type="button" aria-label="Move project down" title="Move project down" :disabled="cannotMove(1)" @click="moveProject(1)">↓</button>
    </div>
    <p id="project-status" role="status">{{ core.projectStatus }}</p>
    <p>Removing a project only drops it from moomux’s config. Nothing on disk is touched, and its sessions have to be deleted first.</p>
  </fieldset>
</template>
