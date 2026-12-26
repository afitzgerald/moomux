<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, useTemplateRef, watch } from "vue";
import ChatFind from "./ChatFind.vue";
import ChatItem from "./ChatItem.vue";
import ChatRecap from "./ChatRecap.vue";
import { revealMatch } from "../chat-find.js";
import { readingProgress } from "../chat-read.js";
import { openStep } from "../chat-feed.js";

// Both live streams and refreshed snapshots deliver frames to the same transcript.
const props = defineProps({ chat: Object, feed: Object, question: Boolean });
const emit = defineEmits(["historyChanged"]);
const { host, id, root } = props.chat;
const { feed } = props, { draft } = feed;
const messages = computed(() => props.question ? feed.list.slice(0, -1) : feed.list);
// The reply being written comes last.
const shown = computed(() => draft.value ? [...messages.value, draft.value] : messages.value);
// A reply is the last thing said in its turn, once the turn ends. Until then nobody knows which words
// are the last, so nothing in the running turn has a time, Copy or Quote yet. Work closes what came
// before it: words with work after them are narration, and a late update leaves a finished reply alone.
const working = inject("chatWorking");
// A turn can start before its message is here: one sent from this device, typed in the terminal, or a background
// task waking the agent. What the chat ended with is over then too, so its item goes into `over`. A chat that came
// back while a turn ran can already hold that turn's message, and then nothing is marked.
const lastItem = node => node?.ids?.at(-1) ?? node?.itemId;
const newest = () => lastItem(feed.list.findLast(node => node.itemId));
const over = reactive(new Set());
let ended;
watch(working, (on, was) => {
  if (on === false) ended = newest();
  if (!on || was !== false) return;
  const node = feed.list.findLast(node => ["user", "shell"].includes(node.t) || (node.ids || [node.itemId]).includes(ended));
  if (ended && (node?.ids || [node?.itemId]).includes(ended)) over.add(newest());
}, { flush: "sync" });
const replies = computed(() => {
  const keys = new Set();
  let spoken = working.value;
  for (let i = messages.value.length; i--;) {
    const node = messages.value[i];
    if (["user", "shell", "steps", "card"].includes(node.t) || over.has(node.itemId)) spoken = false;
    if (node.t !== "assistant") continue;
    if (!spoken && !node.narration) keys.add(node.key);
    spoken = true;
  }
  return keys;
});
// The work going on now: what the chat ends with while a turn runs. A link or a picture that work made, or a
// question that waits for an answer, does not end it. A reply being written does.
const liveSteps = computed(() => {
  const node = working.value && !draft.value && feed.list.findLast(node => !["link", "cut"].includes(node.t) && (node.t !== "ask" || node.tail.length));
  return node?.t === "steps" && !over.has(lastItem(node)) ? node : null;
});
// It ends for good, even if that reply is never finished. Only another step opens it again.
watch(draft, now => {
  const node = now && feed.list.findLast(node => node.itemId);
  if (node?.t === "steps") over.add(lastItem(node));
}, { flush: "sync" });
// A message sent during a turn waits for it to end, which is no reason for a warning. The core says only what the
// transcript holds, so if it is still missing four seconds after the end, nobody knows where it is.
const settled = ref(false);
let settling;
watch(working, on => {
  clearTimeout(settling);
  settled.value = false;
  if (!on) settling = setTimeout(() => { settled.value = true; }, 4000);
}, { immediate: true });
const unsure = node => node.submitted && (node.uncertain || node.late || (node.queued && settled.value));
const receipt = node => {
  if (unsure(node)) return node.uncertain ? "Connection lost. Check before sending again." : "Awaiting confirmation";
  if (node.queued) return props.chat.source.terminalInput ? "Up next" : "Adding to this reply";
  return node.returned && !node.submitted ? "Sending…" : "";
};
// After a restart, a message that may not have arrived can go back into the box, for the reader to decide about.
const addToDraft = inject("chatDraft");
const recoverable = computed(() => feed.delivery.missing.filter(m => m.text || m.files?.length));
function takeBack() {
  for (const { text, files } of recoverable.value) addToDraft.value(text, files);
  feed.delivery.dismiss(recoverable.value);
}
const history = ref(null);
const historyRevision = ref(0);
const limited = ref(false);
const hasEarlier = ref(false);
const recap = ref(null);
const progress = readingProgress(host, id, props.chat.source.stepsLeave);
const since = shallowRef(null);
const running = computed(() => `${feed.shells.size} shell${feed.shells.size === 1 ? "" : "s"} running: ${[...feed.shells.values()].join(", ")}`);
const scroll = useTemplateRef("scroll");
const runway = useTemplateRef("runway");
const find = useTemplateRef("find");
const origin = shallowRef(null);
let live = true, fit, transcript;

