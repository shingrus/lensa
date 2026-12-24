// Run from server/: node --test web/game.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from './game.js';
import * as m from './monster.js';

// An rng that returns the given numbers in turn.
const seq = (...values) => { let i = 0; return () => { assert.ok(i < values.length, 'rng used too often'); return values[i++]; }; };
const face = d => (d - 1) / 6 + 0.01;
const faces = (...dice) => seq(...dice.map(face));
const withDice = (level, dice, potions = {}, player = 1) => ({ ...g.newFight(level, potions, Math.random, player), dice });
// Every roll of this many dice.
const rolls = count => count ? rolls(count - 1).flatMap(dice => [1, 2, 3, 4, 5, 6].map(d => [...dice, d])) : [[]];
// All the XP it takes to reach a level.
const totalXp = level => Array.from({ length: level - 1 }, (_, i) => g.levelCost(i + 1)).reduce((a, b) => a + b, 0);
const lit = (light, more = {}) => ({ ...g.newProgress(), places: { 1: { light } }, ...more });
const won = (level, more = {}) => ({ level, practice: false, over: 'win', ...more });
const DAY = '2026-12-23';
const keys = Object.keys(g.RECIPES);
const counts = (given = {}) => ({ ...Object.fromEntries(keys.map(k => [k, 0])), ...given });
const allPieces = () => Object.fromEntries(keys.map(k => [k, g.RECIPES[k].pieces]));
const stocked = () => ({ ...g.newProgress(), ingredients: { herb: 2, water: 2, stone: 2, ink: 2 }, pieces: allPieces() });

test('each hand with 3, 4 and 5 dice', () => {
  // Damage is the sum of all the dice plus the hand's bonus.
  const rows = [
    [[1, 2, 4], 'No hand', 0, 7], // not a straight
    [[1, 1, 6], 'Pair', 10, 8],
    [[1, 2, 3], 'Straight', 25, 6],
    [[6, 4, 5], 'Straight', 25, 15],
    [[6, 6, 6], 'Three of a kind', 45, 18],
    [[6, 1, 3, 2], 'No hand', 0, 12],
    [[5, 2, 5, 1], 'Pair', 10, 13],
    [[2, 6, 2, 6], 'Two pairs', 25, 16],
    [[4, 1, 4, 4], 'Three of a kind', 45, 13],
    [[4, 2, 1, 3], 'Straight', 60, 10],
    [[3, 3, 3, 3], 'Four of a kind', 100, 12],
    [[1, 2, 4, 5, 6], 'No hand', 0, 18],
    [[1, 2, 3, 4, 6], 'No hand', 0, 16], // four in a row is not enough with five dice
    [[1, 3, 3, 4, 6], 'Pair', 10, 17],
    [[6, 2, 2, 6, 1], 'Two pairs', 25, 17],
    [[5, 5, 1, 5, 2], 'Three of a kind', 45, 18],
    [[2, 3, 4, 5, 6], 'Straight', 60, 20],
    [[2, 6, 2, 6, 2], 'Full house', 75, 18],
    [[4, 4, 1, 4, 4], 'Four of a kind', 100, 17],
    [[6, 6, 6, 6, 6], 'Five of a kind', 125, 30],
  ];
  for (const [dice, name, bonus, total] of rows) {
    assert.deepEqual(g.score(dice), { name, bonus, damage: total + bonus }, dice.join(''));
  }
});

test('no roll of a better hand does less than any roll of a worse one, for every number of dice', () => {
  for (const count of [3, 4, 5]) {
    const range = {};
    for (const dice of rolls(count)) {
      const { name, damage } = g.score(dice);
      const [low, high] = range[name] ?? [damage, damage];
      range[name] = [Math.min(low, damage), Math.max(high, damage)];
    }
    // With three dice a straight is easier than three of a kind, and is worth less.
    const order = ['No hand', 'Pair', 'Two pairs', ...(count === 3 ? ['Straight', 'Three of a kind'] : ['Three of a kind', 'Straight']),
      'Full house', 'Four of a kind', 'Five of a kind'].filter(name => range[name]);
    assert.equal(order.length, Object.keys(range).length);
    order.slice(1).forEach((name, i) => assert.ok(range[name][0] >= range[order[i]][1], `${count} dice: ${name} over ${order[i]}`));
  }
});

test('the Shadow table', () => {
  assert.equal(g.MAX_SHADOW, 22);
  assert.deepEqual(g.shadow(1), { health: 25, dice: 1, plus: 0 });
  assert.deepEqual(g.shadow(22), { health: 524, dice: 5, plus: 18 });
});

test('ingredient by place', () => {
  const by = (category, kind = 'x=y') => g.ingredientFor({ category, kind }, seq());
  assert.equal(by('nature'), 'herb');
  assert.equal(by('food'), 'water');
  assert.equal(by('landmark'), 'stone');
  assert.equal(by('culture'), 'ink');
  for (const category of ['landmark', 'nature', 'culture', 'civic']) assert.equal(by(category, 'amenity=fountain'), 'water');
  assert.equal(g.fixedIngredient({ category: 'sport', kind: 'x=y' }), null);
  assert.equal(g.ingredientFor({ category: 'civic' }, seq(0)), 'herb');
  assert.equal(g.ingredientFor({ category: 'transit' }, seq(0.99)), 'ink');
});

test('the recipe table', () => {
  assert.deepEqual(keys, ['tonic', 'fire', 'haze', 'ember', 'wind', 'stone', 'tide', 'mirror', 'twin', 'elixir', 'thunder', 'titan', 'fate']);
  assert.deepEqual(keys.map(k => g.RECIPES[k].pieces), [0, 0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4]);
  const sets = keys.map(k => JSON.stringify(Object.keys(g.INGREDIENTS).map(i => g.RECIPES[k].needs[i] ?? 0)));
  assert.equal(new Set(sets).size, keys.length);
  for (const k of keys) assert.ok(g.RECIPES[k].icon && g.RECIPES[k].effect);
});

