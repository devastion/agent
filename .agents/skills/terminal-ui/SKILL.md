---
name: terminal-ui
description: Build Agent terminal panels, Vim navigation, focus handling and cell-width tests.
---

Reuse `@devastion/lib/ui`. Use `choose` for selections, `queueUserDialog` to serialize competing dialogs and `overlay` for custom views. Follow `extensions/editor/reader.ts` for Vim movement. Keep input capture scoped to the active view and release it on cancellation.

Measure visible cells after styling. Check narrow widths, combining marks, emoji, ANSI text and each glyph set with `lib/tests/ui/harness.ts`. Add representative shared component states to `lib/src/ui/gallery.ts` and run `vp test run lib/tests/ui`.
