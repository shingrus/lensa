// The game rules, with no DOM, map or storage, so they can be tested on their own.
// Anything random takes an rng argument. State is plain objects and the functions return new ones;
// an action that isn't allowed returns the object it was given.

// --- numbers to tune ---
export const ACTION_RADIUS_M = 60;
// Player levels from 1: [dice, rerolls a turn (shared by all the dice), max health, damage bonus].
export const PLAYER_LEVELS = [
  [3, 2, 20, 0], [3, 2, 23, 1], [3, 3, 23, 1], [3, 3, 26, 2], [4, 3, 26, 2],
  [4, 3, 29, 4], [4, 4, 29, 4], [4, 4, 33, 6], [4, 4, 37, 8], [5, 4, 37, 8],
  [5, 4, 42, 11], [5, 4, 47, 14], [5, 4, 53, 17], [5, 4, 60, 20], [5, 5, 60, 20],
  [5, 5, 68, 23], [5, 5, 77, 26], [5, 5, 87, 29], [5, 5, 98, 32], [5, 5, 111, 35],
];
export const MAX_LEVEL = PLAYER_LEVELS.length;
// XP to go from player level n to n+1, for n from 1.
export const LEVEL_COSTS = [
  15, 80, 175, 265, 350, 430, 550, 685, 830, 985,
  1150, 1320, 1510, 1700, 1900, 2110, 2335, 2565, 2805,
];
// Shadow levels from 1: [health, hit dice, hit plus]. A hit is the sum of the dice plus `plus`.
export const SHADOWS = [
  [25, 1, 0], [35, 1, 0], [60, 1, 2], [83, 1, 5], [169, 1, 4], [227, 2, 0], [253, 2, 0], [262, 2, 1],
  [271, 2, 2], [371, 2, 2], [362, 2, 4], [382, 2, 5], [395, 3, 3], [403, 3, 5], [429, 3, 5], [442, 3, 7],
  [474, 4, 5], [473, 4, 8], [480, 4, 11], [512, 5, 10], [511, 5, 14], [524, 5, 18],
];
export const MAX_SHADOW = SHADOWS.length;
export const SHADOWS_PER_LIGHT = 3; // real wins at a place for each new light level
export const XP_PER_SHADOW_LEVEL = 10; // for a real win
export const PRACTICE_XP_SHARE = 4; // a practice win gives a quarter of that, rounded up
export const LOSS_XP_SHARE = 0.2; // a lost real fight gives this much of a win's XP, rounded up
export const PRACTICE_INGREDIENT_CHANCE = 0.2;
export const PRACTICES_PER_HOUR = 3; // practice fights, shared by all lit places
export const PLACES_PER_PRACTICE = 5; // one more an hour for every so many lit places
export const PRACTICE_WINDOW_MS = 60 * 60 * 1000;
export const DAILY_LIGHT_STEP = 5; // one more daily ingredient for every so many light levels
// What a hand adds to the sum of all the dice.
export const PAIR_BONUS = 10;
export const TWO_PAIRS_BONUS = 25;
export const THREE_BONUS = 45;
export const STRAIGHT_BONUS = { 3: 25, 4: 60, 5: 60 }; // by how many dice are in a row
export const FULL_HOUSE_BONUS = 75;
export const FOUR_BONUS = 100;
export const FIVE_BONUS = 125;
export const TWIN_FACTOR = 2; // Twin multiplies the next attack by this
export const PIECE_CHANCE = 0.5;
export const PIECE_DROP_WINDOW = 3; // a piece is for one of the first this many unfinished recipes
export const STARTER_HERBS = 2; // a new game can brew a Tonic at once
export const TONIC_HEAL = 6;
export const EMBER_DAMAGE = 8;
export const THUNDER_DAMAGE = 20;
export const WIND_REROLLS = 2;
export const TITAN_HEALTH = 10;
export const INGREDIENTS = { herb: 'Herb', water: 'Water', stone: 'Stone dust', ink: 'Old ink' };
export const CATEGORY_INGREDIENT = { nature: 'herb', food: 'water', landmark: 'stone', culture: 'ink' };
// In book order. `needs` is how many of each ingredient, `pieces` how many recipe pieces (0 = known).
const recipe = (name, icon, needs, pieces, effect) => ({ name, icon, needs, pieces, effect });
export const RECIPES = {
  tonic: recipe('Tonic', '🧪', { herb: 2 }, 0, `Restore ${TONIC_HEAL} health`),
  fire: recipe('Fire', '🔥', { herb: 1, ink: 1 }, 0, 'Set one die to any number'),
  haze: recipe('Haze', '🌫️', { stone: 2 }, 1, "Halve the Shadow's next hit, rounded down"),
  ember: recipe('Ember', '☄️', { ink: 2 }, 1, `${EMBER_DAMAGE} damage to the Shadow at once`),
  wind: recipe('Wind', '🌬️', { herb: 1, water: 1 }, 2, `${WIND_REROLLS} extra rerolls this turn`),
  stone: recipe('Stone', '🛡️', { stone: 1, water: 1 }, 2, "Block the Shadow's next hit"),
  tide: recipe('Tide', '🌊', { water: 2 }, 2, 'Roll all your dice again, without using rerolls'),
  mirror: recipe('Mirror', '🪞', { water: 1, ink: 1 }, 2, 'The next hit also hurts the Shadow as much as you'),
  twin: recipe('Twin', '👯', { ink: 1, stone: 1 }, 3, 'Your next attack does double damage'),
  elixir: recipe('Elixir', '💖', { herb: 2, water: 1 }, 3, 'Restore all health'),
  thunder: recipe('Thunder', '⚡', { ink: 2, stone: 1 }, 3, `${THUNDER_DAMAGE} damage to the Shadow at once`),
  titan: recipe('Titan', '🗿', { stone: 2, herb: 1 }, 3, `+${TITAN_HEALTH} max health and health for this fight`),
  fate: recipe('Fate', '🎲', { herb: 1, water: 1, stone: 1, ink: 1 }, 4, 'All your dice become 6'),
};
// Potions that stay on until something happens; a second can't be used meanwhile.
export const LASTING = ['stone', 'haze', 'mirror', 'twin'];