// Your message goes to the top of the chat and the answer grows beneath it. An empty runway after the last message
// makes room for that, and shrinks as the answer takes the room. So the end of the chat is always where following
// leads: your message at the top while the answer fits under it, and the newest words after that. A long reply stops
// with its first line at the top, so you read it from there.
const gap = 24;
// Scrolled up, or stopped at a long reply: a button over the message box brings the latest message back. While it is
// off the chat follows its end, also in the middle of a glide, when that end is not in view yet. `unseen` is the key of
// the first reply that came since.
const away = ref(false), unseen = ref(false);
watch(away, on => { if (on) unseen.value = false; }, { flush: "sync" });
// `reading` is the place to keep: where the reader went, or a message chosen with Find.
let reading = null, height = 0, lastAutoScrollTop;
// Where following has got to. The engines round scrollTop, and a glide ends in steps smaller than that.
let at = 0, gliding = 0;
// While something is held in place (`holding`), what came since says nothing about where the reader wants to be: not
// the messages (`grown` pixels), nor what the plan or the message box took from the area, which was `tall` at the start.
let holding = 0, grown = 0, tall = 0;
const following = () => !away.value && !reading && !holding && !origin.value;
const atBottom = () => {
  const { scrollHeight, scrollTop, clientHeight } = scroll.value;
  return scrollHeight - grown - scrollTop - Math.max(clientHeight, holding && tall) <= gap;
};
function moveTo(top) {
  const area = scroll.value;
  area.scrollTop = top;
  lastAutoScrollTop = at = area.scrollTop;
}
// Whether something other than following moved the chat, so the reader did. A chat that got shorter is only at its new
// end for now: the next look at its size puts it back.
function moved() {
  const { scrollTop, scrollHeight, clientHeight } = scroll.value;
  return scrollTop !== lastAutoScrollTop && !(following() && scrollTop < at && scrollTop > scrollHeight - clientHeight - 1);
}
// Where an element is among the messages, however far they are scrolled.
const placeOf = el => el.getBoundingClientRect().top - scroll.value.getBoundingClientRect().top + scroll.value.scrollTop;
const rowOf = id => [...rows()].find(el => el.dataset.chatId === id);

