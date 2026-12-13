import { useClaudeConversation } from "./claude-conversation.js";
import { codexHistoryPage, useCodexMessages } from "./codex-messages.js";

// Moomux owns the view. Providers adapt their messages to the shared feed
// and expose only the actions the connection supports.
const conversation = {
  useConversation: useClaudeConversation, terminalInput: true,
  historyPage: page => page?.more && !page.before ? null : page,
};
const snapshots = { useConversation: useCodexMessages, terminalInput: false, historyPage: codexHistoryPage };

export function chatSource(agent) {
  // A session can start a different agent later. The conversation endpoint
  // verifies the live process before it streams any frames.
  return agent === "codex" ? snapshots : conversation;
}

// Question previews and review notes need a known target before Chat opens.
// Codex can accept a reply only after the core verifies the open conversation.
export function canPrepareChatInput(session) {
  return (session.agent || "claude") === "claude";
}
