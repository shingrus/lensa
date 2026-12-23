// Run from server/: node --test web/game.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from './game.js';

// An rng that returns the given numbers in turn.
const seq = (...values) => { let i = 0; return () => { assert.ok(i < values.length, 'rng used too often'); return values[i++]; }; };
const face = d => (d - 1) / 6 + 0.01;
const faces = (...dice) => seq(...dice.map(face));
const withDice = (level, dice, potions = []) => ({ ...g.newFight(level, potions), dice });
const stocked = () => ({ ...g.newProgress(), ingredients: { herb: 2, water: 2, stone: 2, ink: 2 }, pieces: { wind: 3, stone: 3 } });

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
  assert.deepEqual(g.LEVELS, { 1: { health: 30, hit: 5 }, 2: { health: 55, hit: 7 }, 3: { health: 80, hit: 8 } });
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

test('brewing costs one of each ingredient', () => {
  const need = { fire: ['herb', 'ink'], wind: ['herb', 'water'], stone: ['stone', 'water'] };
  for (const [potion, used] of Object.entries(need)) {
    const after = g.brew(stocked(), potion);
    assert.equal(after.potions[potion], 1);
    for (const i of Object.keys(g.INGREDIENTS)) assert.equal(after.ingredients[i], used.includes(i) ? 1 : 2, `${potion} ${i}`);
  }
});

test('brewing needs the ingredients and the recipe', () => {
  const empty = g.newProgress();
  assert.equal(g.brew(empty, 'fire'), empty);
  const locked = { ...stocked(), pieces: { wind: 2, stone: 0 } };
  assert.equal(g.brew(locked, 'wind'), locked);
  assert.equal(g.brew(locked, 'stone'), locked);
  assert.equal(g.brew(locked, 'fire').potions.fire, 1);
});

test('recipe pieces drop half the time and stop when complete', () => {
  const place = { id: 1, category: 'nature' };
  assert.equal(g.applyWin(g.newProgress(), place, seq(0.5)).reward.piece, null);
  const got = g.applyWin(g.newProgress(), place, seq(0.49, 0));
  assert.equal(got.reward.piece, 'wind');
  assert.equal(got.progress.pieces.wind, 1);
  assert.equal(got.progress.ingredients.herb, 1);

  const last = g.applyWin({ ...g.newProgress(), pieces: { wind: 3, stone: 2 } }, place, seq(0, 0));
  assert.equal(last.reward.piece, 'stone');
  assert.equal(last.reward.newRecipe, 'stone');

  const done = g.applyWin(stocked(), place, seq()); // no rng call: nothing left to drop
  assert.equal(done.reward.piece, null);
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
  let fight = g.newFight(1, [], faces(1, 2, 4));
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
  const fight = g.attack({ ...withDice(2, [5, 5, 1]), rerolls: [0, 0, 0] }, faces(1, 1, 1));
  assert.equal(fight.shadowHealth, 45);
  assert.equal(fight.health, 13);
  assert.deepEqual(fight.rerolls, [2, 2, 2]);
  assert.deepEqual(fight.dice, [1, 1, 1]);
  assert.equal(fight.over, null);
});

test('winning: no hit back, and nothing more can be done', () => {
  const fight = g.attack(withDice(1, [6, 6, 6], ['wind']), seq());
  assert.equal(fight.over, 'win');
  assert.equal(fight.shadowHealth, 0);
  assert.equal(fight.health, 20);
  assert.equal(g.attack(fight), fight);
  assert.equal(g.reroll(fight, 0), fight);
  assert.equal(g.usePotion(fight, 'wind'), fight);
});

test('losing: health stops at 0', () => {
  const fight = g.attack({ ...withDice(3, [1, 2, 4]), health: 3 }, seq());
  assert.equal(fight.over, 'lose');
  assert.equal(fight.health, 0);
});

test('Fire sets one die', () => {
  const fight = withDice(1, [1, 2, 4], ['fire']);
  const after = g.usePotion(fight, 'fire', { index: 2, value: 3 });
  assert.deepEqual(after.dice, [1, 2, 3]);
  assert.deepEqual(after.potions, []);
  for (const bad of [{ index: 0, value: 0 }, { index: 0, value: 7 }, { index: 0, value: 1.5 }, { index: 3, value: 3 }, {}]) {
    assert.equal(g.usePotion(fight, 'fire', bad), fight);
  }
  assert.equal(g.usePotion(fight, 'wind'), fight); // not brought
});

test('Wind gives every die one extra reroll, this turn only', () => {
  const start = g.reroll(withDice(2, [1, 2, 4], ['wind']), 1, faces(2));
  const fight = g.usePotion(start, 'wind');
  assert.deepEqual(fight.rerolls, [3, 2, 3]);
  assert.equal(g.usePotion(fight, 'wind'), fight); // used up
  assert.deepEqual(g.attack(fight, faces(1, 1, 1)).rerolls, [2, 2, 2]);
});

test('Stone blocks one hit and cannot be stacked', () => {
  let fight = g.usePotion(withDice(2, [1, 2, 4], ['stone', 'stone']), 'stone');
  assert.equal(g.usePotion(fight, 'stone'), fight);
  fight = g.attack(fight);
  assert.equal(fight.health, 20);
  assert.ok(fight.last.blocked);
  assert.ok(!fight.blocking);
  assert.equal(g.usePotion(fight, 'stone').blocking, true);
  assert.equal(g.attack(fight).health, 13);
});

test('at most 3 potions, limited by what is owned', () => {
  const progress = { ...g.newProgress(), potions: { fire: 1, wind: 5, stone: 0 } };
  let picks = g.addPick(progress, [], 'fire');
  assert.equal(g.addPick(progress, picks, 'fire'), picks);
  assert.equal(g.addPick(progress, picks, 'stone'), picks);
  picks = g.addPick(progress, g.addPick(progress, picks, 'wind'), 'wind');
  assert.equal(g.addPick(progress, picks, 'wind'), picks);
  assert.equal(g.newFight(1, ['wind', 'wind', 'wind', 'wind']).potions.length, 3);
});

test('spending a potion', () => {
  const progress = { ...g.newProgress(), potions: { fire: 1, wind: 0, stone: 0 } };
  assert.equal(g.spendPotion(progress, 'fire').potions.fire, 0);
  assert.equal(g.spendPotion(progress, 'wind'), progress);
});

test('saved progress is restored, and junk gives a new game', () => {
  const progress = { ...stocked(), won: { 5: true } };
  assert.deepEqual(g.restoreProgress(JSON.parse(JSON.stringify(progress))), progress);
  for (const junk of [null, 'x', 3, [], { ingredients: { herb: -1 }, potions: { fire: '2' }, won: null, xp: -5 }]) {
    assert.deepEqual(g.restoreProgress(junk), g.newProgress());
  }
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
  const fight = g.newFight(1, [], Math.random, g.maxHealth(3));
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
