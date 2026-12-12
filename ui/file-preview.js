import { parse as parseDelimited } from "csv-parse/browser/esm/sync";
import { createScanner, format, SyntaxKind } from "jsonc-parser";
import { isMarkdownPath, renderSafeMarkdown } from "./markdown.js";

// Large documents can still be read as source without building a large DOM.
const maxPreviewLength = 512 * 1024;
const maxTableCells = 2000;

export function filePreview(name, text) {
  if (!text || text.length > maxPreviewLength) return null;
  if (isMarkdownPath(name)) return { html: renderSafeMarkdown(text, { links: true, hideComments: true }) };
  try {
    if (/\.json$/i.test(name) && boundedJson(text)) {
      JSON.parse(text);
      return { text: formatJson(text) };
    }
    if (/\.[ct]sv$/i.test(name)) {
      const rows = parseDelimited(text, {
        delimiter: /\.tsv$/i.test(name) ? "\t" : ",",
        skip_empty_lines: true,
        to: maxTableCells + 1,
      });
      if (rows.length && rows.length * rows[0].length <= maxTableCells) return { rows };
    }
  } catch {
    // The source is still useful if a format cannot be parsed.
  }
  return null;
}

function formatJson(text) {
  const edits = format(text, undefined, { tabSize: 2, insertSpaces: true, eol: "\n" });
  // Apply the formatter's ordered whitespace edits in one pass to preserve the original tokens.
  const parts = [];
  let position = 0;
  for (const { offset, length, content } of edits) {
    parts.push(text.slice(position, offset), content);
    position = offset + length;
  }
  parts.push(text.slice(position));
  return parts.join("");
}

function boundedJson(text) {
  // Deep indentation can multiply the size of even a small input.
  let depth = 0;
  const scanner = createScanner(text, true);
  for (let token = scanner.scan(); token !== SyntaxKind.EOF; token = scanner.scan()) {
    if (token === SyntaxKind.OpenBraceToken || token === SyntaxKind.OpenBracketToken) {
      if (++depth > 40) return false;
    } else if (token === SyntaxKind.CloseBraceToken || token === SyntaxKind.CloseBracketToken) depth--;
  }
  return true;
}