test('brewing costs what the recipe says, duplicates included', () => {
  for (const potion of keys) {
    const after = g.brew(stocked(), potion);
    assert.equal(after.potions[potion], 1);
    for (const i of Object.keys(g.INGREDIENTS)) assert.equal(after.ingredients[i], 2 - (g.RECIPES[potion].needs[i] ?? 0), `${potion} ${i}`);
  }
  const one = { ...stocked(), ingredients: { herb: 1, water: 1, stone: 1, ink: 1 } };
  assert.equal(g.brew(one, 'tonic'), one); // needs 2 herb
});

test('brewing needs the ingredients and the recipe', () => {
  const empty = { ...g.newProgress(), ingredients: { herb: 0, water: 0, stone: 0, ink: 0 } };
  assert.equal(g.brew(empty, 'fire'), empty);
  assert.ok(!g.canBrewAny(empty));
  const locked = { ...stocked(), pieces: counts({ wind: 1 }) };
  assert.equal(g.brew(locked, 'wind'), locked);
  assert.equal(g.brew(locked, 'stone'), locked);
  assert.equal(g.brew(locked, 'fire').potions.fire, 1);
});

test('a new game can brew a Tonic, and nothing else', () => {
  const start = g.newProgress();
  assert.deepEqual(keys.filter(k => g.canBrew(start, k)), ['tonic']);
  const after = g.brew(start, 'tonic');
  assert.equal(after.potions.tonic, 1);
  assert.equal(after.ingredients.herb, 0);
  assert.ok(!g.canBrewAny(after));
});

test('recipe pieces drop half the time, for the first 3 unfinished recipes only', () => {
  const place = { id: 1, category: 'nature' };
  assert.equal(g.claimWin(g.newProgress(), won(1), place, seq(0.5)).reward.piece, null);
  assert.deepEqual(g.searching(g.newProgress()), ['haze', 'ember', 'wind']);
  for (const [r, piece] of [[0, 'haze'], [0.34, 'ember'], [0.99, 'wind']]) {
    assert.equal(g.claimWin(g.newProgress(), won(1), place, seq(0.49, r)).reward.piece, piece);
  }
  const part = g.claimWin(g.newProgress(), won(1), place, seq(0, 0.99));
  assert.equal(part.progress.pieces.wind, 1);
  assert.equal(part.reward.newRecipe, null);
  assert.equal(part.progress.ingredients.herb, 3);
  const last = g.claimWin(part.progress, won(1), { id: 2, category: 'nature' }, seq(0, 0.99));
  assert.equal(last.reward.newRecipe, 'wind');
  assert.deepEqual(g.searching(last.progress), ['haze', 'ember', 'stone']);
});

test('every recipe can be discovered, and then nothing more drops', () => {
  let progress = g.newProgress(), id = 0;
  while (g.searching(progress).length) progress = g.claimWin(progress, won(1), { id: ++id, category: 'nature' }, () => 0).progress;
  assert.equal(id, keys.reduce((total, k) => total + g.RECIPES[k].pieces, 0));
  assert.ok(keys.every(k => g.knowsRecipe(progress, k)));
  assert.equal(g.claimWin(progress, won(1), { id: ++id, category: 'nature' }, seq()).reward.piece, null);
});

test('the third real win lights the place to the Shadow level, and starts the count again', () => {
  const place = { id: 7, category: 'food' };
  const win = (progress, level, more) => g.claimWin(progress, won(level, more), place, seq(0.9));
  const first = win(g.newProgress(), 1);
  assert.deepEqual(first.progress.places, { 7: { beaten: 1 } });
  assert.deepEqual([first.reward.xp, first.reward.ingredient, first.progress.ingredients.water], [10, 'water', 1]);
  const second = win(first.progress, 1);
  assert.deepEqual(second.progress.places, { 7: { beaten: 2 } });
  assert.equal(g.lightOf(second.progress, 7), 0);
  const third = win(second.progress, 2);
  assert.deepEqual(third.progress.places, { 7: { light: 2 } });
  assert.equal(g.beatenOf(third.progress, 7), 0);
  assert.deepEqual([third.progress.xp, third.progress.ingredients.water], [40, 3]);
  assert.equal(g.waitingLevel(third.progress, 7), 3);
  const again = win(third.progress, 3);
  assert.deepEqual(again.progress.places, { 7: { light: 2, beaten: 1 } });
});

test('a loss, leaving and a practice win do not count towards the light', () => {
  const progress = { ...stocked(), places: { 1: { light: 2, beaten: 2 } } };
  const place = { id: 1, category: 'nature' };
  assert.deepEqual(g.claimLoss(progress, { ...won(3), over: 'lose' }).progress.places, progress.places);
  assert.deepEqual(g.claimWin(progress, { ...won(3), over: null }, place, seq()).progress.places, progress.places);
  assert.deepEqual(g.claimWin(progress, won(2, { practice: true }), place, seq(0.9)).progress.places, progress.places);
});

test('the count is restored, and a save without it starts at none', () => {
  const places = { 1: { beaten: 2 }, 2: { light: 4, beaten: 1, collected: DAY } };
  assert.deepEqual(g.restoreProgress({ places }).places, places);
  const old = g.restoreProgress({ places: { 1: { light: 4 } } });
  assert.equal(g.beatenOf(old, 1), 0);
  assert.equal(g.beatenOf(g.claimWin(old, won(5), { id: 1, category: 'food' }, seq(0.9)).progress, 1), 1);
  for (const beaten of [0, 3, -1, 1.5, '2']) assert.deepEqual(g.restoreProgress({ places: { 1: { beaten } } }).places, {});
});

