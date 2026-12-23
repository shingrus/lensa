// Run from server/: node --test web/game.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from './game.js';
import * as m from './monster.js';

// An rng that returns the given numbers in turn.
const seq = (...values) => { let i = 0; return () => { assert.ok(i < values.length, 'rng used too often'); return values[i++]; }; };
const face = d => (d - 1) / 6 + 0.01;
const faces = (...dice) => seq(...dice.map(face));
const withDice = (level, dice, potions = {}) => ({ ...g.newFight(level, potions), dice });
const keys = Object.keys(g.RECIPES);
const counts = (given = {}) => ({ ...Object.fromEntries(keys.map(k => [k, 0])), ...given });
const allPieces = () => Object.fromEntries(keys.map(k => [k, g.RECIPES[k].pieces]));
const stocked = () => ({ ...g.newProgress(), ingredients: { herb: 2, water: 2, stone: 2, ink: 2 }, pieces: allPieces() });

test('every damage row', () => {
  const rows = [
    [[1, 2, 4], 'Nothing', 4], // not a straight
    [[6, 3, 1], 'Nothing', 6],
    [[1, 1, 6], 'Pair', 2],
    [[5, 2, 5], 'Pair', 10],
    [[3, 6, 6], 'Pair', 12],
    [[1, 2, 3], 'Straight', 12],
    [[4, 2, 3], 'Straight', 18],
    [[5, 3, 4], 'Straight', 24],
    [[6, 4, 5], 'Straight', 30],
    [[1, 1, 1], 'Three of a kind', 9],
    [[6, 6, 6], 'Three of a kind', 54],
  ];
  for (const [dice, name, damage] of rows) assert.deepEqual(g.score(dice), { name, damage }, dice.join(''));
});

test('level by id', () => {
  const counts = { 1: 0, 2: 0, 3: 0 };
  for (let id = 1; id <= 10000; id++) {
    assert.equal(g.shadowLevel(id), g.shadowLevel(id));
    counts[g.shadowLevel(id)]++;
  }
  assert.ok(Math.abs(counts[1] - 5000) < 200, `level 1: ${counts[1]}`);
  assert.ok(Math.abs(counts[2] - 3500) < 200, `level 2: ${counts[2]}`);
  assert.ok(Math.abs(counts[3] - 1500) < 200, `level 3: ${counts[3]}`);
  assert.deepEqual(g.LEVELS, { 1: { health: 30, dice: 1, plus: 1 }, 2: { health: 55, dice: 2, plus: 0 }, 3: { health: 80, dice: 2, plus: 1 } });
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
  assert.equal(g.applyWin(g.newProgress(), place, seq(0.5)).reward.piece, null);
  assert.deepEqual(g.searching(g.newProgress()), ['haze', 'ember', 'wind']);
  for (const [r, piece] of [[0, 'haze'], [0.34, 'ember'], [0.99, 'wind']]) {
    assert.equal(g.applyWin(g.newProgress(), place, seq(0.49, r)).reward.piece, piece);
  }
  const part = g.applyWin(g.newProgress(), place, seq(0, 0.99));
  assert.equal(part.progress.pieces.wind, 1);
  assert.equal(part.reward.newRecipe, null);
  assert.equal(part.progress.ingredients.herb, 3);
  const last = g.applyWin(part.progress, { id: 2, category: 'nature' }, seq(0, 0.99));
  assert.equal(last.reward.newRecipe, 'wind');
  assert.deepEqual(g.searching(last.progress), ['haze', 'ember', 'stone']);
});

test('every recipe can be discovered, and then nothing more drops', () => {
  let progress = g.newProgress(), id = 0;
  while (g.searching(progress).length) progress = g.applyWin(progress, { id: ++id, category: 'nature' }, () => 0).progress;
  assert.equal(id, keys.reduce((total, k) => total + g.RECIPES[k].pieces, 0));
  assert.ok(keys.every(k => g.knowsRecipe(progress, k)));
  assert.equal(g.applyWin(progress, { id: ++id, category: 'nature' }, seq()).reward.piece, null);
});

test('a won place gives nothing and cannot be fought again', () => {
  const place = { id: 7, category: 'food', lat: 51.5, lon: -0.1 };
  const before = g.newProgress();
  assert.ok(g.canFight(before, place, [-0.1, 51.5]));
  const { progress } = g.applyWin(before, place, seq(0.9));
  assert.ok(!g.canFight(progress, place, [-0.1, 51.5]));
  const again = g.applyWin(progress, place, seq());
  assert.equal(again.reward, null);
  assert.equal(again.progress, progress);
});

