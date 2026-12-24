// The place card, the fight and the Base panel, and saving progress. The rules are in game.js.
import * as game from './game.js';
import { drawMonster, monsterTraits } from './monster.js';

const KEY = 'lensa.progress';
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = id => document.getElementById(id);

function load() {
  try { return game.restoreProgress(JSON.parse(localStorage.getItem(KEY))); } catch { return game.newProgress(); }
}

// h('button', { class: 'ghost', onclick }, 'text', child…). Strings become text nodes, never HTML:
// place names come from OpenStreetMap.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el[key] = value;
    else if (value !== false && value != null) el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}
const button = (text, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, text);
const placeName = place => place.name || 'Unnamed';
const shadowName = place => monsterTraits(place, 1).name; // the same at every level
// The monster is drawn by how the Shadow compares with you: 1 (your level or below), 2 or 3.
const look = (level, player) => Math.max(1, Math.min(3, level - player + 1));
const HARDNESS = ['Fair fight', 'Hard', 'Very hard']; // by look - 1
// The local date as 'YYYY-MM-DD'.
function today() {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}
const rewardText = place => {
  const i = game.fixedIngredient(place);
  return i ? game.INGREDIENTS[i] : 'Random ingredient';
};

// Ingredients such as "Herb ×2 + Water".
const needsText = key => Object.entries(game.RECIPES[key].needs)
  .map(([i, n]) => game.INGREDIENTS[i] + (n > 1 ? ` ×${n}` : '')).join(' + ');
const title = key => `${game.RECIPES[key].icon} ${game.RECIPES[key].name}`;

const fraction = ({ into, needed }) => needed ? into / needed : 1;