test('the Shadow waiting at a place: a ladder, never below the player, two above at most', () => {
  const at = (light, level) => g.waitingLevel({ places: light ? { 1: { light } } : {}, xp: totalXp(level) }, 1);
  assert.equal(at(0, 1), 1);
  assert.equal(at(1, 1), 2);
  assert.equal(at(2, 1), 3);
  assert.equal(at(3, 1), 3); // cap at +2
  assert.equal(at(0, 8), 8); // never below the player
  assert.equal(at(3, 8), 8);
  assert.equal(at(8, 8), 9);
  assert.equal(at(10, 8), 10);
  assert.equal(at(19, 20), 20);
  assert.equal(at(20, 20), 21);
  assert.equal(at(21, 20), 22);
  assert.equal(at(22, 20), 22);
});

test('reach is 60 m', () => {
  const place = { id: 1, lat: 51.5, lon: -0.1 };
  const north = m => [-0.1, 51.5 + m / 6371008.8 * 180 / Math.PI];
  assert.ok(Math.abs(g.distanceM(north(100), [-0.1, 51.5]) - 100) < 0.01);
  assert.ok(g.canFight(place, north(59.9)));
  assert.ok(!g.canFight(place, north(60.1)));
  assert.ok(!g.canFight(place, null));
});

test('the lit summary counts the lit places and adds up their light', () => {
  const summary = places => g.litSummary({ ...g.newProgress(), places });
  assert.deepEqual(summary({}), { places: 0, light: 0 });
  assert.deepEqual(summary({ 1: { beaten: 2 } }), { places: 0, light: 0 });
  assert.deepEqual(summary({ 1: { light: 1 }, 2: { light: 4, beaten: 1 }, 3: { light: 7 } }), { places: 3, light: 12 });
  assert.deepEqual(summary({ 1: { light: 0 }, 2: { light: 3 }, 3: { beaten: 1 } }), { places: 1, light: 3 });
});

// This many places, all lit at level 1.
const litPlaces = count => ({ ...g.newProgress(), places: Object.fromEntries(Array.from({ length: count }, (_, i) => [i + 1, { light: 1 }])) });
const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
// Practises at place 1 at each of these times.
const practised = (progress, ...times) => times.reduce((p, t) => g.usePractice(p, 1, t), progress);

test('the practice pool is 3, plus 1 for every 5 lit places', () => {
  for (const [count, pool] of [[1, 3], [4, 3], [5, 4], [9, 4], [10, 5], [35, 10]]) {
    const progress = litPlaces(count);
    assert.equal(g.practicePool(progress), pool);
    assert.equal(g.practicesLeft(progress, NOW), pool);
    progress.places.a = { beaten: 2 }; // not lit, so it doesn't count
    progress.places.b = { beaten: 1 };
    assert.equal(g.practicePool(progress), pool);
  }
});

test('practice needs a lit place', () => {
  for (const dark of [g.newProgress(), { ...g.newProgress(), places: { 1: { beaten: 2 } } }]) {
    assert.ok(!g.canPractice(dark, 1, NOW));
    assert.equal(g.usePractice(dark, 1, NOW), dark);
  }
});

test('practice: 3 fights with 1 lit place, and each comes back an hour after it started', () => {
  const two = practised(lit(5), NOW, NOW + 1000);
  assert.equal(g.practicesLeft(two, NOW + 1000), 1);
  assert.equal(g.nextPracticeAt(two, NOW + 1000), null);
  const used = practised(two, NOW + 2000);
  assert.deepEqual(used.practices, [NOW, NOW + 1000, NOW + 2000]);
  assert.deepEqual(used.places, { 1: { light: 5 } });
  assert.ok(!g.canPractice(used, 1, NOW + 3000));
  assert.equal(g.usePractice(used, 1, NOW + 3000), used);
  assert.equal(g.nextPracticeAt(used, NOW + 3000), NOW + HOUR);
  assert.ok(!g.canPractice(used, 1, NOW + HOUR - 1));
  assert.equal(g.practicesLeft(used, NOW + HOUR), 1);
  assert.equal(g.nextPracticeAt(used, NOW + HOUR), null);
  assert.deepEqual(g.usePractice(used, 1, NOW + HOUR).practices, [NOW + 1000, NOW + 2000, NOW + HOUR]);
});

test('the practice pool is shared by all lit places', () => {
  let progress = practised(litPlaces(2), NOW, NOW);
  progress = g.usePractice(progress, 2, NOW);
  for (const id of [1, 2]) assert.ok(!g.canPractice(progress, id, NOW));
});

test('next practice when more were used than the pool holds', () => {
  const progress = { ...lit(1), practices: [NOW, NOW + 1, NOW + 2, NOW + 3, NOW + 4] };
  assert.equal(g.practicesLeft(progress, NOW + 5), 0);
  assert.equal(g.nextPracticeAt(progress, NOW + 5), NOW + 2 + HOUR);
});

test('a save without practices has them all, and junk in them is dropped', () => {
  const { practices: _, ...old } = lit(1);
  assert.equal(g.practicesLeft(old, NOW), 3);
  assert.deepEqual(g.usePractice(old, 1, NOW).practices, [NOW]);
  const restored = g.restoreProgress({ places: { 1: { light: 2, practiced: DAY } }, practices: [NOW, '5', null, NaN, Infinity, 7] });
  assert.deepEqual(restored.practices, [7, NOW]);
  assert.deepEqual(restored.places, { 1: { light: 2 } });
  for (const practices of [undefined, 5, 'x', {}]) assert.deepEqual(g.restoreProgress({ practices }).practices, []);
  const many = Array.from({ length: 60 }, (_, i) => i);
  assert.deepEqual(g.restoreProgress({ practices: many }).practices, many.slice(10));
});

test('a practice win gives a quarter of the XP, maybe an ingredient, and no piece or light', () => {
  const place = { id: 1, category: 'nature' };
  for (const [light, xp] of [[1, 3], [2, 5], [5, 13], [22, 55]]) {
    const progress = lit(light);
    const got = g.claimWin(progress, won(light, { practice: true }), place, seq(0.19));
    assert.deepEqual([got.reward.xp, got.reward.ingredient, got.reward.piece], [xp, 'herb', null]);
    assert.equal(got.progress.ingredients.herb, 3);
    assert.deepEqual(got.progress.places, progress.places);
    const none = g.claimWin(progress, won(light, { practice: true }), place, seq(0.2));
    assert.equal(none.reward.ingredient, null);
    assert.deepEqual(none.progress.ingredients, progress.ingredients);
    assert.equal(none.progress.xp, xp);
  }
});

