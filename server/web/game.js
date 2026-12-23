// The game rules, with no DOM, map or storage, so they can be tested on their own.
// Anything random takes an rng argument. State is plain objects and the functions return new ones;
// an action that isn't allowed returns the object it was given.

// --- numbers to tune ---
export const ACTION_RADIUS_M = 60;
export const PLAYER_HEALTH = 20;
// A Shadow's hit is the sum of its dice plus `plus`.
export const LEVELS = { 1: { health: 30, dice: 1, plus: 1 }, 2: { health: 55, dice: 2, plus: 0 }, 3: { health: 80, dice: 2, plus: 1 } };
export const LEVEL_SHARE = [50, 35, 15]; // percent of places at level 1, 2, 3
export const DICE = 3;
export const REROLLS = 2;
export const MULTIPLIERS = { pair: 1, straight: 2, three: 3 };
export const TWIN_FACTOR = 2; // Twin multiplies the next attack by this
export const PIECE_CHANCE = 0.5;
export const PIECE_DROP_WINDOW = 3; // a piece is for one of the first this many unfinished recipes
export const STARTER_HERBS = 2; // a new game can brew a Tonic at once
export const TONIC_HEAL = 6;
export const EMBER_DAMAGE = 8;
export const THUNDER_DAMAGE = 20;
export const WIND_REROLLS = 1;
export const TITAN_HEALTH = 10;
export const XP_PER_WIN = { 1: 10, 2: 20, 3: 40 }; // by Shadow level
export const XP_PER_LEVEL = 30; // going from player level n to n+1 costs n times this
export const HEALTH_PER_LEVEL = 2;
export const MAX_LEVEL = 10;
export const INGREDIENTS = { herb: 'Herb', water: 'Water', stone: 'Stone dust', ink: 'Old ink' };
export const CATEGORY_INGREDIENT = { nature: 'herb', food: 'water', landmark: 'stone', culture: 'ink' };
// In book order. `needs` is how many of each ingredient, `pieces` how many recipe pieces (0 = known).
const recipe = (name, icon, needs, pieces, effect) => ({ name, icon, needs, pieces, effect });
export const RECIPES = {
  tonic: recipe('Tonic', '🧪', { herb: 2 }, 0, `Restore ${TONIC_HEAL} health`),
  fire: recipe('Fire', '🔥', { herb: 1, ink: 1 }, 0, 'Set one die to any number'),
  haze: recipe('Haze', '🌫️', { stone: 2 }, 1, "Halve the Shadow's next hit, rounded down"),
  ember: recipe('Ember', '☄️', { ink: 2 }, 1, `${EMBER_DAMAGE} damage to the Shadow at once`),
  wind: recipe('Wind', '🌬️', { herb: 1, water: 1 }, 2, `${WIND_REROLLS} extra reroll for each die this turn`),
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

// --- player level ---

// `into` is the XP earned towards the next level and `needed` what that level costs, 0 at the cap.
export function playerLevel(xp) {
  let level = 1, into = xp;
  while (level < MAX_LEVEL && into >= XP_PER_LEVEL * level) into -= XP_PER_LEVEL * level++;
  return level < MAX_LEVEL ? { level, into, needed: XP_PER_LEVEL * level } : { level, into: 0, needed: 0 };
}

export const maxHealth = level => PLAYER_HEALTH + HEALTH_PER_LEVEL * (level - 1);

// --- dice ---

const die = rng => 1 + Math.floor(rng() * 6);
const sum = list => list.reduce((a, b) => a + b, 0);

// Three dice. A straight is any three in a row.
export function score(dice) {
  const [low, mid, high] = [...dice].sort((a, b) => a - b);
  const result = (name, damage) => ({ name, damage: Math.floor(damage) });

  if (low === high) return result('Three of a kind', sum(dice) * MULTIPLIERS.three);
  if (low === mid || mid === high) return result('Pair', mid * 2 * MULTIPLIERS.pair);
  if (mid === low + 1 && high === mid + 1) return result('Straight', sum(dice) * MULTIPLIERS.straight);
  return result('Highest die', high);
}

// --- fight ---

const roll = (rng, count = DICE) => Array.from({ length: count }, () => die(rng));

// What a Shadow of this level can hit for, such as "2–12".
export function hitRange(level) {
  const { dice, plus } = LEVELS[level];
  return `${dice + plus}–${dice * 6 + plus}`;
}

const fullRerolls = () => Array(DICE).fill(REROLLS); // one allowance for each die

// potions is how many of each the player brings, such as { fire: 2, wind: 1 }.
export function newFight(level, potions = {}, rng = Math.random, playerHealth = PLAYER_HEALTH) {
  return {
    level,
    health: playerHealth,
    maxHealth: playerHealth,
    shadowHealth: LEVELS[level].health,
    dice: roll(rng),
    rerolls: fullRerolls(), // left for each die this turn
    potions: { ...potions },
    ...Object.fromEntries(LASTING.map(key => [key, false])),
    over: null, // 'win' or 'lose'
    // { dealt, taken, blocked, shadowDice, plus }, plus `halved` and `mirrored` when Haze or Mirror acted,
    // and after an attack `formula`, such as "(3 + 4 + 5) × 2".
    // No Shadow dice when your own blow or potion won.
    last: null,
  };
}

export function reroll(fight, index, rng = Math.random) {
  const valid = Number.isInteger(index) && index >= 0 && index < fight.dice.length;
  if (fight.over || !valid || fight.rerolls[index] < 1) return fight;
  return {
    ...fight,
    dice: fight.dice.map((d, i) => i === index ? die(rng) : d),
    rerolls: fight.rerolls.map((n, i) => i === index ? n - 1 : n),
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
  wind: f => ({ ...f, rerolls: f.rerolls.map(n => n + WIND_REROLLS) }),
  tide: (f, _, rng) => ({ ...f, dice: roll(rng) }),
  titan: f => ({ ...f, health: f.health + TITAN_HEALTH, maxHealth: f.maxHealth + TITAN_HEALTH }),
  fate: f => ({ ...f, dice: Array(DICE).fill(6) }),
  ...Object.fromEntries(LASTING.map(key => [key, f => ({ ...f, [key]: true })])),
};

// Fire needs { index, value }. The caller takes the potion out of the inventory (spendPotion).
export function usePotion(fight, potion, options = {}, rng = Math.random) {
  if (!canUse(fight, potion)) return fight;
  const next = EFFECTS[potion](fight, options, rng);
  if (!next) return fight;
  return { ...next, potions: { ...fight.potions, [potion]: fight.potions[potion] - 1 } };
}

export const attackDamage = fight => score(fight.dice).damage * (fight.twin ? TWIN_FACTOR : 1);

// The sum behind attackDamage for the dice on the table, such as "(3 + 4 + 5) × 2", without the result.
// Without a combination it is the words "highest die", which damageFormula swaps for the number.
function damageTerms(fight) {
  const dice = [...fight.dice].sort((a, b) => a - b);
  const { name } = score(dice);
  const twin = fight.twin ? [TWIN_FACTOR] : [];
  const times = factors => factors.map(n => ` × ${n}`).join('');
  if (name === 'Highest die') return `highest die${times(twin)}`;
  const [counted, multiplier] = name === 'Pair' ? [[dice[1], dice[1]], MULTIPLIERS.pair]
    : [dice, name === 'Straight' ? MULTIPLIERS.straight : MULTIPLIERS.three];
  const factors = [...(multiplier === 1 ? [] : [multiplier]), ...twin];
  const added = counted.join(' + ');
  return factors.length ? `(${added})${times(factors)}` : added;
}

// Such as "(3 + 4 + 5) × 2 = 24", "6 × 2 = 12", or just "6".
export function damageFormula(fight) {
  const terms = damageTerms(fight).replace('highest die', score(fight.dice).damage);
  const total = `${attackDamage(fight)}`;
  // A highest die without Twin is already the total, so it isn't written twice.
  return terms === total ? total : `${terms} = ${total}`;
}

export function attack(fight, rng = Math.random) {
  if (fight.over) return fight;
  const dealt = attackDamage(fight);
  const formula = damageTerms(fight);
  const afterBlow = Math.max(0, fight.shadowHealth - dealt);
  if (!afterBlow) return { ...fight, twin: false, shadowHealth: 0, over: 'win', last: { ...wonAtOnce(dealt), formula } };
  const { dice, plus } = LEVELS[fight.level];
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
  return { ...next, dice: roll(rng), rerolls: fullRerolls() };
}

// --- progress ---

const zeros = keys => Object.fromEntries(keys.map(key => [key, 0]));

export function newProgress() {
  return {
    ingredients: { ...zeros(Object.keys(INGREDIENTS)), herb: STARTER_HERBS },
    pieces: zeros(Object.keys(RECIPES)),
    potions: zeros(Object.keys(RECIPES)),
    won: {}, // place id -> true
    xp: 0,
  };
}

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
  for (const [id, won] of Object.entries(data?.won ?? {})) if (won === true) progress.won[id] = true;
  // Saves from before XP get it for the places already won.
  progress.xp = Number.isInteger(data?.xp) && data.xp >= 0 ? data.xp
    : Object.keys(progress.won).reduce((total, id) => total + XP_PER_WIN[shadowLevel(id)], 0);
  return progress;
}

export const isWon = (progress, id) => progress.won[id] === true;

// playerPos is [lon, lat], or null while it isn't known.
export function canFight(progress, place, playerPos) {
  return !isWon(progress, place.id) && !!playerPos && distanceM(playerPos, [place.lon, place.lat]) <= ACTION_RADIUS_M;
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

// Returns { progress, reward }; reward is null if the place was already won.
export function applyWin(progress, place, rng = Math.random) {
  if (isWon(progress, place.id)) return { progress, reward: null };
  const ingredient = ingredientFor(place, rng);
  const xp = XP_PER_WIN[shadowLevel(place.id)];
  const next = {
    ...progress,
    won: { ...progress.won, [place.id]: true },
    ingredients: { ...progress.ingredients, [ingredient]: progress.ingredients[ingredient] + 1 },
    xp: progress.xp + xp,
  };
  const { level } = playerLevel(next.xp);
  const reward = { ingredient, piece: null, newRecipe: null, xp, newLevel: level > playerLevel(progress.xp).level ? level : null };
  const unfinished = searching(progress);
  if (unfinished.length && rng() < PIECE_CHANCE) {
    reward.piece = pick(unfinished, rng);
    next.pieces = { ...progress.pieces, [reward.piece]: progress.pieces[reward.piece] + 1 };
    if (knowsRecipe(next, reward.piece)) reward.newRecipe = reward.piece;
  }
  return { progress: next, reward };
}

// Rewards a fight that has just been won, whether by an attack, a potion or Mirror.
export function claimWin(progress, fight, place, rng = Math.random) {
  return fight.over === 'win' ? applyWin(progress, place, rng) : { progress, reward: null };
}
