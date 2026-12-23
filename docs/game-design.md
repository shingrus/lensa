# Game design

What the prototype's rules are, why they are that way, and what may come later. The rules live in
`server/web/game.js`. If this file and the code disagree, the code is right.

**The question the prototype answers:** is this loop fun? Walk to a place, beat its Shadow with dice,
collect an ingredient, brew a potion, use it in a harder fight.

## Rules

### Places and Shadows

- You can fight at a place within 60 m of you, measured in a straight line.
- Each place has a Shadow whose level is worked out from the place's database `id`, so it never changes
  while the `id` stays the same.
- Each Shadow's look and name are generated from the place's coordinates (to 5 decimals). A higher level
  looks bigger and meaner. The code is `server/web/monster.js`.
- A place you have won stays lit and can't be fought again.

| Shadow level | Share of places | Health | Hit | Hits for | XP |
| --- | --- | --- | --- | --- | --- |
| 1 | 50% | 30 | 1 die + 1 | 2–7 | 10 |
| 2 | 35% | 55 | 2 dice | 2–12 | 20 |
| 3 | 15% | 80 | 2 dice + 1 | 3–13 | 40 |

### Fight

- You start every fight with full health: 20 at player level 1.
- Each turn, 3 dice are rolled. Tap a die to reroll it, up to twice per die per turn. Attack at any time.
- If the Shadow survives your attack, it rolls its dice and hits back for their sum plus its bonus. Potions can
  block, halve or return that hit. At 0 health you lose, and you can try again at once.

| Roll | Damage |
| --- | --- |
| No combination | highest die |
| Pair | sum of the pair |
| Straight (three in a row) | sum x 2 |
| Three of a kind | sum x 3 |

### Rewards

- Every win gives XP and 1 ingredient.
- Every win has a 50% chance to also give 1 piece of a recipe, picked at random from the first 3 unfinished ones
  in book order.
- A new game, or one after Reset progress, starts with 2 Herb.

| Place | Ingredient |
| --- | --- |
| kind `amenity=fountain`, whatever its category | Water |
| `nature` | Herb |
| `food` | Water |
| `landmark` | Stone dust |
| `culture` | Old ink |
| anything else | random, picked when you win |

### Potions

All the potions you own come into every fight, and any number can be used in one.

In recipe book order:

| Potion | Ingredients | Recipe | Effect |
| --- | --- | --- | --- |
| Tonic | 2 Herb | known from the start | restore 6 health, never above max |
| Fire | Herb + Old ink | known from the start | set one die to any number |
| Haze | 2 Stone dust | 1 piece | the Shadow's next hit is halved, rounded down |
| Ember | 2 Old ink | 1 piece | 8 damage to the Shadow at once |
| Wind | Herb + Water | 2 pieces | 1 extra reroll for each die this turn |
| Stone | Stone dust + Water | 2 pieces | block the Shadow's next hit |
| Tide | 2 Water | 2 pieces | roll all your dice again without using rerolls |
| Mirror | Water + Old ink | 2 pieces | the Shadow's next hit also damages it by the amount you take |
| Twin | Old ink + Stone dust | 3 pieces | your next attack does double damage |
| Elixir | 2 Herb + Water | 3 pieces | restore all health |
| Thunder | 2 Old ink + Stone dust | 3 pieces | 20 damage to the Shadow at once |
| Titan | 2 Stone dust + Herb | 3 pieces | +10 max health and +10 health for this fight |
| Fate | Herb + Water + Stone dust + Old ink | 4 pieces | all your dice become 6 |

- Tonic and Elixir can't be used at full health.
- Haze, Stone and Mirror last until the Shadow next hits, and Twin until your next attack. A second of the same
  can't be used meanwhile.
- On a hit, Stone goes first and blocks everything, so Haze and Mirror wait for the next hit. Otherwise Haze halves
  it, you take it, then Mirror returns what you took.
- You win if Ember, Thunder or Mirror bring the Shadow to 0, with the usual rewards. If the same hit brings you to 0,
  you lose.

A potion is gone when you use it, even if you lose, leave or refresh. Unused ones are kept.

### Player levels

- Going from level n to n+1 costs n x 30 XP. The highest level is 10.
- Each level adds 2 max health.

## Decisions

| Decision | Why |
| --- | --- |
| 3 dice instead of the first version's 5 | Requested after the first version. Two dice could only make a pair or nothing |
| All potions come along to every fight | One screen less before each fight; choosing which to use happens in the fight |
| Tapping a die rerolls it at once | Quicker than choosing dice and pressing a button. Each die has its own 2 rerolls, so rerolling one never costs another |
| A pair of 1s does 2 damage, even next to a 6 | The simplest reading of the damage table |
| The monster is drawn from the place's coordinates | Everyone sees the same one, with nothing to store |
| The Shadow rolls dice | So its hits aren't always the same |
| Only one of Stone, Haze, Mirror or Twin active at a time | Otherwise the second would be wasted |
| Recipe pieces drop for the first 3 unfinished recipes in book order | Recipes arrive a few at a time, simple ones first, instead of 11 half-finished ones |
| Players have levels and an XP bar | Requested after the first version, to show progress between fights. Each level adds a little health, so it also helps with harder Shadows |
| New games start with 2 Herb | A Tonic can be brewed before the first fight, so brewing is found early |
| Wind and Stone need 2 pieces, down from 3 | With many more recipes to find, each comes sooner |
| Real location by default, Test walk optional | Players should see where they really are. Test walk is for playing at a desk |
| Progress is saved only in the browser | No server changes were wanted for the prototype. It doesn't follow you to another device and can be edited to cheat |
| Sessions stay in Postgres, not Redis | One less service to run, and no speed problem to solve. Look again when there are live features or several servers |
| Up to 7 places per map tile, raised from 5 | More to do on a walk; about 40% more places in central Munich and London |

## Balance

Simulated win rates with 3 dice, 20,000 fights each, making the best choice for damage every time. Real
players will win a bit less often.

| Shadow level | 20 health | 20 health and one Stone | 26 health (player level 4) |
| --- | --- | --- | --- |
| 1 | about 100% | 100% | 100% |
| 2 | 71% | 91% | 88% |
| 3 | 28% | 56% | 50% |

These numbers predate Tonic, Haze, Ember and the other newer potions, and don't cover them.

Level 1 is almost impossible to lose, which is fine for learning but may get boring.

## Maybe later

- More dice as the player levels up, for example a 4th at level 5 and a 5th at level 8. This needs new
  damage rules for 4 and 5 dice, and probably stronger Shadows.
- Progress saved to the player's account in Postgres, if the loop turns out to be fun.
- Fights checked by the server. Needed before anything multiplayer.
- Left out of the prototype on purpose: factions, gardens, seeds, light paths, energy, gold, multiplayer,
  sound, final art, iOS.