test('daily ingredient: a lit place in reach, once a day', () => {
  const place = { id: 1, category: 'food', lat: 51.5, lon: -0.1 };
  const here = [-0.1, 51.5];
  for (const [light, amount] of [[1, 1], [4, 1], [5, 2], [9, 2], [10, 3], [22, 5]]) {
    const { progress, reward } = g.collectDaily(lit(light), place, here, DAY, seq());
    assert.deepEqual(reward, { ingredient: 'water', amount });
    assert.equal(progress.ingredients.water, amount);
    assert.equal(progress.places[1].collected, DAY);
    assert.equal(g.collectDaily(progress, place, here, DAY, seq()).progress, progress);
    assert.equal(g.collectDaily(progress, place, here, '2026-12-24', seq()).reward.amount, amount);
  }
  for (const [progress, pos] of [[g.newProgress(), here], [lit(3), [-0.1, 51.501]], [lit(3), null]]) {
    const result = g.collectDaily(progress, place, pos, DAY, seq());
    assert.equal(result.reward, null);
    assert.equal(result.progress, progress);
  }
});

test('a turn: two rerolls at level 1, shared by all the dice', () => {
  let fight = g.newFight(1, {}, faces(1, 2, 4));
  assert.deepEqual(fight.dice, [1, 2, 4]);
  assert.equal(fight.rerolls, 2);
  assert.equal(fight.health, 20);
  for (const bad of [-1, 3, 1.5, undefined, [0]]) assert.equal(g.reroll(fight, bad, seq()), fight);
  fight = g.reroll(fight, 0, faces(5));
  fight = g.reroll(fight, 0, faces(3)); // the same die as often as the counter allows
  assert.deepEqual(fight.dice, [3, 2, 4]);
  assert.equal(fight.rerolls, 0);
  for (const i of [0, 1, 2]) assert.equal(g.reroll(fight, i, seq()), fight);
});

test('the player level gives the dice, rerolls, health and damage bonus', () => {
  const fight = g.newFight(9, {}, faces(1, 2, 3, 4, 5), 14);
  assert.deepEqual([fight.dice.length, fight.rerolls, fight.health, fight.maxHealth, fight.bonus], [5, 4, 60, 60, 20]);
  assert.equal(fight.shadowHealth, 271);
  const next = g.attack(g.reroll(fight, 0, faces(1)), faces(1, 1, 6, 5, 4, 3, 2));
  assert.deepEqual([next.dice.length, next.rerolls], [5, 4]);
  assert.equal(next.shadowHealth, 271 - (15 + 60 + 20));
});

test('the Shadow hits back, then a new turn starts', () => {
  const fight = g.attack({ ...withDice(6, [5, 5, 1]), rerolls: 0 }, faces(4, 3, 1, 1, 1));
  assert.equal(fight.shadowHealth, 227 - 21);
  assert.equal(fight.health, 13);
  assert.deepEqual(fight.last, { dealt: 21, formula: '5 + 5 + 1 + 10 pair', taken: 7, blocked: false, shadowDice: [4, 3], plus: 0 });
  assert.equal(fight.rerolls, 2);
  assert.deepEqual(fight.dice, [1, 1, 1]);
  assert.equal(fight.over, null);
});

test('winning: no hit back, and nothing more can be done', () => {
  const fight = g.attack({ ...withDice(1, [6, 6, 6], { wind: 1 }), shadowHealth: 50 }, seq());
  assert.equal(fight.over, 'win');
  assert.equal(fight.shadowHealth, 0);
  assert.equal(fight.health, 20);
  assert.deepEqual(fight.last.shadowDice, []); // seq() above: no roll
  assert.equal(g.attack(fight), fight);
  assert.equal(g.reroll(fight, 0), fight);
  assert.equal(g.usePotion(fight, 'wind'), fight);
});

test('losing: health stops at 0', () => {
  const fight = g.attack({ ...withDice(13, [1, 2, 4]), health: 3 }, faces(1, 1, 1)); // no new dice for the player
  assert.equal(fight.over, 'lose');
  assert.equal(fight.health, 0);
});

test('Fire sets one die', () => {
  const fight = withDice(1, [1, 2, 4], { fire: 1 });
  const after = g.usePotion(fight, 'fire', { index: 2, value: 3 });
  assert.deepEqual(after.dice, [1, 2, 3]);
  assert.deepEqual(after.potions, { fire: 0 });
  for (const bad of [{ index: 0, value: 0 }, { index: 0, value: 7 }, { index: 0, value: 1.5 }, { index: 3, value: 3 }, {}]) {
    assert.equal(g.usePotion(fight, 'fire', bad), fight);
  }
  assert.equal(g.usePotion(fight, 'wind'), fight); // not brought
});

test('Wind adds two rerolls to the counter, this turn only', () => {
  const start = g.reroll(withDice(6, [1, 2, 4], { wind: 1 }), 1, faces(2));
  const fight = g.usePotion(start, 'wind');
  assert.equal(fight.rerolls, 3);
  assert.equal(g.usePotion(fight, 'wind'), fight); // used up
  assert.equal(g.attack(fight, faces(1, 1, 1, 1, 1)).rerolls, 2);
  assert.equal(g.usePotion({ ...start, rerolls: 0 }, 'wind').rerolls, 2);
});

