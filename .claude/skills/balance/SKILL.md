---
name: balance
description: Check and compare the fight balance of Lensa (win chances, hand odds, damage) with the balance script. Use before and after any change to dice, hands, bonuses, player levels, Shadows, rerolls or XP, and whenever the user asks about probabilities, the "chart", difficulty or tuning.
---

# Balance check for Lensa

The fight numbers are never guessed or recalculated by hand. `server/tools/balance.mjs` reads the real
rules from `server/web/game.js` and calculates everything exactly. Run it from `server/`.

## Every balance change follows these steps

1. **Before touching the rules,** save a snapshot outside the repo (your scratchpad):
   `node tools/balance.mjs --json > <scratchpad>/before.json`
2. Make the change (coding goes to a Sonnet subagent, as CLAUDE.md says).
3. **Compare:** `node tools/balance.mjs --compare <scratchpad>/before.json`.
   Rows marked `*` moved a win chance by more than 2 points.
4. If Shadows should follow the change, retune: `node tools/balance.mjs --tune` prints a `SHADOWS` table
   that meets `TARGETS` (in the script). Paste it into `game.js`, then compare again.
5. Run the tests: `node --test web/game.test.mjs tools/balance.test.mjs`. The balance test fails when a
   level's win chance against its own Shadow is more than 2 points from its target.
6. **Show the user the comparison** as a table (before → after per level: average damage, win chance
   against the same level, 1 above and 2 above, turns), and say in one or two lines what it means for
   a player. Do this before asking to publish.
7. Update the tables in `docs/game-design.md` from the script's output, never from memory.

## Reading the chart

- `node tools/balance.mjs` prints three parts: hands for 3, 4 and 5 dice (first-roll chance and damage
  range, and whether a better hand can do less than a worse one), levels 1–20, and how much the
  player's reroll habit matters (none / habit / best).
- Chances assume best play for damage and no potions. Real new players win clearly less often, so
  early levels have higher targets on purpose.
- Known weak spots to watch: the level just before a new die (4 and 9), where Shadows 1 and 2 above
  are tuned for a player who already has the die.
- If "habit" and "best" are nearly equal, the player's choices don't matter. This is an open design
  problem; report this column whenever the hand rules or rerolls change.

## Changing what "balanced" means

The targets (95% / 90% / 85% / 80% for levels 1–4, then 70%) are `TARGETS` in the script. Change them
only when the user decides to, then retune and update the design document.
