# Game design

The game's rules, why they are that way, and what may come later. Earlier versions of the rules are
in this file's git history.

**Not built yet:** the poker hands, 20 levels, Shadows that follow your level, and lit places below are
the agreed design. The live game still has the earlier rules (3 dice, Shadow levels 1 to 3, 10 player
levels), which are in `server/web/game.js`.

**The question the prototype answers:** is this loop fun? Walk to a place, beat its Shadow with dice,
collect an ingredient, brew a potion, use it in a harder fight.

## Rules

### Places and Shadows

- You can fight at a place within 60 m of you, measured in a straight line.
- Shadow levels match player levels, from 1 to 20 and beyond. Each level is about 12% stronger than
  the one before, in health and in hits.
- A place has no fixed level. It offers a Shadow at your level or up to 2 levels above, never a weaker
  one. After you win there, the next Shadow in that place is one level higher.
- A Shadow 3 or more levels above you is the "try your luck" fight, with a big prize.
- Each Shadow's look and name are generated from the place's coordinates (to 5 decimals). A higher level
  looks bigger and meaner. The code is `server/web/monster.js`.

Chance to win without potions:

| Shadow | Chance |
| --- | --- |
| 1 level below you (practice only) | about 87% |
| Your level | 70% |
| 1 level above | 45% |
| 2 levels above | about 22% |
| 3 levels above | about 8% |
| 4 levels above | about 2% |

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
| Straight | bonus + dice | 36 + (2 + 3 + 4 + 5 + 6) = 56 |
| Full house | 50 + dice | 50 + (3 + 3 + 3 + 5 + 5) = 69 |
| Four of a kind | 75 + dice | 75 + (6 + 6 + 6 + 6) = 99 |
| Five of a kind | 95 + dice | 95 + (6 x 5) = 125 |

- A straight must use all your dice: 3 in a row with 3 dice, 5 in a row with 5.
- With 3 or 4 dice, the hands that need more dice don't exist yet.

### Lit places

Beating a Shadow lights the place. A lit place has a **light level**: the highest Shadow you have
beaten there. A brighter glow on the map means a higher level.

A lit place gives you three things:

- **A daily ingredient.** Once a day, when you walk past, with no fight. Brighter places give more.
- **A practice fight**, once a day, from anywhere.
- **A stronger Shadow** to beat on the spot, which raises the light level.

### Practice fight

For playing at home. Real progress still needs a walk.

- At any place you have lit, from anywhere, once per place per day.
- Against the highest Shadow you have beaten there, never a stronger one.
- A win gives a quarter of the XP of a real win, and the place's ingredient on half of the wins.
  No recipe pieces, and the light level doesn't rise.
- Potions can be used and are spent as usual.
- A loss gives nothing, and uses up that place's practice fight for the day.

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

20 levels. Each level makes you about 12% stronger. Dice and rerolls come only from levels, so nobody
is stuck through bad luck.

| Level | Reward |
| --- | --- |
| 1 | 3 dice, 2 rerolls |
| 3 | 3 rerolls |
| **5** | **4th die** |
| 7 | 4 rerolls |
| **10** | **5th die** |
| 15 | 5 rerolls |
| 20 | to decide |
| all others | a small reward, about +7% strength: more health or +1 damage |

## Decisions

| Decision | Why |
| --- | --- |
| Poker hands: a fixed bonus per hand plus the dice in it | With sum and multiplier rules, a pair of 2s did less than a single 6, although a pair is rarer. Now a rarer hand always does more |
| One reroll counter shared by all dice | Every reroll is a choice between dice |
| 3 dice at the start, a 4th at level 5, a 5th at level 10 | A new die is the big reward: average damage per turn goes from about 21 to 38 to 60. Rerolls are the small rewards between |
| 20 player levels, each about 12% stronger | Small steps, and numbers stay readable: about 9 times stronger at level 20, health from 20 to about 170 |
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

- The win chances in the table under Places and Shadows are reachable with 12% steps per level.
- **Problem: choices are almost automatic.** "Keep the matching dice, reroll another" wins 67% where
  perfect play wins 68%. The game rewards luck, not thinking.
- Fights are short, 2 to 3 turns.

## Still to decide

1. How to make choices matter. Options: rerolls for the whole fight instead of per turn; hand upgrades
   found on the map; Shadows with weaknesses.
2. The straight's bonus for 3, 4 and 5 dice.
3. Each Shadow level's health and hits, set by simulation.
4. The exact reward for each ordinary level, and for level 20.
5. XP: how much a Shadow gives and what a level costs.
6. The prize for the "try your luck" fight.
7. How soon a new Shadow appears in a place after a win.
8. How much each potion may shift the odds.
9. How many ingredients a brighter place gives each day.
10. The practice rewards are first guesses.

## Maybe later

- Progress saved to the player's account in Postgres, if the loop turns out to be fun.
- Fights checked by the server. Needed before anything multiplayer.
- Left out of the prototype on purpose: factions, gardens, seeds, light paths, energy, gold, multiplayer,
  sound, final art, iOS.
