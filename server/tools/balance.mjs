// How the fight rules in ../web/game.js balance out. Run from server/:
//
//   node tools/balance.mjs                          hands, levels 1–20 and player habits, as tables
//   node tools/balance.mjs --json > before.json     the same numbers, to keep as a snapshot
//   node tools/balance.mjs --compare before.json    what has changed since that snapshot
//   node tools/balance.mjs --tune                   a SHADOWS table that meets TARGETS, to paste into game.js
//
// Everything is calculated exactly, with no random sampling. It assumes no potions (so no Twin), the
// player hitting first, and rerolls chosen to give the most expected damage in the turn ("best"; that
// is not always the best way to win the fight). Expected turns count lost fights too. "hits" is the
// expected number of the player's attacks to take down the Shadow of the same level, however long the
// player would survive.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as game from '../web/game.js';

// The chance to beat the Shadow of the same level that --tune aims for, by level.
export const TARGETS = { 1: 1, 2: 1, 3: 1, 4: 0.9, 5: 0.8, other: 0.7 };
export const targetFor = level => TARGETS[level] ?? TARGETS.other;

const FACES = [1, 2, 3, 4, 5, 6];
const POLICY_LEVELS = [1, 5, 10, 20];
const HAND_SET_LEVELS = 3; // --tune keeps these Shadows as they are in game.js
const MARKED_CHANGE = 0.02; // in a win chance, for --compare

const sum = list => list.reduce((a, b) => a + b, 0);
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const allRolls = count => count ? allRolls(count - 1).flatMap(dice => FACES.map(face => [...dice, face])) : [[]];
const add = (map, key, chance) => map.set(key, (map.get(key) ?? 0) + chance);

// --- one turn ---

// Which dice (indices into the sorted dice) each policy would reroll. "best" may also stop.
const POLICIES = {
  none: () => [],
  // Keeps every group of equal dice and rerolls the lowest die outside them; stands on a straight.
  habit: dice => {
    const single = dice.findIndex(d => dice.indexOf(d) === dice.lastIndexOf(d));
    return single < 0 || game.score(dice).name === 'Straight' ? [] : [single];
  },
  best: dice => dice.map((_, i) => i).filter(i => dice[i] !== dice[i - 1]),
};

// The chance of each damage a turn can end with: { mean, chances: [[damage, chance], ...] }.
export function turnDamage({ dice, rerolls, damage }, policy = 'best') {
  const memo = new Map();
  const mix = turns => {
    const chances = new Map();
    for (const turn of turns) for (const [dealt, chance] of turn.chances) add(chances, dealt, chance / turns.length);
    return { mean: sum(turns.map(t => t.mean)) / turns.length, chances };
  };
  // hand is sorted.
  const solve = (hand, left) => {
    const key = `${hand.join('')}:${left}`;
    if (memo.has(key)) return memo.get(key);
    const dealt = game.attackDamage({ dice: hand, bonus: damage, twin: false });
    const stop = { mean: dealt, chances: new Map([[dealt, 1]]) };
    const options = (left ? POLICIES[policy](hand) : []).map(index =>
      mix(FACES.map(face => solve(hand.with(index, face).sort(), left - 1))));
    if (policy === 'best' || !options.length) options.unshift(stop);
    const chosen = options.reduce((a, b) => b.mean > a.mean + 1e-9 ? b : a);
    memo.set(key, chosen);
    return chosen;
  };
  const { mean, chances } = mix(allRolls(dice).map(hand => solve(hand.sort(), rerolls)));
  return { mean, chances: [...chances] };
}

// --- a fight ---

// The expected number of attacks until their summed damage reaches the health.
function expectedAttacks(health, { chances }) {
  const missed = chances.find(([dealt]) => dealt === 0)?.[1] ?? 0;
  const attacks = [0]; // indexed by the health left
  for (let left = 1; left <= health; left++) {
    let expected = 1;
    for (const [dealt, chance] of chances) if (dealt > 0 && dealt < left) expected += chance * attacks[left - dealt];
    attacks.push(expected / (1 - missed));
  }
  return attacks[health];
}

// The chance of each hit of a Shadow with these dice.
function hitChances({ dice, plus }) {
  const chances = new Map();
  for (const hand of allRolls(dice)) add(chances, sum(hand) + plus, 1 / 6 ** dice);
  return [...chances];
}