test('Stone blocks one hit and cannot be stacked', () => {
  let fight = g.usePotion(withDice(6, [1, 2, 4], { stone: 2 }), 'stone');
  assert.equal(g.usePotion(fight, 'stone'), fight);
  fight = g.attack(fight, faces(6, 5, 1, 1, 1));
  assert.equal(fight.health, 20);
  assert.equal(fight.last.taken, 0);
  assert.deepEqual(fight.last.shadowDice, [6, 5]);
  assert.ok(fight.last.blocked);
  assert.ok(!fight.stone);
  assert.equal(g.usePotion(fight, 'stone').stone, true);
  assert.equal(g.attack(fight, faces(4, 3, 1, 1, 1)).health, 13);
});

test('Tonic and Elixir restore health, but not above the maximum or at full health', () => {
  const full = withDice(1, [1, 2, 4], { tonic: 1, elixir: 1 });
  assert.equal(g.usePotion(full, 'tonic'), full);
  assert.equal(g.usePotion(full, 'elixir'), full);
  assert.equal(g.usePotion({ ...full, health: 5 }, 'tonic').health, 11);
  const nearly = g.usePotion({ ...full, health: 18 }, 'tonic');
  assert.equal(nearly.health, 20);
  assert.deepEqual(nearly.potions, { tonic: 0, elixir: 1 });
  assert.equal(g.usePotion({ ...full, health: 1 }, 'elixir').health, 20);
});

test('Haze halves the next hit, rounded down', () => {
  let fight = g.usePotion(withDice(6, [1, 2, 4], { haze: 2 }), 'haze');
  assert.equal(g.usePotion(fight, 'haze'), fight);
  fight = g.attack(fight, faces(4, 3, 1, 2, 4));
  assert.deepEqual(fight.last, { dealt: 7, formula: '1 + 2 + 4', taken: 3, blocked: false, shadowDice: [4, 3], plus: 0, halved: true });
  assert.equal(fight.health, 17);
  assert.equal(g.attack(fight, faces(4, 3, 1, 2, 4)).health, 10); // gone
});

test('Ember and Thunder hit at once, and can win', () => {
  const fight = withDice(2, [1, 2, 4], { ember: 1, thunder: 1 });
  assert.equal(g.usePotion(fight, 'ember').shadowHealth, 35 - 8);
  assert.equal(g.usePotion(fight, 'thunder').shadowHealth, 35 - 20);
  const place = { id: 1, category: 'nature' };
  for (const [potion, health] of [['ember', 8], ['thunder', 3]]) {
    const over = g.usePotion({ ...withDice(1, [1, 2, 4], { [potion]: 1 }), shadowHealth: health }, potion);
    assert.equal(over.over, 'win');
    assert.equal(over.health, 20); // no hit back
    assert.deepEqual(over.last.shadowDice, []);
    const { progress, reward } = g.claimWin(g.newProgress(), over, place, seq(0.9));
    assert.equal(reward.xp, 10);
    assert.equal(g.beatenOf(progress, place.id), 1);
  }
  assert.equal(g.claimWin(g.newProgress(), fight, place, seq()).reward, null); // not over
});

test('Tide rolls all dice again without using rerolls; Fate makes them all 6', () => {
  const start = { ...withDice(1, [1, 2, 4], { tide: 1, fate: 1 }), rerolls: 1 };
  const tide = g.usePotion(start, 'tide', {}, faces(5, 5, 3));
  assert.deepEqual(tide.dice, [5, 5, 3]);
  assert.equal(tide.rerolls, 1);
  assert.deepEqual(g.usePotion(start, 'fate').dice, [6, 6, 6]);
  const five = withDice(1, [1, 2, 4, 1, 2], { tide: 1, fate: 1 }, 10);
  assert.deepEqual(g.usePotion(five, 'tide', {}, faces(5, 5, 3, 2, 1)).dice, [5, 5, 3, 2, 1]);
  assert.deepEqual(g.usePotion(five, 'fate').dice, [6, 6, 6, 6, 6]);
});

test('Fire can set the fifth die', () => {
  const fight = withDice(1, [1, 2, 4, 1, 2], { fire: 1 }, 10);
  assert.deepEqual(g.usePotion(fight, 'fire', { index: 4, value: 6 }).dice, [1, 2, 4, 1, 6]);
});

test('Mirror returns what the Shadow takes from you', () => {
  let fight = g.usePotion(withDice(6, [1, 2, 4], { mirror: 2 }), 'mirror');
  assert.equal(g.usePotion(fight, 'mirror'), fight);
  fight = g.attack(fight, faces(4, 3, 1, 2, 4));
  assert.equal(fight.health, 13);
  assert.equal(fight.shadowHealth, 227 - 7 - 7);
  assert.equal(fight.last.mirrored, 7);
  assert.ok(!fight.mirror);
});

test('Stone goes first, leaving Haze and Mirror for the next hit that lands', () => {
  let fight = withDice(6, [1, 2, 4], { stone: 1, haze: 1, mirror: 1 });
  for (const potion of ['stone', 'haze', 'mirror']) fight = g.usePotion(fight, potion);
  fight = g.attack(fight, faces(6, 6, 1, 2, 4));
  assert.deepEqual([fight.health, fight.shadowHealth, fight.stone, fight.haze, fight.mirror], [20, 220, false, true, true]);
  fight = g.attack(fight, faces(4, 3, 1, 2, 4));
  assert.deepEqual([fight.health, fight.shadowHealth, fight.haze, fight.mirror], [17, 210, false, false]);
  assert.equal(fight.last.mirrored, 3); // the halved amount
});

test('a Mirror kill wins, unless the same hit takes you down', () => {
  const start = g.usePotion({ ...withDice(6, [1, 2, 4], { mirror: 1 }), shadowHealth: 14 }, 'mirror');
  const over = g.attack(start, faces(4, 3)); // no new dice
  assert.equal(over.over, 'win');
  assert.equal(over.shadowHealth, 0);
  assert.equal(g.claimWin(g.newProgress(), over, { id: 2, category: 'food' }, seq(0.9)).reward.xp, 60);
  const lost = g.attack({ ...start, health: 7 }, faces(4, 3));
  assert.equal(lost.over, 'lose');
});

