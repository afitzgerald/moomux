<template>
<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true">
  <symbol id="glyph-working" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.5" pathLength="24" stroke-width="1" stroke-dasharray=".05 .95"/></symbol>
  <symbol id="glyph-background" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M5 8h.1M8 8h.1M11 8h.1" stroke-width="2"/></symbol>
  <symbol id="glyph-done" viewBox="0 0 16 16"><g stroke-width="1.15"><circle cx="8" cy="8" r="6.45"/><path d="m5.3 8.3 2 2.2 3.5-4.8"/></g></symbol>
  <symbol id="glyph-needs-input" viewBox="0 0 16 16"><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M8 1a7 7 0 1 1 0 14A7 7 0 0 1 8 1Zm-.8 3h1.6l-.2 5H7.4Zm0 6.5h1.6V12H7.2Z"/></symbol>
  <symbol id="glyph-parked" viewBox="0 0 16 16"><path stroke-width="1.05" d="M5.2 4.8a5.6 5.6 0 1 0 7.6 7.6 6.1 6.1 0 0 1-7.6-7.6Z"/><path stroke-width=".85" d="M9 .8h2l-2 2.4h2m1.1.3h1.6l-1.6 2h1.6m-4.3.5h1.5L9.4 8h1.5"/></symbol>
  <symbol id="glyph-unknown" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M6.2 6.1c0-2.1 4-2.1 4 0 0 1.4-2.2 1.4-2.2 3M8 11h.1"/></symbol>
</svg>
<MacToolbar v-if="desktop" />
<main>
  <Sidebar />
  <SelectSheet />
  <dialog id="phone-notes" aria-labelledby="phone-notes-title">
    <DrawerGrabber />
    <header class="chrome-scroll-edge"><h2 id="phone-notes-title">What’s New</h2><form method="dialog"><button data-close>Done</button></form></header>
    <ReleaseNotes v-if="phoneListToolbar" />
  </dialog>
  <MacNotesSheet v-if="desktop" />
  <AboutSheet />
  <DetailPane />
</main>
<div id="recent-messages-root"></div>
<PhoneSettings v-if="phoneClient" />
<SettingsSheet />
<HiddenModelsSheet />
<ProjectSheet />
<div id="phone-computer-menu" popover></div>
<div id="computers-root"></div>
<CreateSheet />
<ManageSheet />
<SessionEditSheet />
<OrganizeSheet />
<FolderControls />
<DiffSheet />
<DesktopChanges v-if="desktop" />
<FileSheet />
</template>

<script setup>
import CreateSheet from "./components/CreateSheet.vue";
import ManageSheet from "./components/ManageSheet.vue";
import DiffSheet from "./components/DiffSheet.vue";
import DesktopChanges from "./components/DesktopChanges.vue";
import FileSheet from "./components/FileSheet.vue";
import SessionEditSheet from "./components/SessionEditSheet.vue";
import OrganizeSheet from "./components/OrganizeSheet.vue";
import FolderControls from "./components/FolderControls.vue";
import { desktop, phoneClient, phoneListToolbar } from "./platform.js";
import DrawerGrabber from "./components/DrawerGrabber.vue";
import ReleaseNotes from "./components/ReleaseNotes.vue";
import SelectSheet from "./components/SelectSheet.vue";
import MacToolbar from "./components/MacToolbar.vue";
import Sidebar from "./components/Sidebar.vue";
import MacNotesSheet from "./components/MacNotesSheet.vue";
import AboutSheet from "./components/AboutSheet.vue";
import PhoneSettings from "./components/PhoneSettings.vue";
import SettingsSheet from "./components/SettingsSheet.vue";
import HiddenModelsSheet from "./components/HiddenModelsSheet.vue";
import ProjectSheet from "./components/ProjectSheet.vue";
import DetailPane from "./components/DetailPane.vue";
</script>

<style>
#app { display: contents; }
</style>
