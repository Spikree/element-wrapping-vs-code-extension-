# Change Log

All notable changes to the "wrapper-html" extension are documented in this file, following [Keep a Changelog](https://keepachangelog.com/).

## [2.1.0]

### Added
- Emmet-style tag input: `div.card#main`, `.wrapper`, `button[type=submit disabled]`, any custom tag name.
- `Wrapper HTML: Remove Tag (Unwrap)` and `Wrapper HTML: Rename Tag` commands.
- Recently used tags shown first in the tag picker.
- JSX awareness: `className` in `.jsx`/`.tsx`, `<>` fragments, case-sensitive tag matching.
- Right-click submenu in HTML, JSX, Vue, Svelte, Astro, PHP and other template languages.
- `args` for keybindings: `{ "tag": "div.container" }` for wrap, `{ "name": "section" }` for rename.

### Changed
- On macOS the wrap shortcut is now `Ctrl+Cmd+W` (`⌃⌘W`); `Ctrl+1` is taken there by macOS ("Switch to Desktop 1"). Windows and Linux keep `Ctrl+1`.
- Tag matching rewritten as a document scanner: handles multi-line tags, comments, quoted `>` in attributes, `{expressions}`, void/self-closing elements and `<script>`/`<style>` content.
- Updated to TypeScript 6, ESLint 10 (flat config), typescript-eslint 8 and current VS Code tooling. Requires VS Code 1.100 or later.

### Fixed
- Selecting text wrapped the surrounding element instead of the selection.
- Wrapping a selection inside a tag (e.g. a double-clicked tag name) split the tag, producing `<<article>div</article> class="box">`. A selection inside a tag now wraps the whole element, and a selection that cuts through elements grows to include them completely.
- Indented elements were over-indented after wrapping; indentation now follows the editor's tab/space settings.
