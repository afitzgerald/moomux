// The client reports a broken transport as text. A send may already have
// arrived. A reader can retry without assuming the conversation changed.
export const lostReply = error =>
  /connection (?:reset|closed|lost|aborted)|broken pipe|timed out|unexpected eof|disconnected/i.test(String(error));