// --- places ---

// Metres between two [lon, lat] points (haversine).
export function distanceM([lon1, lat1], [lon2, lat2]) {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}

// The ingredient a place always gives, or null when it is random.
export function fixedIngredient(place) {
  if (place.kind === 'amenity=fountain') return 'water';
  return CATEGORY_INGREDIENT[place.category] ?? null;
}

const pick = (list, rng) => list[Math.floor(rng() * list.length)];

export function ingredientFor(place, rng = Math.random) {
  return fixedIngredient(place) ?? pick(Object.keys(INGREDIENTS), rng);
}

// --- player level ---

export const levelCost = n => LEVEL_COSTS[n - 1];

// `into` is the XP earned towards the next level and `needed` what that level costs, 0 at the cap.
export function playerLevel(xp) {
  let level = 1, into = xp;
  while (level < MAX_LEVEL && into >= levelCost(level)) into -= levelCost(level++);
  return level < MAX_LEVEL ? { level, into, needed: levelCost(level) } : { level, into: 0, needed: 0 };
}

export function levelStats(level) {
  const [dice, rerolls, health, damage] = PLAYER_LEVELS[level - 1];
  return { dice, rerolls, health, damage };
}

// What reaching `level` gave, such as "4th die" or "+3 health, +1 damage".
export function levelGains(level, from = level - 1) {
  const now = levelStats(level), before = levelStats(from);
  const more = key => now[key] - before[key];
  return [
    more('dice') && `${now.dice}th die`,
    more('rerolls') && `+${more('rerolls')} reroll`,
    more('health') && `+${more('health')} health`,
    more('damage') && `+${more('damage')} damage`,
  ].filter(Boolean).join(', ');
}

