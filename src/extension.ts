import * as vscode from "vscode";
import { parseAbbreviation, renderCloseTag, renderOpenTag, TagSpec } from "./abbreviation";
import { FormatOptions, renameElement, TextEdit, unwrapElement, wrapRange } from "./edits";
import { elementEnd, expandToWholeTags, findInnermost, scanElements, ScanOptions, TagNode } from "./scanner";
import { pickTag, promptedAttributes } from "./tagPicker";

const RECENT_TAGS_KEY = "htmlWrapper.recentTags";
const MAX_RECENT_TAGS = 5;
const TAG_NAME = /^[A-Za-z][\w:.-]*$/;

/** Languages where tags are JSX: `className`, fragments, case-sensitive names. */
const JSX_LANGUAGES = new Set(["javascriptreact", "typescriptreact", "javascript", "typescript"]);
/** Languages where `class` must be written `className`. */
const CLASS_NAME_LANGUAGES = new Set(["javascriptreact", "typescriptreact"]);

interface WrapArgs {
  /** Wrap with this abbreviation instead of asking, e.g. "div.card". */
  tag?: string;
}

interface RenameArgs {
  /** Rename to this tag name instead of asking. */
  name?: string;
}

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    registerEditorCommand("html-wrapper.wrapper", (editor, args?: WrapArgs) => wrap(context, editor, args)),
    registerEditorCommand("html-wrapper.unwrap", (editor) => unwrap(editor)),
    registerEditorCommand("html-wrapper.rename", (editor, args?: RenameArgs) => rename(editor, args)),
  );
}

/**
 * Registers a command that acts on the active editor. Unlike
 * registerTextEditorCommand, the returned promise is awaited, so callers of
 * executeCommand (keybindings with args, tests) see the finished edit.
 */
function registerEditorCommand<A>(
  id: string,
  handler: (editor: vscode.TextEditor, args?: A) => Promise<void>,
): vscode.Disposable {
  return vscode.commands.registerCommand(id, async (args?: A) => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showErrorMessage("Open a file to use Wrapper HTML.");
      return;
    }
    try {
      await handler(editor, args);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      vscode.window.showErrorMessage(`Wrapper HTML: ${message}`);
      console.error("Wrapper HTML:", error);
    }
  });
}

export function deactivate() {}

async function wrap(context: vscode.ExtensionContext, editor: vscode.TextEditor, args?: WrapArgs) {
  const { document, selection } = editor;
  const version = document.version;

  let start: number;
  let end: number;
  if (selection.isEmpty) {
    const element = elementAtSelection(editor);
    if (!element) {
      vscode.window.showErrorMessage("Place the cursor inside an HTML element, or select the text to wrap.");
      return;
    }
    start = element.openStart;
    end = elementEnd(element);
  } else {
    // Never split a tag: e.g. double-clicking `div` in `<div class="x">`
    // selects just the name, and that should wrap the whole element.
    const elements = scanElements(document.getText(), scanOptions(document));
    ({ start, end } = expandToWholeTags(
      elements,
      document.offsetAt(selection.start),
      document.offsetAt(selection.end),
    ));
  }

  const jsx = JSX_LANGUAGES.has(document.languageId);
  // From the context menu VS Code passes the file URI here, not WrapArgs.
  const givenTag = typeof args?.tag === "string" ? args.tag : undefined;
  const abbreviation = givenTag ?? (await pickTag(recentTags(context), jsx));
  if (abbreviation === undefined) {
    return;
  }
  const spec = parseAbbreviation(abbreviation);
  if (!spec) {
    vscode.window.showErrorMessage(`"${abbreviation}" is not a valid tag.`);
    return;
  }
  if (spec.name === "" && !jsx) {
    vscode.window.showErrorMessage("Fragments (<>) can only be used in JSX files.");
    return;
  }
  if (givenTag === undefined && !(await askForAttributes(spec))) {
    return;
  }

  if (document.version !== version) {
    vscode.window.showErrorMessage("The document changed while picking a tag. Try again.");
    return;
  }

  const classAttribute = CLASS_NAME_LANGUAGES.has(document.languageId) ? "className" : "class";
  const edit = wrapRange(
    document.getText(),
    start,
    end,
    renderOpenTag(spec, { classAttribute }),
    renderCloseTag(spec),
    formatOptions(editor),
  );
  if (!edit) {
    vscode.window.showErrorMessage("The selection is empty; there is nothing to wrap.");
    return;
  }

  if (await applyEdits(editor, [edit])) {
    await rememberTag(context, abbreviation.trim());
    vscode.window.showInformationMessage(`Wrapped in <${spec.name}>.`);
  } else {
    vscode.window.showErrorMessage("Failed to wrap the text. Try again.");
  }
}