// The newest message sent from this device: while it is on its way, and then as the transcript has it. One that waits
// for the agent goes to the top when its turn comes. If something else comes first, that takes the place of one still on
// its way, which is drawn below it.
let mine = null;
function prompt() {
  const i = feed.sent.indexOf(mine), passed = i >= 0 && mine.passed;
  if (i >= 0 && !passed) return scroll.value.querySelectorAll(".chat-sent > :is(.chat-msg, .chat-shell)")[i];
  const node = feed.list.findLast(node => node.matched || (passed && node.itemId === passed));
  return node && rowOf(node.itemId);
}
// Fits the runway to what is there now. The chat it follows only ever moves up: when something above the end gets
// shorter (work folds, a long code block does), what is on screen stays, and `rest` leaves the room to the next words.
// The same when the busy line or the plan leaves the message box: `shelf` is how tall what stands over the box is.
// Returns how far the last message was pushed down, by a picture above it for one.
let rest = 0, view = 0, whole = 0, shelf = 0, last, lastPlace;
function layRunway() {
  const area = scroll.value, { height } = area.getBoundingClientRect(), room = area.clientHeight - parseFloat(getComputedStyle(area).paddingBottom);
  // The chat got shorter, and the engine has already moved the reader up to its end. The runway can give the place back.
  const clamped = !holding && reading?.top > area.scrollTop && area.scrollTop > area.scrollHeight - area.clientHeight - 1;
  const [foot, box] = [".chat-foot", ".chat-compose"].map(name => area.parentElement.querySelector(name)?.getBoundingClientRect());
  // A question can take the place of the message box.
  const over = foot ? box?.height ? box.top - foot.top : foot.height : 0;
  const all = height + (foot?.height || 0), left = Math.abs(all - whole) < 1 ? over - shelf : 0;
  const end = placeOf(runway.value), row = prompt(), pin = row && placeOf(row) - gap;
  if (!following()) rest = Math.min(rest, area.scrollTop + room - end);
  // The keyboard and the message box move the end with them, so this asks where the end was before that.
  else rest = at < 1 || (row && at < pin + 1) ? 0 : Math.min(at + room + view - height - left - end, height / 3);
  rest = Math.max(0, rest);
  runway.value.style.height = `${Math.max(rest, row ? room - (end - pin) : 0, 0)}px`;
  [view, whole, shelf] = [height, all, over];
  if (clamped) moveTo(reading.top);
  const pushed = last?.getClientRects().length ? placeOf(last) - lastPlace : 0;
  const [list, sent] = [".chat-list", ".chat-sent"].map(name => area.querySelector(name));
  last = sent.childElementCount ? sent : list.lastElementChild;
  lastPlace = last && placeOf(last);
  return Math.max(0, pushed);
}
// What the agent is saying now, by key: the messages that came since its last work or yours. The first is where a long
// reply stops. Someone who went on to the end has seen that, and follows the end.
const reply = new Set();
const readable = node => node.t === "assistant" || node.plan;
function replyRow() {
  let n = 0;
  while (reply.has(shown.value.at(-1 - n)?.key)) n++;
  return n ? [...scroll.value.querySelectorAll(".chat-list > :is(.chat-msg.assistant, .chat-ask)")].at(-n) : null;
}
const replyPlace = (row = replyRow()) => row ? placeOf(row) - gap - folds() : Infinity;
// What still slides shut counts as shut already, or a glide would go too far and come back: the work above the end, and
// the busy line, which leaves its room to what comes at the end of a turn.
const heightOf = el => el.getBoundingClientRect().height;
const roomOf = el => { const { marginTop, marginBottom } = getComputedStyle(el); return heightOf(el) + parseFloat(marginTop) + parseFloat(marginBottom); };
const folds = () => [...scroll.value.querySelectorAll(".chat-steps[data-slide]:not([open])")].reduce((sum, el) => sum + Math.max(0, heightOf(el) - roomOf(el.firstElementChild)), 0);
function endPlace() {
  const { scrollHeight, clientHeight, parentElement } = scroll.value, end = Math.max(0, scrollHeight - clientHeight);
  const busy = parentElement.querySelector(".chat-busy:not(.on)");
  return Math.max(Math.min(at, end), end - folds() - (busy?.offsetHeight ? roomOf(busy) : 0));
}
// Where following leads now. A finished reply that all but fits goes on to its end, where its first line is still in
// view. It never leads back up from there.
function target() {
  const end = endPlace(), place = replyPlace();
  return !draft.value && end - place <= gap ? end : Math.min(end, Math.max(place, Math.min(at, place + gap)));
}