// --- dice ---

const die = rng => 1 + Math.floor(rng() * 6);
const sum = list => list.reduce((a, b) => a + b, 0);

// The best hand in 3, 4 or 5 dice. `damage` is the sum of all the dice plus the hand's `bonus`.
export function score(dice) {
  const sorted = [...dice].sort((a, b) => a - b);
  // The sizes of the groups of equal dice, the biggest first.
  const [most, next = 0] = [...new Set(sorted)].map(v => sorted.filter(d => d === v).length).sort((a, b) => b - a);
  const hand = (name, bonus) => ({ name, bonus, damage: sum(dice) + bonus });

  if (most === 5) return hand('Five of a kind', FIVE_BONUS);
  if (most === 4) return hand('Four of a kind', FOUR_BONUS);
  if (most === 3 && next === 2) return hand('Full house', FULL_HOUSE_BONUS);
  if (sorted.every((d, i) => d === sorted[0] + i)) return hand('Straight', STRAIGHT_BONUS[dice.length]);
  if (most === 3) return hand('Three of a kind', THREE_BONUS);
  if (next === 2) return hand('Two pairs', TWO_PAIRS_BONUS);
  if (most === 2) return hand('Pair', PAIR_BONUS);
  return hand('No hand', 0);
}

// --- fight ---

const roll = (rng, count) => Array.from({ length: count }, () => die(rng));

export function shadow(level) {
  const [health, dice, plus] = SHADOWS[level - 1];
  return { health, dice, plus };
}

// What a Shadow of this level can hit for, such as "2–12".
export function hitRange(level) {
  const { dice, plus } = shadow(level);
  return `${dice + plus}–${dice * 6 + plus}`;
}

// level is the Shadow's. potions is how many of each the player brings, such as { fire: 2, wind: 1 }.
export function newFight(level, potions = {}, rng = Math.random, playerLevel = 1) {
  const stats = levelStats(playerLevel);
  return {
    level,
    practice: false,
    health: stats.health,
    maxHealth: stats.health,
    bonus: stats.damage, // added to every attack
    shadowHealth: shadow(level).health,
    dice: roll(rng, stats.dice),
    rerolls: stats.rerolls, // left this turn
    turnRerolls: stats.rerolls,
    potions: { ...potions },
    ...Object.fromEntries(LASTING.map(key => [key, false])),
    over: null, // 'win' or 'lose'
    // { dealt, taken, blocked, shadowDice, plus }, plus `halved` and `mirrored` when Haze or Mirror acted,
    // and after an attack `formula`, such as "4 + 4 + 4 + 45 three of a kind".
    // No Shadow dice when your own blow or potion won.
    last: null,
  };
}

export function reroll(fight, index, rng = Math.random) {
  const valid = Number.isInteger(index) && index >= 0 && index < fight.dice.length;
  if (fight.over || !valid || fight.rerolls < 1) return fight;
  return {
    ...fight,
    dice: fight.dice.map((d, i) => i === index ? die(rng) : d),
    rerolls: fight.rerolls - 1,
  };
}

export function canUse(fight, potion) {
  if (fight.over || !(fight.potions[potion] > 0)) return false;
  if (potion === 'tonic' || potion === 'elixir') return fight.health < fight.maxHealth;
  return !(LASTING.includes(potion) && fight[potion]);
}

const wonAtOnce = dealt => ({ dealt, taken: 0, blocked: false, shadowDice: [], plus: 0 });

function harm(fight, damage) {
  const shadowHealth = Math.max(0, fight.shadowHealth - damage);
  return shadowHealth ? { ...fight, shadowHealth } : { ...fight, shadowHealth, over: 'win', last: wonAtOnce(damage) };
}

