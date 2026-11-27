/**
 * A small, forgiving HTML/JSX tag scanner.
 *
 * It walks the whole document once and pairs opening and closing tags with a
 * stack, so tags that span several lines, comments, quoted attribute values
 * containing `>`, JSX/Svelte `{expressions}`, void elements and raw-text
 * elements such as <script> are all handled. Positions are document offsets.
 */

export interface TagNode {
  /** Tag name as written; an empty string for a JSX fragment (`<>`). */
  name: string;
  openStart: number;
  openEnd: number;
  openNameStart: number;
  /** Set when a matching closing tag was found. */
  closeStart?: number;
  closeEnd?: number;
  closeNameStart?: number;
  /** `<br>`, `<img />`, `<Foo />` and similar elements without content. */
  selfClosing: boolean;
}

export interface ScanOptions {
  /** JSX matches tag names case-sensitively; HTML does not. */
  caseSensitive: boolean;
  /** Treat HTML void elements (`<br>`, `<img>`, ...) as self-closing. */
  voidElements: boolean;
}

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

/** Elements whose content is not markup, so tags inside them are ignored. */
const RAW_TEXT_ELEMENTS = new Set(["script", "style", "textarea", "title"]);

const NAME_START = /[A-Za-z]/;
const NAME_CHAR = /[\w:.\-$]/;

export function scanElements(text: string, options: ScanOptions): TagNode[] {
  const elements: TagNode[] = [];
  const open: TagNode[] = [];
  const normalize = (name: string) => (options.caseSensitive ? name : name.toLowerCase());
  const length = text.length;
  let i = 0;

  while (i < length) {
    const lt = text.indexOf("<", i);
    if (lt === -1) {
      break;
    }
    const next = text[lt + 1];

    // <!-- comment -->
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      i = end === -1 ? length : end + 3;
      continue;
    }

    // <!DOCTYPE ...>, <![CDATA[...]]>, <?xml ...?>
    if (next === "!" || next === "?") {
      const end = text.indexOf(">", lt + 2);
      i = end === -1 ? length : end + 1;
      continue;
    }

    // </name> or the fragment closer </>
    if (next === "/") {
      const nameStart = lt + 2;
      const nameEnd = readName(text, nameStart);
      const gt = skipWhitespace(text, nameEnd);
      if (text[gt] !== ">") {
        i = lt + 1;
        continue;
      }
      const name = normalize(text.slice(nameStart, nameEnd));
      for (let k = open.length - 1; k >= 0; k--) {
        if (normalize(open[k].name) === name) {
          open[k].closeStart = lt;
          open[k].closeEnd = gt + 1;
          open[k].closeNameStart = nameStart;
          // Anything opened after this element and never closed stays unclosed.
          open.length = k;
          break;
        }
      }
      i = gt + 1;
      continue;
    }

    // JSX fragment <>
    if (next === ">") {
      const node: TagNode = { name: "", openStart: lt, openEnd: lt + 2, openNameStart: lt + 1, selfClosing: false };
      elements.push(node);
      open.push(node);
      i = lt + 2;
      continue;
    }

    // <name ...>
    if (next !== undefined && NAME_START.test(next)) {
      const nameStart = lt + 1;
      const nameEnd = readName(text, nameStart);
      const gt = findTagEnd(text, nameEnd);
      if (gt === -1) {
        i = lt + 1;
        continue;
      }
      const name = text.slice(nameStart, nameEnd);
      const lowerName = name.toLowerCase();
      const node: TagNode = {
        name,
        openStart: lt,
        openEnd: gt + 1,
        openNameStart: nameStart,
        selfClosing: text[gt - 1] === "/" || (options.voidElements && VOID_ELEMENTS.has(lowerName)),
      };
      elements.push(node);
      i = gt + 1;

      if (node.selfClosing) {
        continue;
      }

      if (RAW_TEXT_ELEMENTS.has(lowerName)) {
        const closer = new RegExp(`</${escapeRegExp(name)}\\s*>`, "gi");
        closer.lastIndex = i;
        const match = closer.exec(text);
        if (match) {
          node.closeStart = match.index;
          node.closeEnd = match.index + match[0].length;
          node.closeNameStart = match.index + 2;
          i = node.closeEnd;
        } else {
          i = length;
        }
        continue;
      }

      open.push(node);
      continue;
    }

    // A lone "<", e.g. `a < b`.
    i = lt + 1;
  }

  return elements;
}

