// An unsent message stays with its session, across switches and restarts.
// The draft is dropped when the session is deleted here; one deleted elsewhere leaves its draft behind.
export const draftKey = (host, id) => `chatDraft|${host}|${id}`;
// A pasted image's data: URL by its saved path, so its thumbnail comes back with the draft.
// Memory only: after a restart the draft keeps the path but not the thumbnail.
export const thumbData = new Map();
