import { prStatus, webTag } from "./mac-inspector.js";

function tagUrl(tag) {
  const value = tag.trim();
  return webTag(/^www\./i.test(value) ? `https://${value}` : value);
}

export function ticketNumber(tag) {
  let candidate = tag.trim();
  const url = tagUrl(candidate);
  if (url) {
    const { hostname, pathname } = new URL(url);
    const parts = pathname.split("/").filter(Boolean);
    if (hostname === "app.asana.com") {
      const task = parts.indexOf("task");
      if (task !== -1 && /^\d+$/.test(parts[task + 1])) return parts[task + 1];
      return parts[0] === "0" && /^\d+$/.test(parts[1]) && /^\d+$/.test(parts[2]) ? parts[2] : null;
    }
    const browse = parts.indexOf("browse");
    if (parts[1] === "issue" && parts.length >= 3) candidate = parts[2];
    else if (browse !== -1 && browse + 1 < parts.length) candidate = parts[browse + 1];
    else if (parts.length === 4 && parts[2] === "issues") candidate = parts[3];
    else return null;
  }
  return /^(?:[A-Za-z][A-Za-z0-9]*-|#)?(\d+)$/.exec(candidate)?.[1] ?? null;
}

// Monochrome outlines/fills correspond to SessionBadges' SF Symbols.
const symbols = {
  lock: "M4 7V5a4 4 0 0 1 8 0v2h.5A1.5 1.5 0 0 1 14 8.5v5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 13.5v-5A1.5 1.5 0 0 1 3.5 7z M5.5 7h5V5a2.5 2.5 0 0 0-5 0z",
  dirty: "M3 7h10M8 2v10M3 14h10",
  unpushed: "M3 7l5-5 5 5M8 2v12",
  ticket: "M2 4h12v3a1 1 0 0 0 0 2v3H2V9a1 1 0 0 0 0-2z M10 4v2m0 1v2m0 1v2",
  pull: "M4 4v9 M12 13V7q0-4-4-4H7m2-2L7 3l2 2 M3 3a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M3 13a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M11 13a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
  merged: "M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1z M4 8l1-1 2 2 4-5 1 1-5 6z",
  closed: "M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13z M3.5 3.5l9 9",
  conflicts: "M8 1L16 15H0z M7.3 5h1.4v5H7.3z M7.3 11.5h1.4V13H7.3z",
  failing: "M5 1h6l4 4v6l-4 4H5l-4-4V5z M4.5 5.5l1-1L8 7l2.5-2.5 1 1L9 8l2.5 2.5-1 1L8 9l-2.5 2.5-1-1L7 8z",
  comments: "M3 2h10q2 0 2 2v6q0 2-2 2H7l-4 3v-3q-2 0-2-2V4q0-2 2-2z",
  pending: "M8 1.5a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13z M8 4v4l3 1.5",
};

function prBadge(pr) {
  if (pr?.state === "MERGED") return ["merged", "Pull request merged", "done"];
  if (pr?.state === "CLOSED") return ["closed", "Pull request closed"];
  if (pr?.mergeable === "CONFLICTING") return ["conflicts", "Pull request has conflicts", "warn"];
  if (pr?.ci === "FAILING") return ["failing", "Pull request checks failing", "warn"];
  if (pr?.unresolved > 0) return ["comments", "Pull request has unresolved review comments", "warn"];
  if (pr?.ci === "PENDING") return ["pending", "Pull request checks running"];
  return ["pull", "Pull request"];
}

const legacySymbols = { pull:"⑂", merged:"◉", closed:"⊘", conflicts:"⚠", failing:"✕", comments:"◌", pending:"◷" };

export function sessionBadges(session, view, apple, phone) {
  const badges = [];
  if (apple && session.protected) badges.push({symbol:"lock", title:"Protected from deletion"});
  if (session.ticket && apple) {
    const number = ticketNumber(session.ticket);
    badges.push({ text: number && `#${number}`, symbol: number ? null : "ticket",
      label: number ? `Ticket ${number}` : "Ticket", title: session.ticket,
      tone: number && "ticket-number", url: tagUrl(session.ticket) });
  } else if (session.ticket) badges.push({ text:"♯", title:session.ticket });
  if (session.pr) {
    const [symbol, help, tone] = prBadge(view?.pr);
    const summary = apple && prStatus(view?.pr);
    const title = summary ? `${help} — ${summary}` : help;
    badges.push(apple ? { symbol, tone, title, label: title, url: tagUrl(session.pr) } :
      { text:legacySymbols[symbol], tone, title });
  }
  if (view?.git_ok && view.dirty)
    badges.push({text:"±", symbol: phone ? "dirty" : null, title:"Uncommitted changes", tone:"warn"});
  if (view?.git_ok && view.unpushed)
    badges.push({text:"↑", symbol: phone ? "unpushed" : null, title:"Unpushed commits", tone:"warn"});
  return badges;
}

export function drawBadge(badge, openLink) {
  const clickable = badge.url && openLink;
  const el = document.createElement(clickable ? "button" : "span");
  el.className = "row-badge";
  if (badge.tone) el.classList.add(badge.tone);
  el.title = badge.title + (clickable ? " — click to open" : "");
  el.setAttribute("aria-label", badge.label || badge.title);
  if (badge.symbol) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", symbols[badge.symbol]);
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.toggle("filled", ["lock","merged","conflicts","failing","comments"].includes(badge.symbol));
    svg.append(path);
    el.append(svg);
  } else el.textContent = badge.text;
  if (clickable) el.onclick = event => {
    event.stopPropagation();
    if (!event.ctrlKey) openLink(badge.url);
  };
  return el;
}
