import { bindDrawer } from "glass-controls";
import "./phone-drawer.css";

// iOS-style drawers for the phone's list and panel sheets: a grab handle (DrawerGrabber.vue), and
// glass-controls' bindDrawer for the drag down from the top area and the tap on the dimmed backdrop.
const drawers = ["phone-notes", "phone-usage-sheet", "phone-usage-settings", "phone-settings", "chooser",
  "about-sheet", "notice-history", "manage-sheet", "select-sheet"];

export function installPhoneDrawers(byId = id => document.getElementById(id)) {
  for (const sheet of drawers.map(byId).filter(Boolean)) {
    sheet.classList.add("phone-drawer");
    // Drag down and the backdrop already close a drawer, so its Done/Close
    // button is hidden on touch. VoiceOver and a hardware keyboard keep it.
    for (const button of sheet.querySelectorAll("button[data-close]")) button.classList.add("drawer-close");
    bindDrawer(sheet);
  }
}
