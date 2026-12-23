# Game design

The game's rules, why they are that way, and what may come later. The rules live in
`server/web/game.js`. If this file and the code disagree, the code is right.

**The question the prototype answers:** is this loop fun? Walk to a place, beat its Shadow with dice,
collect an ingredient, brew a potion, use it in a harder fight.

## Rules

### Places and Shadows

- You can fight at a place within 60 m of you, measured in a straight line.
- Shadow levels match player levels and go up to 22. Each is tuned so that a player of the same level
  wins about 70% of the time.
- A place has no fixed level. Its Shadow is one level above the highest you have beaten there, but never
  below your level and never more than 2 above it.
- A win gives 10 XP for each level of the Shadow.
- Each Shadow's look and name are generated from the place's coordinates (to 5 decimals). A Shadow above
  your level looks bigger and meaner. The code is `server/web/monster.js`.

Chance to win without potions:

| Shadow | Chance | On the place card |
| --- | --- | --- |
| Your level | 70% | Fair fight |
| 1 level above | usually 40–55% | Hard |
| 2 levels above | usually 15–35% | Very hard |

Just before a new die it is harder, because the stronger Shadows are tuned for a player who already has
the extra die: at levels 4 and 9, a Shadow 1 level above is a 16–26% fight, and at levels 3 and 8, a
Shadow 2 above is about 10%.

| Shadow level | Health | Hits for |
| --- | --- | --- |
| 1 | 69 | 3–8 |
| 2 | 84 | 3–8 |
| 3 | 97 | 3–8 |
| 4 | 98 | 4–9 |
| 5 | 148 | 4–9 |
| 6 | 162 | 2–12 |
| 7 | 185 | 2–12 |
| 8 | 194 | 3–13 |
| 9 | 203 | 4–14 |
| 10 | 275 | 4–14 |
| 11 | 270 | 6–16 |
| 12 | 289 | 7–17 |
| 13 | 302 | 6–21 |
| 14 | 332 | 7–22 |
| 15 | 356 | 7–22 |
| 16 | 369 | 9–24 |
| 17 | 375 | 9–29 |
| 18 | 377 | 12–32 |
| 19 | 407 | 14–34 |
| 20 | 413 | 15–40 |
| 21 | 415 | 19–44 |
| 22 | 427 | 23–48 |

### Fight

- You start every fight with full health: 20 at player level 1.
- Each turn, your dice are rolled: 3 at first, more at higher levels. Tap a die to reroll it. All dice
  share one reroll counter, new every turn, and one die can take several rerolls. Attack at any time.
- If the Shadow survives your attack, it rolls its dice and hits back. Potions can block, halve or
  return that hit. At 0 health you lose, and you can try again at once.

A better hand always beats a worse one. Each hand has a fixed bonus, plus the sum of the dice in it.

| Hand | Damage | Example |
| --- | --- | --- |
| Highest die | the die | 6 |
| Pair | 5 + dice | 5 + (2 + 2) = 9 |
| Two pairs | 12 + dice | 12 + (5 + 5 + 3 + 3) = 28 |
| Three of a kind | 32 + dice | 32 + (4 + 4 + 4) = 44 |
| Straight | 15, 41 or 36 + dice, with 3, 4 or 5 dice | 36 + (2 + 3 + 4 + 5 + 6) = 56 |
| Full house | 50 + dice | 50 + (3 + 3 + 3 + 5 + 5) = 69 |
| Four of a kind | 75 + dice | 75 + (6 + 6 + 6 + 6) = 99 |
| Five of a kind | 95 + dice | 95 + (6 x 5) = 125 |

- A straight must use all your dice: 3 in a row with 3 dice, 5 in a row with 5.
- With 3 or 4 dice, the hands that need more dice don't exist yet.
- Your level's damage bonus is added to every attack.

### Lit places

Beating a Shadow lights the place. A lit place has a **light level**: the highest Shadow you have
beaten there. A brighter glow on the map means a higher level.

A lit place gives you three things:

- **A daily ingredient.** Once a day, when you come within 60 m, with no fight: 1, plus 1 more for every
  5 light levels.
- **A practice fight**, once a day, from anywhere.
- **A stronger Shadow** to beat on the spot, which raises the light level.

### Practice fight

For playing at home. Real progress still needs a walk.

- At any place you have lit, from anywhere, once per place per day.
- Against the highest Shadow you have beaten there, never a stronger one.
- A win gives a quarter of the XP of a real win, rounded up, and the place's ingredient on half of the wins.
  No recipe pieces, and the light level doesn't rise.
- Potions can be used and are spent as usual.
- The day's practice fight is used up when it starts, so a loss or leaving uses it too.

| | Real fight at the place | Practice fight from home |
| --- | --- | --- |
| XP, for example | 40 | 10 |
| Ingredient | always 1 | 1 on about half of the wins |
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

20 levels. Going from level n to n+1 costs n x 40 XP, which is 4 wins against a Shadow of your level.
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
| Poker hands: a fixed bonus per hand plus the dice in it | With sum and multiplier rules, a pair of 2s did less than a single 6, although a pair is rarer. Now a rarer hand always does more |
| One reroll counter shared by all dice | Every reroll is a choice between dice |
| 3 dice at the start, a 4th at level 5, a 5th at level 10 | A new die is the big reward: average damage per turn goes from about 21 to 38 to 60. Rerolls are the small rewards between |
| 20 player levels with small steps | Numbers stay readable: at level 20, health is 111 and the damage bonus +35 |
| Win chances 70% / 45% / 22% for a Shadow at your level, 1 above, 2 above | 70% / 25% / 1% was tried first, but it needs 30% steps, so 20 levels would mean health in the thousands |
| A place offers Shadows near your level instead of having a fixed level | No weak fights to farm, and your own neighbourhood never runs out |
| A lit place gives a daily ingredient and a daily practice fight | Before, a lit place was only a trophy. Now a daily route is worth walking, and there is something to do at home |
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

## Balance

Fights were calculated exactly, for the best choice for damage every time and without potions. Real
players will win a bit less often.

- Each Shadow's health was set so that a player of its level wins 70%, with hits that take about a
  quarter of that player's health. Fights last about 4 turns.
- **Problem: choices are almost automatic.** "Keep the matching dice, reroll another" wins 67% where
  perfect play wins 68%. The game rewards luck, not thinking.

## Long-term goal: light your city

**Not built yet.** Levels end at 20, which takes about 110 fights: a weekend for a keen player, about
3 weeks at a few fights a day. The map doesn't end, so the long-term goal is to light it.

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
   limits real fights. One real fight per place per day would tie progress to walking: about a month
   to level 20 with 5 to 10 places on a daily route.
4. Potions have fixed numbers (Tonic heals 6, Thunder does 20), which become weak at high levels.
5. The level and Shadow tables, XP and practice rewards are first guesses from simulation, not yet played.
6. A reward for level 20.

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
