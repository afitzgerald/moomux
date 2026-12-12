import { useClaudeConversation } from "./claude-conversation.js";
import { useCodexMessages } from "./codex-messages.js";

// Moomux owns the view. Providers adapt their messages to the shared feed
// and expose only the actions the connection supports.
const conversation = { useConversation: useClaudeConversation, readOnly: false };
const snapshots = { useConversation: useCodexMessages, readOnly: true };

export function chatSource(agent) {
  // A session can start a different agent later. The conversation endpoint
  // verifies the live process before it streams any frames.
  return agent === "codex" ? snapshots : conversation;
}

// Previews and review drafts can be prepared before a connection opens.
// Only offer them for sessions known to support interactive conversations.
export function canAnswerInChat(session) {
  return (session.agent || "claude") === "claude";
}
