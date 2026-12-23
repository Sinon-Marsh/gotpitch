# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
People with partial absolute pitch: they already recognize some notes by ear without a reference (the owner knows Re, Mi, Fa, Sol, La and Si♭) and want to complete all twelve, one note at a time. They practice on their phone in short sessions, often with headphones, and are musicians who read Do Re Mi.

## Product Purpose
GotPitch trains absolute pitch: it plays a note, the user names it on a piano without any reference, and the app tracks each note until it is learned. Success is a new note becoming an anchor (18 correct out of the last 20) and the user eventually recognizing all twelve.

## Positioning
It refuses interval cheating: a burst of random tones erases the previous note before each question, so the user can only answer by absolute memory. Each note can be tied to a fragment of a song the user loves, cut and marked by them, which plays after every correct answer to anchor the memory.

## Operating Context
Phone first (Android app wrapping the web app, plus the web version on GitHub Pages). Sessions of a few minutes with a daily goal. Spanish interface. The user loads their own audio files for references; audio never leaves the device.

## Capabilities and Constraints
Screens: Aprender (identify notes), Cantar (sing a note without hearing it, measured by microphone), Progreso (per-note accuracy, days, confusions), Ajustes (note status, sound, practice options, references, data). Note states: ancla, aprendiendo, pendiente. Streaks of days and of consecutive correct answers. Vanilla HTML, CSS and JavaScript with no build step; Web Audio synthesis; Capacitor for Android.

## Brand Commitments
Name GotPitch. Palette #416894 (blue), #9E44CF (purple), #6FF7D8 (mint) with black and white, in dark and light modes. Logo "Aguja": a tuner arc with a centered needle and a mint tip. No vertical scrolling on main screens; minimal and modern.

## Evidence on Hand
No users, testimonials or metrics yet. Do not invent them.

## Product Principles
- Honesty over comfort: never let the user pass by relative pitch.
- One note at a time.
- The user's own music is the memory anchor.
- Short daily practice beats long sessions.

## Accessibility & Inclusion
Touch targets of at least 44 px; reduced motion respected; works in light and dark mode.
