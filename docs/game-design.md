# Game design

The game's rules, why they are that way, and what may come later. The rules live in
`server/web/game.js`. If this file and the code disagree, the code is right.

**The question the prototype answers:** is this loop fun? Walk to a place, beat its Shadow with dice,
collect an ingredient, brew a potion, use it in a harder fight.

## Rules

### Places and Shadows

- You can fight at a place within 60 m of you, measured in a straight line.
- Shadow levels match player levels and go up to 22. A player of the same level can hardly lose at
  levels 1 to 3 (hand-set), then wins 90% of the time at level 4, 80% at level 5 and 70% from level 6.
- A place has no fixed level. Its Shadow is one level above its light level, but never below your level
  and never more than 2 above it.
- **It takes 3 Shadows to raise a place's light level.** Each real win there counts 1 and gives its XP,
  ingredient and recipe piece as usual. The third lights the place to the level of that Shadow, and the
  count starts again. The count belongs to the place, so it is kept if your level changes which Shadow
  waits there. A loss, leaving or a practice fight doesn't change it. The place card shows which Shadow
  is next, and after a win "Next Shadow" starts the next one at once.
- A win gives 10 XP for each level of the Shadow. A lost fight gives a fifth of that, rounded up.
- Each Shadow's look and name are generated from the place's coordinates (to 5 decimals). A Shadow above
  your level looks bigger and meaner. The code is `server/web/monster.js`.

Chance to win with the best rerolls and no potions, from `server/tools/balance.mjs`. New players win
clearly less often from level 5, which is one reason the first levels are easy.

| Your level | Avg damage a turn | Shadow of your level | 1 above | 2 above | Turns |
| --- | --- | --- | --- | --- | --- |
| 1 | 30 | 100% | 100% | 98% | 1.5 |
| 2 | 31 | 100% | 100% | 68% | 1.7 |
| 3 | 35 | 100% | 81% | 10% | 2.3 |
| 4 | 36 | 90% | 22% | 4% | 2.8 |
| 5 | 56 | 80% | 52% | 38% | 3.4 |
| 6 | 58 | 70% | 56% | 34% | 4.1 |
| 7 | 64 | 70% | 49% | 30% | 4.1 |
| 8 | 66 | 70% | 50% | 9% | 4.1 |
| 9 | 68 | 70% | 21% | 7% | 4.2 |
| 10 | 91 | 70% | 45% | 22% | 4.3 |
| 11 | 94 | 70% | 47% | 23% | 4.0 |
| 12 | 97 | 70% | 46% | 21% | 4.1 |
| 13 | 100 | 70% | 46% | 31% | 4.1 |
| 14 | 103 | 70% | 57% | 31% | 4.1 |
| 15 | 110 | 70% | 46% | 19% | 4.1 |
| 16 | 113 | 70% | 40% | 22% | 4.1 |
| 17 | 116 | 70% | 45% | 24% | 4.3 |
| 18 | 119 | 70% | 47% | 19% | 4.2 |
| 19 | 122 | 70% | 37% | 23% | 4.2 |
| 20 | 125 | 70% | 43% | 25% | 4.3 |

The place card calls a Shadow of your level a "Fair fight", 1 above "Hard" and 2 above "Very hard".

Just before a new die it is much harder, because the stronger Shadows are tuned for a player who already
has the extra die: see levels 3, 4, 8 and 9 in the table.

| Shadow level | Health | Hits for |
| --- | --- | --- |
| 1 | 25 | 1–6 |
| 2 | 35 | 1–6 |
| 3 | 60 | 3–8 |
| 4 | 83 | 6–11 |
| 5 | 169 | 5–10 |
| 6 | 227 | 2–12 |
| 7 | 253 | 2–12 |
| 8 | 262 | 3–13 |
| 9 | 271 | 4–14 |
| 10 | 371 | 4–14 |
| 11 | 362 | 6–16 |
| 12 | 382 | 7–17 |
| 13 | 395 | 6–21 |
| 14 | 403 | 8–23 |
| 15 | 429 | 8–23 |
| 16 | 442 | 10–25 |
| 17 | 474 | 9–29 |
| 18 | 473 | 12–32 |
| 19 | 480 | 15–35 |
| 20 | 512 | 15–40 |
| 21 | 511 | 19–44 |
| 22 | 524 | 23–48 |

### Fight

- You start every fight with full health: 20 at player level 1.
- Each turn, your dice are rolled: 3 at first, more at higher levels. Tap a die to reroll it. All dice
  share one reroll counter, new every turn, and one die can take several rerolls. Attack at any time.