// The fight after each potion, not yet taken out of it.
const EFFECTS = {
  tonic: f => ({ ...f, health: Math.min(f.maxHealth, f.health + TONIC_HEAL) }),
  elixir: f => ({ ...f, health: f.maxHealth }),
  fire: (f, { index, value }) => {
    const ok = Number.isInteger(index) && index >= 0 && index < f.dice.length && Number.isInteger(value) && value >= 1 && value <= 6;
    return ok ? { ...f, dice: f.dice.map((d, i) => i === index ? value : d) } : null;
  },
  ember: f => harm(f, EMBER_DAMAGE),
  thunder: f => harm(f, THUNDER_DAMAGE),
  wind: f => ({ ...f, rerolls: f.rerolls + WIND_REROLLS }),
  tide: (f, _, rng) => ({ ...f, dice: roll(rng, f.dice.length) }),
  titan: f => ({ ...f, health: f.health + TITAN_HEALTH, maxHealth: f.maxHealth + TITAN_HEALTH }),
  fate: f => ({ ...f, dice: f.dice.map(() => 6) }),
  ...Object.fromEntries(LASTING.map(key => [key, f => ({ ...f, [key]: true })])),
};

// Fire needs { index, value }. The caller takes the potion out of the inventory (spendPotion).
export function usePotion(fight, potion, options = {}, rng = Math.random) {
  if (!canUse(fight, potion)) return fight;
  const next = EFFECTS[potion](fight, options, rng);
  if (!next) return fight;
  return { ...next, potions: { ...fight.potions, [potion]: fight.potions[potion] - 1 } };
}

export const attackDamage = fight => (score(fight.dice).damage + fight.bonus) * (fight.twin ? TWIN_FACTOR : 1);

// The sum behind attackDamage for the dice on the table, such as "6 + 2 + 2 + 10 pair + 1 level",
// without the result.
function damageTerms(fight) {
  const { name, bonus } = score(fight.dice);
  const parts = [...fight.dice];
  if (bonus) parts.push(`${bonus} ${name.toLowerCase()}`);
  if (fight.bonus) parts.push(`${fight.bonus} level`);
  const added = parts.join(' + ');
  return fight.twin ? `(${added}) × ${TWIN_FACTOR}` : added;
}

// Such as "6 + 2 + 2 + 10 pair = 20" or "(6 + 5 + 3 + 1 level) × 2 = 30".
export const damageFormula = fight => `${damageTerms(fight)} = ${attackDamage(fight)}`;

export function attack(fight, rng = Math.random) {
  if (fight.over) return fight;
  const dealt = attackDamage(fight);
  const formula = damageTerms(fight);
  const afterBlow = Math.max(0, fight.shadowHealth - dealt);
  if (!afterBlow) return { ...fight, twin: false, shadowHealth: 0, over: 'win', last: { ...wonAtOnce(dealt), formula } };
  const { dice, plus } = shadow(fight.level);
  const shadowDice = roll(rng, dice); // rolled before the player's new dice
  const hit = sum(shadowDice) + plus;
  // Stone takes the whole hit, so Haze and Mirror wait for one that lands.
  const blocked = fight.stone;
  const halved = !blocked && fight.haze;
  const taken = blocked ? 0 : halved ? Math.floor(hit / 2) : hit;
  const mirrored = !blocked && fight.mirror ? taken : 0;
  const health = Math.max(0, fight.health - taken);
  const shadowHealth = Math.max(0, afterBlow - mirrored);
  const next = {
    ...fight, shadowHealth, health, twin: false,
    stone: false, haze: blocked && fight.haze, mirror: blocked && fight.mirror,
    last: { dealt, formula, taken, blocked, shadowDice, plus, ...(halved && { halved }), ...(mirrored && { mirrored }) },
  };
  if (!health) return { ...next, over: 'lose' }; // even if Mirror would have finished the Shadow
  if (!shadowHealth) return { ...next, over: 'win' };
  return { ...next, dice: roll(rng, fight.dice.length), rerolls: fight.turnRerolls };
}

