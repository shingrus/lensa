// The game rules, with no DOM, map or storage, so they can be tested on their own.
// Anything random takes an rng argument. State is plain objects and the functions return new ones;
// an action that isn't allowed returns the object it was given.

// --- numbers to tune ---
export const ACTION_RADIUS_M = 60;
export const PLAYER_HEALTH = 20;
export const LEVELS = { 1: { health: 30, hit: 5 }, 2: { health: 55, hit: 7 }, 3: { health: 80, hit: 8 } };
export const LEVEL_SHARE = [50, 35, 15]; // percent of places at level 1, 2, 3
export const DICE = 5;
export const REROLLS = 2;
export const STRAIGHT_DAMAGE = 35;
export const MULTIPLIERS = { three: 1.5, fullHouse: 1.5, four: 2, five: 3 };
export const MAX_POTIONS = 3; // brought into one fight
export const PIECES_NEEDED = 3;
export const PIECE_CHANCE = 0.5;
export const INGREDIENTS = { herb: 'Herb', water: 'Water', stone: 'Stone dust', ink: 'Old ink' };
export const CATEGORY_INGREDIENT = { nature: 'herb', food: 'water', landmark: 'stone', culture: 'ink' };
export const POTIONS = {
  fire: { name: 'Fire', needs: ['herb', 'ink'], effect: 'Set one die to any number' },
  wind: { name: 'Wind', needs: ['herb', 'water'], effect: '1 extra reroll this turn' },
  stone: { name: 'Stone', needs: ['stone', 'water'], effect: "Block the Shadow's next hit" },
};
export const LOCKED_RECIPES = ['wind', 'stone']; // Fire is known from the start

// --- places ---

// Metres between two [lon, lat] points (haversine).
export function distanceM([lon1, lat1], [lon2, lat2]) {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}