- If the Shadow survives your attack, it rolls its dice and hits back. Potions can block, halve or
  return that hit. At 0 health you lose, and you can try again at once.
- A loss gives 20% of the XP a win over that Shadow would, rounded up, and can raise your level. It gives no
  ingredient or recipe piece, and doesn't count towards the place's light. Leaving a fight gives nothing.

Damage is the sum of all your dice, plus the bonus of your hand, plus your level's damage bonus. A
better hand never does less than a worse one.

| Hand | Bonus | Example |
| --- | --- | --- |
| No hand | 0 | 6 + 5 + 3 = 14 |
| Pair | 10 | 6 + 2 + 2 + 10 = 20 |
| Two pairs | 25 | 5 + 5 + 3 + 3 + 1 + 25 = 42 |
| Three of a kind | 45 | 4 + 4 + 4 + 2 + 1 + 45 = 60 |
| Straight | 25 with 3 dice, 60 with 4 or 5 | 4 + 5 + 6 + 25 = 40 |
| Full house | 75 | 3 + 3 + 3 + 5 + 5 + 75 = 94 |
| Four of a kind | 100 | 6 + 6 + 6 + 6 + 2 + 100 = 126 |
| Five of a kind | 125 | 6 x 5 + 125 = 155 |

- A straight must use all your dice: 3 in a row with 3 dice, 5 in a row with 5.
- With 3 or 4 dice, the hands that need more dice don't exist yet.

### Lit places

Beating 3 Shadows at a place lights it. A lit place has a **light level**: the level of the Shadow that
completed its last set of 3. A brighter glow on the map means a higher level.

The first place you light becomes your Base, and a line of light runs from the Base to every other lit place,
brighter with its light level. It is only a picture and changes no rules. You can move the Base to any lit
place from its card.

A lit place gives you three things:

- **A daily ingredient.** Once a day, when you come within 60 m, with no fight: 1, plus 1 more for every
  5 light levels.
- **Practice fights** from anywhere, from a pool shared by all lit places, see below.
- **Stronger Shadows** to beat on the spot; every 3 raise the light level.

### Practice fight

For playing at home. Real progress still needs a walk.

- At any place you have lit, from anywhere.
- All lit places share one pool: 3 practice fights an hour, plus 1 for every 5 lit places, counted over
  the last 60 minutes. This gives a short session every hour at home, and every lit place counts towards
  a bigger pool.
- Against a Shadow of the place's light level, never a stronger one.
- A win gives a quarter of the XP of a real win, rounded up, and the place's ingredient on about 1 win in 5.
  No recipe pieces, and the light level doesn't rise. A lost practice fight gives nothing.
- Potions can be used and are spent as usual.
- A practice fight counts from when it starts, so a loss or leaving uses one too.

| | Real fight at the place | Practice fight from home |
| --- | --- | --- |
| XP for a win, for example | 40 | 10 |
| XP for a loss | 8 | none |
| Ingredient | always 1 | 1 on about 1 win in 5 |
| Recipe piece | sometimes | never |

### Rewards

- Every win at a place gives XP and 1 ingredient. Practice wins give less, see above.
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
| Wind | Herb + Water | 2 pieces | 2 extra rerolls this turn |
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

20 levels, 21760 XP in all. The costs follow fights = 1 + 3 ln(level) + 0.5 level, counting fights
against a Shadow of your level, won at the target chance, with the XP of the lost ones: 2 at level 1,
8 at level 5, 19 at level 19, about 230 to level 20.

| Level | XP to the next | Level | XP to the next |
| --- | --- | --- | --- |
| 1 | 15 | 11 | 1150 |
| 2 | 80 | 12 | 1320 |
| 3 | 175 | 13 | 1510 |
| 4 | 265 | 14 | 1700 |
| 5 | 350 | 15 | 1900 |
| 6 | 430 | 16 | 2110 |
| 7 | 550 | 17 | 2335 |
| 8 | 685 | 18 | 2565 |
| 9 | 830 | 19 | 2805 |
| 10 | 985 |  |  |

Dice and rerolls come only from levels, so nobody is stuck through bad luck.