test('Twin doubles one attack, level bonus included', () => {
  let fight = g.usePotion(withDice(13, [5, 5, 1], { twin: 2 }, 4), 'twin');
  assert.equal(g.usePotion(fight, 'twin'), fight);
  assert.equal(g.attackDamage(fight), (11 + 10 + 2) * 2);
  fight = g.attack(fight, faces(1, 1, 1, 5, 5, 1));
  assert.equal(fight.last.dealt, 46);
  assert.equal(fight.shadowHealth, 395 - 46);
  assert.equal(g.attackDamage(fight), 23);
  assert.ok(!fight.twin);
});

test('the damage formula', () => {
  const rows = [
    [[6, 2, 2], 1, false, '6 + 2 + 2 + 10 pair = 20'],
    [[6, 2, 2], 2, false, '6 + 2 + 2 + 10 pair + 1 level = 21'],
    [[6, 2, 2], 2, true, '(6 + 2 + 2 + 10 pair + 1 level) × 2 = 42'],
    [[6, 5, 3], 1, false, '6 + 5 + 3 = 14'],
    [[6, 5, 3], 6, false, '6 + 5 + 3 + 4 level = 18'],
    [[6, 5, 3], 1, true, '(6 + 5 + 3) × 2 = 28'],
    [[3, 5, 4], 1, false, '3 + 5 + 4 + 25 straight = 37'],
    [[2, 6, 2, 6], 1, false, '2 + 6 + 2 + 6 + 25 two pairs = 41'],
    [[2, 6, 2, 6, 2], 1, false, '2 + 6 + 2 + 6 + 2 + 75 full house = 93'],
  ];
  for (const [dice, player, twin, formula] of rows) {
    assert.equal(g.damageFormula({ ...withDice(1, dice, {}, player), twin }), formula);
  }
});

test('the damage formula always ends in the attack damage', () => {
  for (const count of [3, 4, 5]) for (const dice of rolls(count)) for (const bonus of [0, 4]) for (const twin of [false, true]) {
    const fight = { dice, bonus, twin };
    const formula = g.damageFormula(fight);
    assert.equal(Number(formula.split('= ').at(-1)), g.attackDamage(fight), formula);
  }
});

test('an attack keeps the formula it used, whether the fight goes on or is won', () => {
  const rows = [
    [[5, 1, 5], 1, false, '5 + 1 + 5 + 10 pair'],
    [[4, 4, 4], 4, false, '4 + 4 + 4 + 45 three of a kind + 2 level'],
    [[2, 6, 4], 1, false, '2 + 6 + 4'],
    [[2, 6, 4], 1, true, '(2 + 6 + 4) × 2'],
    [[2, 6, 4], 4, false, '2 + 6 + 4 + 2 level'],
  ];
  for (const [dice, player, twin, formula] of rows) {
    const fight = { ...withDice(13, dice, {}, player), twin, health: 99 };
    assert.equal(g.attack(fight, faces(1, 1, 1, 1, 2, 4)).last.formula, formula);
    const over = g.attack({ ...fight, shadowHealth: 1 }, faces());
    assert.equal(over.over, 'win');
    assert.equal(over.last.formula, formula);
  }
});

test('Titan adds max health and health for this fight', () => {
  const fight = g.usePotion({ ...withDice(1, [1, 2, 4], { titan: 1 }), health: 4 }, 'titan');
  assert.deepEqual([fight.health, fight.maxHealth], [14, 30]);
});

test('any number of potions can be used in one fight, without changing the counts given', () => {
  const given = { ember: 4, fire: 1 };
  let fight = g.newFight(3, given);
  for (let i = 0; i < 4; i++) fight = g.usePotion(fight, 'ember');
  fight = g.usePotion(fight, 'fire', { index: 0, value: 6 });
  assert.equal(fight.shadowHealth, 60 - 4 * 8);
  assert.deepEqual(fight.potions, { ember: 0, fire: 0 });
  assert.equal(g.usePotion(fight, 'ember'), fight);
  assert.deepEqual(given, { ember: 4, fire: 1 });
  assert.deepEqual(g.newFight(1).potions, {});
});

test('a potion with a count of 0 cannot be used', () => {
  const fight = withDice(1, [1, 2, 4], { wind: 0 });
  assert.ok(!g.canUse(fight, 'wind'));
  assert.equal(g.usePotion(fight, 'wind'), fight);
});

test('spending a potion', () => {
  const progress = { ...g.newProgress(), potions: counts({ fire: 1 }) };
  assert.equal(g.spendPotion(progress, 'fire').potions.fire, 0);
  assert.equal(g.spendPotion(progress, 'wind'), progress);
});

test('saved progress is restored, and junk gives a new game', () => {
  const progress = { ...stocked(), places: { 5: { light: 3, collected: DAY }, 6: { light: 22 } }, practices: [1, 2] };
  assert.deepEqual(g.restoreProgress(JSON.parse(JSON.stringify(progress))), progress);
  for (const junk of [null, 'x', 3, [], { potions: { fire: '2' }, won: null, places: null, xp: -5 },
    { places: { 1: null, 2: { light: 0 }, 3: { light: 23 }, 4: { light: '2' } } }]) {
    assert.deepEqual(g.restoreProgress(junk), g.newProgress());
  }
  assert.deepEqual(g.restoreProgress({ places: { 1: { light: 2, collected: 'today' } } }).places, { 1: { light: 2 } });
});

test('an old save keeps what it has, lights its won places at level 1 and gets no starting herbs', () => {
  const old = { ingredients: { herb: 0, water: 4, stone: 0, ink: 1 }, pieces: { wind: 3, stone: 1 }, potions: { fire: 2, wind: 1, stone: 0 }, won: { 5: true, 6: false }, xp: 40 };
  const progress = g.restoreProgress(old);
  assert.deepEqual(progress.ingredients, old.ingredients);
  assert.deepEqual(progress.potions, counts({ fire: 2, wind: 1 }));
  assert.deepEqual(progress.pieces, counts({ wind: 2, stone: 1 }));
  assert.deepEqual([progress.places, progress.xp], [{ 5: { light: 1 } }, 40]);
  assert.ok(!('won' in progress));
  assert.equal(g.restoreProgress({ ingredients: {} }).ingredients.herb, 0);
});