// Ids are sequential database numbers, so mix the bits first (the murmur3 finalizer).
function hash(n) {
  let h = (n % 0x100000000 ^ Math.floor(n / 0x100000000)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export function shadowLevel(id) {
  let roll = hash(Number(id)) % 100;
  for (let i = 0; i < LEVEL_SHARE.length; i++) {
    if (roll < LEVEL_SHARE[i]) return i + 1;
    roll -= LEVEL_SHARE[i];
  }
  return LEVEL_SHARE.length;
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

// --- dice ---

const die = rng => 1 + Math.floor(rng() * 6);
const sum = list => list.reduce((a, b) => a + b, 0);

export function score(dice) {
  const counts = {};
  for (const d of dice) counts[d] = (counts[d] || 0) + 1;
  const groups = Object.entries(counts).map(([face, n]) => ({ face: Number(face), n })).sort((a, b) => b.n - a.n);
  const [first, second] = groups;
  const result = (name, damage) => ({ name, damage: Math.floor(damage) });

  if (first.n === 5) return result('Five of a kind', sum(dice) * MULTIPLIERS.five);
  if (first.n === 4) return result('Four of a kind', first.face * 4 * MULTIPLIERS.four);
  if (first.n === 3 && second.n === 2) return result('Full house', sum(dice) * MULTIPLIERS.fullHouse);
  const sorted = [...dice].sort().join('');
  if (sorted === '12345' || sorted === '23456') return result('Straight', STRAIGHT_DAMAGE);
  if (first.n === 3) return result('Three of a kind', first.face * 3 * MULTIPLIERS.three);
  if (first.n === 2 && second.n === 2) return result('Two pairs', first.face * 2 + second.face * 2);
  if (first.n === 2) return result('One pair', first.face * 2);
  return result('Nothing', Math.max(...dice));
}

// --- fight ---

const roll = rng => Array.from({ length: DICE }, () => die(rng));

// potions is a list of names, such as ['fire', 'fire', 'wind'].
export function newFight(level, potions = [], rng = Math.random) {
  return {
    level,
    health: PLAYER_HEALTH,
    shadowHealth: LEVELS[level].health,
    hit: LEVELS[level].hit,
    dice: roll(rng),
    rerolls: REROLLS,
    potions: potions.slice(0, MAX_POTIONS),
    blocking: false,
    over: null, // 'win' or 'lose'
    last: null, // { dealt, taken, blocked }
  };
}

export function reroll(fight, indexes, rng = Math.random) {
  const chosen = new Set(indexes);
  const valid = [...chosen].every(i => Number.isInteger(i) && i >= 0 && i < fight.dice.length);
  if (fight.over || fight.rerolls < 1 || !chosen.size || !valid) return fight;
  return { ...fight, rerolls: fight.rerolls - 1, dice: fight.dice.map((d, i) => chosen.has(i) ? die(rng) : d) };
}

// Fire needs { index, value }. The caller takes the potion out of the inventory (spendPotion).
export function usePotion(fight, potion, { index, value } = {}) {
  const at = fight.potions.indexOf(potion);
  if (fight.over || at < 0) return fight;
  const potions = fight.potions.filter((_, i) => i !== at);
  if (potion === 'fire') {
    const ok = Number.isInteger(index) && index >= 0 && index < fight.dice.length && Number.isInteger(value) && value >= 1 && value <= 6;
    return ok ? { ...fight, potions, dice: fight.dice.map((d, i) => i === index ? value : d) } : fight;
  }
  if (potion === 'wind') return { ...fight, potions, rerolls: fight.rerolls + 1 };
  if (potion === 'stone') return fight.blocking ? fight : { ...fight, potions, blocking: true };
  return fight;
}

export function attack(fight, rng = Math.random) {
  if (fight.over) return fight;
  const dealt = score(fight.dice).damage;
  const shadowHealth = Math.max(0, fight.shadowHealth - dealt);
  if (!shadowHealth) return { ...fight, shadowHealth, over: 'win', last: { dealt, taken: 0, blocked: false } };
  const blocked = fight.blocking;
  const taken = blocked ? 0 : fight.hit;
  const health = Math.max(0, fight.health - taken);
  const next = { ...fight, shadowHealth, health, blocking: false, last: { dealt, taken, blocked } };
  if (!health) return { ...next, over: 'lose' };
  return { ...next, dice: roll(rng), rerolls: REROLLS };
}

// --- progress ---

export function newProgress() {
  return {
    ingredients: { herb: 0, water: 0, stone: 0, ink: 0 },
    pieces: { wind: 0, stone: 0 },
    potions: { fire: 0, wind: 0, stone: 0 },
    won: {}, // place id -> true
  };
}

// Rebuilds progress from saved data, dropping anything that doesn't fit.
export function restoreProgress(data) {
  const progress = newProgress();
  for (const group of ['ingredients', 'pieces', 'potions']) {
    for (const key of Object.keys(progress[group])) {
      const n = data?.[group]?.[key];
      if (Number.isInteger(n) && n > 0) progress[group][key] = group === 'pieces' ? Math.min(n, PIECES_NEEDED) : n;
    }
  }
  for (const [id, won] of Object.entries(data?.won ?? {})) if (won === true) progress.won[id] = true;
  return progress;
}

export const isWon = (progress, id) => progress.won[id] === true;

// playerPos is [lon, lat], or null while it isn't known.
export function canFight(progress, place, playerPos) {
  return !isWon(progress, place.id) && !!playerPos && distanceM(playerPos, [place.lon, place.lat]) <= ACTION_RADIUS_M;
}

export const knowsRecipe = (progress, potion) => !LOCKED_RECIPES.includes(potion) || progress.pieces[potion] >= PIECES_NEEDED;

export const canBrew = (progress, potion) =>
  knowsRecipe(progress, potion) && POTIONS[potion].needs.every(i => progress.ingredients[i] > 0);

export function brew(progress, potion) {
  if (!canBrew(progress, potion)) return progress;
  const ingredients = { ...progress.ingredients };
  for (const i of POTIONS[potion].needs) ingredients[i]--;
  return { ...progress, ingredients, potions: { ...progress.potions, [potion]: progress.potions[potion] + 1 } };
}

export function spendPotion(progress, potion) {
  if (!(progress.potions[potion] > 0)) return progress;
  return { ...progress, potions: { ...progress.potions, [potion]: progress.potions[potion] - 1 } };
}

// Adds a potion to the ones chosen for a fight, if the limit and the inventory allow it.
export function addPick(progress, picks, potion) {
  const chosen = picks.filter(p => p === potion).length;
  return picks.length < MAX_POTIONS && chosen < progress.potions[potion] ? [...picks, potion] : picks;
}

// Returns { progress, reward }; reward is null if the place was already won.
export function applyWin(progress, place, rng = Math.random) {
  if (isWon(progress, place.id)) return { progress, reward: null };
  const ingredient = ingredientFor(place, rng);
  const next = {
    ...progress,
    won: { ...progress.won, [place.id]: true },
    ingredients: { ...progress.ingredients, [ingredient]: progress.ingredients[ingredient] + 1 },
  };
  const reward = { ingredient, piece: null, newRecipe: null };
  const unfinished = LOCKED_RECIPES.filter(r => !knowsRecipe(progress, r));
  if (unfinished.length && rng() < PIECE_CHANCE) {
    reward.piece = pick(unfinished, rng);
    next.pieces = { ...progress.pieces, [reward.piece]: progress.pieces[reward.piece] + 1 };
    if (knowsRecipe(next, reward.piece)) reward.newRecipe = reward.piece;
  }
  return { progress: next, reward };
}
