import { reactive } from "vue";

// Hosts before transcript IDs and drafts started before the first frame use
// the original key. Never infer which new conversation owns that text.
const unboundKey = (host, id) => `chatDraft|${host}|${id}`;
const sessionPrefix = (host, id) => `chatLocal|${JSON.stringify([host, id])}|`;
export const deliveryKey = (host, id, thread) => sessionPrefix(host, id) + "delivery|" + JSON.stringify(thread) + "|";

// Drafts opened since the app started: { text, files, aside, failed }, by the key of their words. Whoever shows a chat
// gets the same draft, so an upload that lands or a send that fails after you left still reaches it.
// A file is { id, name, path, image, src }. Storage has its name and path. Its picture (`src`) lasts as long as the app,
// and so does an upload: one that storage still has without a path was cut off by a restart.
// `aside` is { text, files } of what could not go back into the box, because you had started on the next message.
// `failed` says why a file is missing, until a chat has shown it.
const opened = new Map();
let count = 0;
const fileOf = fields => ({ id: ++count, path: "", image: false, src: "", ...fields });
const nothing = () => ({ text: "", files: [] });
const holds = ({ text, files }) => !!text || files.length > 0;
const join = (...parts) => parts.filter(Boolean).join("\n\n");

// A message as storage has it.
export const kept = ({ text, files }) => ({ text, files: files.filter(f => f.path).map(({ name, path }) => ({ name, path })) });
const same = (a, b) => JSON.stringify(kept(a)) === JSON.stringify(kept(b));
function parsed(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
const filesIn = value => (Array.isArray(value) ? value : []).filter(f => typeof f?.name === "string" && (!f.path || typeof f.path === "string"));
function stored([words, uploads, aside]) {
  const files = filesIn(parsed(uploads)), other = parsed(aside);
  return { text: localStorage.getItem(words) || "", files: files.filter(f => f.path), cut: files.filter(f => !f.path),
    aside: { text: typeof other?.text === "string" ? other.text : "", files: filesIn(other?.files).filter(f => f.path) } };
}
const put = (key, value) => value ? localStorage.setItem(key, value) : localStorage.removeItem(key);
// A deleted session has no draft any more, even if an upload of its lands later.
function store(keys, draft) {
  if (opened.get(keys[0])?.draft !== draft) return;
  put(keys[1], draft.files.length ? JSON.stringify(draft.files.map(({ name, path }) => ({ name, path: path || undefined }))) : "");
  put(keys[2], holds(draft.aside) ? JSON.stringify(kept(draft.aside)) : "");
  put(keys[0], draft.text);
}
// What is stored counts: another window may have changed it. The pictures and the uploads are only here.
function update(message, now) {
  if (same(message, now)) return;
  message.text = now.text;
  message.files = [...now.files.map(f => message.files.find(old => old.path === f.path) || fileOf(f)), ...message.files.filter(f => !f.path)];
}

export function chatDraft(host, id, thread = "") {
  const prefix = sessionPrefix(host, id), unbound = unboundKey(host, id);
  const keysOf = thread => [thread ? prefix + "draft|" + thread : unbound, prefix + "files|" + thread, prefix + "aside|" + thread];
  const keys = keysOf(thread), now = stored(keys);
  if (!opened.has(keys[0])) {
    const failed = now.cut.map(f => `${f.name} was not attached: the app closed during the upload`).join("\n");
    opened.set(keys[0], { keys, draft: reactive({ ...nothing(), aside: nothing(), failed }) });
  }
  const { draft } = opened.get(keys[0]);
  update(draft, now);
  update(draft.aside, now.aside);
  const save = () => store(keys, draft);

  return {
    draft, save,
    get empty() { return !holds(draft); },
    get hasAside() { return holds(draft.aside); },
    // Words and files join what the draft has.
    add(text, files = []) {
      draft.text = text;
      draft.files.push(...files.map(f => f.id ? f : fileOf(f)));
      save();
    },
    // One more message joins those set aside. None replaces another.
    setAside({ text, files = [] }) {
      draft.aside.text = join(draft.aside.text, text);
      draft.aside.files.push(...files);
      save();
    },
    takeAside() {
      const { aside } = draft;
      draft.aside = nothing();
      save();
      return aside;
    },
    // The draft of another conversation in this session: { thread, text, files }.
    previous() {
      if (!thread) return null;
      for (const key of Object.keys(localStorage)) {
        const start = [prefix + "draft|", prefix + "files|"].find(start => key.startsWith(start));
        const other = key === unbound ? "" : start && key.slice(start.length);
        if (other === undefined || other === thread) continue;
        const { text, files } = stored(keysOf(other));
        if (text || files.length) return { thread: other, text, files };
      }
      return null;
    },
    // Takes the files of `from` and leaves it empty. `text` is what the words become.
    // Compare before removing a draft that may have changed in another window.
    move(from, text) {
      if (!same(stored(keysOf(from.thread)), from)) return false;
      const other = chatDraft(host, id, from.thread);
      const files = other.draft.files;
      other.draft.text = "";
      other.draft.files = [];
      this.add(text, files);
      other.save();
      return true;
    },
    // Once a chat knows its conversation: these files, and what was set aside, come along from the draft it had until
    // then. Neither is in the way of what this one holds, and nothing would show them there.
    adopt(other, files) {
      other.draft.files = other.draft.files.filter(f => !files.includes(f));
      this.add(draft.text, files);
      if (other.hasAside) this.setAside(other.takeAside());
      other.save();
    },
  };
}

// Attached files, wherever their draft is by the time something happens to them.
const holderOf = file => [...opened.values()].find(({ draft }) => draft.files.includes(file));
const saveHolder = ({ keys, draft } = {}) => draft && store(keys, draft);
export const isAttached = file => !!holderOf(file);
export function attach(draft, name, image) {
  draft.files.push(fileOf({ name, image }));
  const file = draft.files.at(-1);
  saveHolder(holderOf(file));
  return file;
}
export function uploaded(file, path) {
  file.path = path;
  saveHolder(holderOf(file));
}
export function detach(file, failed = "") {
  const holder = holderOf(file), { draft } = holder || {};
  if (!draft) return;
  draft.files.splice(draft.files.indexOf(file), 1);
  // Several can fail before a chat says so: a line for each.
  draft.failed = [draft.failed, failed].filter(Boolean).join("\n");
  saveHolder(holder);
}

export function forgetChat(host, id) {
  const prefix = sessionPrefix(host, id), unbound = unboundKey(host, id);
  for (const key of [...Object.keys(localStorage), ...opened.keys()]) {
    if (key !== unbound && !key.startsWith(prefix)) continue;
    localStorage.removeItem(key);
    opened.delete(key);
  }
}