// --- progress ---

const zeros = keys => Object.fromEntries(keys.map(key => [key, 0]));

export function newProgress() {
  return {
    ingredients: { ...zeros(Object.keys(INGREDIENTS)), herb: STARTER_HERBS },
    pieces: zeros(Object.keys(RECIPES)),
    potions: zeros(Object.keys(RECIPES)),
    // place id -> { light, beaten, collected }: the light level, the Shadows beaten towards the next
    // one, and the day ('YYYY-MM-DD') of the last daily ingredient. A place with no light isn't lit.
    // A lit one also has `at`, [lon, lat], so it can be drawn when off screen. `base`, { id, at }, is
    // added with the first place lit.
    places: {},
    practices: [], // start times (ms) of the practice fights of the last hour, oldest first
    xp: 0,
  };
}

const isPoint = at => Array.isArray(at) && at.length === 2 && at.every(Number.isFinite);

// Rebuilds progress from saved data, dropping anything that doesn't fit.
export function restoreProgress(data) {
  const progress = newProgress();
  // The starting herbs are for new games only, not for a save that has used them up or has none.
  if (typeof data?.ingredients === 'object' && data.ingredients) progress.ingredients.herb = 0;
  for (const group of ['ingredients', 'pieces', 'potions']) {
    for (const key of Object.keys(progress[group])) {
      const n = data?.[group]?.[key];
      if (Number.isInteger(n) && n > 0) progress[group][key] = group === 'pieces' ? Math.min(n, RECIPES[key].pieces) : n;
    }
  }
  for (const [id, saved] of Object.entries(data?.places ?? {})) {
    const { light, beaten } = saved ?? {};
    const place = {};
    if (Number.isInteger(light) && light >= 1 && light <= MAX_SHADOW) {
      place.light = light;
      if (/^\d{4}-\d{2}-\d{2}$/.test(saved.collected)) place.collected = saved.collected;
      if (isPoint(saved.at)) place.at = [...saved.at];
    }
    if (Number.isInteger(beaten) && beaten > 0 && beaten < SHADOWS_PER_LIGHT) place.beaten = beaten;
    if (Object.keys(place).length) progress.places[id] = place;
  }
  const { id: baseId, at: baseAt } = data?.base ?? {};
  if (Number.isInteger(baseId) && isPoint(baseAt)) progress.base = { id: baseId, at: [...baseAt] };
  if (Array.isArray(data?.practices)) {
    progress.practices = data.practices.filter(Number.isFinite).sort((a, b) => a - b).slice(-50);
  }
  // Older saves only list the places won: they are lit at level 1.
  const won = Object.entries(data?.won ?? {}).filter(([, value]) => value === true);
  for (const [id] of won) progress.places[id] ??= { light: 1 };
  // Saves from before XP get it for the places already won.
  progress.xp = Number.isInteger(data?.xp) && data.xp >= 0 ? data.xp : won.length * XP_PER_SHADOW_LEVEL;
  return progress;
}

// 0 for a place that isn't lit.
export const lightOf = (progress, id) => progress.places[id]?.light ?? 0;

// Shadows beaten there towards the next light level.
export const beatenOf = (progress, id) => progress.places[id]?.beaten ?? 0;

// The level of the Shadow waiting at a place: one above its light, but from the player's level to two
// above it.
export function waitingLevel(progress, id) {
  const { level } = playerLevel(progress.xp);
  return Math.min(Math.max(lightOf(progress, id) + 1, level), level + 2, MAX_SHADOW);
}

// playerPos is [lon, lat], or null while it isn't known.
export function canFight(place, playerPos) {
  return !!playerPos && distanceM(playerPos, [place.lon, place.lat]) <= ACTION_RADIUS_M;
}

