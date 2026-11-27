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
const assert = __importStar(require("assert"));
const vscode = __importStar(require("vscode"));
/**
 * Opens `source` in an editor with the selection given by "[" and "]"
 * markers (or a cursor at "|"), runs a command and returns the new text.
 */
async function runCommand(language, source, command, args) {
    const cursor = source.indexOf("|");
    const start = cursor !== -1 ? cursor : source.indexOf("[");
    const end = cursor !== -1 ? cursor : source.indexOf("]") - 1;
    const content = source.replace(/[|[\]]/, "").replace(cursor !== -1 ? "" : "]", "");
    const document = await vscode.workspace.openTextDocument({ language, content });
    const editor = await vscode.window.showTextDocument(document);
    editor.options = { insertSpaces: true, tabSize: 2, indentSize: 2 };
    editor.selection = new vscode.Selection(document.positionAt(start), document.positionAt(end));
    await vscode.commands.executeCommand(command, args);
    const text = document.getText();
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    return text;
}
suite("commands", () => {
    test("wrap uses the selection, not the surrounding element", async () => {
        const result = await runCommand("html", "<p>say [hello] world</p>", "html-wrapper.wrapper", { tag: "strong" });
        assert.strictEqual(result, "<p>say <strong>hello</strong> world</p>");
    });
    test("wrap with a tag name selected wraps the whole element", async () => {
        const source = '<main>\n  <[div] class="box">\n    <br>\n  </div>\n</main>';
        const result = await runCommand("html", source, "html-wrapper.wrapper", { tag: "article" });
        assert.strictEqual(result, '<main>\n  <article>\n    <div class="box">\n      <br>\n    </div>\n  </article>\n</main>');
    });
    test("wrap with a cursor wraps the innermost element, indented", async () => {
        const source = "<main>\n  <ul>\n    <li>|a</li>\n  </ul>\n</main>";
        const result = await runCommand("html", source.replace("|", "").replace("<ul>", "<ul>|"), "html-wrapper.wrapper", {
            tag: "nav.menu",
        });
        assert.strictEqual(result, '<main>\n  <nav class="menu">\n    <ul>\n      <li>a</li>\n    </ul>\n  </nav>\n</main>');
    });
    test("wrap uses className in JSX", async () => {
        const result = await runCommand("typescriptreact", "const a = <p>[hi]</p>;", "html-wrapper.wrapper", { tag: "span.x" });
        assert.strictEqual(result, 'const a = <p><span className="x">hi</span></p>;');
    });
    test("unwrap removes the tag around the cursor", async () => {
        const result = await runCommand("html", "<div>\n  <section>|\n    <p>a</p>\n  </section>\n</div>", "html-wrapper.unwrap");
        assert.strictEqual(result, "<div>\n  <p>a</p>\n</div>");
    });
    test("rename changes both tags", async () => {
        const result = await runCommand("html", "<div>\n  <p>|a</p>\n</div>", "html-wrapper.rename", { name: "h2" });
        assert.strictEqual(result, "<div>\n  <h2>a</h2>\n</div>");
    });
});
//# sourceMappingURL=extension.test.js.map