const still = matchMedia("(prefers-reduced-motion: reduce)");
function stopGlide() {
  cancelAnimationFrame(gliding);
  gliding = 0;
  ticked = undefined;
}
// Follows the end of the chat: at once, or in a glide that slows down as it gets there. What was pushed down is not
// made to come back up. Only what is new glides in under it.
function follow(now, resized) {
  const area = scroll.value, pushed = layRunway();
  // Less room, as the keyboard comes: a reply seen to its end stays that way.
  if (resized && replyPlace() < endPlace()) reply.clear();
  at += pushed;
  const to = target();
  at = Math.min(to, at);
  if (now || still.matches || document.hidden || to - at < .5) return arrive(to);
  area.scrollTop = at;
  lastAutoScrollTop = area.scrollTop;
  gliding ||= requestAnimationFrame(glide);
}
// A frame that comes late moves on no further than three would, so nothing jumps.
let ticked;
function glide(time) {
  const area = scroll.value, { scrollTop } = area;
  const passed = Math.min(50, Math.max(0, time - (ticked ?? time - 16)));
  if (scrollTop < lastAutoScrollTop && moved()) return onScroll();
  at = Math.max(at, scrollTop) + layRunway();
  const to = target();
  at = Math.min(to, at);
  const next = at + (to - at) * (1 - Math.exp(-passed * .014));
  if (to - next < .5) return arrive(to);
  moveTo(next);
  at = next;
  ticked = time;
  gliding = requestAnimationFrame(glide);
}
function arrive(to) {
  const area = scroll.value;
  stopGlide();
  // When the area grows (the keyboard hides), WebKit on iOS clamps scrollTop
  // but leaves its native scroll view on the old offset, and the messages
  // catch up with the message box about half a second later. Only a script
  // scroll that changes scrollTop moves that view: step off the place and
  // back, in the same frame.
  area.scrollTop = to - 1;
  const more = endPlace() - to;
  moveTo(area.scrollHeight - area.clientHeight - to < 1 ? area.scrollHeight : to);
  if (more <= gap) return seen();
  // A long reply: its first line stays where it is, whatever happens above it.
  const row = replyRow(), past = to - replyPlace(row);
  reading = { get top() { return row.isConnected ? replyPlace(row) + past : at; }, reply: true };
  away.value = true;
  unseen.value = [...reply].at(-1);
}
function seen() {
  if (!document.hidden && !since.value && !away.value) progress.latest();
}
// To the end, for a message just sent (`sent`) or because the reader asked.
function latest(sent) {
  if (sent && !sent.queued) mine = sent;
  if (!gliding) at = scroll.value.scrollTop;
  reading = null;
  away.value = false;
  reply.clear();
  follow(!!origin.value);
}
function onScroll(event) {
  if (origin.value) return;
  // A resize can clamp the scroll position before the observer runs.
  // A receipt can also grow between our own scroll and its event.
  const area = scroll.value;
  if (event && (area.clientHeight !== height || !moved())) return;
  // Going on down during a glide is no reason to stop it.
  if (event && gliding && area.scrollTop > lastAutoScrollTop) return;
  stopGlide();
  at = area.scrollTop;
  away.value = !atBottom();
  if (away.value) dropped = null;
  // Closing Find while everything fits cannot change where we were reading.
  if (area.scrollHeight === area.clientHeight) return;
  lastAutoScrollTop = undefined;
  if (at > replyPlace() + 1) reply.clear();
  reading = away.value ? { top: area.scrollTop } : null;
}
// The words being written go when the connection drops, and the chat with them. This is where the reader was, for when they
// come back: at a row, or following. Scrolling away in the meantime counts more.
let dropped = null;
function keepPlace() {
  if (!draft.value || origin.value) return;
  dropped = { anchor: following() ? null : readingPosition(), reply: reply.size > 0, unseen: unseen.value };
}
// The reader takes over in the middle of a glide. onScroll sees the rest: a drag of the scrollbar, or a swipe of the caret.
const halt = () => { if (gliding) onScroll(); };

// Folding, opening or wrapping changes the height of what is on screen. What the reader pressed stays
// where it is, and the chat no longer follows its end if that is now out of sight. `steps` is a line of
// work that slides open or shut. A chat that would still be at its end, had nothing else come, goes on following.
provide("chatHold", async (pressed, change, steps) => {
  const { top } = pressed.getBoundingClientRect();
  stopGlide();
  if (!holding++) tall = scroll.value.clientHeight;
  const slid = steps && slide(steps);
  change();
  await nextTick();
  if (live) scroll.value.scrollTop += pressed.getBoundingClientRect().top - top;
  await slid;
  if (!live) return;
  if (!gliding) onScroll();
  if (--holding) return;
  const more = grown || scroll.value.clientHeight < tall;
  grown = 0;
  if (more && following()) follow();
});
provide("chatChoose", feed.choose);
// The CSS moves a line of work only while it is marked. The first mark gives a closed one its start at no height,
// and the second lets it move, or the first would be a move of its own.
function slide(steps) {
  steps.dataset.slide = "ready";
  steps.getBoundingClientRect();
  steps.dataset.slide = "go";
  return new Promise(done => setTimeout(() => { delete steps.dataset.slide; steps.style.removeProperty("--slide"); done(); }, 220));
}
// How tall the messages are, with those still on their way.
const messagesHeight = () => runway.value.getBoundingClientRect().top - scroll.value.querySelector(".chat-list").getBoundingClientRect().top;
// Work gives way to the words that end it in the same frame: they take its room at once, and only what they
// leave over slides shut. So what is above never moves, or moves up. Words that bring the first plan make
// room for that as well.
let folding;
async function fold(steps) {
  const before = messagesHeight() - scroll.value.clientHeight;
  steps.dataset.slide = "ready";
  await nextTick();
  const room = live ? before - messagesHeight() + scroll.value.clientHeight : 0;
  if (room <= 0) delete steps.dataset.slide;
  else {
    steps.style.setProperty("--slide", `${room}px`);
    slide(steps);
  }
  if (live && following()) follow();
}
// Work that is over folds to its line. A reader comes first: steps being read stay open, and so do any
// whose fold would pull the text on screen down. At the end of the chat the fold slides, and the end stays in view.
watch(liveSteps, async (now, was) => {
  // A reset has built the work again, but the old one is still on screen.
  const steps = was && feed.list.find(node => node.ids?.includes(lastItem(was)));
  if (!steps || steps === now || steps.view !== undefined) return;
  const area = scroll.value, { scrollTop } = area;
  const row = rowOf(was.itemId);
  if (!row) return;
  const at = away.value && readingPosition()?.id;
  if (openStep(steps) >= 0 || row.querySelector(".chat-calls :focus-visible") || (away.value && (!at || at === was.itemId))) return feed.choose(steps, "last");
  if (steps !== was) return;
  if (!away.value) return void (folding = fold(row));
  await nextTick();
  if (!live) return;
  layRunway();
  if (area.scrollHeight - area.clientHeight >= scrollTop) return;
  feed.choose(steps, "last");
  await nextTick();
  moveTo(scrollTop);
  away.value = !atBottom();
});

