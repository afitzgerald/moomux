import {
  contextSections, createDiffStream, diffContextPlan, edgeStep, escape, expandDiffContext, headerKey,
  patchLines, patchRows, renderPatch, revealLabel, rowsPerChunk, sourceLines,
} from "@afitzgerald/hunkwork-web";
import { mountDiffImage, showsImage } from "./diff-image.js";

const contextPageSize = 100;
const fileHeaderHeight = 30;
const fileChevron = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="m4 2 4 4-4 4"/></svg>';

export function installDesktopDiffStream(host, pinned, scrollbars, { select, didMount, toggleFile }) {
  const rails = [...scrollbars.children];
  const meter = document.createElement("canvas").getContext("2d");
  let measuredFont, advance, patchWidths = new WeakMap(), contextWidths = new WeakMap();

  function setMeterFont() {
    const style = getComputedStyle(canvas);
    const font = `${style.fontSize} ${style.fontFamily}`;
    if (measuredFont === font) return;
    measuredFont = meter.font = font;
    advance = meter.measureText(" ").width;
    patchWidths = new WeakMap();
    contextWidths = new WeakMap();
  }

  function textWidth(text) {
    if (/^[ -~]*$/.test(text)) return text.length * advance;
    if (!text.includes("\t")) return meter.measureText(text).width;
    const tabWidth = 8 * advance;
    return text.split("\t").reduce((width, span, index) =>
      (index ? (Math.floor(width / tabWidth) + 1) * tabWidth : 0) + textWidth(span), 0);
  }

  function measurePatch(rows) {
    if (!patchWidths.has(rows)) {
      const widths = [0, 0];
      for (const pair of rows) {
        pair.forEach((line, side) => {
          if (line && line.type !== "range") widths[side] = Math.max(widths[side], textWidth(line.text));
        });
      }
      patchWidths.set(rows, widths);
    }
    return patchWidths.get(rows);
  }

  function measureContext(expansion) {
    if (!contextWidths.has(expansion)) {
      let width = 0;
      for (const { first, count } of expansion.gaps) {
        for (let i = first - 1; i < first - 1 + count; i++) {
          width = Math.max(width, textWidth(expansion.lines[i]));
        }
      }
      contextWidths.set(expansion, width);
    }
    return contextWidths.get(expansion);
  }

  function fitScrollbars() {
    scrollbars.style.width = `${host.clientWidth}px`;
  }
  new ResizeObserver(fitScrollbars).observe(host);

  function scrollPane(rail) {
    if (scrollbars.hidden) return;
    const left = rail.scrollLeft;
    for (const code of host.querySelectorAll(`[data-stream-side="${rail.dataset.scrollSide}"] .diff-code`)) {
      code.scrollLeft = left;
    }
  }

  for (const rail of rails) rail.addEventListener("scroll", () => scrollPane(rail), { passive: true });
  host.addEventListener("wheel", event => {
    if (scrollbars.hidden || event.ctrlKey || event.metaKey) return;
    const delta = event.deltaX || (event.shiftKey ? event.deltaY : 0);
    if (!delta || (!event.shiftKey && Math.abs(event.deltaY) > Math.abs(delta))) return;
    const side = event.target.closest("[data-stream-side]")?.dataset.streamSide;
    const rail = rails.find(rail => rail.dataset.scrollSide === side) ??
      rails[Number(event.clientX - host.getBoundingClientRect().left >= host.clientWidth / 2)];
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rail.clientWidth : 1;
    rail.scrollLeft += delta * unit;
  }, { passive: false });

  const stream = createDiffStream({
    updateCurrent(key, floating) {
      const file = files[Number(key)];
      select(file);
      updatePinnedHeader(file, floating);
    },
    didMount() {
      didMount();
      rails.forEach(scrollPane);
    },
  });
  const records = new WeakMap();
  let files = [], keys = new Map(), options, current, canvas, version = 0, viewportWidth;

  function fileHeader(file) {
    const label = [file.status, file.previousPath ? `was ${file.previousPath}` :
      file.status === "added" ? "all lines are new" : file.status === "removed" ? "all lines were removed" : ""]
      .filter(Boolean).join(" · ");
    const collapsed = options.collapsed(file);
    const disclosure = collapsed ? "Expand file" : "Collapse file";
    return `<h4 class="changes-stream-heading">
      <button type="button" data-toggle-diff aria-label="${disclosure}" title="${disclosure}" aria-expanded="${!collapsed}">${fileChevron}</button>
      <span class="changes-stream-path" title="${escape(file.path)}">${escape(file.path)}</span>
      ${label ? `<small title="${escape(label)}">${escape(label)}</small>` : ""}</h4>`;
  }

  function inlineDisclosure(file) {
    const key = headerKey(keys.get(file));
    return host.querySelector(`[data-stream-key="${CSS.escape(key)}"] [data-toggle-diff]`);
  }

  function updatePinnedHeader(file, floating) {
    const focused = pinned.contains(document.activeElement);
    pinned.hidden = !floating;
    if (!floating) {
      if (focused) (inlineDisclosure(file) ?? host).focus({ preventScroll: true });
      return;
    }
    pinned.style.width = `${host.clientWidth}px`;
    const key = keys.get(file);
    const expanded = String(!options.collapsed(file));
    if (pinned.dataset.file !== key || pinned.querySelector("button")?.getAttribute("aria-expanded") !== expanded) {
      pinned.dataset.file = key;
      pinned.innerHTML = fileHeader(file);
      if (focused) pinned.querySelector("button").focus({ preventScroll: true });
    }
  }

  function state(file) {
    let modes = records.get(file);
    if (!modes) records.set(file, modes = new Map());
    if (!modes.has(options.hideWhitespace)) modes.set(options.hideWhitespace, { reveals: new Map(), messages: new Map() });
    return modes.get(options.hideWhitespace);
  }

  function gapItem(file, key, index, hidden, show, revealed, hasNext = true) {
    const record = state(file);
    const label = revealLabel(hidden);
    const edgeButton = (edge, symbol, position) =>
      `<button data-context="${index}" data-edge="${edge}" title="Show ${edgeStep} unchanged lines ${position}"
        aria-label="Show ${edgeStep} unchanged lines ${position}">${symbol}</button>`;
    return {
      key: JSON.stringify([key, "gap", index]), path: key, height: 27,
      render: () => {
        const message = record.messages.get(index);
        return `<div class="changes-context">
          ${message ? `<span role="status">${escape(message)}</span>` : ""}
          ${show && !message ? `<button data-context="${index}" title="${label}">
            <span aria-hidden="true">↕</span> ${label}</button>` : ""}
          ${show && !message && hidden > edgeStep && index > 0 ? edgeButton("down", "↓", "below the previous hunk") : ""}
          ${show && !message && hidden > edgeStep && hasNext ? edgeButton("up", "↑", "above the next hunk") : ""}
          ${revealed ? `<button data-context="${index}" data-collapse title="Hide expanded lines" aria-label="Hide expanded lines">↥</button>` : ""}
        </div>`;
      },
    };
  }

  function itemsFor(file) {
    const key = keys.get(file);
    const collapsed = options.collapsed(file);
    const items = [{
      key: headerKey(key), path: key, height: fileHeaderHeight,
      render: () => fileHeader(file),
    }];
    if (collapsed) {
      const note = options.defaultCollapseNote(file);
      if (note) items.push({
        key: JSON.stringify([key, "collapsed"]), path: key, height: 31,
        render: () => `<div class="changes-collapsed-note">
          ${escape(note)} <button type="button" data-toggle-diff>Show diff</button></div>`,
      });
      return items;
    }
    const rows = file.patch && !file.raw ? patchRows(file, options.split, options.hideWhitespace) : [];
    if (showsImage(file, options.readImage)) {
      // The stream measures the real height once the images load.
      items.push({
        key: JSON.stringify([key, "image"]), path: key, height: 240,
        mount: node => mountDiffImage(node, file, options.readImage),
      });
      return items;
    }
    if (!rows.length) {
      items.push({
        key: JSON.stringify([key, "body"]), path: key, height: 42,
        render: () => file.raw ? `<pre>${escape(file.patch)}</pre>` : renderPatch(file, options),
      });
      return items;
    }
    const record = state(file);
    const sections = options.readContext ? contextSections(file, rows, record, options.hideWhitespace) : [{ rows }];
    for (const section of sections) {
      if (section.gap) {
        const { index, hidden, blank, above } = section.gap;
        if (!blank || record.messages.has(index)) {
          items.push(gapItem(file, key, index, hidden, true, record.reveals.has(index), above));
        }
        continue;
      }
      for (let first = 0; first < section.rows.length; first += rowsPerChunk) {
        const chunk = section.rows.slice(first, first + rowsPerChunk);
        const ids = chunk.flatMap(pair => pair.filter(Boolean).map(row => row.id));
        items.push({
          key: JSON.stringify([key, "rows", ids[0]]), path: key, height: chunk.length * 18,
          rows: new Set(ids),
          render: () => renderPatch(file, { ...options, rows: chunk, context: record.expansion?.lines }),
        });
      }
      if (section.anchor != null) items.push(gapItem(file, key, section.anchor, 0, false, true));
    }
    return items;
  }

  function rebuild() {
    const hadFocus = host.contains(document.activeElement);
    const items = files.flatMap(itemsFor);
    host.dataset.wrap = String(options.wrap);
    const splitScroll = options.split && !options.wrap;
    scrollbars.hidden = !splitScroll;
    host.toggleAttribute("data-split-scroll", splitScroll);
    const paneWidths = [0, 0];
    if (!options.wrap) {
      setMeterFont();
      for (const file of files) {
        if (!file.patch || file.raw || options.collapsed(file)) continue;
        const record = state(file);
        const contextWidth = record.reveals.size ? measureContext(record.expansion) : 0;
        measurePatch(patchRows(file, true, options.hideWhitespace)).forEach((width, side) => {
          paneWidths[side] = Math.max(paneWidths[side], width, contextWidth);
        });
      }
    }
    const maxWidth = Math.ceil(Math.max(...paneWidths));
    canvas.style.minWidth = !splitScroll && maxWidth ? `calc(${maxWidth + 9}px + 8.6ch)` : "";
    rails.forEach((rail, side) => {
      const codeWidth = `${Math.ceil(paneWidths[side]) + 9}px`;
      host.style.setProperty(`--diff-${side ? "right" : "left"}-code-width`, codeWidth);
      rail.firstElementChild.style.width = `calc(${codeWidth} + 5.3ch)`;
    });
    viewportWidth = host.clientWidth;
    fitScrollbars();
    stream.attach(host, String(version), items, keys.get(current),
      `${options.split}:${options.hideWhitespace}:${options.wrap}:${options.codeSize}:${viewportWidth}`);
    if (hadFocus && !host.contains(document.activeElement)) host.focus({ preventScroll: true });
  }

  function activateDisclosure(file) {
    toggleFile(file);
    updatePinnedHeader(file, host.scrollLeft > 0);
    const target = pinned.hidden ? inlineDisclosure(file) : pinned.querySelector("button");
    target?.focus({ preventScroll: true });
  }

  pinned.onclick = event => {
    if (event.target.closest("[data-toggle-diff]")) activateDisclosure(files[Number(pinned.dataset.file)]);
  };
  host.addEventListener("click", async event => {
    const disclosure = event.target.closest("[data-toggle-diff]");
    if (disclosure) {
      const key = disclosure.closest("[data-stream-file]").dataset.streamFile;
      activateDisclosure(files[Number(key)]);
      return;
    }
    const button = event.target.closest("button[data-context]");
    if (!button) return;
    const node = button.closest("[data-stream-file]");
    const key = node.dataset.streamFile;
      const file = files[Number(key)];
    const index = Number(button.dataset.context);
    const record = state(file);
    const request = version;
    const view = options;
    let firstRevealed;
    if (button.hasAttribute("data-collapse")) {
      record.reveals.delete(index);
      record.messages.delete(index);
    } else {
      button.disabled = true;
      try {
        const plan = diffContextPlan(file, view.hideWhitespace);
        record.pending ??= view.readContext(file).then(({ before, after }) => {
          const expansion = expandDiffContext(plan, after);
          const left = sourceLines(before);
          if (!expansion || patchLines(file.patch).some(line => line.left != null && left[line.left - 1] !== line.text)) {
            throw Error("Context no longer matches this diff. Refresh Changes to try again.");
          }
          return { expansion, left };
        }).catch(error => {
          // Let the next click retry instead of replaying this rejection.
          record.pending = undefined;
          throw error;
        });
        const { expansion, left } = await record.pending;
        if (version !== request || options.hideWhitespace !== view.hideWhitespace) return;
        record.expansion = expansion;
        record.settled = true;
        const gap = expansion.gaps[index];
        const shown = record.reveals.get(index) ?? { top: 0, bottom: 0 };
        const count = Math.min(button.dataset.edge ? edgeStep : contextPageSize, gap.count - shown.top - shown.bottom);
        const fromBottom = button.dataset.edge === "up";
        const first = fromBottom ? gap.first + gap.count - shown.bottom - count : gap.first + shown.top;
        for (let i = 0; i < count; i++) {
          const right = first + i - 1;
          if (left[right + gap.offset] !== expansion.lines[right]) {
            throw Error("These lines no longer match both sides of the diff.");
          }
        }
        if (count > 0) {
          shown[fromBottom ? "bottom" : "top"] += count;
          record.reveals.set(index, shown);
          firstRevealed = -first;
        } else record.messages.set(index, "No more unchanged lines.");
      } catch (error) {
        if (version !== request || options.hideWhitespace !== view.hideWhitespace) return;
        record.messages.set(index, error.message || "Context unavailable.");
      }
    }
    const hadFocus = host.contains(document.activeElement) && node.contains(document.activeElement);
    const wasVisible = node.isConnected && node.getBoundingClientRect().bottom > host.getBoundingClientRect().top &&
      node.getBoundingClientRect().top < host.getBoundingClientRect().bottom;
    rebuild();
    if (wasVisible && firstRevealed != null) stream.jump(key, firstRevealed);
    if (hadFocus) {
      const target = [...host.querySelectorAll("button[data-context]")].find(candidate =>
        candidate.dataset.context === String(index) && candidate.closest("[data-stream-file]").dataset.streamFile === key);
      (target ?? host).focus({ preventScroll: true });
    }
  });

  return {
    show(nextFiles, file, nextOptions, empty) {
      stream.suspend();
      version++;
      pinned.hidden = true;
      pinned.replaceChildren();
      delete pinned.dataset.file;
      files = nextFiles;
      keys = new Map(files.map((item, i) => [item, String(i)]));
      current = file;
      options = nextOptions;
      canvas = document.createElement("div");
      canvas.className = "diff-stream-canvas";
      host.replaceChildren(canvas);
      host.scrollTop = 0;
      host.scrollLeft = 0;
      rails.forEach(rail => { rail.scrollLeft = 0; });
      if (files.length) rebuild();
      else {
        scrollbars.hidden = true;
        const message = document.createElement("p");
        message.className = "changes-empty";
        message.textContent = empty;
        canvas.append(message);
      }
    },
    update(nextOptions) {
      options = nextOptions;
      if (files.length) rebuild();
    },
    resize() {
      if (files.length && host.clientWidth > 0 && host.clientWidth !== viewportWidth) rebuild();
    },
    current(file) { current = file; },
    jump(file, row) { stream.jump(keys.get(file), row); },
    key(file) { return keys.get(file); },
    suspend() { stream.suspend(); version++; },
  };
}