async function unwrap(editor: vscode.TextEditor) {
  const element = elementAtSelection(editor, (el) => el.closeEnd !== undefined);
  if (!element) {
    vscode.window.showErrorMessage("Place the cursor inside an element that has a closing tag.");
    return;
  }
  const edits = unwrapElement(editor.document.getText(), element, formatOptions(editor));
  if (!(await applyEdits(editor, edits))) {
    vscode.window.showErrorMessage("Failed to remove the tag. Try again.");
  }
}

async function rename(editor: vscode.TextEditor, args?: RenameArgs) {
  const { document } = editor;
  const version = document.version;
  const element = elementAtSelection(editor, (el) => el.name !== "");
  if (!element) {
    vscode.window.showErrorMessage("Place the cursor inside the element you want to rename.");
    return;
  }

  const givenName = typeof args?.name === "string" ? args.name : undefined;
  const newName = (
    givenName ??
    (await vscode.window.showInputBox({
      prompt: `Rename <${element.name}> to`,
      value: element.name,
      valueSelection: [0, element.name.length],
      validateInput: (value) => (TAG_NAME.test(value.trim()) ? undefined : "Enter a valid tag name, like section"),
    }))
  )?.trim();
  if (!newName || newName === element.name) {
    return;
  }
  if (!TAG_NAME.test(newName)) {
    vscode.window.showErrorMessage(`"${newName}" is not a valid tag name.`);
    return;
  }
  if (document.version !== version) {
    vscode.window.showErrorMessage("The document changed while renaming. Try again.");
    return;
  }
  if (!(await applyEdits(editor, renameElement(element, newName)))) {
    vscode.window.showErrorMessage("Failed to rename the tag. Try again.");
  }
}

/** The innermost element around the primary selection. */
function elementAtSelection(editor: vscode.TextEditor, filter?: (element: TagNode) => boolean): TagNode | undefined {
  const { document, selection } = editor;
  const elements = scanElements(document.getText(), scanOptions(document));
  const start = document.offsetAt(selection.start);
  const end = document.offsetAt(selection.end);
  return filter ? findInnermost(elements, start, end, filter) : findInnermost(elements, start, end);
}

function scanOptions(document: vscode.TextDocument): ScanOptions {
  const jsx = JSX_LANGUAGES.has(document.languageId);
  return { caseSensitive: jsx, voidElements: !jsx };
}

function formatOptions(editor: vscode.TextEditor): FormatOptions {
  const { insertSpaces, indentSize, tabSize } = editor.options;
  const size = typeof indentSize === "number" ? indentSize : typeof tabSize === "number" ? tabSize : 2;
  return {
    indentUnit: insertSpaces === false ? "\t" : " ".repeat(size),
    eol: editor.document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n",
  };
}

/** Asks for attributes such as href for <a>. Resolves to false if cancelled. */
async function askForAttributes(spec: TagSpec): Promise<boolean> {
  for (const name of promptedAttributes(spec.name)) {
    if (spec.attributes.some((attribute) => attribute.name === name)) {
      continue;
    }
    const value = await vscode.window.showInputBox({
      prompt: `Value for the ${name} attribute (leave empty to skip)`,
      placeHolder: `${name}...`,
    });
    if (value === undefined) {
      return false;
    }
    if (value !== "") {
      spec.attributes.push({ name, value });
    }
  }
  return true;
}

function applyEdits(editor: vscode.TextEditor, edits: TextEdit[]): Thenable<boolean> {
  const { document } = editor;
  return editor.edit((builder) => {
    for (const edit of edits) {
      builder.replace(new vscode.Range(document.positionAt(edit.start), document.positionAt(edit.end)), edit.newText);
    }
  });
}

function recentTags(context: vscode.ExtensionContext): string[] {
  return context.globalState.get<string[]>(RECENT_TAGS_KEY, []);
}

async function rememberTag(context: vscode.ExtensionContext, abbreviation: string) {
  const recent = [abbreviation, ...recentTags(context).filter((tag) => tag !== abbreviation)];
  await context.globalState.update(RECENT_TAGS_KEY, recent.slice(0, MAX_RECENT_TAGS));
}
