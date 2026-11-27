/**
 * Pure text transformations behind the commands. They take the document text
 * and offsets and return edits, so they can be tested without VS Code.
 */

import { TagNode } from "./scanner";

export interface TextEdit {
  start: number;
  end: number;
  newText: string;
}

export interface FormatOptions {
  /** One level of indentation: a tab, or the editor's indent size in spaces. */
  indentUnit: string;
  eol: string;
}

/**
 * Wraps text[start, end] in the given tags. Surrounding whitespace in the
 * range is left outside the wrapper. Content that sits on its own lines is
 * placed on new lines and indented one level; anything else is wrapped inline.
 */
export function wrapRange(
  text: string,
  start: number,
  end: number,
  openTag: string,
  closeTag: string,
  options: FormatOptions,
): TextEdit | undefined {
  while (start < end && /\s/.test(text[start])) {
    start++;
  }
  while (end > start && /\s/.test(text[end - 1])) {
    end--;
  }
  if (start === end) {
    return undefined;
  }

  const content = text.slice(start, end);
  const first = lineAt(text, start);
  const last = lineAt(text, end);
  const before = text.slice(first.start, start);
  const after = text.slice(end, last.end);

  const isBlock = content.includes("\n") && before.trim() === "" && after.trim() === "";
  if (!isBlock) {
    return { start, end, newText: openTag + content + closeTag };
  }

  const base = before;
  const inner = base + options.indentUnit;
  const lines = content.split(/\r?\n/).map((line, index) => {
    if (line.trim() === "") {
      return "";
    }
    // The first line starts at `start`, after the existing indentation.
    return inner + (index === 0 ? line : removeIndent(line, base));
  });

  const { eol } = options;
  return { start, end, newText: openTag + eol + lines.join(eol) + eol + base + closeTag };
}

/**
 * Removes an element's tags and keeps its content. When both tags sit on
 * their own lines, those lines are removed and the content is outdented to
 * the element's level.
 */
export function unwrapElement(text: string, element: TagNode, options: FormatOptions): TextEdit[] {
  if (element.closeStart === undefined || element.closeEnd === undefined) {
    return [];
  }
  const { openStart, openEnd, closeStart, closeEnd } = element;
  const openLine = lineAt(text, openStart);
  const closeLine = lineAt(text, closeStart);
  const openAlone = isAloneOnLine(text, openLine, openStart, openEnd);
  const closeAlone = isAloneOnLine(text, closeLine, closeStart, closeEnd);

  if (!openAlone || !closeAlone || openLine.start === closeLine.start) {
    return [
      { start: openStart, end: openEnd, newText: "" },
      { start: closeStart, end: closeEnd, newText: "" },
    ];
  }

  const inner = text.slice(openLine.next, closeLine.start);
  const lines = inner === "" ? [] : inner.replace(/\r?\n$/, "").split(/\r?\n/);

  if (lines.length === 0) {
    // Nothing inside: drop both lines entirely.
    if (closeLine.next > closeLine.end) {
      return [{ start: openLine.start, end: closeLine.next, newText: "" }];
    }
    const start = openLine.start > 0 ? lineAt(text, openLine.start - 1).end : 0;
    return [{ start, end: closeLine.end, newText: "" }];
  }

  const base = text.slice(openLine.start, openStart);
  const childIndent = Math.min(
    ...lines.filter((line) => line.trim() !== "").map((line) => /^[ \t]*/.exec(line)![0].length),
  );
  const outdent = Math.max(0, childIndent - base.length);
  const content = lines.map((line) => (line.trim() === "" ? "" : removeLeadingWhitespace(line, outdent)));

  return [{ start: openLine.start, end: closeLine.end, newText: content.join(options.eol) }];
}

/** Renames an element's opening tag and, if present, its closing tag. */
export function renameElement(element: TagNode, newName: string): TextEdit[] {
  const length = element.name.length;
  const edits: TextEdit[] = [
    { start: element.openNameStart, end: element.openNameStart + length, newText: newName },
  ];
  if (element.closeNameStart !== undefined) {
    edits.push({ start: element.closeNameStart, end: element.closeNameStart + length, newText: newName });
  }
  return edits;
}

interface Line {
  start: number;
  /** End of the line's text, before any line break. */
  end: number;
  /** Start of the following line (or the end of the text). */
  next: number;
}

function lineAt(text: string, offset: number): Line {
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  const newline = text.indexOf("\n", offset);
  if (newline === -1) {
    return { start, end: text.length, next: text.length };
  }
  const end = text[newline - 1] === "\r" ? newline - 1 : newline;
  return { start, end: Math.max(end, start), next: newline + 1 };
}

function isAloneOnLine(text: string, line: Line, start: number, end: number): boolean {
  return text.slice(line.start, start).trim() === "" && text.slice(end, line.end).trim() === "";
}

function removeIndent(line: string, indent: string): string {
  return line.startsWith(indent) ? line.slice(indent.length) : line.trimStart();
}

function removeLeadingWhitespace(line: string, count: number): string {
  let index = 0;
  while (index < count && (line[index] === " " || line[index] === "\t")) {
    index++;
  }
  return line.slice(index);
}