// How many places are lit, and their light levels added up.
export function litSummary(progress) {
  const lights = Object.values(progress.places).map(place => place.light ?? 0).filter(light => light > 0);
  return { places: lights.length, light: sum(lights) };
}

// --- the Base and its light channels ---

// Fills in what saves from before the Base lack, from the places now loaded: where the lit ones are, and
// if there is no Base yet, the brightest of them (then the lowest id).
export function rememberPlaces(progress, pois) {
  let next = progress;
  for (const { id, lon, lat } of pois) {
    const saved = next.places[id];
    if (saved?.light > 0 && !saved.at && isPoint([lon, lat])) next = mark(next, id, { at: [lon, lat] });
  }
  if (next.base) return next;
  const [best] = Object.entries(next.places).filter(([, place]) => place.light > 0 && place.at)
    .sort(([a, p], [b, q]) => q.light - p.light || a - b);
  return best ? { ...next, base: { id: Number(best[0]), at: best[1].at } } : next;
}

// Moves the Base to a lit place. Anything else, or the Base itself, leaves the progress as it is.
export function setBase(progress, { id, lon, lat }) {
  const at = [lon, lat];
  if (!lightOf(progress, id) || !isPoint(at) || progress.base?.id === id) return progress;
  return { ...(progress.places[id].at ? progress : mark(progress, id, { at })), base: { id, at } };
}

// One line of light from the Base to every other lit place whose position is known.
export function channels({ base, places }) {
  if (!base) return [];
  return Object.entries(places)
    .filter(([id, place]) => place.light > 0 && place.at && Number(id) !== base.id)
    .map(([id, { at, light }]) => ({ id: Number(id), from: base.at, to: at, light }));
}

// --- practice ---

// How many practice fights an hour the lit places give together.
export const practicePool = progress => PRACTICES_PER_HOUR + Math.floor(litSummary(progress).places / PLACES_PER_PRACTICE);

// now is in ms, as from Date.now(), here and below.
const recentPractices = (progress, now) => (progress.practices ?? []).filter(t => now - t < PRACTICE_WINDOW_MS);

export const practicesLeft = (progress, now) => Math.max(0, practicePool(progress) - recentPractices(progress, now).length);

// When a practice fight comes back, or null while there is one left.
export function nextPracticeAt(progress, now) {
  if (practicesLeft(progress, now)) return null;
  const used = recentPractices(progress, now);
  return used[used.length - practicePool(progress)] + PRACTICE_WINDOW_MS;
}

export const canPractice = (progress, id, now) => lightOf(progress, id) > 0 && practicesLeft(progress, now) > 0;

const mark = (progress, id, values) => ({ ...progress, places: { ...progress.places, [id]: { ...progress.places[id], ...values } } });

// Counts a real win at a place. The last Shadow of the set lights it to that Shadow's level, and the first
// place ever lit becomes the Base.
function countShadow(progress, { id, lon, lat }, level) {
  const beaten = beatenOf(progress, id) + 1;
  if (beaten < SHADOWS_PER_LIGHT) return mark(progress, id, { beaten });
  const { beaten: _, ...place } = progress.places[id] ?? {};
  const at = isPoint([lon, lat]) ? [lon, lat] : null;
  const next = { ...progress, places: { ...progress.places, [id]: { ...place, light: level, ...(at && { at }) } } };
  if (!place.light && at && !next.base) next.base = { id, at };
  return next;
}

// Uses up one practice fight, as it starts.
export const usePractice = (progress, id, now) => canPractice(progress, id, now)
  ? { ...progress, practices: [...recentPractices(progress, now), now] }
  : progress;

export const dailyAmount = light => 1 + Math.floor(light / DAILY_LIGHT_STEP);

const gain = (progress, ingredient, amount) => ({ ...progress.ingredients, [ingredient]: progress.ingredients[ingredient] + amount });

