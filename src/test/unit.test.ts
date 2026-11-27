import * as assert from "assert";
import { parseAbbreviation, renderOpenTag } from "../abbreviation";
import { renameElement, TextEdit, unwrapElement, wrapRange } from "../edits";
import { elementEnd, expandToWholeTags, findInnermost, scanElements, ScanOptions } from "../scanner";

const HTML: ScanOptions = { caseSensitive: false, voidElements: true };
const JSX: ScanOptions = { caseSensitive: true, voidElements: false };
const FORMAT = { indentUnit: "  ", eol: "\n" };

function apply(text: string, edits: TextEdit[]): string {
  return [...edits]
    .sort((a, b) => b.start - a.start)
    .reduce((result, edit) => result.slice(0, edit.start) + edit.newText + result.slice(edit.end), text);
}

/** Text of the innermost complete element around the first "|" marker. */
function elementAt(source: string, options = HTML): string | undefined {
  const offset = source.indexOf("|");
  const text = source.replace("|", "");
  const element = findInnermost(scanElements(text, options), offset, offset);
  return element && text.slice(element.openStart, elementEnd(element));
}

suite("scanner", () => {
  test("matches nested tags with the same name", () => {
    assert.strictEqual(elementAt("<div><div>a</div>b|c</div>"), "<div><div>a</div>bc</div>");
    assert.strictEqual(elementAt("<div><div>a|</div>b</div>"), "<div>a</div>");
  });

  test("handles tags spanning several lines", () => {
    const source = '<div\n  class="x"\n>\n  <p>|hi</p>\n</div>';
    assert.strictEqual(elementAt(source), "<p>hi</p>");
  });

  test("ignores > inside quoted attributes and tags inside comments", () => {
    assert.strictEqual(elementAt('<a title="1 > 0"><!-- <b> -->|x</a>'), '<a title="1 > 0"><!-- <b> -->x</a>');
  });

  test("treats void elements as having no content", () => {
    assert.strictEqual(elementAt("<p><br>t|ext</p>"), "<p><br>text</p>");
    assert.strictEqual(elementAt("<p><im|g src=x></p>"), "<img src=x>");
  });

  test("ignores markup inside <script>", () => {
    assert.strictEqual(elementAt('<div><script>if (a < b) { x = "</div>"; }</script> |</div>'), '<div><script>if (a < b) { x = "</div>"; }</script> </div>');
  });

  test("handles JSX expressions, fragments and generics", () => {
    const source = "const x = useState<string>(); return <><ul onClick={() => a > b}>{items.map(i => <li key={i}>|{i}</li>)}</ul></>;";
    assert.strictEqual(elementAt(source, JSX), "<li key={i}>{i}</li>");
    assert.strictEqual(elementAt(source.replace("|", "").replace("<ul", "<ul|"), JSX)?.slice(0, 3), "<ul");
  });

  test("a cursor right after a closing tag belongs to that element", () => {
    assert.strictEqual(elementAt("<ul><li>a</li>|</ul>"), "<li>a</li>");
  });

  test("returns nothing outside any element", () => {
    assert.strictEqual(elementAt("plain | text"), undefined);
  });
});

suite("expandToWholeTags", () => {
  /** Text covered after expanding the selection marked with "[" and "]". */
  const expand = (source: string) => {
    const start = source.indexOf("[");
    const end = source.indexOf("]") - 1;
    const text = source.replace("[", "").replace("]", "");
    const range = expandToWholeTags(scanElements(text, HTML), start, end);
    return text.slice(range.start, range.end);
  };

  test("a selection inside an opening tag becomes the whole element", () => {
    assert.strictEqual(expand('<main><[div] class="box"><br></div></main>'), '<div class="box"><br></div>');
    assert.strictEqual(expand('<main><div [class="box"]><br></div></main>'), '<div class="box"><br></div>');
  });

  test("a selection inside a closing tag becomes the whole element", () => {
    assert.strictEqual(expand("<p>a <b>x</[b]> c</p>"), "<b>x</b>");
  });

  test("leaves plain text and balanced selections alone", () => {
    assert.strictEqual(expand("<p>say [hello] world</p>"), "hello");
    assert.strictEqual(expand("<p>[a <b>x</b>] c</p>"), "a <b>x</b>");
  });

  test("grows to include elements cut in half", () => {
    assert.strictEqual(expand("<ul><li>o[ne</li><li>tw]o</li></ul>"), "<li>one</li><li>two</li>");
    assert.strictEqual(expand("<p>[a <b>x</b]> c</p>"), "a <b>x</b>");
  });
});