function levelBar(xp) {
  const state = game.playerLevel(xp);
  const { level, into, needed } = state;
  return h('div', { class: 'level', role: 'progressbar', 'aria-label': 'Player level',
    'aria-valuemin': 0, 'aria-valuemax': needed || 1, 'aria-valuenow': needed ? into : 1,
    'aria-valuetext': needed ? `Level ${level}, ${into} of ${needed} XP` : `Level ${level}, max level` },
    h('div', { class: 'bar-label' }, h('b', {}, `Level ${level}`), h('span', {}, needed ? `${into} / ${needed} XP` : 'Max level')),
    h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${fraction(state) * 100}%` })));
}

// Fills the win screen's bar from where it was; on a level-up it runs to the end and starts again.
function fillBar(el, fromXp, toXp) {
  if (reducedMotion()) return;
  const from = game.playerLevel(fromXp), to = game.playerLevel(toXp);
  const width = state => `${fraction(state) * 100}%`;
  const levelUp = to.level > from.level ? [{ width: '100%', offset: 0.5 }, { width: '0%', offset: 0.5 }] : [];
  el.querySelector('.fill').animate([{ width: width(from) }, ...levelUp, { width: width(to) }], { duration: 900, easing: 'ease-in-out' });
}

// --- dice ---
// A die is a button that stays put, so it can always be tapped, with a face inside it that moves.

function makeDie(onclick) {
  const num = h('span');
  const face = h('span', { class: 'face' }, num);
  const el = h('button', { type: 'button', class: 'die', onclick }, face);
  return { el, face, num, value: null, timers: [] };
}

// Ends any animation and shows the die's real number.
function settle(die) {
  die.timers.forEach(clearTimeout);
  die.timers = [];
  die.face.getAnimations().forEach(a => a.cancel());
  die.num.textContent = die.value;
}

// The fall of a die onto the table, for both sides' dice.
function fall(el, i) {
  if (reducedMotion()) return;
  const turn = i % 2 ? 30 : -30;
  el.animate([
    { transform: `translateY(-90px) rotate(${turn}deg)`, opacity: 0, easing: 'ease-in' },
    { opacity: 1, offset: 0.2 },
    { transform: 'translateY(0) rotate(0deg)', offset: 0.65, easing: 'ease-out' },
    { transform: 'translateY(-10px) rotate(0deg)', offset: 0.82, easing: 'ease-in' },
    { transform: 'translateY(0) rotate(0deg)' },
  ], { duration: 360, delay: i * 70, fill: 'backwards' });
}

function drop(die, i) {
  settle(die);
  fall(die.face, i);
}

const wobble = (x, angle = 0) => ({ transform: `translateX(${x}px) rotate(${angle}deg)` });

// With no rerolls left, the tapped die shakes and the shared counter flashes.
function refuse(die, counter) {
  settle(die);
  counter.getAnimations().forEach(a => a.cancel());
  counter.animate([{ background: 'transparent', color: 'inherit' }, { background: '#ff7a59', color: '#fff', offset: 0.3 },
    { background: 'transparent', color: 'inherit' }], { duration: 500 });
  if (reducedMotion()) return;
  die.face.animate([wobble(0), wobble(-4), wobble(4), wobble(-2), wobble(0)], { duration: 250 });
}

// --- the Shadow ---

// It shakes and flashes when hit, then lunges if it hits back. The idle bob is in the CSS, on the
// drawing inside this element, so the two don't replace each other.
function react(el, { dealt, taken }) {
  el.getAnimations().forEach(a => a.cancel());
  if (reducedMotion()) return;
  if (dealt) {
    el.animate([wobble(0), { ...wobble(-7, -6), filter: 'brightness(2.6)' }, { ...wobble(7, 6), filter: 'brightness(1)' },
      { ...wobble(-4, -3), filter: 'brightness(2)' }, { ...wobble(0), filter: 'brightness(1)' }], { duration: 350 });
  }
  if (taken) {
    el.animate([{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-6px) scale(.92)', offset: 0.25 },
      { transform: 'translateY(22px) scale(1.3)', offset: 0.55 }, { transform: 'translateY(0) scale(1)' }],
    { duration: 450, delay: 400 });
  }
}

const rollText = ({ shadowDice, plus }) => [...shadowDice, ...(plus ? [plus] : [])].join(' + ');

// Shows the Shadow's roll as small dark dice. They stay until the next attack.
function showShadowDice(el, name, { shadowDice, plus }) {
  el.setAttribute('aria-label', `${name} rolled ${shadowDice.join(' and ')}${plus ? `, plus ${plus}` : ''}`);
  const dice = shadowDice.map(value => h('span', { class: 'shadow-die' }, String(value)));
  el.replaceChildren(...dice, ...(plus ? [h('b', {}, `+${plus}`)] : []));
  dice.forEach(fall);
}

// The number on screen stays until near the top of the jump, flickers there, and ends on die.value,
// which renderFight keeps equal to the fight's, however often the die is tapped.
function jump(die) {
  const shown = die.num.textContent;
  settle(die);
  if (reducedMotion()) return;
  die.num.textContent = shown;
  die.face.animate([
    { transform: 'translateY(0) rotate(0deg)', easing: 'ease-out' },
    { transform: 'translateY(-34px) rotate(180deg)', offset: 0.5, easing: 'ease-in' },
    { transform: 'translateY(0) rotate(360deg)', offset: 0.88 },
    { transform: 'translateY(-4px) rotate(360deg)', offset: 0.94 },
    { transform: 'translateY(0) rotate(360deg)' },
  ], { duration: 400 });
  die.timers = [130, 180, 230].map(ms => setTimeout(() => { die.num.textContent = 1 + Math.floor(Math.random() * 6); }, ms));
  die.timers.push(setTimeout(() => { die.timers = []; die.num.textContent = die.value; }, 280));
}

function pop(die) {
  settle(die);
  if (reducedMotion()) return;
  die.face.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' }], { duration: 250 });
}

// getPlayer returns [lon, lat] or null and getPlaces the places loaded; onLightChange redraws the map
// and onCollect shows a line about daily ingredients.
export function initPlay({ getPlayer, getPlaces, onLightChange, onCollect }) {
  let progress = load();
  let sheet = null; // { type: 'card', place } or { type: 'base', tab: 'brew' | 'book' }
  let battle = null; // { place, fight, look, fire, message, reward, view }
  let lastDistance = ''; // as shown on the open card

  function save(next) {
    progress = next;
    try { localStorage.setItem(KEY, JSON.stringify(progress)); } catch { /* play on without saving */ }
    renderDot();
  }

  // A dot on the Base button while something can be brewed.
  function renderDot() {
    const ready = game.canBrewAny(progress);
    $('base-btn').classList.toggle('ready', ready);
    $('base-btn').setAttribute('aria-label', ready ? 'Base, something can be brewed' : 'Base');
  }
  renderDot();

  // The level bar and, under it, the lit places.
  const renderLevel = () => {
    const { places, light } = game.litSummary(progress);
    $('level').replaceChildren(levelBar(progress.xp),
      h('div', { class: 'lit' }, `Lit places: ${places}${places ? ` · total light ${light}` : ''}`));
  };
  renderLevel();
  const myLevel = () => game.playerLevel(progress.xp).level;

  // --- card and Base ---

  const header = title => h('div', { class: 'head' }, h('h2', {}, title), button('✕', closeSheet, { class: 'ghost close', 'aria-label': 'Close' }));

  function distanceText(place) {
    const pos = getPlayer();
    if (!pos) return 'Waiting for your location…';
    const metres = game.distanceM(pos, [place.lon, place.lat]);
    // Round up, so a place just out of reach never reads as "60 m away".
    return metres <= game.ACTION_RADIUS_M ? '' : `${Math.ceil(metres)} m away, get within ${game.ACTION_RADIUS_M} m`;
  }

  // Such as "2 of 4 left this hour".
  const practicesText = now => `${game.practicesLeft(progress, now)} of ${game.practicePool(progress)} left this hour`;

  function cardView(place) {
    const level = game.waitingLevel(progress, place.id);
    const light = game.lightOf(progress, place.id);
    const seen = look(level, myLevel());
    const now = Date.now();
    const practice = game.canPractice(progress, place.id, now);
    return [
      header(placeName(place)),
      h('div', { class: 'msg' }, `${place.kind} · ${place.category}`),
      h('p', { class: light ? 'won' : false }, light ? `✨ Light level ${light}` : 'Not lit'),
      !light ? null : progress.base?.id === place.id ? h('div', { class: 'msg' }, 'This is your Base.')
        : button('Make this my Base', () => { save(game.setBase(progress, place)); onLightChange(); renderSheet(); }, { class: 'ghost', 'data-key': 'set-base' }),
      h('div', { class: 'foe-card' }, drawMonster(place, seen), h('div', {},
        h('p', {}, h('b', {}, `${shadowName(place)}, level ${level}`), ` (hits for ${game.hitRange(level)}) · health ${game.shadow(level).health}`),
        h('p', {}, h('b', {}, HARDNESS[seen - 1])),
        h('p', {}, `Shadow ${game.beatenOf(progress, place.id) + 1} of ${game.SHADOWS_PER_LIGHT}`),
        h('p', {}, `Reward: ${rewardText(place)} · ${level * game.XP_PER_SHADOW_LEVEL} XP`))),
      h('div', { class: 'msg' }, distanceText(place)),
      button('Fight', () => startBattle(place), { class: 'wide', disabled: !game.canFight(place, getPlayer()), 'data-key': 'fight' }),
      light ? [
        button('Practice', () => startPractice(place), { class: 'ghost wide', disabled: !practice, 'data-key': 'practice' }),
        h('div', { class: 'msg' }, practice
          ? `Practice: level ${light}, small rewards · ${practicesText(now)}`
          : `No practice fights left. Next in ${Math.max(1, Math.ceil((game.nextPracticeAt(progress, now) - now) / 60000))} min`),
      ] : null,
    ];
  }

  function brewView() {
    const known = Object.keys(game.RECIPES).filter(key => game.knowsRecipe(progress, key))
      .sort((a, b) => game.canBrew(progress, b) - game.canBrew(progress, a));
    return [
      h('h3', {}, 'Ingredients'),
      h('ul', { class: 'counts' }, Object.entries(game.INGREDIENTS).map(([key, name]) => h('li', {}, name, h('b', {}, String(progress.ingredients[key]))))),
      h('h3', {}, 'Potions'),
      known.map(key => {
        const { name, needs, effect } = game.RECIPES[key];
        return h('div', { class: 'potion' },
          h('div', {},
            h('b', {}, `${title(key)} × ${progress.potions[key]}`),
            h('div', { class: 'msg' }, effect),
            h('div', { class: 'needs' }, Object.entries(needs).map(([i, n]) =>
              h('span', { class: progress.ingredients[i] < n ? 'short' : false }, `${game.INGREDIENTS[i]} ${progress.ingredients[i]}/${n}`)))),
          button('Brew', () => { save(game.brew(progress, key)); renderSheet(); },
            { disabled: !game.canBrew(progress, key), 'aria-label': `Brew ${name}`, 'data-key': `brew-${key}` }));
      }),
      button('Reset progress', () => {
        if (!window.confirm('Reset all progress? Lit places, levels, ingredients, recipe pieces and potions will be lost.')) return;
        save(game.newProgress());
        renderLevel();
        onLightChange();
        renderSheet();
      }, { class: 'ghost wide' }),
    ];
  }

  function bookPage(key, wanted) {
    const { effect, pieces } = game.RECIPES[key];
    const known = game.knowsRecipe(progress, key);
    const found = progress.pieces[key];
    return h('li', { class: known ? 'page' : 'page unknown' },
      h('div', { class: 'page-head' }, h('b', {}, known || found ? title(key) : '???'), wanted ? h('span', { class: 'tag' }, 'Searching') : null),
      h('div', { class: 'msg' }, known ? needsText(key) : found ? 'Ingredients: ???' : null),
      h('div', { class: 'msg' }, known ? effect : found ? 'Effect: ???' : null),
      known ? null : h('div', { class: 'msg' }, `${found}/${pieces} ${pieces === 1 ? 'piece' : 'pieces'}`));
  }

  function bookView() {
    const keys = Object.keys(game.RECIPES);
    const known = keys.filter(key => game.knowsRecipe(progress, key)).length;
    const wanted = game.searching(progress);
    return [
      h('h3', {}, `${known} of ${keys.length} discovered`),
      h('div', { class: 'track', 'aria-hidden': 'true' }, h('div', { class: 'fill', style: `width:${known / keys.length * 100}%` })),
      h('ol', { class: 'book' }, keys.map(key => bookPage(key, wanted.includes(key)))),
    ];
  }

  function baseView() {
    const tab = (id, label) => button(label, () => {
      sheet.tab = id;
      renderSheet();
      $('sheet').scrollTop = 0;
    }, { class: sheet.tab === id ? 'tab' : 'tab ghost', 'aria-pressed': String(sheet.tab === id), 'data-key': `tab-${id}` });
    return [
      header('Base'),
      h('div', { class: 'tabs' }, tab('brew', 'Brew'), tab('book', 'Recipe book')),
      sheet.tab === 'book' ? bookView() : brewView(),
    ].flat();
  }

  function renderSheet() {
    const el = $('sheet');
    const focused = el.contains(document.activeElement) && document.activeElement.dataset.key;
    el.hidden = !sheet;
    if (sheet?.type === 'card') lastDistance = distanceText(sheet.place);
    if (!sheet) return el.replaceChildren();
    el.replaceChildren(...(sheet.type === 'card' ? cardView(sheet.place) : baseView()).flat(2).filter(Boolean));
    if (focused) el.querySelector(`[data-key="${focused}"]`)?.focus({ preventScroll: true });
  }
  function closeSheet() { sheet = null; renderSheet(); }

  // --- fight ---

  // Every potion owned comes along.
  function begin(place, level, practice) {
    battle = {
      place, fight: { ...game.newFight(level, progress.potions, Math.random, myLevel()), practice },
      look: look(level, myLevel()), fire: null, message: 'Tap a die to reroll it, or attack.', reward: null, view: null,
    };
    showBattle();
  }

  function startBattle(place) {
    if (!game.canFight(place, getPlayer())) return renderSheet();
    begin(place, game.waitingLevel(progress, place.id), false);
  }

  // From any distance. One of the hour's practice fights is used up here, however the fight ends.
  function startPractice(place) {
    const now = Date.now();
    if (!game.canPractice(progress, place.id, now)) return renderSheet();
    save(game.usePractice(progress, place.id, now));
    begin(place, game.lightOf(progress, place.id), true);
  }

  function showBattle() {
    for (const id of ['map', 'panel', 'sheet', 'base-btn']) $(id).inert = true;
    $('base-btn').hidden = true;
    $('battle').hidden = false;
    renderBattle();
  }

  function endBattle() {
    battle = null;
    for (const id of ['map', 'panel', 'sheet', 'base-btn']) $(id).inert = false;
    $('base-btn').hidden = false;
    $('battle').hidden = true;
    $('battle-card').replaceChildren();
    renderSheet();
  }

  function bar(label, value, max, kind) {
    return h('div', { class: `bar ${kind}` },
      h('div', { class: 'bar-label' }, h('span', {}, label), h('b', {}, `${value} / ${max}`)),
      h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${value / max * 100}%` })));
  }

  // Takes the reward once the fight is over, won or lost.
  function claimReward() {
    const { fight, place } = battle;
    const result = fight.over === 'lose' ? game.claimLoss(progress, fight) : game.claimWin(progress, fight, place);
    if (!result.reward) return;
    battle.reward = result.reward;
    save(result.progress);
    renderLevel();
    onLightChange();
  }

  // Applies a potion and, if the rules accept it, takes it out of the inventory right away.
  function drink(key, options) {
    const before = battle.fight;
    const fight = game.usePotion(before, key, options);
    if (fight === before) return;
    const dealt = before.shadowHealth - fight.shadowHealth;
    const { name } = game.RECIPES[key];
    battle.fight = fight;
    battle.message = {
      tonic: `${name}: +${fight.health - before.health} health.`,
      elixir: `${name}: health restored.`,
      titan: `${name}: +${game.TITAN_HEALTH} max health and health.`,
      fire: `${name}: die set to ${options.value}.`,
      ember: `${name} hit for ${dealt}.`,
      thunder: `${name} hit for ${dealt}.`,
      wind: `${name}: ${game.WIND_REROLLS} extra rerolls this turn.`,
      tide: `${name}: all dice rolled again.`,
      fate: `${name}: all dice are 6.`,
      stone: `${name}: the next hit will be blocked.`,
      haze: `${name}: the next hit will be halved.`,
      mirror: `${name}: the next hit will be returned.`,
      twin: `${name}: your next attack does double damage.`,
    }[key];
    save(game.spendPotion(progress, key));
    claimReward();
    // Before the redraw, so each die still shows its old number when it jumps.
    if (key === 'tide' || key === 'fate') battle.view.dice.forEach(jump);
    renderBattle();
    if (dealt) react(fight.over ? $('battle-card').querySelector('.foe-body') : battle.view.body, { dealt, taken: 0 });
  }

  function tapDie(i) {
    if (battle.fire) {
      battle.fire.die = i;
      return renderBattle();
    }
    const next = game.reroll(battle.fight, i);
    if (next === battle.fight) return refuse(battle.view.dice[i], battle.view.counter);
    battle.fight = next;
    battle.message = 'Rerolled.';
    jump(battle.view.dice[i]);
    renderBattle();
  }

  function doAttack() {
    const fight = game.attack(battle.fight);
    const { dealt, formula, taken, blocked, halved, mirrored, shadowDice } = fight.last;
    const name = shadowName(battle.place);
    battle.fight = fight;
    battle.fire = null;
    battle.message = `You hit for ${dealt}: ${formula}.` + (!shadowDice.length ? ''
      : ` ${name} rolled ${rollText(fight.last)}` + (blocked ? '. Stone blocked it.' : halved ? `, halved to ${taken}.` : ` and hit for ${taken}.`)) +
      (mirrored ? ` Mirror returned ${mirrored}.` : '');
    claimReward();
    renderBattle();
    if (fight.over === 'lose') react($('battle-card').querySelector('.foe-body'), { dealt: 0, taken });
    if (fight.over) return;
    const { dice, body, rolled } = battle.view;
    dice.forEach(drop);
    showShadowDice(rolled, name, fight.last);
    react(body, fight.last);
  }

  function potionButton(key) {
    const { effect } = game.RECIPES[key];
    return h('div', {},
      button(`${title(key)} ×${battle.fight.potions[key]}`, () => {
        if (key !== 'fire') return drink(key, {});
        battle.fire = { die: null };
        renderBattle();
      }, { class: 'ghost', disabled: !game.canUse(battle.fight, key), 'data-key': `potion-${key}`, 'aria-describedby': `effect-${key}` }),
      h('small', { id: `effect-${key}` }, effect));
  }

  // One button for each kind still held, in book order.
  function potionsView() {
    const owned = Object.keys(game.RECIPES).filter(key => battle.fight.potions[key] > 0);
    return h('div', { class: 'potions', style: `grid-template-columns: repeat(${Math.min(owned.length, 3)}, minmax(0, 1fr))` },
      owned.map(potionButton));
  }

  function fireView() {
    const { die } = battle.fire;
    return h('div', { class: 'fire' },
      h('div', {}, die === null ? 'Fire: tap a die to change.' : 'Fire: choose its new number.'),
      die === null ? null : h('div', { class: 'numbers' }, [1, 2, 3, 4, 5, 6].map(value => button(String(value), () => {
        battle.fire = null;
        drink('fire', { index: die, value });
        pop(battle.view.dice[die]);
      }, { class: 'ghost' }))),
      button('Cancel', () => { battle.fire = null; renderBattle(); }, { class: 'ghost wide' }));
  }

  // The Shadow and both sides' dice stay in the page for the whole fight, so a redraw doesn't cut off
  // their animations. The rest is rebuilt.
  function renderFight() {
    const { fight, fire, place } = battle;
    const { name } = game.score(fight.dice);
    const damage = game.attackDamage(fight);
    const active = game.LASTING.filter(key => fight[key]);
    const isNew = !battle.view;
    if (isNew) {
      const dice = fight.dice.map((_, i) => makeDie(() => tapDie(i)));
      const body = h('div', { class: 'foe-body' }, drawMonster(place, battle.look));
      const rolled = h('div', { class: 'shadow-dice', role: 'img' }); // filled by the first attack
      const counter = h('div', { class: 'left' }); // rerolls left, for all the dice
      battle.view = { top: h('div'), body, rolled, dice, counter, bottom: h('div', { class: 'under-dice' }) };
      const head = h('div', { class: 'head' }, h('h2', {}, placeName(place)), fight.practice ? h('span', { class: 'tag' }, 'Practice') : '');
      $('battle-card').replaceChildren(head, h('div', { class: 'foe' }, body, rolled),
        battle.view.top, h('div', { class: 'dice' }, dice.map(d => d.el)), counter, battle.view.bottom);
      $('battle-card').scrollTop = 0;
    }
    const { top, dice, counter, bottom } = battle.view;
    top.replaceChildren(...[
      bar(`${shadowName(place)}, level ${fight.level} (hits for ${game.hitRange(fight.level)})`, fight.shadowHealth, game.shadow(fight.level).health, 'shadow'),
      bar('You', fight.health, fight.maxHealth, 'you'),
      h('div', { class: 'message', role: 'status' }, battle.message),
      h('div', { class: 'active' }, active.length ? `Active: ${active.map(title).join(' · ')}` : ''), // always there, to keep its place
    ].filter(Boolean));
    dice.forEach((die, i) => {
      die.value = fight.dice[i];
      if (!die.timers.length) die.num.textContent = die.value;
      die.el.classList.toggle('target', fire?.die === i);
      die.el.setAttribute('aria-label', `Die ${i + 1}: ${die.value}`);
    });
    const left = fight.rerolls;
    counter.textContent = `${left || 'No'} ${left === 1 ? 'reroll' : 'rerolls'} left`;
    bottom.replaceChildren(...[
      h('div', { class: 'combo' }, name),
      h('div', { class: 'formula' }, game.damageFormula(fight)),
      fire ? fireView() : [
        h('div', { class: 'actions' }, button(`Attack for ${damage}`, doAttack, { 'data-key': 'attack' })),
        potionsView(),
        button('Leave', endBattle, { class: 'ghost wide' }),
      ],
    ].flat());
    if (isNew) {
      // Potions that run out and Fire's chooser are shorter than what's here now.
      bottom.style.minHeight = `${bottom.offsetHeight}px`;
      dice.forEach(drop);
    }
  }

  function overView() {
    const { fight, reward, place } = battle;
    const monster = defeated => h('div', { class: 'foe' }, h('div', { class: 'foe-body' }, drawMonster(place, battle.look, { defeated })));
    const xpLines = reward ? [
      h('p', {}, h('b', {}, `+${reward.xp} XP`)), levelBar(progress.xp),
      reward.newLevel ? h('p', { class: 'won' }, `Level ${reward.newLevel}! ${reward.gained}`) : null,
    ] : null;
    if (fight.over === 'lose') {
      return [
        h('h2', {}, `${shadowName(place)} wins`),
        monster(false),
        h('p', {}, battle.message),
        xpLines,
        fight.practice ? h('p', {}, `${game.practicesLeft(progress, Date.now())} of ${game.practicePool(progress)} practice fights left this hour.`) : [
          button('Try again', () => startBattle(place), { class: 'wide', disabled: !game.canFight(place, getPlayer()) }),
          h('div', { class: 'msg' }, distanceText(place)),
        ],
        button('Close', endBattle, { class: 'ghost wide' }),
      ];
    }
    // 0 after the last Shadow of a set.
    const beaten = fight.practice ? 0 : game.beatenOf(progress, place.id);
    const next = beaten > 0 && game.canFight(place, getPlayer());
    return [
      h('h2', {}, fight.practice ? '✨ Practice won!' : '✨ You won!'),
      monster(true),
      h('p', {}, fight.practice ? battle.message
        : beaten ? `${battle.message} ${beaten} of ${game.SHADOWS_PER_LIGHT} Shadows beaten here.`
        : `${battle.message} ${placeName(place)} is lit, light level ${game.lightOf(progress, place.id)}.`),
      xpLines,
      reward ? h('p', {}, reward.ingredient ? `Ingredient: ${game.INGREDIENTS[reward.ingredient]}` : 'No ingredient this time.') : null,
      reward?.piece && !reward.newRecipe ? h('p', {},
        `Recipe piece: ${game.RECIPES[reward.piece].name} (${progress.pieces[reward.piece]}/${game.RECIPES[reward.piece].pieces})`) : null,
      reward?.newRecipe ? [
        h('p', { class: 'won' }, `New recipe: ${game.RECIPES[reward.newRecipe].name}! ${game.RECIPES[reward.newRecipe].icon}`),
        h('p', {}, `${needsText(reward.newRecipe)}: ${game.RECIPES[reward.newRecipe].effect}`),
      ] : null,
      next ? button('Next Shadow', () => startBattle(place), { class: 'wide' }) : null,
      button('Close', endBattle, { class: next ? 'ghost wide' : 'wide' }),
    ];
  }

  function renderBattle() {
    const card = $('battle-card');
    const focused = card.contains(document.activeElement) && document.activeElement.dataset.key;
    if (!battle.fight.over) {
      renderFight();
    } else {
      battle.view = null;
      card.replaceChildren(...overView().flat(2).filter(Boolean));
      const gained = battle.reward?.xp;
      if (gained) fillBar(card.querySelector('.level'), progress.xp - gained, progress.xp);
    }
    if (focused) card.querySelector(`[data-key="${focused}"]`)?.focus({ preventScroll: true });
  }

  $('base-btn').onclick = () => {
    sheet = sheet?.type === 'base' ? null : { type: 'base', tab: 'brew' };
    renderSheet();
  };

  // Daily ingredients come by themselves from the lit places in reach.
  function collect() {
    let next = progress;
    const got = [];
    for (const place of getPlaces()) {
      const { progress: after, reward } = game.collectDaily(next, place, getPlayer(), today());
      if (!reward) continue;
      next = after;
      got.push(`${reward.amount} ${game.INGREDIENTS[reward.ingredient]} at ${placeName(place)}`);
    }
    if (!got.length) return;
    save(next);
    onCollect(`Collected ${got.join(', ')}`);
    if (sheet?.type === 'base') renderSheet();
  }

  return {
    light: id => game.lightOf(progress, id),
    base: () => progress.base,
    channels: () => game.channels(progress),
    openCard(place) {
      sheet = { type: 'card', place };
      renderSheet();
    },
    placesLoaded() {
      const next = game.rememberPlaces(progress, getPlaces());
      if (next !== progress) save(next);
      collect();
    },
    // Redraw the open card only when its text changes, so GPS updates don't replace a button mid-tap.
    playerMoved() {
      collect();
      if (sheet?.type !== 'card' || battle) return;
      if (distanceText(sheet.place) !== lastDistance) renderSheet();
    },
  };
}