// today is a 'YYYY-MM-DD' day.
// A lit place in reach gives its ingredient once a day. Returns { progress, reward }; reward is null
// when there is nothing to collect.
export function collectDaily(progress, place, playerPos, today, rng = Math.random) {
  const light = lightOf(progress, place.id);
  if (!light || progress.places[place.id].collected === today || !canFight(place, playerPos)) return { progress, reward: null };
  const ingredient = ingredientFor(place, rng);
  const amount = dailyAmount(light);
  const next = mark(progress, place.id, { collected: today });
  return { progress: { ...next, ingredients: gain(progress, ingredient, amount) }, reward: { ingredient, amount } };
}

export const knowsRecipe = (progress, potion) => progress.pieces[potion] >= RECIPES[potion].pieces;

// The recipes a piece can drop for now.
export const searching = progress => Object.keys(RECIPES).filter(r => !knowsRecipe(progress, r)).slice(0, PIECE_DROP_WINDOW);

export const canBrew = (progress, potion) =>
  knowsRecipe(progress, potion) && Object.entries(RECIPES[potion].needs).every(([i, n]) => progress.ingredients[i] >= n);

export const canBrewAny = progress => Object.keys(RECIPES).some(potion => canBrew(progress, potion));

export function brew(progress, potion) {
  if (!canBrew(progress, potion)) return progress;
  const ingredients = { ...progress.ingredients };
  for (const [i, n] of Object.entries(RECIPES[potion].needs)) ingredients[i] -= n;
  return { ...progress, ingredients, potions: { ...progress.potions, [potion]: progress.potions[potion] + 1 } };
}

export function spendPotion(progress, potion) {
  if (!(progress.potions[potion] > 0)) return progress;
  return { ...progress, potions: { ...progress.potions, [potion]: progress.potions[potion] - 1 } };
}

// The level fields of a reward, for XP going from `from` to `to`.
function levelUp(from, to) {
  const before = playerLevel(from).level, after = playerLevel(to).level;
  return { newLevel: after > before ? after : null, gained: after > before ? levelGains(after, before) : null };
}

// XP for a real fight that has just been lost. Returns { progress, reward }; reward is null for any
// other fight. Call it once for a fight.
export function claimLoss(progress, fight) {
  if (fight.over !== 'lose' || fight.practice) return { progress, reward: null };
  const xp = Math.ceil(fight.level * XP_PER_SHADOW_LEVEL * LOSS_XP_SHARE);
  return { progress: { ...progress, xp: progress.xp + xp }, reward: { xp, ...levelUp(progress.xp, progress.xp + xp) } };
}

// Rewards a fight that has just been won, whether by an attack, a potion or Mirror. Returns
// { progress, reward }; reward is null if the fight isn't won. Call it once for a fight.
export function claimWin(progress, fight, place, rng = Math.random) {
  if (fight.over !== 'win') return { progress, reward: null };
  const { level, practice } = fight;
  const full = level * XP_PER_SHADOW_LEVEL;
  const xp = practice ? Math.ceil(full / PRACTICE_XP_SHARE) : full;
  const ingredient = !practice || rng() < PRACTICE_INGREDIENT_CHANCE ? ingredientFor(place, rng) : null;
  const next = {
    ...(practice ? progress : countShadow(progress, place, level)),
    ingredients: ingredient ? gain(progress, ingredient, 1) : progress.ingredients,
    xp: progress.xp + xp,
  };
  const reward = { ingredient, piece: null, newRecipe: null, xp, ...levelUp(progress.xp, next.xp) };
  const unfinished = searching(progress);
  if (!practice && unfinished.length && rng() < PIECE_CHANCE) {
    reward.piece = pick(unfinished, rng);
    next.pieces = { ...progress.pieces, [reward.piece]: progress.pieces[reward.piece] + 1 };
    if (knowsRecipe(next, reward.piece)) reward.newRecipe = reward.piece;
  }
  return { progress: next, reward };
}
