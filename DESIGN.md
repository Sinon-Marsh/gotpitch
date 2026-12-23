# Design

World: **Arena** — every note has its own sound figure, like sand on a vibrating plate (Chladni figures). Chosen 2026-12-23 over "Cartel" (Swiss concert poster) and the category standard.

## What the world lends (and only this)
- **Palette:** brand blue #416894, purple #9E44CF, mint #6FF7D8 with black and white, dark and light. Mint means only *correct / in tune* (correct key, formed figure, grains of correct answers, in-tune target). Selection, active tabs and the active nav item use ink on ground; toggles use blue; the learning note is purple.
- **Type:** Sora for words; IBM Plex Mono for data (counts, times, percentages, cents, streaks).
- **Density:** one task per screen, generous plates, no vertical scroll on main screens.
- **Signature move:** the sand plate. Loose sand vibrates while a note plays and settles into that note's figure when the user answers (mint when correct, ink when it shows the right answer). Progress shows each note's figure: complete = anchor, half = learning, loose sand = pending.

## Components
- Plate: `js/sand.js` (`Plate` animated, `drawStatic` for tiles). Colors from `--sandOn`, `--sandOff`, `--sandOk`, ground `--plate`, edge `--plateLine`.
- Learning strip: 20 grains, one per recent answer (filled = correct).
- Navigation: floating bar, icon + label always visible, active item ink pill.
- Sheets: bottom `.pop` with `.scrim` (note status, goal card).

## Motion
Ease-out `cubic-bezier(0.23,1,0.32,1)`, UI under 300 ms; sand forms in ~950 ms. Reduced motion: sand jumps to its place, no vibration.