test('reach is 60 m', () => {
  const place = { id: 1, lat: 51.5, lon: -0.1 };
  const north = m => [-0.1, 51.5 + m / 6371008.8 * 180 / Math.PI];
  assert.ok(Math.abs(g.distanceM(north(100), [-0.1, 51.5]) - 100) < 0.01);
  assert.ok(g.canFight(g.newProgress(), place, north(59.9)));
  assert.ok(!g.canFight(g.newProgress(), place, north(60.1)));
  assert.ok(!g.canFight(g.newProgress(), place, null));
});

test('a turn: each die has its own two rerolls', () => {
  let fight = g.newFight(1, {}, faces(1, 2, 4));
  assert.deepEqual(fight.dice, [1, 2, 4]);
  assert.deepEqual(fight.rerolls, [2, 2, 2]);
  assert.equal(fight.health, 20);
  for (const bad of [-1, 3, 1.5, undefined, [0]]) assert.equal(g.reroll(fight, bad, seq()), fight);
  fight = g.reroll(fight, 0, faces(5));
  fight = g.reroll(fight, 0, faces(6));
  assert.deepEqual(fight.dice, [6, 2, 4]);
  assert.deepEqual(fight.rerolls, [0, 2, 2]);
  assert.equal(g.reroll(fight, 0, seq()), fight);
  fight = g.reroll(fight, 2, faces(1));
  assert.deepEqual(fight.dice, [6, 2, 1]);
  assert.deepEqual(fight.rerolls, [0, 2, 1]);
});

test('the Shadow hits back, then a new turn starts', () => {
  const fight = g.attack({ ...withDice(2, [5, 5, 1]), rerolls: [0, 0, 0] }, faces(4, 3, 1, 1, 1));
  assert.equal(fight.shadowHealth, 45);
  assert.equal(fight.health, 13);
  assert.deepEqual(fight.last, { dealt: 10, formula: '5 + 5', taken: 7, blocked: false, shadowDice: [4, 3], plus: 0 });
  assert.deepEqual(fight.rerolls, [2, 2, 2]);
  assert.deepEqual(fight.dice, [1, 1, 1]);
  assert.equal(fight.over, null);
});

test('winning: no hit back, and nothing more can be done', () => {
  const fight = g.attack(withDice(1, [6, 6, 6], { wind: 1 }), seq());
  assert.equal(fight.over, 'win');
  assert.equal(fight.shadowHealth, 0);
  assert.equal(fight.health, 20);
  assert.deepEqual(fight.last.shadowDice, []); // seq() above: no roll
  assert.equal(g.attack(fight), fight);
  assert.equal(g.reroll(fight, 0), fight);
  assert.equal(g.usePotion(fight, 'wind'), fight);
});

