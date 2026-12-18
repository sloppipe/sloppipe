---
title: "Technical design"
order: 75
---
<!-- What the game runs on and what that allows. Fill this before the first milestone is planned. -->

## Platform and kit
<!-- Kit, target and recipe (./gametime kits). Resolution, frame rate, input devices. -->

## Budgets
<!-- The limits that shape the design: ROM or build size, sprites per line or draw calls, memory,
palette, audio channels, load time. Give a number and what breaks beyond it. -->
| Budget | Limit | Now | What breaks |
|---|---|---|---|

## Data and saves
<!-- What is stored between sessions (progress, settings, scores), where, and what happens when
storage is missing or full. -->

## Structure
<!-- The few systems the code is built around (scenes or states, entities, level data format).
What is data-driven so content can be added without touching engine code. -->

## Determinism and tests
<!-- What the headless tests replay and assert. Anything timed counts game frames, not wall time. -->

## Unknowns
<!-- What has to be prototyped before it can be promised, and the fallback if it does not work. -->
