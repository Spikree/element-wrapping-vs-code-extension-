"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const abbreviation_1 = require("./abbreviation");
const edits_1 = require("./edits");
const scanner_1 = require("./scanner");
const tagPicker_1 = require("./tagPicker");
const RECENT_TAGS_KEY = "htmlWrapper.recentTags";
const MAX_RECENT_TAGS = 5;
const TAG_NAME = /^[A-Za-z][\w:.-]*$/;
/** Languages where tags are JSX: `className`, fragments, case-sensitive names. */
const JSX_LANGUAGES = new Set(["javascriptreact", "typescriptreact", "javascript", "typescript"]);
/** Languages where `class` must be written `className`. */
const CLASS_NAME_LANGUAGES = new Set(["javascriptreact", "typescriptreact"]);
function activate(context) {
    context.subscriptions.push(registerEditorCommand("html-wrapper.wrapper", (editor, args) => wrap(context, editor, args)), registerEditorCommand("html-wrapper.unwrap", (editor) => unwrap(editor)), registerEditorCommand("html-wrapper.rename", (editor, args) => rename(editor, args)));
}
/**
 * Registers a command that acts on the active editor. Unlike
 * registerTextEditorCommand, the returned promise is awaited, so callers of
 * executeCommand (keybindings with args, tests) see the finished edit.
 */
function registerEditorCommand(id, handler) {
    return vscode.commands.registerCommand(id, async (args) => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage("Open a file to use Wrapper HTML.");
            return;
        }
        try {
            await handler(editor, args);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage(`Wrapper HTML: ${message}`);
            console.error("Wrapper HTML:", error);
        }
    });
}
function deactivate() { }
async function wrap(context, editor, args) {
    const { document, selection } = editor;
    const version = document.version;
    let start;
    let end;
    if (selection.isEmpty) {
        const element = elementAtSelection(editor);
        if (!element) {
            vscode.window.showErrorMessage("Place the cursor inside an HTML element, or select the text to wrap.");
            return;
        }
        start = element.openStart;
        end = (0, scanner_1.elementEnd)(element);
    }
    else {
        // Never split a tag: e.g. double-clicking `div` in `<div class="x">`
        // selects just the name, and that should wrap the whole element.
        const elements = (0, scanner_1.scanElements)(document.getText(), scanOptions(document));
        ({ start, end } = (0, scanner_1.expandToWholeTags)(elements, document.offsetAt(selection.start), document.offsetAt(selection.end)));
    }
    const jsx = JSX_LANGUAGES.has(document.languageId);
    // From the context menu VS Code passes the file URI here, not WrapArgs.
    const givenTag = typeof args?.tag === "string" ? args.tag : undefined;
    const abbreviation = givenTag ?? (await (0, tagPicker_1.pickTag)(recentTags(context), jsx));
    if (abbreviation === undefined) {
        return;
    }
    const spec = (0, abbreviation_1.parseAbbreviation)(abbreviation);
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
    const edit = (0, edits_1.wrapRange)(document.getText(), start, end, (0, abbreviation_1.renderOpenTag)(spec, { classAttribute }), (0, abbreviation_1.renderCloseTag)(spec), formatOptions(editor));
    if (!edit) {
        vscode.window.showErrorMessage("The selection is empty; there is nothing to wrap.");
        return;
    }
    if (await applyEdits(editor, [edit])) {
        await rememberTag(context, abbreviation.trim());
        vscode.window.showInformationMessage(`Wrapped in <${spec.name}>.`);
    }
    else {
        vscode.window.showErrorMessage("Failed to wrap the text. Try again.");
    }
}
async function unwrap(editor) {
    const element = elementAtSelection(editor, (el) => el.closeEnd !== undefined);
    if (!element) {
        vscode.window.showErrorMessage("Place the cursor inside an element that has a closing tag.");
        return;
    }
    const edits = (0, edits_1.unwrapElement)(editor.document.getText(), element, formatOptions(editor));
    if (!(await applyEdits(editor, edits))) {
        vscode.window.showErrorMessage("Failed to remove the tag. Try again.");
    }
}
async function rename(editor, args) {
    const { document } = editor;
    const version = document.version;
    const element = elementAtSelection(editor, (el) => el.name !== "");
    if (!element) {
        vscode.window.showErrorMessage("Place the cursor inside the element you want to rename.");
        return;
    }
    const givenName = typeof args?.name === "string" ? args.name : undefined;
    const newName = (givenName ??
        (await vscode.window.showInputBox({
            prompt: `Rename <${element.name}> to`,
            value: element.name,
            valueSelection: [0, element.name.length],
            validateInput: (value) => (TAG_NAME.test(value.trim()) ? undefined : "Enter a valid tag name, like section"),
        })))?.trim();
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
    if (!(await applyEdits(editor, (0, edits_1.renameElement)(element, newName)))) {
        vscode.window.showErrorMessage("Failed to rename the tag. Try again.");
    }
}
/** The innermost element around the primary selection. */
function elementAtSelection(editor, filter) {
    const { document, selection } = editor;
    const elements = (0, scanner_1.scanElements)(document.getText(), scanOptions(document));
    const start = document.offsetAt(selection.start);
    const end = document.offsetAt(selection.end);
    return filter ? (0, scanner_1.findInnermost)(elements, start, end, filter) : (0, scanner_1.findInnermost)(elements, start, end);
}
function scanOptions(document) {
    const jsx = JSX_LANGUAGES.has(document.languageId);
    return { caseSensitive: jsx, voidElements: !jsx };
}
function formatOptions(editor) {
    const { insertSpaces, indentSize, tabSize } = editor.options;
    const size = typeof indentSize === "number" ? indentSize : typeof tabSize === "number" ? tabSize : 2;
    return {
        indentUnit: insertSpaces === false ? "\t" : " ".repeat(size),
        eol: editor.document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n",
    };
}
/** Asks for attributes such as href for <a>. Resolves to false if cancelled. */
async function askForAttributes(spec) {
    for (const name of (0, tagPicker_1.promptedAttributes)(spec.name)) {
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
function applyEdits(editor, edits) {
    const { document } = editor;
    return editor.edit((builder) => {
        for (const edit of edits) {
            builder.replace(new vscode.Range(document.positionAt(edit.start), document.positionAt(edit.end)), edit.newText);
        }
    });
}
function recentTags(context) {
    return context.globalState.get(RECENT_TAGS_KEY, []);
}
async function rememberTag(context, abbreviation) {
    const recent = [abbreviation, ...recentTags(context).filter((tag) => tag !== abbreviation)];
    await context.globalState.update(RECENT_TAGS_KEY, recent.slice(0, MAX_RECENT_TAGS));
}
//# sourceMappingURL=extension.js.map