suite("abbreviation", () => {
  const render = (input: string, classAttribute: "class" | "className" = "class") => {
    const spec = parseAbbreviation(input);
    return spec && renderOpenTag(spec, { classAttribute });
  };

  test("renders tags, ids, classes and attributes", () => {
    assert.strictEqual(render("section"), "<section>");
    assert.strictEqual(render("div.card.wide#main"), '<div id="main" class="card wide">');
    assert.strictEqual(render(".md:flex"), '<div class="md:flex">');
    assert.strictEqual(render('a[href="/docs page" target=_blank]'), '<a href="/docs page" target="_blank">');
    assert.strictEqual(render("button[type=submit disabled]"), '<button type="submit" disabled>');
    assert.strictEqual(render("<my-element>"), "<my-element>");
  });

  test("uses className and keeps JSX expressions in JSX", () => {
    assert.strictEqual(render("div.card[onClick={() => go(1)}]", "className"), '<div className="card" onClick={() => go(1)}>');
    assert.strictEqual(render("<>", "className"), "<>");
  });

  test("rejects invalid input", () => {
    for (const input of ["", "1div", "div..x", "div[unclosed", "div#"]) {
      assert.strictEqual(parseAbbreviation(input), undefined, input);
    }
  });
});

suite("wrapRange", () => {
  const wrap = (source: string, open = "<div>", close = "</div>") => {
    const start = source.indexOf("[");
    const end = source.indexOf("]") - 1;
    const text = source.replace("[", "").replace("]", "");
    const edit = wrapRange(text, start, end, open, close, FORMAT);
    return edit && apply(text, [edit]);
  };

  test("wraps inline selections in place", () => {
    assert.strictEqual(wrap("<p>say [hello] world</p>", "<b>", "</b>"), "<p>say <b>hello</b> world</p>");
  });

  test("indents multi-line content relative to its position", () => {
    const source = "<body>\n    [<p>a</p>\n    <p>b</p>]\n</body>";
    assert.strictEqual(wrap(source), "<body>\n    <div>\n      <p>a</p>\n      <p>b</p>\n    </div>\n</body>");
  });

  test("keeps relative indentation and blank lines", () => {
    const source = "  [<ul>\n    <li>a</li>\n\n  </ul>]";
    assert.strictEqual(wrap(source), "  <div>\n    <ul>\n      <li>a</li>\n\n    </ul>\n  </div>");
  });

  test("leaves surrounding whitespace outside the wrapper", () => {
    assert.strictEqual(wrap("[  <p>a</p>\n]"), "  <div><p>a</p></div>\n");
  });

  test("uses the given indentation and line endings", () => {
    const text = "\t<p>a</p>\r\n\t<p>b</p>";
    const edit = wrapRange(text, 1, text.length, "<div>", "</div>", { indentUnit: "\t", eol: "\r\n" })!;
    assert.strictEqual(apply(text, [edit]), "\t<div>\r\n\t\t<p>a</p>\r\n\t\t<p>b</p>\r\n\t</div>");
  });

  test("returns nothing for a blank selection", () => {
    assert.strictEqual(wrapRange("a   b", 1, 4, "<b>", "</b>", FORMAT), undefined);
  });
});

suite("unwrapElement and renameElement", () => {
  const unwrap = (source: string) => {
    const offset = source.indexOf("|");
    const text = source.replace("|", "");
    const element = findInnermost(scanElements(text, HTML), offset, offset)!;
    return apply(text, unwrapElement(text, element, FORMAT));
  };

  test("removes block tags and outdents the content", () => {
    const source = '<body>\n  <div class="x">|\n    <p>a</p>\n\n      <p>b</p>\n  </div>\n</body>';
    assert.strictEqual(unwrap(source), "<body>\n  <p>a</p>\n\n    <p>b</p>\n</body>");
  });

  test("removes inline tags", () => {
    assert.strictEqual(unwrap("<p>say <b>hel|lo</b> world</p>"), "<p>say hello world</p>");
  });

  test("removes empty elements on their own lines", () => {
    assert.strictEqual(unwrap("a\n<div>|\n</div>\nb"), "a\nb");
  });

  test("renames both tags", () => {
    const text = '<div class="a"><span>x</span></div>';
    const element = scanElements(text, HTML)[0];
    assert.strictEqual(apply(text, renameElement(element, "section")), '<section class="a"><span>x</span></section>');
  });
});
