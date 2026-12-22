---
name: terminal-ui
description: Build Agent terminal panels, Vim navigation, focus handling and cell-width tests. Use when changing dialogs, panels, shortcuts or the Vim editor.
---

Put components that render with `pi-tui` in `lib/src/ui/`, even when one extension uses them. The extension registers them, keeps their state and calls them. Reuse `@devastion/lib/ui`. Use `choose` for selections, `queueUserDialog` to serialize competing dialogs and `overlay` for custom views. Follow `extensions/editor/reader.ts` for Vim movement. Keep input capture scoped to the active view and release it on cancellation.

Measure visible cells after styling. Check narrow widths, combining marks, emoji, ANSI text and each glyph set with `lib/tests/ui/harness.ts`. Add representative shared component states to `lib/tests/ui/gallery.ts` and run `vp test run lib/tests/ui`.

For editor shortcuts, check the prompt and reader bindings for conflicts and update `extensions/editor/shortcuts.ts`. Check labels, modes and availability against the handlers. Run `vp test run tests/vim tests/editor` to compare direct keys with `Space ?` actions. Verify that the shortcut popup leaves focus in the editor and that Escape, reload and branch changes cancel pending shortcuts without changing the draft.