// A jump chooses a message even if the keyboard is down and every row
// fits. Keep its transcript ID because reconnecting replaces DOM nodes.
function rememberJump(row, target = row) {
  const area = scroll.value;
  const id = row?.dataset.chatId;
  const fits = area.scrollHeight === area.clientHeight;
  if (!id || (!fits && !away.value)) return;
  const top = row.getBoundingClientRect().top;
  if (fits) {
    const rect = target.getBoundingClientRect();
    reading = { id, center: rect.top - top + rect.height / 2 };
  } else {
    reading = { id, offset: top - area.getBoundingClientRect().top };
  }
  lastAutoScrollTop = area.scrollTop;
}

// Reconnecting replays the newest items. The start of that window may have moved,
// so keep a visible row at its offset instead of keeping the old scrollTop.
const rows = () => scroll.value.querySelectorAll(".chat-list > [data-chat-id]");
function readingPosition(items) {
  const ids = items && new Set(items.map(item => item.id));
  if (!origin.value && reading?.id && (!ids || ids.has(reading.id))) return reading;
  const area = scroll.value;
  const view = area.getBoundingClientRect();
  // A reconnect can arrive while the keyboard is down. Anchor the row
  // at the saved position, even if the browser has clamped it to zero.
  const top = !origin.value && reading?.top != null
    ? view.top + Math.max(0, reading.top - area.scrollTop) : view.top;
  let last;
  for (const row of rows()) {
    const bounds = row.getBoundingClientRect();
    if (bounds.top >= view.bottom) break;
    if (ids && !ids.has(row.dataset.chatId)) continue;
    last = { id: row.dataset.chatId, offset: bounds.top - top };
    if (bounds.bottom > top) return last;
  }
  // A reply being written is no place to come back to, so the message above it says where that is.
  if (draft.value) return last;
}

function remember() {
  if (origin.value || !scroll.value || !scroll.value.clientHeight) return;
  if (gliding) follow(true);
  if (following() || atBottom()) return progress.latest();
  const view = scroll.value.getBoundingClientRect();
  for (const row of [...rows()].reverse()) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= view.bottom && rect.bottom > view.top && progress.visible(row.dataset.chatId)) break;
  }
}

function visibilityChanged() {
  if (document.hidden) remember();
  else if (!since.value) since.value = progress.resume(feed.list);
}

function firstNewReply() {
  const divider = scroll.value.querySelector(".chat-unread");
  divider?.focus({ preventScroll: true });
  divider?.scrollIntoView({ block: "start" });
  onScroll();
  rememberJump(divider?.nextElementSibling);
}

function markRead() {
  progress.latest();
  since.value = null;
}

function setHistory(frame) {
  limited.value = !!frame.more;
  history.value = frame.more && frame.before ? { before: frame.before, busy: false, error: false } : null;
}