// Returns at(shadowHealth) -> { win, turns } for a player of this health at full.
function fightSolver(health, turn, hits) {
  // Indexed [Shadow health][player health]. win and turns are at the start of a turn; after* are
  // the same once the Shadow has survived the player's blow and is about to hit.
  const win = [null], turns = [null], afterWin = [null], afterTurns = [null];
  const solveNext = () => {
    const s = win.length;
    const w = new Float64Array(health + 1), t = new Float64Array(health + 1);
    for (let p = 1; p <= health; p++) {
      w[p] = 0;
      t[p] = 1;
      for (const [dealt, chance] of turn.chances) {
        if (dealt >= s) w[p] += chance;
        else {
          w[p] += chance * afterWin[s - dealt][p];
          t[p] += chance * afterTurns[s - dealt][p];
        }
      }
    }
    const aw = new Float64Array(health + 1), at = new Float64Array(health + 1);
    for (let p = 1; p <= health; p++) {
      for (const [hit, chance] of hits) {
        if (hit >= p) continue; // the player is down
        aw[p] += chance * w[p - hit];
        at[p] += chance * t[p - hit];
      }
    }
    win.push(w);
    turns.push(t);
    afterWin.push(aw);
    afterTurns.push(at);
  };
  return shadowHealth => {
    while (win.length <= shadowHealth) solveNext();
    return { win: win[shadowHealth][health], turns: turns[shadowHealth][health] };
  };
}

export function fight(stats, shadow, turn = turnDamage(stats)) {
  return fightSolver(stats.health, turn, hitChances(shadow))(shadow.health);
}

// --- tuning ---

// Levels past the table (for Shadows 21 and 22 only) go on as levels 16–20 do.
function tuningStats(level) {
  if (level <= game.MAX_LEVEL) return game.levelStats(level);
  const before = tuningStats(level - 1);
  return { dice: 5, rerolls: 5, health: Math.round(before.health * 1.13), damage: before.damage + 3 };
}

// A Shadow that hits for a quarter of the player's health on average (more at levels 4 and 5, with
// one die), with the most health that still leaves the player of its level the target chance to win.
export function tunedShadow(level) {
  const stats = tuningStats(level);
  const mean = stats.health / ({ 4: 3, 5: 3.5 }[level] ?? 4);
  const dice = level <= 5 || mean < 7 ? 1 : mean < 12 ? 2 : mean < 19 ? 3 : mean < 27 ? 4 : 5;
  const plus = Math.max(0, Math.round(mean - 3.5 * dice));
  const at = fightSolver(stats.health, turnDamage(stats), hitChances({ dice, plus }));
  let health = 1;
  while (at(health + 1).win >= targetFor(level)) health++;
  return [health, dice, plus];
}

function shadowTable() {
  const row = level => level <= HAND_SET_LEVELS ? game.SHADOWS[level - 1] : tunedShadow(level);
  const rows = range(1, game.MAX_SHADOW).map(level => `[${row(level).join(', ')}],`);
  const lines = range(0, Math.ceil(rows.length / 8) - 1).map(i => `  ${rows.slice(i * 8, i * 8 + 8).join(' ')}`);
  return ['export const SHADOWS = [', ...lines, '];'].join('\n');
}

// --- the report ---

// For 3, 4 and 5 dice, every hand from the worst (smallest bonus) to the best.
export function handTables() {
  return [3, 4, 5].map(count => {
    const hands = new Map();
    for (const dice of allRolls(count)) {
      const { name, bonus, damage } = game.score(dice);
      const hand = hands.get(name) ?? { name, bonus, chance: 0, low: damage, high: damage };
      hand.chance += 1 / 6 ** count;
      hand.low = Math.min(hand.low, damage);
      hand.high = Math.max(hand.high, damage);
      hands.set(name, hand);
    }
    const ranked = [...hands.values()].sort((a, b) => a.bonus - b.bonus);
    const less = [], ties = [];
    ranked.forEach((better, i) => ranked.slice(0, i).forEach(worse => {
      if (better.low < worse.high) less.push(`${better.name} ${better.low} < ${worse.name} ${worse.high}`);
      if (better.low === worse.high) ties.push(`${better.name} = ${worse.name} at ${better.low}`);
    }));
    return { dice: count, hands: ranked, less, ties };
  });
}

export function levelRow(level) {
  const stats = game.levelStats(level);
  const turn = turnDamage(stats);
  const against = other => other >= 1 && other <= game.MAX_SHADOW ? fight(stats, game.shadow(other), turn) : null;
  const same = against(level);
  return {
    level, dice: stats.dice, rerolls: stats.rerolls, health: stats.health, bonus: stats.damage,
    damage: turn.mean,
    shadowHealth: game.shadow(level).health,
    hit: game.hitRange(level),
    win: {
      same: same.win,
      above1: against(level + 1)?.win ?? null,
      above2: against(level + 2)?.win ?? null,
      below1: against(level - 1)?.win ?? null,
    },
    turns: same.turns,
    hits: expectedAttacks(game.shadow(level).health, turn),
    target: targetFor(level),
  };
}

