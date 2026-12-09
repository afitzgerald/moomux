import { nextTick } from "vue";
import { interceptSelects, selectChoices } from "glass-controls";
import { store } from "./store.js";

// Android draws its own unstyled dialog for every <select>. Show the app's drawer instead
// (SelectSheet.vue): the picker's name, group headers, and a checkmark on the current choice.
// Picking dispatches the same input/change events a native select would.
export function installAndroidSelectSheets() {
  const sheet = document.getElementById("select-sheet");
  interceptSelects(async select => {
    store.selectSheet = selectChoices(select);
    await nextTick();
    sheet.showModal();
    sheet.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "center" });
  });
}