| Level | Reward | Dice | Rerolls | Health | Damage bonus |
| --- | --- | --- | --- | --- | --- |
| 1 | 3 dice, 2 rerolls | 3 | 2 | 20 | +0 |
| 2 | +3 health, +1 damage | 3 | 2 | 23 | +1 |
| 3 | 3 rerolls | 3 | 3 | 23 | +1 |
| 4 | +3 health, +1 damage | 3 | 3 | 26 | +2 |
| 5 | **4th die** | 4 | 3 | 26 | +2 |
| 6 | +3 health, +2 damage | 4 | 3 | 29 | +4 |
| 7 | 4 rerolls | 4 | 4 | 29 | +4 |
| 8 | +4 health, +2 damage | 4 | 4 | 33 | +6 |
| 9 | +4 health, +2 damage | 4 | 4 | 37 | +8 |
| 10 | **5th die** | 5 | 4 | 37 | +8 |
| 11 | +5 health, +3 damage | 5 | 4 | 42 | +11 |
| 12 | +5 health, +3 damage | 5 | 4 | 47 | +14 |
| 13 | +6 health, +3 damage | 5 | 4 | 53 | +17 |
| 14 | +7 health, +3 damage | 5 | 4 | 60 | +20 |
| 15 | 5 rerolls | 5 | 5 | 60 | +20 |
| 16 | +8 health, +3 damage | 5 | 5 | 68 | +23 |
| 17 | +9 health, +3 damage | 5 | 5 | 77 | +26 |
| 18 | +10 health, +3 damage | 5 | 5 | 87 | +29 |
| 19 | +11 health, +3 damage | 5 | 5 | 98 | +32 |
| 20 | +13 health, +3 damage | 5 | 5 | 111 | +35 |

## Decisions

| Decision | Why |
| --- | --- |
| Poker hands: all the dice plus a bonus for the hand | With sum and multiplier rules, a pair of 2s did less than a single 6, although a pair is rarer. Counting only the dice in the hand was tried first, but it wasted the other dice and read badly ("5 + (2 + 2)") |
| The first three levels can hardly be lost, fights start at 1-2 turns | The first fights were too long and too slow for a new player |
| One reroll counter shared by all dice | Every reroll is a choice between dice |
| 3 dice at the start, a 4th at level 5, a 5th at level 10 | A new die is the big reward: average damage per turn goes from about 21 to 38 to 60. Rerolls are the small rewards between |
| 20 player levels with small steps | Numbers stay readable: at level 20, health is 111 and the damage bonus +35 |
| Win chances 70% / 45% / 22% for a Shadow at your level, 1 above, 2 above | 70% / 25% / 1% was tried first, but it needs 30% steps, so 20 levels would mean health in the thousands |
| A place offers Shadows near your level instead of having a fixed level | No weak fights to farm, and your own neighbourhood never runs out |
| A lit place gives a daily ingredient and adds to the hourly practice fights | Before, a lit place was only a trophy. Now a daily route is worth walking, and there is something to do at home |
| Practice gives a quarter of the XP and can't raise a light level | Walking must stay clearly better than playing from the couch |
| All potions come along to every fight | One screen less before each fight; choosing which to use happens in the fight |
| Tapping a die rerolls it at once | Quicker than choosing dice and pressing a button |
| The monster is drawn from the place's coordinates | Everyone sees the same one, with nothing to store |
| The Shadow rolls dice | So its hits aren't always the same |
| Only one of Stone, Haze, Mirror or Twin active at a time | Otherwise the second would be wasted |
| Recipe pieces drop for the first 3 unfinished recipes in book order | Recipes arrive a few at a time, simple ones first, instead of 11 half-finished ones |
| New games start with 2 Herb | A Tonic can be brewed before the first fight, so brewing is found early |
| Wind and Stone need 2 pieces, down from 3 | With many more recipes to find, each comes sooner |
| Real location by default, Test walk optional | Players should see where they really are. Test walk is for playing at a desk |
| Progress is saved only in the browser | No server changes were wanted for the prototype. It doesn't follow you to another device and can be edited to cheat |
| Sessions stay in Postgres, not Redis | One less service to run, and no speed problem to solve. Look again when there are live features or several servers |
| Up to 7 places per map tile, raised from 5 | More to do on a walk; about 40% more places in central Munich and London |
| Level costs follow fights = 1 + 3 ln(level) + 0.5 level: 2 fights for level 1, 8 at level 5, 19 at level 19, about 230 to level 20 | Fast first levels, slowing down by level 4-5; replaces 40 x level and the 10% growth |
| 3 Shadows per light level | More short fights at one place |
| A loss gives 20% of a win's XP | A try at a hard Shadow is no longer wasted; losing on purpose earns 3 to 4 times less per turn than normal play |

