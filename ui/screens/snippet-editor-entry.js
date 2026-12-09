import { createApp } from "vue";
import SnippetEditor from "./SnippetEditor.vue";

export function mountSnippetEditor({ focusTarget, ...options }) {
  const root = document.createElement("div");
  const app = createApp(SnippetEditor, {
    ...options,
    onDismiss(restoreFocus) {
      app.unmount();
      root.remove();
      if (restoreFocus) focusTarget.focus();
    },
  });
  document.body.append(root);
  const editor = app.mount(root);
  return () => { if (root.isConnected) editor.dismiss(false); };
}
