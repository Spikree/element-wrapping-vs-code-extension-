/**
 * Emmet-style tag abbreviations: `div.card#main`, `button[type=submit]`,
 * `.wrapper` (a div), `a[href="/docs" target=_blank]` or `<>` (a fragment).
 */

export interface TagAttribute {
  name: string;
  /** Undefined for a boolean attribute such as `disabled`. */
  value?: string;
  /** A JSX expression value, written without quotes: `onClick={go}`. */
  expression?: boolean;
}

export interface TagSpec {
  /** An empty name means a JSX fragment. */
  name: string;
  id?: string;
  classes: string[];
  attributes: TagAttribute[];
}

export interface RenderOptions {
  /** `className` in JSX, `class` everywhere else. */
  classAttribute: "class" | "className";
}

const TAG_NAME = /^[A-Za-z][\w:-]*/;
const ID = /^[\w-]+/;
const CLASS_NAME = /^[^\s.#[\]]+/;
const ATTRIBUTE_NAME = /^[^\s=\]"'{}]+/;

export function parseAbbreviation(input: string): TagSpec | undefined {
  let rest = input.trim();
  if (rest === "<>") {
    return { name: "", classes: [], attributes: [] };
  }
  if (rest.startsWith("<") && rest.endsWith(">")) {
    rest = rest.slice(1, -1).trim();
  }
  if (rest === "") {
    return undefined;
  }

  const spec: TagSpec = { name: "", classes: [], attributes: [] };
  const name = TAG_NAME.exec(rest);
  if (name) {
    spec.name = name[0];
    rest = rest.slice(name[0].length);
  }

  while (rest.length > 0) {
    const marker = rest[0];
    if (marker === "#") {
      const id = ID.exec(rest.slice(1));
      if (!id) {
        return undefined;
      }
      spec.id = id[0];
      rest = rest.slice(1 + id[0].length);
    } else if (marker === ".") {
      const cls = CLASS_NAME.exec(rest.slice(1));
      if (!cls) {
        return undefined;
      }
      spec.classes.push(cls[0]);
      rest = rest.slice(1 + cls[0].length);
    } else if (marker === "[") {
      const parsed = parseAttributes(rest.slice(1));
      if (!parsed) {
        return undefined;
      }
      spec.attributes.push(...parsed.attributes);
      rest = parsed.rest;
    } else {
      return undefined;
    }
  }

  // Like Emmet, `.card` or `#main` on its own means a div.
  if (spec.name === "") {
    spec.name = "div";
  }
  return spec;
}

export function renderOpenTag(spec: TagSpec, options: RenderOptions): string {
  if (spec.name === "") {
    return "<>";
  }
  const parts = [spec.name];
  if (spec.id) {
    parts.push(`id="${escapeValue(spec.id)}"`);
  }
  if (spec.classes.length > 0) {
    parts.push(`${options.classAttribute}="${escapeValue(spec.classes.join(" "))}"`);
  }
  for (const attribute of spec.attributes) {
    if (attribute.value === undefined) {
      parts.push(attribute.name);
    } else if (attribute.expression) {
      parts.push(`${attribute.name}=${attribute.value}`);
    } else {
      parts.push(`${attribute.name}="${escapeValue(attribute.value)}"`);
    }
  }
  return `<${parts.join(" ")}>`;
}

export function renderCloseTag(spec: TagSpec): string {
  return `</${spec.name}>`;
}

/** Parses the inside of `[...]`; `input` starts just after the `[`. */
function parseAttributes(input: string): { attributes: TagAttribute[]; rest: string } | undefined {
  const attributes: TagAttribute[] = [];
  let rest = input;

  for (;;) {
    rest = rest.trimStart();
    if (rest.startsWith("]")) {
      return { attributes, rest: rest.slice(1) };
    }
    const name = ATTRIBUTE_NAME.exec(rest);
    if (!name) {
      return undefined;
    }
    rest = rest.slice(name[0].length);
    if (!rest.startsWith("=")) {
      attributes.push({ name: name[0] });
      continue;
    }
    rest = rest.slice(1);

    const quote = rest[0];
    if (quote === '"' || quote === "'") {
      const close = rest.indexOf(quote, 1);
      if (close === -1) {
        return undefined;
      }
      attributes.push({ name: name[0], value: rest.slice(1, close) });
      rest = rest.slice(close + 1);
    } else if (quote === "{") {
      const close = matchingBrace(rest);
      if (close === -1) {
        return undefined;
      }
      attributes.push({ name: name[0], value: rest.slice(0, close + 1), expression: true });
      rest = rest.slice(close + 1);
    } else {
      const value = /^[^\s\]]*/.exec(rest)![0];
      attributes.push({ name: name[0], value });
      rest = rest.slice(value.length);
    }
  }
}

function matchingBrace(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") {
      depth++;
    } else if (text[i] === "}" && --depth === 0) {
      return i;
    }
  }
  return -1;
}

function escapeValue(value: string): string {
  return value.replace(/"/g, "&quot;");
}