async function loadEarlier(keepPage) {
  const request = history.value;
  if (!request || request.busy) return;
  const revision = historyRevision.value;
  const finder = origin.value;
  const wanted = () => live && historyRevision.value === revision &&
    (!keepPage || (origin.value === finder && keepPage()));
  request.busy = true;
  request.error = false;
  let page;
  try {
    const result = await props.chat.action("ConversationHistory", { id, before: request.before, ...props.chat.source.historyArgs });
    page = props.chat.source.historyPage(result);
    if (!page?.items?.length || (page.more && page.before === request.before)) throw new Error();
  } catch (error) {
    if (wanted()) {
      request.error = true;
      // A transport failure can retry this page. A rejected boundary
      // needs a fresh page from the same open conversation.
      if (/invalid conversation cursor|conversation changed, reopen chat/i.test(String(error))) emit("historyChanged");
    }
    return;
  } finally {
    request.busy = false;
  }
  // Any stream reset replaces the request, even if a reconnect reuses its cursor.
  if (history.value !== request || !wanted()) return;
  halt();
  const anchor = readingPosition();
  const bottom = scroll.value.scrollHeight - scroll.value.scrollTop;
  setHistory(page);
  hasEarlier.value = true;
  feed.prepend(page);
  await nextTick();
  if (!wanted()) return;
  layRunway();
  // A split work log can lose its old first row when the call and result rejoin.
  if (!restore(anchor)) scroll.value.scrollTop = scroll.value.scrollHeight - bottom;
  onScroll();
  return page;
}

function restore(anchor) {
  const row = anchor && rowOf(anchor.id);
  if (!row) return false;
  const area = scroll.value;
  const offset = anchor.offset ?? area.clientHeight / 2 - anchor.center;
  moveTo(area.scrollTop + row.getBoundingClientRect().top - area.getBoundingClientRect().top - offset);
  return true;
}

// Jump to the latest recorded user message. Pending bubbles are outside
// this list and cannot serve as proof of delivery.
function reviewMessages() {
  halt();
  const list = scroll.value.querySelector(".chat-list");
  const last = [...list.querySelectorAll(":scope > .chat-msg.user")].at(-1)
    || [...list.querySelectorAll(":scope > .chat-msg.assistant[data-chat-id]")].at(-1) || list.lastElementChild;
  if (!last) return;
  last.scrollIntoView({ block: "center" });
  focusRow(last);
}
function focusRow(row) {
  row.tabIndex = -1;
  row.addEventListener("blur", () => row.removeAttribute("tabindex"), { once: true });
  row.focus({ preventScroll: true });
}
// The agent's plan leads back to the message it came from, at its list, or to the work that holds its call.
function jumpTo(id) {
  const node = feed.list.find(node => node.itemId === id || node.ids?.includes(id));
  const row = node && rowOf(node.itemId);
  if (!row) return;
  const area = scroll.value, view = area.getBoundingClientRect();
  const { top, height } = ([...row.querySelectorAll(".chat-task")].at(-1)?.parentElement || row).getBoundingClientRect();
  area.scrollTop += top - view.top - Math.max(32, (area.clientHeight - height) / 2);
  onScroll();
  rememberJump(row);
  focusRow(row);
}

// Matches are previews. Only an explicit jump changes where the reader left off.
function openFind() {
  if (find.value) return find.value.focus();
  remember();
  origin.value = { anchor: readingPosition(), bottom: atBottom(), top: scroll.value.scrollTop, focus: document.activeElement };
}
async function closeFind(match) {
  const start = origin.value;
  origin.value = null;
  // Find shows folded messages and code whole. Keep the one the reader chose open.
  match?.range.startContainer.parentElement.closest(".chat-fold")?.nextElementSibling.click();
  await nextTick();
  if (!live) return;
  layRunway();
  if (match) revealMatch(scroll.value, match);
  else if (!restore(start.anchor)) scroll.value.scrollTop = start.bottom ? scroll.value.scrollHeight : start.top;
  onScroll();
  if (away.value) unseen.value ||= start.words;
  if (match) {
    const row = match.message;
    rememberJump(row, match.range);
    focusRow(row);
  } else {
    const target = start.focus.isConnected && start.focus !== document.body ? start.focus : document.getElementById("chat-find-open");
    target?.focus({ preventScroll: true });
  }
}
watch(() => messages.value.some(node => ["user", "assistant", "shell"].includes(node.t)), available => {
  props.chat.find.value = available ? openFind : null;
}, { immediate: true });

