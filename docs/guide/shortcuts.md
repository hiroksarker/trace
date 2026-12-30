# Keyboard shortcuts

[Guide index](README.md) · Before: [Working offline](offline.md) · Next: [Voice typing](voice-typing.md)

Everything you can do from the keyboard, on one page. On a Mac, use <kbd>⌘</kbd> where this page says <kbd>Ctrl</kbd>.

## Anywhere

| Key | Does |
| --- | --- |
| <kbd>Ctrl</kbd> <kbd>K</kbd> | Opens the command menu: go to any page, project or ticket, or start an action |
| <kbd>/</kbd> | Moves to the search box |
| <kbd>C</kbd> | Creates a ticket in the open project |
| <kbd>Esc</kbd> | Closes the menu, dialog or ticket that is open |
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>Enter</kbd> | Moves through a list of choices, and picks one |

![The command menu, finding tickets by a word](../images/guide/command-menu.webp)

Single letters work when you are not typing in a field.

## On a ticket

| Key | Does |
| --- | --- |
| <kbd>M</kbd> | Starts a comment |
| <kbd>Ctrl</kbd> <kbd>S</kbd> | Saves the comment or description you are writing |
| <kbd>Enter</kbd> | Saves the title |
| <kbd>Ctrl</kbd> <kbd>Enter</kbd> | Creates the ticket, from the title in the Create window |
| <kbd>Enter</kbd> or <kbd>,</kbd> | Adds a label you typed in the Create window |

## Writing (wiki pages, descriptions, comments)

| Key | Does |
| --- | --- |
| <kbd>/</kbd> | Opens the list of blocks: headings, checklist, table, panels, columns, live search, release readiness and more |
| <kbd>@</kbd> | Mentions a person or a ticket |
| <kbd>[[</kbd> | Links to a wiki page |
| <kbd>Ctrl</kbd> <kbd>B</kbd>, <kbd>I</kbd> | Bold, italic |
| <kbd>Ctrl</kbd> <kbd>E</kbd> | Code |
| <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>H</kbd> | Highlight |
| <kbd>Ctrl</kbd> <kbd>Z</kbd>, <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Z</kbd> | Undo, redo |
| <kbd>Ctrl</kbd> <kbd>S</kbd> | Saves the page |
| <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>D</kbd> | Starts and stops [voice typing](voice-typing.md), in any text box, when it is turned on |

Markdown works as you type:

| Type | Get |
| --- | --- |
| `# `, `## `, `### ` | A heading |
| `- ` or `1. ` | A list |
| `[ ] ` | A checklist |
| `> ` | A quote |
| ` ``` ` | A code block |
| `---` | A line across the page |
| `**bold**`, `*italic*`, `` `code` `` | Bold, italic, code |

![The wiki editor](../images/guide/docs-editor.webp)

## In the folders of test cases

| Key | Does |
| --- | --- |
| <kbd>↑</kbd> <kbd>↓</kbd> | Moves between folders |
| <kbd>→</kbd> <kbd>←</kbd> | Opens and closes a folder |

## Why it's there

People who file twenty tickets a day shouldn't need the mouse. <kbd>Ctrl</kbd> <kbd>K</kbd> reaches every page, so it is the one to learn first.

## Technical notes

| | |
| --- | --- |
| Anywhere | `Shell.tsx`, `CommandMenu.tsx` in `apps/web/src` |
| Writing | `apps/web/src/editor` (Tiptap) |
