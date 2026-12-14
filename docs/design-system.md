# Shutta design system

Shutta is clean and light, like Oakley's site and On's design system. It comes in a light and a dark mode, uses only greys, and the pictures carry the colour. The tokens live in `src/theme.css`, and every colour in `src/board.css` comes from them. The mode is set in `src/theme.ts`.

## Principles

- **Greyscale only.** There is no accent colour, no orange and no blue. A selection is an ink outline or ring. Red (`--danger`) is used only for errors.
- **Light first, never "technical".** No black terminal look and no micrographics. Panels are white or near-black surfaces with a soft shadow, sitting on a grey ground.
- **Headings** use TV Sans (Inter SemiBold) in all caps with slight tracking.
- **Body text** is Inter regular.
- **Mono caps** (TV Mono, PP Supply Mono) are only for extra info: labels, counts, timecodes, dates and sources. Keep them small and muted. Never use mono for main info, and never put it in a box that looks like a button.
- **Primary actions** are round ink pills with all-caps TV Sans text: black on light, white on dark. Never a white outline, never mono.
- **Icon buttons stay quiet.** They are transparent and get a grey fill on hover.
- **Over pictures and film**, the player controls stay white on black in both modes (`--media-*`, `--on-media*`).

## Theme

`<html data-theme="light|dark">`. The user picks System, Light or Dark (`ThemeToggle`). The choice is stored in `localStorage["shutta-theme"]`. On System, Shutta follows `prefers-color-scheme` live. An inline script in `index.html` and `applyTheme()` in `main.tsx` set the mode before the first paint.

## Colour tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--ground` | #efefef | #0c0c0c | board canvas |
| `--surface` | #ffffff | #161616 | panels, bars, menus, cards on the board |
| `--surface-2` | #f4f4f4 | #1f1f1f | inputs, quiet fills, cards on a surface |
| `--surface-3` | #ebebeb | #2a2a2a | hover, pressed |
| `--line` | rgba(0,0,0,.09) | rgba(255,255,255,.09) | hairlines |
| `--line-strong` | rgba(0,0,0,.18) | rgba(255,255,255,.2) | section frames, focus, secondary pills |
| `--ink` | #0a0a0a | #f2f2f2 | headings, main text, pills, selection |
| `--ink-body` | #3a3a3a | #c4c4c4 | running text |
| `--ink-muted` | #6b6b6b | #8e8e8e | secondary text, labels |
| `--ink-faint` | #9a9a9a | #5e5e5e | hints, mono meta |
| `--on-ink` | #ffffff | #0a0a0a | text on an ink pill |
| `--select` | = ink | = ink | selection ring |
| `--scrim` | rgba(0,0,0,.32) | rgba(0,0,0,.6) | behind dialogs |
| `--shadow-1` / `--shadow-2` | soft | deeper | panels / menus and popovers |
| `--danger` | #c23a4e | #ff6b7f | errors only (`--danger-soft`, `--danger-line` for fills and borders) |
| `--well` | #e6e6e6 | #141414 | behind a picture while it loads |
| `--wave` / `--wave-played` | #b9b9b9 / #5a5a5a | #4a4a48 / #9a9a98 | sound waveforms |
| `--tint` / `--tint-2` | ink at 2.5% / 5% | white at 2.5% / 5% | lanes, quiet stretches, section fill |
| `--panel-glass` | white 92% | #161616 94% | chips over pictures (badges, versions) |
| `--stem-voice` | #6d7f95 | #8fa3bb | blue-grey |
| `--stem-drums` | #b5687a | #d08a9a | dusty rose |
| `--stem-bass` | #74907a | #93b098 | sage |
| `--stem-other` | #8a849c | #a7a1ba | lavender grey |
| `--stem-pic` | #8c8c8c | #a0a0a0 | picture events |
| `--peer-1` to `--peer-8` | soft tones | lighter tones | people working together (cursor, avatar) |

The old names still work as aliases: `--bg`, `--card`, `--card-line`, `--panel`, `--text`, `--mute`, `--faint`, `--accent` (now ink), `--hover` and `--active`. New code uses the tokens above.

## Other tokens

- Radius: `--r-s` 6px, `--r-m` 10px, `--r-l` 14px, `--r-pill` 999px.
- Fonts: `--font-sans` (Inter), `--font-head` ("TV Sans" = Inter SemiBold, from `src/fonts/`), `--font-mono` ("TV Mono" = PP Supply Mono, from `src/fonts/`).
- Tracking: `--track-head` .04em, `--track-mono` .06em.
- Motion: `--ease` cubic-bezier(.16, 1, .28, 1). Keep motion calm, with no bounce.

## Type scale

| Role | Font | Size | Case |
|---|---|---|---|
| Dialog title, welcome | TV Sans | 13 to 20px | caps |
| Panel heading, item title, section name | TV Sans | 11 to 13px | caps |
| Body, notes, prompts, chat | Inter 400 | 12.5 to 14px | sentence |
| UI text (buttons, menus, rows) | Inter 400/500 | 12 to 13px | sentence |
| Label, count, timecode, date, source | TV Mono | 10 to 11px | caps, muted |
| Pill | TV Sans | 11.5px | caps |

## Components

- **Pill** (`button.primary`): `--ink` background, `--on-ink` text, `--r-pill`, TV Sans caps 11.5px, padding 7px 16px. Hover mixes 18% of the surface into the ink. Use one per view. Secondary actions in a dialog are pills with a `--line-strong` hairline and no fill.
- **Icon button** (`button.icon`): 32px square, transparent, `--hover` fill on hover and `--active` when on. Icons are 16 to 20px line icons in `currentColor`.
- **Panel** (`.sidebar`, `.inspector`, `.strip`, `.bar`): `--surface`, a 1px `--line` border, 12px radius and `--shadow-1`, floating on `--ground`.
- **Card** (notes, links, sound and audio cards on the board): `--surface`, a `--line` border, a 10px radius (screen-sized) and `--shadow-1`. Pictures sit on `--well`. When selected, a card gets a 1.5px `--select` ring.
- **Input** (`input`, `select`, `textarea`): `--surface-2`, a `--line` border and a 7px radius. On focus the border turns `--line-strong`, with no glow.
- **Menu** (`.menu`, popovers): `--surface`, a `--line` border, a 10px radius and `--shadow-2`. Rows are 12px Inter, keyboard hints are TV Mono, and the hover is `--hover`.
- **Toast** (`.toast`): a bar on `--surface` with `--shadow-2`. Errors use `--danger` text and info uses `--ink`.
- **Tooltip** (`.tip`): an ink chip with `--on-ink` text.
