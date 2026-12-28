# QA

A UI change is done when its flow has been run, the layout check is green, and every screenshot has
passed the visual critique below. Run the fast lanes yourself; ask for the Android run before merging phone UI.

## Fast lanes (any machine, including cloud containers)

| What                   | Command                                                                                                      | Time |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | ---- |
| Phone screens, browser | `pnpm --filter @bolusi/mobile test:visual`                                                                   | ~3 m |
| One phone spec         | `pnpm --filter @bolusi/mobile exec playwright test --config e2e-web/playwright.config.ts repair -g handover` | <1 m |
| PC app, Electron       | `pnpm --filter @bolusi/desktop e2e` (Linux: needs Xvfb installed)                                            | ~6 m |
| PC layout only         | `pnpm --filter @bolusi/desktop exec playwright test -c e2e/playwright.config.ts layout`                      | <1 m |

Every lane builds first (`tsc -b`, then the app or web bundle), however it is started, so a run
never checks stale code.

The phone lane runs every spec twice: project `phone` and project `large-font` (system font 1.3x).
Screenshots land in `apps/mobile/e2e-web/artifacts/<project>/` and `apps/desktop/e2e/artifacts/`.
Where the installed Chromium does not match the pinned Playwright (cloud containers), set
`PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium`.

## The layout check

Every phone `shoot()` and every PC layout screen runs `expectCleanLayout`
(`packages/test-support/src/layout-audit.ts`). It fails the test when a screen breaks a rule of
the design guide that a machine can see:

- text cut off or ellipsized (only `ValueText` on the phone and `OverflowText` on the PC may cut,
  and only a value someone typed)
- text drawn over other text, or the page scrolling sideways
- a box (a dialog, a form) scrolling sideways because its content does not fit; on the phone only
  `ChipRow`, `PhotoStrip` and the photo viewer scroll sideways on purpose (`SCROLLS_SIDEWAYS`); on the
  PC, a row meant to scroll (view tabs, a filter row) carries `data-scroll-x`
- an amount, a code (`K7Q-0012`), a phone number or a date split across lines
- a short word alone on the last line, or a sentence squeezed into three lines or more by the button
  beside it
- on a phone at the normal font size, a button's or an option's short label on two lines, or a name
  broken by the price, stock or button beside it when the whole row would hold it on one
- a font size off the type ladder, text under 4.5:1 contrast, a control under its minimum size
- two filled primary buttons in view
- buttons that belong together drawn on two lines because of the text beside them
- a text button whose hidden padding, not its words, stands on the column's edge (`edge="start"` or
  `edge="end"` lines the words up; `InlineAction` and `Section` do it themselves)
- a field and the button beside it a few pixels different in height, or a placeholder that does not
  fit its field
- a small muted line floating between what is above and below it, near neither: a section's belongs in
  its `note`, one about a row or a figure right under it
- what stands under a title starting a few pixels off the title's own left edge

A failure names the rule, the element's testID and its text. Fix the layout, not the check. A
state that breaks a rule on purpose passes `allow: ['rule']` to `shoot` and says why next to it.

The browser draws with Inter, a little wider than a phone's own font, here and in CI
(`.github/actions/phone-font`). `textWidth` in `packages/ui` counts with the same letters.

New screens get a screenshot in a spec, so they are checked at both font sizes for free. Data in the
demos should be realistic in volume and length (20+ rows, long names) so the check sees the real
cases.

## Android and iOS

Cloud containers cannot run an emulator. Android runs on the QA VPS's emulator, driven from
Joseph's Mac over Remote Control (VPS address and rules in project memory: one emulator at a time,
lock `~/.bolusi-qa.lock`, work in `~/bolusi-qa`, no sudo, no public ports). The VPS cannot reach
GitHub, so the Mac fetches and copies a git bundle. iOS runs on the Mac's Simulator.

Drive the app with `adb` (`input tap|text`, `uiautomator dump`, `screencap`) and change the font
with `adb shell settings put system font_scale 1.3`. The emulator camera returns a black frame with
a yellow date stamp by design; photo content needs a real phone.

## Visual critique (Joseph, 2026-11-28)

A check that the flow works is not a check that it looks right. Before a UI PR is shown or merged,
and at the end of every Android or iOS run, give the screenshots to a fresh subagent that has not
seen the change or the functional results. It reviews each image at full resolution against
[the design guide](design-guide.md) (§10 is its checklist) and the PR #19 bar, and lists findings
with file, rule broken, severity and a concrete fix, plus the screens that look right. Fix every
finding or say why it stays, then re-shoot. The 2026-11-28 critique of Android runs F to M is in
the project files under `qa/visual-critique/`.

Copy is also checked by machine: `pnpm i18n:check` refuses glossary words (online, kalau,
pengguna, PO, and the rest of the table in design guide §8) in the `id` catalogs, and a call that gives a text other values than
it has places for.

## Report

Commit, platforms and sizes, what was tried, screenshots of each changed state, the visual
critique's findings, all findings marked **blocks merge**, **fix soon** or **note**, and what was
not covered.