## Balance

`server/tools/balance.mjs` reads the rules from `game.js` and calculates the chances exactly: the hands,
every level's win chances, and how much the player's rerolls matter. Run it from `server/`, before and
after any change to the numbers:

```sh
node tools/balance.mjs --json > before.json    # a snapshot
node tools/balance.mjs --compare before.json   # what changed since
node tools/balance.mjs --tune                  # Shadow numbers that meet the targets
```

`tools/balance.test.mjs` fails when a level's chance against its own Shadow is more than 2 points from
its target.

- The Shadows of levels 1 to 3 are set by hand, and `--tune` leaves them as they are. From level 4 each
  Shadow's health is the highest at which a player of its level still meets the target, with hits that
  take about a third of that player's health at level 4, 1/3.5 at level 5 and a quarter from level 6.
  Fights last under 2 turns at levels 1 and 2, and about 4 from level 6.
- **Problem: choices are almost automatic.** "Keep the matching dice, reroll another" wins about as
  often as perfect play (level 1: 100% against 100%, level 5: 76% against 80%, level 10: 70% against 70%, level 20: 68% against 70%).
  The game mostly rewards luck, not thinking.

## Long-term goal: light your city

**Not built yet.** Levels end at 20, which takes about 230 fights: about
2.5 months at a few fights a day. The map doesn't end, so the long-term goal is to light it.

### Territory map

When you zoom out, the map is divided into squares of about 400 m, and each glows by how much of it
you have lit: dark for nothing, dim to bright for some places, gold when every place is lit.

- Squares come first, because they work everywhere at once.
- Named districts ("Altstadt: 37 of 210 lit") come later. They need district borders from OpenStreetMap.
- The page needs to ask the server how many places each square has, a small server change.

### Achievements

| Achievement | For |
| --- | --- |
| First light | lighting your first place |
| Lamplighter | 10, 50, 100, 500 places lit |
| Golden square | every place in one square lit |
| Beacon | one place at light level 10, then 22 |
| Fountain keeper, and the like | 10 places of one type lit: fountains, churches, parks, cafés |
| Giant slayer | beating a "Very hard" Shadow |
| Bare hands | winning without potions |
| Alchemist | all 13 recipes found |

### "My light" screen

Places lit, golden squares, your brightest place, and your achievements.

## Still to decide

1. How to make choices matter. Options: rerolls for the whole fight instead of per turn; hand upgrades
   found on the map; Shadows with weaknesses.
2. The "try your luck" fight against a Shadow 3 or more levels above you, and its prize. Not built.
3. Whether a new Shadow should take time to appear after a win. Now it is there at once, so nothing
   limits real fights. One real fight per place per day would tie progress to walking: 1 to 2 months
   to level 20 with 5 to 10 places on a daily route.
4. Potions have fixed numbers (Tonic heals 6, Thunder does 20), which become weak at high levels.
5. The level and Shadow tables, XP and practice rewards are first guesses from simulation, not yet played.
   The Shadows just before a new die (see Places and Shadows) are much too hard.
6. A reward for level 20.

- **Weak damage potions (to come back to).** Measured with the all-dice rule: against a Shadow of your
  level, Ember adds 3–5 points of win chance and Thunder 8–11 from level 5, while Tonic adds 15–20 and
  Titan 21–26. Idea: Ember and Thunder take a share of the Shadow's full health instead of a fixed
  number, tuned so Ember adds about 10 points and Thunder about 20.
- **Ingredients for a loss (to come back to).** Idea: a lost real fight gives the place's ingredient
  half of the time. At a 70% win chance that is 0.85 ingredients a fight
  instead of 0.7.
- **Roll against roll (calculated, not chosen).** Both sides roll and only the loser of the turn takes
  damage. Taking the difference changed little; taking the full roll made rerolls worth 4–12 points
  of win chance but needs much bigger health bars and swings more.

## Maybe later

- Factions holding territory against each other, the original idea of Lensa and the strongest long-term
  goal. Accounts and the server exist, but the game doesn't use them yet. It needs, in this order:
  progress saved to the player's account in Postgres, fights run by the server so they can't be faked,
  then shared territory.
- Saving progress to accounts also lets us measure whether players come back, which comes before any
  thinking about money.
- A daily goal with a streak, for the habit.
- Left out of the prototype on purpose: factions, gardens, seeds, light paths, energy, gold, multiplayer,
  sound, final art, iOS.
