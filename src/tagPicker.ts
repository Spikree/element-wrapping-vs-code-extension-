import * as vscode from "vscode";
import { parseAbbreviation } from "./abbreviation";

interface TagOption {
  label: string;
  description: string;
  /** Attributes the user is asked to fill in after picking the tag. */
  attributes?: string[];
}

export const HTML_TAGS: TagOption[] = [
  { label: "div", description: "Generic container" },
  { label: "section", description: "Thematic grouping of content" },
  { label: "article", description: "Self-contained composition" },
  { label: "header", description: "Introductory content" },
  { label: "footer", description: "Footer content" },
  { label: "main", description: "Main content" },
  { label: "nav", description: "Navigation section" },
  { label: "aside", description: "Sidebar content" },
  { label: "form", description: "Form container" },
  { label: "table", description: "Table container" },
  { label: "blockquote", description: "Block quotation" },
  { label: "ul", description: "Unordered list" },
  { label: "ol", description: "Ordered list" },
  { label: "li", description: "List item" },
  { label: "p", description: "Paragraph" },
  { label: "figure", description: "Self-contained figure" },
  { label: "details", description: "Disclosure widget" },
  { label: "label", description: "Form control label" },
  { label: "button", description: "Clickable button" },
  { label: "span", description: "Inline container" },
  { label: "a", description: "Hyperlink", attributes: ["href"] },
  { label: "strong", description: "Strong importance" },
  { label: "em", description: "Emphasized text" },
  { label: "code", description: "Code snippet" },
  { label: "mark", description: "Marked text" },
];

const FRAGMENT: TagOption = { label: "<>", description: "Fragment" };

interface PickItem extends vscode.QuickPickItem {
  /** The abbreviation this item wraps with; unset for separators. */
  value?: string;
  invalid?: boolean;
}

/**
 * Asks for a tag. The user can pick a suggestion or type any tag as an
 * Emmet-style abbreviation such as `div.card#main` or `button[type=submit]`.
 * Resolves to the abbreviation, or undefined if the picker was dismissed.
 */
export function pickTag(recent: string[], allowFragment: boolean): Promise<string | undefined> {
  const suggestions = allowFragment ? [FRAGMENT, ...HTML_TAGS] : HTML_TAGS;
  const baseItems: PickItem[] = [];
  if (recent.length > 0) {
    baseItems.push({ label: "recently used", kind: vscode.QuickPickItemKind.Separator });
    baseItems.push(...recent.map((value) => ({ label: value, value })));
    baseItems.push({ label: "tags", kind: vscode.QuickPickItemKind.Separator });
  }
  baseItems.push(
    ...suggestions.map((tag) => ({
      label: tag.label,
      description: tag.description,
      detail: tag.attributes ? `Asks for: ${tag.attributes.join(", ")}` : undefined,
      value: tag.label,
    })),
  );
  const knownLabels = baseItems.filter((item) => item.value).map((item) => item.label);

  const picker = vscode.window.createQuickPick<PickItem>();
  picker.placeholder = "Pick a tag, or type one like div.card#main or button[type=submit]";
  picker.matchOnDescription = true;
  picker.items = baseItems;

  picker.onDidChangeValue((value) => {
    const typed = value.trim();
    if (typed === "" || knownLabels.includes(typed)) {
      picker.items = baseItems;
      return;
    }
    const invalid = parseAbbreviation(typed) === undefined;
    const custom: PickItem = {
      // Shown as <typed> so that, when the text is only the start of a
      // suggestion ("di" for "div"), VS Code ranks the suggestion first.
      label: typed.startsWith("<") ? typed : `<${typed}>`,
      description: invalid ? "$(error) Not a valid tag" : "Wrap with this tag",
      alwaysShow: true,
      value: typed,
      invalid,
    };
    picker.items = [custom, ...baseItems];
  });

  return new Promise((resolve) => {
    let result: string | undefined;
    picker.onDidAccept(() => {
      const [item] = picker.selectedItems;
      if (!item?.value || item.invalid) {
        return;
      }
      result = item.value;
      picker.hide();
    });
    picker.onDidHide(() => {
      picker.dispose();
      resolve(result);
    });
    picker.show();
  });
}

/** Attributes to ask for when wrapping with a suggested tag, e.g. href for <a>. */
export function promptedAttributes(tagName: string): string[] {
  return HTML_TAGS.find((tag) => tag.label === tagName)?.attributes ?? [];
}