test('a save without valid xp gets it from its won places', () => {
  const places = { 1: true, 2: true, 3: true };
  for (const xp of [undefined, -1, 1.5, '40']) assert.equal(g.restoreProgress({ won: places, xp }).xp, 30);
  assert.equal(g.restoreProgress({ won: places, xp: 5 }).xp, 5);
});

test('the level table', () => {
  assert.equal(g.MAX_LEVEL, 20);
  assert.deepEqual(g.PLAYER_LEVELS.map(row => row.join(' ')), [
    '3 2 20 0', '3 2 23 1', '3 3 23 1', '3 3 26 2', '4 3 26 2', '4 3 29 4', '4 4 29 4', '4 4 33 6', '4 4 37 8', '5 4 37 8',
    '5 4 42 11', '5 4 47 14', '5 4 53 17', '5 4 60 20', '5 5 60 20', '5 5 68 23', '5 5 77 26', '5 5 87 29', '5 5 98 32', '5 5 111 35',
  ]);
  assert.deepEqual(g.levelStats(5), { dice: 4, rerolls: 3, health: 26, damage: 2 });
  assert.equal(g.levelGains(2), '+3 health, +1 damage');
  assert.equal(g.levelGains(3), '+1 reroll');
  assert.equal(g.levelGains(5), '4th die');
  assert.equal(g.levelGains(10), '5th die');
  assert.equal(g.levelGains(4, 2), '+1 reroll, +3 health, +1 damage');
});

test('XP costs come from the table, up to level 20', () => {
  assert.equal(g.LEVEL_COSTS.length, g.MAX_LEVEL - 1);
  assert.deepEqual([1, 2, 19].map(g.levelCost), [15, 80, 2805]);
  assert.deepEqual(g.playerLevel(0), { level: 1, into: 0, needed: 15 });
  assert.deepEqual(g.playerLevel(14), { level: 1, into: 14, needed: 15 });
  assert.deepEqual(g.playerLevel(15), { level: 2, into: 0, needed: 80 });
  assert.deepEqual(g.playerLevel(95), { level: 3, into: 0, needed: 175 });
  assert.equal(totalXp(20), 21760);
  assert.deepEqual(g.playerLevel(21759), { level: 19, into: 2804, needed: 2805 });
  assert.deepEqual(g.playerLevel(21760), { level: 20, into: 0, needed: 0 });
  assert.deepEqual(g.playerLevel(99999), { level: 20, into: 0, needed: 0 });
});

test('a win gives 10 XP a Shadow level, and says what a level-up gave', () => {
  const place = { id: 1, category: 'nature' };
  assert.deepEqual([3, 22].map(level => g.claimWin(stocked(), won(level), place, seq()).reward.xp), [30, 220]);
  const { reward } = g.claimWin({ ...stocked(), xp: 5 }, won(1), place, seq());
  assert.deepEqual([reward.newLevel, reward.gained], [2, '+3 health, +1 damage']);
  assert.equal(g.claimWin(stocked(), won(1), place, seq()).reward.newLevel, null);
});

test('a lost real fight gives a fifth of the XP of a win, rounded up, and nothing else', () => {
  const lost = (level, extra = {}) => ({ ...won(level, extra), over: 'lose' });
  for (const [level, xp] of [[1, 2], [2, 4], [3, 6], [19, 38]]) {
    const progress = { ...stocked(), xp: 100 };
    const got = g.claimLoss(progress, lost(level));
    assert.deepEqual(got.reward, { xp, newLevel: null, gained: null });
    assert.deepEqual(got.progress, { ...progress, xp: 100 + xp });
  }
  const up = g.claimLoss({ ...stocked(), xp: 13 }, lost(1)).reward;
  assert.deepEqual([up.newLevel, up.gained], [2, '+3 health, +1 damage']);
});

test('leaving a fight and losing a practice fight give no XP', () => {
  for (const fight of [{ ...won(3), over: null }, { ...won(3, { practice: true }), over: 'lose' }]) {
    const progress = stocked();
    const got = g.claimLoss(progress, fight);
    assert.deepEqual([got.progress, got.reward], [progress, null]);
    assert.equal(g.claimWin(progress, fight, { id: 1, category: 'nature' }, seq()).reward, null);
  }
});

test("the Shadow's hit is its dice plus its bonus, by level", () => {
  for (const [level, count, plus, low, high] of [[1, 1, 0, 1, 6], [6, 2, 0, 2, 12], [13, 3, 3, 6, 21]]) {
    assert.equal(g.hitRange(level), `${low}–${high}`);
    for (const [value, taken] of [[1, low], [6, high]]) {
      const hit = Array(count).fill(value);
      const fight = g.attack({ ...withDice(level, [1, 2, 4]), health: 99 }, faces(...hit, 2, 3, 4));
      assert.deepEqual(fight.last, { dealt: 7, formula: '1 + 2 + 4', taken, blocked: false, shadowDice: hit, plus });
      assert.equal(fight.health, 99 - taken);
      assert.deepEqual(fight.dice, [2, 3, 4]); // the Shadow rolled first
    }
  }
});

// 200 places on a grid about 50 m apart.
const nearby = Array.from({ length: 200 }, (_, i) => ({ lat: 51.5 + Math.floor(i / 20) * 0.00045, lon: -0.12 + (i % 20) * 0.0007 }));

test('a place always has the same monster, whatever else it says about itself', () => {
  for (const place of nearby.slice(0, 20)) {
    assert.deepEqual(m.monsterTraits({ ...place, id: 5, name: 'x' }, 2), m.monsterTraits({ ...place }, 2));
    assert.equal(m.monsterMarkup(m.monsterTraits(place, 2)), m.monsterMarkup(m.monsterTraits(place, 2)));
  }
  assert.deepEqual(m.monsterTraits({ lat: 51.500001, lon: -0.000001 }, 1), m.monsterTraits({ lat: 51.5, lon: 0 }, 1));
});