/** End offset of the whole element (closing tag included when there is one). */
export function elementEnd(element: TagNode): number {
  return element.closeEnd ?? element.openEnd;
}

export function isComplete(element: TagNode): boolean {
  return element.selfClosing || element.closeEnd !== undefined;
}

/**
 * The smallest element that contains the range [start, end], optionally
 * limited to elements that satisfy `filter`.
 */
export function findInnermost(
  elements: TagNode[],
  start: number,
  end: number,
  filter: (element: TagNode) => boolean = isComplete,
): TagNode | undefined {
  let best: TagNode | undefined;
  for (const element of elements) {
    if (!filter(element)) {
      continue;
    }
    const elEnd = elementEnd(element);
    if (element.openStart > start || elEnd < end) {
      continue;
    }
    if (!best) {
      best = element;
      continue;
    }
    const size = elEnd - element.openStart;
    const bestSize = elementEnd(best) - best.openStart;
    // Prefer the smaller element; on a tie, the one starting at the cursor.
    if (size < bestSize || (size === bestSize && element.openStart > best.openStart)) {
      best = element;
    }
  }
  return best;
}

/**
 * Adjusts a selection so wrapping it can't produce broken markup:
 * - a selection inside one tag (e.g. double-clicking `div` in `<div class="x">`)
 *   becomes that whole element;
 * - an edge that falls inside a tag moves to include the whole tag;
 * - an element with only its opening or only its closing tag selected is
 *   included in full.
 * Selections that are already balanced, such as plain text, are unchanged.
 */
export function expandToWholeTags(
  elements: TagNode[],
  start: number,
  end: number,
): { start: number; end: number } {
  for (const element of elements) {
    for (const [tagStart, tagEnd] of tagRanges(element)) {
      if (tagStart <= start && end <= tagEnd) {
        return { start: element.openStart, end: elementEnd(element) };
      }
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const element of elements) {
      for (const [tagStart, tagEnd] of tagRanges(element)) {
        if (tagStart < start && start < tagEnd) {
          start = tagStart;
          changed = true;
        }
        if (tagStart < end && end < tagEnd) {
          end = tagEnd;
          changed = true;
        }
      }
      if (element.closeStart !== undefined && element.closeEnd !== undefined) {
        const hasOpen = start <= element.openStart && element.openEnd <= end;
        const hasClose = start <= element.closeStart && element.closeEnd <= end;
        if (hasOpen !== hasClose) {
          start = Math.min(start, element.openStart);
          end = Math.max(end, element.closeEnd);
          changed = true;
        }
      }
    }
  }
  return { start, end };
}

/** The opening tag's range and, if present, the closing tag's range. */
function tagRanges(element: TagNode): [number, number][] {
  const ranges: [number, number][] = [[element.openStart, element.openEnd]];
  if (element.closeStart !== undefined && element.closeEnd !== undefined) {
    ranges.push([element.closeStart, element.closeEnd]);
  }
  return ranges;
}

function readName(text: string, index: number): number {
  while (index < text.length && NAME_CHAR.test(text[index])) {
    index++;
  }
  return index;
}

function skipWhitespace(text: string, index: number): number {
  while (index < text.length && /\s/.test(text[index])) {
    index++;
  }
  return index;
}

/**
 * Index of the `>` that ends the tag whose attributes start at `index`, or -1
 * if this is not really a tag (for example `i <n; ...` in a script).
 */
function findTagEnd(text: string, index: number): number {
  while (index < text.length) {
    const ch = text[index];
    if (ch === ">") {
      return index;
    }
    if (ch === "<") {
      return -1;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const close = text.indexOf(ch, index + 1);
      if (close === -1) {
        return -1;
      }
      index = close + 1;
      continue;
    }
    if (ch === "{") {
      const close = skipBraces(text, index);
      if (close === -1) {
        return -1;
      }
      index = close + 1;
      continue;
    }
    index++;
  }
  return -1;
}

/** Index of the `}` that matches the `{` at `index`, skipping strings. */
function skipBraces(text: string, index: number): number {
  let depth = 0;
  while (index < text.length) {
    const ch = text[index];
    if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return index;
      }
    } else if (ch === '"' || ch === "'" || ch === "`") {
      const close = text.indexOf(ch, index + 1);
      if (close === -1) {
        return -1;
      }
      index = close;
    }
    index++;
  }
  return -1;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