test('losing: health stops at 0', () => {
  const fight = g.attack({ ...withDice(3, [1, 2, 4]), health: 3 }, faces(1, 1)); // no new dice for the player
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

test('Wind gives every die one extra reroll, this turn only', () => {
  const start = g.reroll(withDice(2, [1, 2, 4], { wind: 1 }), 1, faces(2));
  const fight = g.usePotion(start, 'wind');
  assert.deepEqual(fight.rerolls, [3, 2, 3]);
  assert.equal(g.usePotion(fight, 'wind'), fight); // used up
  assert.deepEqual(g.attack(fight, faces(1, 1, 1, 1, 1)).rerolls, [2, 2, 2]);
});

test('Stone blocks one hit and cannot be stacked', () => {
  let fight = g.usePotion(withDice(2, [1, 2, 4], { stone: 2 }), 'stone');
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
  let fight = g.usePotion(withDice(2, [1, 2, 4], { haze: 2 }), 'haze');
  assert.equal(g.usePotion(fight, 'haze'), fight);
  fight = g.attack(fight, faces(4, 3, 1, 2, 4));
  assert.deepEqual(fight.last, { dealt: 4, formula: 'highest die', taken: 3, blocked: false, shadowDice: [4, 3], plus: 0, halved: true });
  assert.equal(fight.health, 17);
  assert.equal(g.attack(fight, faces(4, 3, 1, 2, 4)).health, 10); // gone
});

test('Ember and Thunder hit at once, and can win', () => {
  const fight = withDice(2, [1, 2, 4], { ember: 1, thunder: 1 });
  assert.equal(g.usePotion(fight, 'ember').shadowHealth, 47);
  assert.equal(g.usePotion(fight, 'thunder').shadowHealth, 35);
  const place = { id: idAt(1), category: 'nature' };
  for (const [potion, health] of [['ember', 8], ['thunder', 3]]) {
    const won = g.usePotion({ ...withDice(1, [1, 2, 4], { [potion]: 1 }), shadowHealth: health }, potion);
    assert.equal(won.over, 'win');
    assert.equal(won.health, 20); // no hit back
    assert.deepEqual(won.last.shadowDice, []);
    const { progress, reward } = g.claimWin(g.newProgress(), won, place, seq(0.9));
    assert.equal(reward.xp, 10);
    assert.ok(g.isWon(progress, place.id));
  }
  assert.equal(g.claimWin(g.newProgress(), fight, place, seq()).reward, null); // not over
});

test('Tide rolls all dice again without using rerolls; Fate makes them all 6', () => {
  const start = { ...withDice(1, [1, 2, 4], { tide: 1, fate: 1 }), rerolls: [0, 1, 2] };
  const tide = g.usePotion(start, 'tide', {}, faces(5, 5, 3));
  assert.deepEqual(tide.dice, [5, 5, 3]);
  assert.deepEqual(tide.rerolls, [0, 1, 2]);
  assert.deepEqual(g.usePotion(start, 'fate').dice, [6, 6, 6]);
});

test('Mirror returns what the Shadow takes from you', () => {
  let fight = g.usePotion(withDice(2, [1, 2, 4], { mirror: 2 }), 'mirror');
  assert.equal(g.usePotion(fight, 'mirror'), fight);
  fight = g.attack(fight, faces(4, 3, 1, 2, 4));
  assert.equal(fight.health, 13);
  assert.equal(fight.shadowHealth, 55 - 4 - 7);
  assert.equal(fight.last.mirrored, 7);
  assert.ok(!fight.mirror);
});

test('Stone goes first, leaving Haze and Mirror for the next hit that lands', () => {
  let fight = withDice(2, [1, 2, 4], { stone: 1, haze: 1, mirror: 1 });
  for (const potion of ['stone', 'haze', 'mirror']) fight = g.usePotion(fight, potion);
  fight = g.attack(fight, faces(6, 6, 1, 2, 4));
  assert.deepEqual([fight.health, fight.shadowHealth, fight.stone, fight.haze, fight.mirror], [20, 51, false, true, true]);
  fight = g.attack(fight, faces(4, 3, 1, 2, 4));
  assert.deepEqual([fight.health, fight.shadowHealth, fight.haze, fight.mirror], [17, 44, false, false]);
  assert.equal(fight.last.mirrored, 3); // the halved amount
});

test('a Mirror kill wins, unless the same hit takes you down', () => {
  const start = g.usePotion({ ...withDice(2, [1, 2, 4], { mirror: 1 }), shadowHealth: 11 }, 'mirror');
  const won = g.attack(start, faces(4, 3)); // no new dice
  assert.equal(won.over, 'win');
  assert.equal(won.shadowHealth, 0);
  assert.equal(g.claimWin(g.newProgress(), won, { id: idAt(2), category: 'food' }, seq(0.9)).reward.xp, 20);
  const lost = g.attack({ ...start, health: 7 }, faces(4, 3));
  assert.equal(lost.over, 'lose');
});

test('Twin doubles one attack', () => {
  let fight = g.usePotion(withDice(3, [5, 5, 1], { twin: 2 }), 'twin');
  assert.equal(g.usePotion(fight, 'twin'), fight);
  assert.equal(g.attackDamage(fight), 20);
  fight = g.attack(fight, faces(1, 1, 5, 5, 1));
  assert.equal(fight.last.dealt, 20);
  assert.equal(fight.shadowHealth, 60);
  assert.equal(g.attackDamage(fight), 10);
  assert.ok(!fight.twin);
});

test('the damage formula for every row, with and without Twin', () => {
  const rows = [
    [[5, 1, 5], '5 + 5 = 10', '(5 + 5) × 2 = 20'],
    [[4, 5, 3], '(3 + 4 + 5) × 2 = 24', '(3 + 4 + 5) × 2 × 2 = 48'],
    [[6, 6, 6], '(6 + 6 + 6) × 3 = 54', '(6 + 6 + 6) × 3 × 2 = 108'],
    [[2, 6, 4], 'highest die = 6', 'highest die 6 × 2 = 12'],
  ];
  for (const [dice, plain, doubled] of rows) {
    assert.equal(g.damageFormula(withDice(1, dice)), plain);
    assert.equal(g.damageFormula({ ...withDice(1, dice), twin: true }), doubled);
  }
});

test('the damage formula always ends in the attack damage', () => {
  const six = [1, 2, 3, 4, 5, 6];
  for (const a of six) for (const b of six) for (const c of six) for (const twin of [false, true]) {
    const fight = { ...withDice(1, [a, b, c]), twin };
    const formula = g.damageFormula(fight);
    assert.equal(Number(formula.split('= ')[1]), g.attackDamage(fight), formula);
  }
});

test('an attack keeps the formula it used, whether the fight goes on or is won', () => {
  const rows = [
    [[5, 1, 5], false, '5 + 5'],
    [[4, 5, 3], false, '(3 + 4 + 5) × 2'],
    [[2, 6, 4], false, 'highest die'],
    [[2, 6, 4], true, 'highest die × 2'],
  ];
  for (const [dice, twin, formula] of rows) {
    const fight = { ...withDice(3, dice), twin };
    assert.equal(g.attack(fight, faces(1, 1, 1, 2, 4)).last.formula, formula);
    const won = g.attack({ ...fight, shadowHealth: 1 }, faces());
    assert.equal(won.over, 'win');
    assert.equal(won.last.formula, formula);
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
  assert.equal(fight.shadowHealth, 80 - 4 * 8);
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
  const progress = { ...stocked(), won: { 5: true } };
  assert.deepEqual(g.restoreProgress(JSON.parse(JSON.stringify(progress))), progress);
  for (const junk of [null, 'x', 3, [], { potions: { fire: '2' }, won: null, xp: -5 }]) {
    assert.deepEqual(g.restoreProgress(junk), g.newProgress());
  }
});

test('an old save keeps what it has and gets no starting herbs', () => {
  const old = { ingredients: { herb: 0, water: 4, stone: 0, ink: 1 }, pieces: { wind: 3, stone: 1 }, potions: { fire: 2, wind: 1, stone: 0 }, won: { 5: true }, xp: 40 };
  const progress = g.restoreProgress(old);
  assert.deepEqual(progress.ingredients, old.ingredients);
  assert.deepEqual(progress.potions, counts({ fire: 2, wind: 1 }));
  assert.deepEqual(progress.pieces, counts({ wind: 2, stone: 1 }));
  assert.deepEqual([progress.won, progress.xp], [old.won, 40]);
  assert.equal(g.restoreProgress({ ingredients: {} }).ingredients.herb, 0);
});

test('player level from total xp, up to the cap', () => {
  assert.deepEqual(g.playerLevel(0), { level: 1, into: 0, needed: 30 });
  assert.deepEqual(g.playerLevel(29), { level: 1, into: 29, needed: 30 });
  assert.deepEqual(g.playerLevel(30), { level: 2, into: 0, needed: 60 });
  assert.deepEqual(g.playerLevel(89), { level: 2, into: 59, needed: 60 });
  assert.deepEqual(g.playerLevel(90), { level: 3, into: 0, needed: 90 });
  assert.deepEqual(g.playerLevel(1349), { level: 9, into: 269, needed: 270 });
  assert.deepEqual(g.playerLevel(1350), { level: 10, into: 0, needed: 0 });
  assert.deepEqual(g.playerLevel(99999), { level: 10, into: 0, needed: 0 });
});

test('max health grows with level and is kept in the fight', () => {
  assert.equal(g.maxHealth(1), 20);
  assert.equal(g.maxHealth(3), 24);
  assert.equal(g.maxHealth(10), 38);
  const fight = g.newFight(1, {}, Math.random, g.maxHealth(3));
  assert.equal(fight.health, 24);
  assert.equal(fight.maxHealth, 24);
  assert.equal(g.newFight(1).maxHealth, 20);
});

const idAt = level => { let id = 1; while (g.shadowLevel(id) !== level) id++; return id; };

test('a win gives xp by Shadow level, and says when the player levels up', () => {
  for (const [level, xp] of [[1, 10], [2, 20], [3, 40]]) {
    const { progress, reward } = g.applyWin(stocked(), { id: idAt(level), category: 'nature' }, seq());
    assert.equal(reward.xp, xp);
    assert.equal(progress.xp, xp);
    assert.equal(reward.newLevel, level === 3 ? 2 : null);
  }
});

test('a save without valid xp gets it from its won places', () => {
  const won = { [idAt(1)]: true, [idAt(2)]: true, [idAt(3)]: true };
  for (const xp of [undefined, -1, 1.5, '40']) assert.equal(g.restoreProgress({ won, xp }).xp, 70);
  assert.equal(g.restoreProgress({ won, xp: 5 }).xp, 5);
});

test("the Shadow's hit is its dice plus its bonus, by level", () => {
  for (const [level, count, plus, low, high] of [[1, 1, 1, 2, 7], [2, 2, 0, 2, 12], [3, 2, 1, 3, 13]]) {
    assert.equal(g.hitRange(level), `${low}–${high}`);
    for (const [value, taken] of [[1, low], [6, high]]) {
      const shadow = Array(count).fill(value);
      const fight = g.attack({ ...withDice(level, [1, 2, 4]), health: 99 }, faces(...shadow, 2, 3, 4));
      assert.deepEqual(fight.last, { dealt: 4, formula: 'highest die', taken, blocked: false, shadowDice: shadow, plus });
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