test('neighbouring places have different monsters', () => {
  const traits = nearby.map(place => m.monsterTraits(place, 1));
  assert.ok(new Set(traits.map(t => JSON.stringify(t))).size === 200);
  assert.ok(new Set(traits.map(t => [t.body, t.head, t.limbs, t.eyes, Math.floor(t.hue / 60)].join())).size > 160);
  assert.deepEqual(new Set(traits.map(t => t.body)), new Set(m.BODIES));
  assert.deepEqual(new Set(traits.map(t => t.eyes)), new Set([1, 2, 3, 4]));
});

test('names are letters only, and the level keeps the look but makes it meaner', () => {
  for (const place of nearby) {
    const [one, three] = [1, 3].map(level => m.monsterTraits(place, level));
    assert.match(one.name, /^[A-Z][a-z]+$/);
    for (const key of ['name', 'body', 'hue', 'eyes']) assert.equal(three[key], one[key]);
    assert.ok(['grin', 'fangs'].includes(three.mouth));
    assert.notEqual(three.head, 'none');
    for (const level of [1, 2, 3]) assert.doesNotMatch(m.monsterMarkup(m.monsterTraits(place, level)), /NaN|undefined|Infinity/);
  }
});

const spot = (id, more = {}) => ({ id, category: 'food', lon: -0.1 - id / 1000, lat: 51.5, ...more });
const at = id => [spot(id).lon, spot(id).lat];
// Three real wins at a place.
const light = (progress, place) => [1, 1, 1].reduce(p => g.claimWin(p, won(1), place, seq(0.9)).progress, progress);

test('the first place lit becomes the Base and stays it, and lit places remember where they are', () => {
  const two = g.claimWin(g.claimWin(g.newProgress(), won(1), spot(7), seq(0.9)).progress, won(1), spot(7), seq(0.9)).progress;
  assert.equal(two.base, undefined);
  const first = light(g.newProgress(), spot(7));
  assert.deepEqual(first.places[7], { light: 1, at: at(7) });
  assert.deepEqual(first.base, { id: 7, at: at(7) });
  const second = light(first, spot(3));
  assert.deepEqual(second.places[3].at, at(3));
  assert.deepEqual(second.base, first.base);
});

test('an old save learns where its lit places are, and takes the brightest as the Base', () => {
  const old = { ...g.newProgress(), places: { 2: { light: 1 }, 5: { light: 4 }, 9: { light: 4 }, 11: { light: 8 }, 12: { beaten: 2 } } };
  const next = g.rememberPlaces(old, new Map([9, 2, 5, 12, 13].map(id => [id, spot(id)])).values());
  assert.deepEqual(next.places, { 2: { light: 1, at: at(2) }, 5: { light: 4, at: at(5) }, 9: { light: 4, at: at(9) }, 11: { light: 8 }, 12: { beaten: 2 } });
  assert.deepEqual(next.base, { id: 5, at: at(5) }); // 11 is brighter, but nobody knows where it is
  assert.equal(g.rememberPlaces(next, [spot(2), spot(5)]), next);
  assert.deepEqual(g.rememberPlaces(next, [spot(11)]).base, next.base);
  assert.equal(g.rememberPlaces(old, []), old);
  const fresh = g.newProgress();
  assert.equal(g.rememberPlaces(fresh, [spot(1)]), fresh);
});

test('a channel runs from the Base to every other lit place that has a position', () => {
  const places = { 1: { light: 2, at: at(1) }, 2: { light: 5, at: at(2) }, 3: { light: 1 }, 4: { beaten: 1 } };
  assert.deepEqual(g.channels({ ...g.newProgress(), places }), []);
  assert.deepEqual(g.channels({ ...g.newProgress(), places, base: { id: 1, at: at(1) } }), [{ id: 2, from: at(1), to: at(2), light: 5 }]);
});

test('the Base can be moved to any other lit place, and the channels then start there', () => {
  const places = { 1: { light: 2, at: at(1) }, 2: { light: 5, at: at(2) }, 3: { light: 1 }, 4: { beaten: 1 } };
  const progress = { ...g.newProgress(), places, base: { id: 1, at: at(1) } };
  const moved = g.setBase(progress, spot(2));
  assert.deepEqual([moved.base, moved.places], [{ id: 2, at: at(2) }, places]);
  assert.deepEqual(g.channels(moved), [{ id: 1, from: at(2), to: at(1), light: 2 }]);
  assert.deepEqual(g.setBase(progress, spot(3)).places[3], { light: 1, at: at(3) });
  assert.deepEqual(progress.base, { id: 1, at: at(1) });
  for (const place of [spot(4), spot(8), spot(1), spot(2, { lon: NaN }), spot(2, { lat: undefined })]) assert.equal(g.setBase(progress, place), progress);
});

test('positions and the Base are restored, and malformed ones dropped', () => {
  const places = { 1: { light: 2, at: at(1) } };
  const saved = g.restoreProgress({ places, base: { id: 1, at: at(1) } });
  assert.deepEqual([saved.places, saved.base], [places, { id: 1, at: at(1) }]);
  for (const bad of [undefined, null, 'x', [], [1], [1, 2, 3], ['1', 2], [NaN, 2], [1, Infinity]]) {
    const got = g.restoreProgress({ places: { 1: { light: 2, at: bad } }, base: { id: 1, at: bad } });
    assert.deepEqual([got.places, 'base' in got], [{ 1: { light: 2 } }, false]);
  }
  for (const base of [null, 5, 'x', { at: at(1) }, { id: '1', at: at(1) }, { id: NaN, at: at(1) }]) {
    assert.equal('base' in g.restoreProgress({ base }), false);
  }
});