function policyRow(level) {
  const stats = game.levelStats(level);
  const chance = policy => fight(stats, game.shadow(level), turnDamage(stats, policy)).win;
  return { level, ...Object.fromEntries(Object.keys(POLICIES).map(policy => [policy, chance(policy)])) };
}

export const report = () => ({
  hands: handTables(),
  levels: range(1, game.MAX_LEVEL).map(levelRow),
  policies: POLICY_LEVELS.map(policyRow),
});

// --- text ---

const percent = chance => chance === null ? '—' : `${(chance * 100).toFixed(1)}%`;

// Columns as wide as their widest cell, the first aligned left and the rest right.
function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map(row => `${row[i]}`.length)));
  return rows.map(row => row.map((cell, i) => i ? `${cell}`.padStart(widths[i]) : `${cell}`.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}

function reportText({ hands, levels, policies }) {
  const handText = ({ dice, hands: list, less, ties }) => [
    `${dice} dice`,
    table([['hand', 'first roll', 'lowest', 'highest'], ...list.map(h => [h.name, percent(h.chance), h.low, h.high])]),
    less.length ? `A better hand CAN do less than a worse one: ${less.join('; ')}.` : 'No better hand does less than a worse one.',
    `Ties: ${ties.join('; ') || 'none'}.`,
  ].join('\n');
  return [
    'a. Hands (damage before the level bonus)',
    ...hands.map(handText),
    'b. Levels: win chances are against a Shadow of the same level, 1 or 2 above, and 1 below',
    table([
      ['level', 'same', '+1', '+2', 'hits', 'dice', 'rerolls', 'health', 'bonus', 'damage', 'Shadow', 'Shadow hits', '-1', 'turns', 'target'],
      ...levels.map(r => [r.level, percent(r.win.same), percent(r.win.above1), percent(r.win.above2), r.hits.toFixed(1),
        r.dice, r.rerolls, r.health, r.bonus, r.damage.toFixed(1), r.shadowHealth, r.hit,
        percent(r.win.below1), r.turns.toFixed(2), percent(r.target)]),
    ]),
    'c. Win chance against the same level, by how the player rerolls',
    table([['level', ...Object.keys(POLICIES)], ...policies.map(r => [r.level, ...Object.keys(POLICIES).map(p => percent(r[p]))])]),
  ].join('\n\n');
}

export function compareText(before, after) {
  const change = (a, b, show) => `${show(a)} → ${show(b)}`;
  const one = n => n === undefined ? '—' : n.toFixed(1), two = n => n.toFixed(2);
  const moved = (a, b) => a !== null && b !== null && Math.abs(a - b) > MARKED_CHANGE;
  const levels = after.levels.map(now => {
    const was = before.levels.find(r => r.level === now.level);
    if (!was) return [now.level, 'new', '', '', '', '', '', ''];
    const chances = ['same', 'above1', 'above2'];
    return [now.level, ...chances.map(k => change(was.win[k], now.win[k], percent)),
      change(was.hits, now.hits, one), change(was.damage, now.damage, one),
      change(was.turns, now.turns, two), chances.some(k => moved(was.win[k], now.win[k])) ? '*' : ''];
  });
  const hands = after.hands.map(now => {
    const was = before.hands.find(h => h.dice === now.dice)?.hands ?? [];
    const show = hand => hand ? `${hand.low}–${hand.high}` : '—';
    const names = [...new Set([...was, ...now.hands].map(h => h.name))];
    const rows = names.map(name => [name, show(was.find(h => h.name === name)), show(now.hands.find(h => h.name === name))])
      .filter(([, a, b]) => a !== b)
      .map(([name, a, b]) => [name, `${a} → ${b}`]);
    return `${now.dice} dice\n${rows.length ? table(rows) : 'no damage range changed'}`;
  });
  return [
    `Levels, before → after. * marks a win chance that moved by more than ${MARKED_CHANGE * 100} points.`,
    table([['level', 'same', '+1', '+2', 'hits', 'damage', 'turns', ''], ...levels]),
    'Damage ranges of hands that changed',
    ...hands,
  ].join('\n\n');
}

// --- command line ---

function main([option, file]) {
  if (option === '--tune') return console.log(shadowTable());
  if (option === '--json') return console.log(JSON.stringify(report(), null, 1));
  if (option === '--compare' && file) return console.log(compareText(JSON.parse(readFileSync(file, 'utf8')), report()));
  if (!option) return console.log(reportText(report()));
  console.error('Usage: node tools/balance.mjs [--json | --compare snapshot.json | --tune]');
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
