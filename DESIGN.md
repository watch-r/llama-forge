# Design: steel and straw

Neutrals are workshop steel. The one accent is temper straw, the gold steel turns when heated in a forge. Tokens live in `src/App.css`, shared controls in `src/components/ui.tsx`.

## Color

| Token | Use |
|---|---|
| `ground`, `panel`, `raised`, `well` | page, sidebars and menus, controls, inputs |
| `tint` | your messages and inline code |
| `line`, `ink`, `dim` | borders, text, secondary text |
| `straw`, `on-straw` | the main action, switches that are on |
| `straw-soft`, `straw-ink` | current screen, counts, focus ring |
| `ok`, `hot`, `bad`, `cool` | running, warning, error, code syntax |

Light and dark share token names; `data-theme` on `<html>` picks the set. Text must reach 4.5:1.

## Type

Atkinson Hyperlegible Next for everything, Mono for code, flags and paths. It keeps l/1/I and O/0 apart, which matters in names like `Q4_K_M`. Nothing smaller than 12px.

## Layout

Labelled rail on the left, list, content, and one server bar at the bottom of every screen. Lists and forms use `Split`. Sections are divided by lines, not put in cards.

## The signature

The context meter fills through the steel-tempering colors, straw to blue, as the conversation approaches the context size. That gradient appears nowhere else.

## Rules

- One gold button per task area.
- Deleting takes two clicks (`DeleteButton`).
- Status is always text plus a dot, never color alone.
- Motion is 150 to 250ms, only in response to an action, and off under reduced motion.
- Lucide icons with a visible label or an accessible name.