async function apply(frame, continuation) {
  // A scroll whose event is still to come.
  if (!gliding && !holding && scroll.value.scrollTop !== at && moved()) onScroll();
  // The end of a long reply came into view after all.
  if (reading?.reply && !away.value) reading = null;
  // Hiding the keyboard can make the whole conversation fit. An incoming
  // reply should not take the reader away from a selected search result.
  const sameThread = transcript === frame.transcript, kept = frame.reset && sameThread ? dropped : null;
  if (frame.reset) dropped = null;
  const follows = following() && !kept?.anchor;
  const extent = () => runway.value.getBoundingClientRect().bottom - scroll.value.querySelector(".chat-list").getBoundingClientRect().top;
  const before = holding && (!frame.reset || continuation) && extent();
  const anchor = kept?.anchor || frame.reset && sameThread && !continuation && !follows && readingPosition(frame.items || []);
  if (frame.reset) {
    if (!sameThread) {
      origin.value = null;
      // Another transcript can use the same IDs.
      over.clear();
      ended = undefined;
    }
    transcript = frame.transcript;
    historyRevision.value++;
    if (continuation) {
      // Invalidate the old connection's in-flight pull, even if the
      // earlier messages and their cursor can stay on screen.
      if (history.value?.busy) history.value = { ...history.value, busy: false };
    } else {
      hasEarlier.value = false;
      setHistory(frame);
    }
  }
  if (frame.reset || frame.recap) recap.value = frame.recap || null;
  if (continuation) frame = { items: continuation, draft: frame.draft ?? null };
  const known = new Set(shown.value.map(node => node.key)), written = draft.value?.key;
  feed.apply(frame);
  // The new reply came to nothing.
  if (!frame.reset && unseen.value && unseen.value === written && !shown.value.some(node => node.key === written)) unseen.value = false;
  // A message that was still on its way when the chat was left is the newest one here too.
  if (frame.reset && !sameThread) mine = feed.sent.findLast(node => !node.queued);
  const spoken = [];
  for (const node of [...shown.value].reverse()) {
    if (!readable(node) || over.has(lastItem(node)) || (known.has(node.key) && !reply.has(node.key))) break;
    spoken.push(node.key);
  }
  const words = !frame.reset && shown.value.find(node => readable(node) && !known.has(node.key))?.key;
  reply.clear();
  if (!frame.reset || kept?.reply) spoken.forEach(key => reply.add(key));
  // The first messages of an idle chat are history.
  if (frame.reset && working.value === false) ended ??= newest();
  const update = progress.frame(frame, feed.list);
  if (update !== undefined) since.value = update;
  if (since.value?.first && !feed.list.some(n => n.t === "assistant" && n.itemId === since.value.first)) {
    since.value = progress.resume(feed.list);
  }
  if (frame.reset) grown = 0;
  await nextTick();
  // Work that these words end makes its room theirs first.
  await folding;
  if (!live) return;
  // Everything is new, so nothing on screen was where it is now.
  if (frame.reset) [at, last] = [0, null];
  if (before) {
    layRunway();
    grown += extent() - before;
  }
  if (origin.value) return void (origin.value.words ||= words);
  if (follows && !frame.reset) {
    if (following()) follow();
  } else {
    layRunway();
    if (restore(anchor)) reading = anchor;
    else if (frame.reset) {
      reading = null;
      away.value = false;
      follow(true);
    }
    away.value = !atBottom();
    seen();
  }
  if (kept) unseen.value = away.value && spoken.length > 0 && (unseen.value || kept.unseen);
  if (away.value) unseen.value ||= words;
}

defineExpose({
  apply, limited, hasEarlier,
  retainHistory: () => !!reading || !!dropped?.anchor || !!origin.value || hasEarlier.value || !!history.value?.busy,
  latest, keepPlace,
  settle: () => { if (following() && !gliding && !moved()) follow(true, true); },
  jumpTo,
});

onMounted(() => {
  fit = new ResizeObserver(() => {
    const area = scroll.value;
    const resized = height !== area.clientHeight;
    height = area.clientHeight;
    if (origin.value) return find.value?.reveal();
    const jump = resized && !gliding;
    if (following()) return follow(jump, jump);
    layRunway();
    if (reading && !holding && (resized || area.scrollTop === lastAutoScrollTop)) {
      // A temporarily taller viewport can clamp the offset to zero.
      if (reading.id) restore(reading);
      else moveTo(reading.top);
    }
    away.value = !atBottom();
  });
  document.addEventListener("visibilitychange", visibilityChanged);
  fit.observe(scroll.value);
  // A thumbnail may finish loading after its conversation frame is rendered.
  fit.observe(scroll.value.querySelector(".chat-list"));
  fit.observe(scroll.value.querySelector(".chat-sent"));
});
onBeforeUnmount(() => {
  props.chat.find.value = null;
  document.removeEventListener("visibilitychange", visibilityChanged);
  if (!document.hidden) remember();
  live = false;
  stopGlide();
  clearTimeout(settling);
  fit?.disconnect();
});
</script>

