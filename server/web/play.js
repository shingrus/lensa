// The place card, the fight and the Base panel, and saving progress. The rules are in game.js.
import * as game from './game.js';

const KEY = 'lensa.progress';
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
const rewardText = place => {
  const i = game.fixedIngredient(place);
  return i ? game.INGREDIENTS[i] : 'Random ingredient';
};

// getPlayer returns [lon, lat] or null; onWonChange redraws the map.
export function initPlay({ getPlayer, onWonChange }) {
  let progress = load();
  let sheet = null; // { type: 'card', place } or { type: 'base' }
  let battle = null; // { place, step: 'pick' | 'fight', picks, fight, selected, fire, message, reward }
  let lastDistance = ''; // as shown on the open card

  function save(next) {
    progress = next;
    try { localStorage.setItem(KEY, JSON.stringify(progress)); } catch { /* play on without saving */ }
  }

  // --- card and Base ---

  const header = title => h('div', { class: 'head' }, h('h2', {}, title), button('✕', closeSheet, { class: 'ghost close', 'aria-label': 'Close' }));

  function distanceText(place) {
    const pos = getPlayer();
    if (!pos) return 'Waiting for your location…';
    const metres = game.distanceM(pos, [place.lon, place.lat]);
    // Round up, so a place just out of reach never reads as "60 m away".
    return metres <= game.ACTION_RADIUS_M ? '' : `${Math.ceil(metres)} m away, get within ${game.ACTION_RADIUS_M} m`;
  }

  function cardView(place) {
    const level = game.shadowLevel(place.id);
    const { health, hit } = game.LEVELS[level];
    const won = game.isWon(progress, place.id);
    return [
      header(placeName(place)),
      h('div', { class: 'msg' }, `${place.kind} · ${place.category}`),
      h('p', {}, h('b', {}, `Shadow level ${level}`), ` · health ${health} · hits for ${hit}`),
      h('p', {}, `Reward: ${rewardText(place)}`),
      won ? h('p', { class: 'won' }, '✨ You have won this place.') : [
        h('div', { class: 'msg' }, distanceText(place)),
        button('Fight', () => startBattle(place), { class: 'wide', disabled: !game.canFight(progress, place, getPlayer()) }),
      ],
    ];
  }

  function baseView() {
    return [
      header('Base'),
      h('h3', {}, 'Ingredients'),
      h('ul', { class: 'counts' }, Object.entries(game.INGREDIENTS).map(([key, name]) => h('li', {}, name, h('b', {}, String(progress.ingredients[key]))))),
      h('h3', {}, 'Potions and recipes'),
      Object.entries(game.POTIONS).map(([key, potion]) => h('div', { class: 'potion' },
        h('div', {},
          h('b', {}, `${potion.name} × ${progress.potions[key]}`),
          h('div', { class: 'msg' }, potion.effect),
          h('div', { class: 'msg' }, potion.needs.map(i => game.INGREDIENTS[i]).join(' + ')),
          h('div', { class: 'msg' }, game.knowsRecipe(progress, key) ? 'Recipe known' : `Recipe ${progress.pieces[key]}/${game.PIECES_NEEDED}`)),
        button('Brew', () => { save(game.brew(progress, key)); renderSheet(); }, { disabled: !game.canBrew(progress, key), 'aria-label': `Brew ${potion.name}` }))),
      button('Reset progress', () => {
        if (!window.confirm('Reset all progress? Wins, ingredients, recipe pieces and potions will be lost.')) return;
        save(game.newProgress());
        onWonChange();
        renderSheet();
      }, { class: 'ghost wide' }),
    ];
  }

  function renderSheet() {
    const el = $('sheet');
    el.hidden = !sheet;
    if (sheet?.type === 'card') lastDistance = distanceText(sheet.place);
    if (!sheet) return el.replaceChildren();
    el.replaceChildren(...(sheet.type === 'card' ? cardView(sheet.place) : baseView()).flat());
  }
  function closeSheet() { sheet = null; renderSheet(); }

  // --- fight ---

  function startBattle(place) {
    if (!game.canFight(progress, place, getPlayer())) return renderSheet();
    battle = { place, picks: [] };
    if (Object.values(progress.potions).some(n => n > 0)) battle.step = 'pick';
    else beginFight();
    showBattle();
  }

  function beginFight() {
    Object.assign(battle, {
      step: 'fight', fight: game.newFight(game.shadowLevel(battle.place.id), battle.picks),
      selected: new Set(), fire: null, message: 'Tap dice to reroll them, or attack.', reward: null,
    });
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

  function pickView() {
    const owned = Object.entries(game.POTIONS).filter(([key]) => progress.potions[key] > 0);
    return [
      h('h2', {}, 'Bring potions'),
      h('div', { class: 'msg' }, `Up to ${game.MAX_POTIONS}. One is only gone when you use it.`),
      owned.map(([key, potion]) => {
        const chosen = battle.picks.filter(p => p === key).length;
        return h('div', { class: 'potion' },
          h('div', {}, h('b', {}, `${potion.name} (${progress.potions[key]} owned)`), h('div', { class: 'msg' }, potion.effect)),
          h('div', { class: 'stepper' },
            button('−', () => { battle.picks.splice(battle.picks.indexOf(key), 1); renderBattle(); }, { class: 'ghost', disabled: !chosen, 'aria-label': `Bring one ${potion.name} less` }),
            h('b', {}, String(chosen)),
            button('+', () => { battle.picks = game.addPick(progress, battle.picks, key); renderBattle(); },
              { class: 'ghost', disabled: game.addPick(progress, battle.picks, key) === battle.picks, 'aria-label': `Bring one more ${potion.name}` })));
      }),
      button('Start fight', () => { beginFight(); renderBattle(); }, { class: 'wide' }),
      button('Cancel', endBattle, { class: 'ghost wide' }),
    ];
  }

  function bar(label, value, max, kind) {
    return h('div', { class: `bar ${kind}` },
      h('div', { class: 'bar-label' }, h('span', {}, label), h('b', {}, `${value} / ${max}`)),
      h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${value / max * 100}%` })));
  }

  // Applies a potion and, if the rules accept it, takes it out of the inventory right away.
  function drink(key, options, message) {
    const next = game.usePotion(battle.fight, key, options);
    if (next === battle.fight) return;
    battle.fight = next;
    battle.message = message;
    save(game.spendPotion(progress, key));
  }

  function tapDie(i) {
    if (battle.fire) battle.fire.die = i;
    else if (!battle.selected.delete(i)) battle.selected.add(i);
    renderBattle();
  }

  function doReroll() {
    battle.fight = game.reroll(battle.fight, [...battle.selected]);
    battle.selected.clear();
    battle.message = 'Rerolled.';
    renderBattle();
  }

  function doAttack() {
    const fight = game.attack(battle.fight);
    const { dealt, taken, blocked } = fight.last;
    battle.fight = fight;
    battle.selected.clear();
    battle.fire = null;
    battle.message = `You hit for ${dealt}.` + (fight.over === 'win' ? '' : blocked ? ' Stone blocked the Shadow.' : ` Shadow hit for ${taken}.`);
    if (fight.over === 'win') {
      const result = game.applyWin(progress, battle.place);
      battle.reward = result.reward;
      save(result.progress);
      onWonChange();
    }
    renderBattle();
  }

  function potionButton(key, i) {
    const { name } = game.POTIONS[key];
    return button(`${name} potion`, () => {
      if (key === 'fire') battle.fire = { die: null };
      else drink(key, {}, key === 'wind' ? 'Wind: one extra reroll this turn.' : 'Stone: the next hit will be blocked.');
      renderBattle();
    }, { class: 'ghost', disabled: !!battle.fire || (key === 'stone' && battle.fight.blocking), 'data-key': `potion-${i}` });
  }

  function fireView() {
    const { die } = battle.fire;
    return h('div', { class: 'fire' },
      h('div', {}, die === null ? 'Fire: tap a die to change.' : 'Fire: choose its new number.'),
      die === null ? null : h('div', { class: 'numbers' }, [1, 2, 3, 4, 5, 6].map(value => button(String(value), () => {
        drink('fire', { index: die, value }, `Fire: die set to ${value}.`);
        battle.selected.delete(die);
        battle.fire = null;
        renderBattle();
      }, { class: 'ghost' }))),
      button('Cancel', () => { battle.fire = null; renderBattle(); }, { class: 'ghost wide' }));
  }

  function fightView() {
    const { fight, selected, fire, place } = battle;
    const { name, damage } = game.score(fight.dice);
    return [
      h('h2', {}, placeName(place)),
      bar(`Shadow (hits for ${fight.hit})`, fight.shadowHealth, game.LEVELS[fight.level].health, 'shadow'),
      bar('You', fight.health, game.PLAYER_HEALTH, 'you'),
      fight.blocking ? h('div', { class: 'block' }, "🛡 Stone will block the Shadow's next hit") : null,
      h('div', { class: 'message', role: 'status' }, battle.message),
      h('div', { class: 'dice' }, fight.dice.map((value, i) => button(String(value), () => tapDie(i), {
        class: fire && fire.die === i ? 'die target' : 'die', 'data-key': `die-${i}`,
        'aria-pressed': String(!fire && selected.has(i)), 'aria-label': `Die ${i + 1}: ${value}`,
      }))),
      h('div', { class: 'combo' }, `${name}: ${damage} damage`),
      fire ? fireView() : [
        h('div', { class: 'actions' },
          button(`Reroll (${fight.rerolls} left)`, doReroll, { class: 'ghost', disabled: !fight.rerolls || !selected.size }),
          button(`Attack for ${damage}`, doAttack)),
        h('div', { class: 'actions' }, fight.potions.map(potionButton)),
        button('Leave', endBattle, { class: 'ghost wide' }),
      ],
    ];
  }

  function overView() {
    const { fight, reward, place } = battle;
    if (fight.over === 'lose') {
      return [
        h('h2', {}, 'The Shadow wins'),
        h('p', {}, battle.message),
        button('Try again', () => startBattle(place), { class: 'wide', disabled: !game.canFight(progress, place, getPlayer()) }),
        h('div', { class: 'msg' }, distanceText(place)),
        button('Close', endBattle, { class: 'ghost wide' }),
      ];
    }
    return [
      h('h2', {}, '✨ You won!'),
      h('p', {}, `${battle.message} ${placeName(place)} is lit.`),
      reward ? h('p', {}, `Ingredient: ${game.INGREDIENTS[reward.ingredient]}`) : null,
      reward?.piece ? h('p', {}, `Recipe piece: ${game.POTIONS[reward.piece].name} (${progress.pieces[reward.piece]}/${game.PIECES_NEEDED})`) : null,
      reward?.newRecipe ? h('p', { class: 'won' }, `New recipe: ${game.POTIONS[reward.newRecipe].name} potion!`) : null,
      button('Close', endBattle, { class: 'wide' }),
    ];
  }

  function renderBattle() {
    const card = $('battle-card');
    const focused = card.contains(document.activeElement) && document.activeElement.dataset.key;
    const view = battle.step === 'pick' ? pickView() : battle.fight.over ? overView() : fightView();
    card.replaceChildren(...view.flat(2).filter(Boolean));
    if (focused) card.querySelector(`[data-key="${focused}"]`)?.focus();
  }

  $('base-btn').onclick = () => {
    sheet = sheet?.type === 'base' ? null : { type: 'base' };
    renderSheet();
  };

  return {
    isWon: id => game.isWon(progress, id),
    openCard(place) {
      sheet = { type: 'card', place };
      renderSheet();
    },
    // Redraw the open card only when its text changes, so GPS updates don't replace a button mid-tap.
    playerMoved() {
      if (sheet?.type !== 'card' || battle) return;
      if (distanceText(sheet.place) !== lastDistance) renderSheet();
    },
  };
}