<template>
  <ChatFind v-if="origin" ref="find" :scroll="scroll" :history="history" :limited="limited" :has-earlier="hasEarlier"
    :history-revision="historyRevision" :load-earlier="loadEarlier" @close="closeFind" />
  <ChatRecap v-if="recap || since" :recap="recap" :id="id" :root="root" :since="since" :question="question"
    @first="firstNewReply" @read="markRead" />
  <!-- At its end the chat follows by itself. WebKit's own scroll anchoring would add the few pixels that new words slide. -->
  <div ref="scroll" class="chat-scroll" :style="{ overflowAnchor: away ? null : 'none' }" :data-steps="liveSteps && liveSteps.view !== false && !away ? '' : null"
    @scroll="onScroll" @wheel.passive="$event.deltaY < 0 && halt()" @touchstart.passive="halt" @pointerdown.self="halt" @keydown="['PageUp', 'ArrowUp', 'Home'].includes($event.key) && halt()">
    <div v-if="history && !find?.offerEarlier" class="chat-history">
      <button type="button" :disabled="history.busy" @click="loadEarlier()">{{ history.busy ? "Loading…" : "Load earlier messages" }}</button>
      <p v-if="history.error" role="alert">Couldn’t load earlier messages. Try again.</p>
    </div>
    <p v-else-if="limited && !origin && chat.source.terminalInput" class="chat-history chat-cut">Only recent messages are available.</p>
    <!-- Each step is announced as it arrives. Its words change as it settles, and so does the count above it. -->
    <div class="chat-list" role="log" aria-label="Messages" aria-relevant="additions">
      <template v-for="node in shown" :key="node.key">
        <div v-if="since?.first && node.itemId === since.first" class="chat-unread" tabindex="-1">New replies</div>
        <ChatItem :node="node" :chat="chat" :live="node.t === 'assistant' ? !replies.has(node.key) : node.key === liveSteps?.key" />
      </template>
    </div>
    <slot v-if="!shown.length && !feed.sent.length" />
    <div class="chat-sent">
      <div v-if="feed.delivery.missing.length" class="chat-receipt chat-unconfirmed">
        <span role="status">{{ feed.delivery.missing.length === 1 ? "A previous message may not have arrived." : "Some previous messages may not have arrived." }}</span>
        <button v-if="messages.length" type="button" @click="reviewMessages">Review messages</button>
        <button v-if="addToDraft && recoverable.length" type="button" aria-label="Restore unconfirmed message" @click="takeBack">Restore</button>
        <button type="button" aria-label="Dismiss delivery warning" @click="feed.delivery.dismiss()">Dismiss</button>
      </div>
      <template v-for="node in feed.sent" :key="node.key">
        <ChatItem :node="node" :chat="chat" />
        <div v-if="node.pending && receipt(node)" class="chat-receipt">
          <svg v-if="node.queued && !unsure(node)" viewBox="0 0 12 12" aria-hidden="true"><path d="M11 6A5 5 0 1 1 1 6a5 5 0 0 1 10 0zM6 3.2V6l1.8 1.2"/></svg>
          <span role="status">{{ receipt(node) }}</span>
          <template v-if="unsure(node)">
            <button v-if="messages.length" type="button" @click="reviewMessages">Review messages</button>
            <button v-else-if="chat.onTerminal" type="button" @click="chat.onTerminal">Check in Terminal</button>
            <button type="button" aria-label="Dismiss unconfirmed message" @click="feed.dismiss(node)">Dismiss</button>
          </template>
        </div>
      </template>
    </div>
    <p class="chat-running" :hidden="!feed.shells.size">{{ running }}</p>
    <div ref="runway" class="chat-runway" aria-hidden="true"></div>
  </div>
  <div class="chat-jump-anchor"><p v-if="shown.at(-1)?.matched" role="status" class="chat-said">In chat</p><button type="button" :class="['chat-jump', { unseen }]" :hidden="!away || !!origin"
    :aria-label="unseen ? 'New reply, scroll to latest' : 'Scroll to latest'" title="Scroll to latest" @click="latest()"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg><span v-if="unseen">New reply</span></button></div>
</template>
