// A Shadow monster for each place, generated from its coordinates, so everyone sees the same one
// and nothing has to be stored. monsterTraits and monsterMarkup need no DOM; drawMonster does.

export const BODIES = ['dome', 'drop', 'bell', 'mushroom', 'squat', 'box', 'tall'];
export const EYES = ['round', 'oval', 'slit', 'sleepy', 'square'];
export const MOUTHS = ['smile', 'grin', 'fangs', 'open', 'stitch', 'wavy'];
export const HEADS = ['horns', 'ears', 'antennae', 'none'];
export const LIMBS = ['arms', 'tentacles', 'none'];
export const MARKS = ['spots', 'stripes', 'belly', 'star', 'none'];
export const HEMS = ['scallop', 'ragged', 'tail', 'drips'];

const STARTS = ['Mor', 'Vex', 'Gloo', 'Nyx', 'Zar', 'Umb', 'Bru', 'Skel', 'Dro', 'Fen', 'Grim', 'Kra', 'Murk', 'Osk', 'Pim', 'Quil', 'Raz', 'Sno', 'Thra', 'Vul', 'Wisp', 'Hex'];
const MIDDLES = ['', '', '', 'a', 'i', 'o', 'u', 'el', 'or'];
const ENDS = ['gul', 'ling', 'mire', 'nox', 'gash', 'wick', 'zula', 'beth', 'gump', 'rok', 'bble', 'vosh', 'dred', 'mog', 'fang'];

// --- seed ---

// The place's position to 5 decimals (about 1 m). Adding 0 turns -0 into 0.
const seedText = ({ lat, lon }) => [lat, lon].map(v => (Math.round(v * 1e5) / 1e5 + 0).toFixed(5)).join(',');

// FNV-1a, then the murmur3 finalizer so that near-equal strings end far apart.
function hashText(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

// mulberry32
function prng(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

// level is 1 to 3, how the Shadow compares with the player. It only makes the monster bigger and meaner:
// every draw happens at every level.
export function monsterTraits(place, level) {
  const rng = prng(hashText(seedText(place)));
  const pick = list => list[Math.floor(rng() * list.length)];
  const traits = {
    body: pick(BODIES),
    hue: Math.floor(rng() * 360),
    eyes: 1 + Math.floor(rng() * 4),
    eyeShape: pick(EYES),
    eyeSize: pick([0.75, 1, 1.25]),
    eyeHue: pick([50, 90, 170, 25, 330]),
    mouth: pick(MOUTHS),
    head: pick(HEADS),
    limbs: pick(LIMBS),
    mark: pick(MARKS),
    hem: pick(HEMS),
    name: pick(STARTS) + pick(MIDDLES) + pick(ENDS),
    level,
  };
  if (level >= 2 && (traits.mouth === 'smile' || traits.mouth === 'wavy')) traits.mouth = 'fangs';
  if (level >= 3) {
    if (traits.mouth !== 'fangs') traits.mouth = 'grin';
    if (traits.head === 'none') traits.head = 'horns';
  }
  return traits;
}

// --- drawing, in a 100 x 100 box ---

// The rounded top of an outline: 0 at t = 0, 1 from t = k down.
const cap = (t, k) => Math.sqrt(1 - (1 - Math.min(t / k, 1)) ** 2);

// Each body is a symmetric outline: half-width at t, from 0 (top) to 1 (hem). Every other part is
// placed with that same function, so it sits on the body. eye and mouth are values of t.
const SHAPES = {
  dome: { top: 24, height: 58, eye: 0.38, mouth: 0.68, w: t => 29 * cap(t, 0.5) },
  drop: { top: 18, height: 64, eye: 0.54, mouth: 0.78, w: t => 34 * Math.sin(t * Math.PI * 0.72) ** 1.1 },
  bell: { top: 24, height: 58, eye: 0.34, mouth: 0.64, w: t => 18 * cap(t, 0.3) + 19 * t ** 2 },
  mushroom: { top: 20, height: 64, eye: 0.32, mouth: 0.68,
    w: t => t < 0.5 ? 37 * cap(t, 0.38) : Math.max(21, 37 - (t - 0.5) * 120) },
  squat: { top: 40, height: 42, eye: 0.36, mouth: 0.72, w: t => 39 * cap(t, 0.7) },
  box: { top: 26, height: 56, eye: 0.36, mouth: 0.68, w: t => 29 * (1 - (1 - Math.min(t / 0.3, 1)) ** 4) ** 0.25 },
  tall: { top: 18, height: 66, eye: 0.3, mouth: 0.56, w: t => 21 * cap(t, 0.3) - 3 * Math.sin(t * Math.PI) ** 6 },
};

const n = v => Math.round(v * 10) / 10;
const path = (d, fill, extra = '') => `<path d="${d}" fill="${fill}"${extra}/>`;
const circle = (x, y, r, fill, extra = '') => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}"${extra}/>`;
const line = (d, colour, width) => path(d, 'none', ` stroke="${colour}" stroke-width="${n(width)}" stroke-linecap="round" stroke-linejoin="round"`);

function hemPoints(hem, half, y) {
  const at = (f, dy) => `${n(50 + half * f)} ${n(y + dy)}`;
  if (hem === 'ragged') return ` L${at(0.8, 13)} L${at(0.55, 2)} L${at(0.3, 10)} L${at(0.05, 1)} L${at(-0.25, 14)} L${at(-0.5, 2)} L${at(-0.8, 11)} L${at(-1, 0)}`;
  if (hem === 'tail') return ` Q${at(0.8, 8)} ${at(0.3, 6)} Q${at(0.15, 15)} 70 ${n(y + 12)} Q${at(0.1, 24)} ${at(-0.3, 8)} Q${at(-0.8, 8)} ${at(-1, 0)}`;
  if (hem === 'drips') return ` Q${at(0.95, 14)} ${at(0.7, 9)} Q${at(0.55, 0)} ${at(0.35, 4)} Q${at(0.2, 20)} ${at(0, 12)} Q${at(-0.15, 0)} ${at(-0.4, 3)} Q${at(-0.65, 17)} ${at(-0.8, 7)} Q${at(-0.9, 1)} ${at(-1, 0)}`;
  let d = '';
  for (let i = 0; i < 4; i++) d += ` Q${at(0.75 - i * 0.5, 13)} ${at(0.5 - i * 0.5, 1)}`;
  return d;
}

export function monsterMarkup(traits) {
  const { body, hue, level, head, limbs, mark, mouth, eyeShape } = traits;
  const shape = SHAPES[body];
  const y = t => shape.top + shape.height * t;
  const w = shape.w;
  const skin = `hsl(${hue} 38% 24%)`, rim = `hsl(${hue} 45% 42%)`, dark = `hsl(${hue} 45% 9%)`;
  const glow = `hsl(${traits.eyeHue} 100% 68%)`, bone = '#f4efe0';
  const sides = draw => draw(-1) + draw(1);
  let behind = '', front = '';

  // Head parts and limbs start well inside the body and are drawn behind it.
  if (head === 'horns' || head === 'ears') {
    const part = (t1, t2, reach, rise) => sides(s => {
      const x1 = 50 + s * w(t1) * 0.45, x2 = 50 + s * (w(t2) - 3);
      const tipX = 50 + s * Math.min(47, w(t2) * 0.8 + reach), tipY = y(t1) - rise;
      return head === 'horns'
        ? path(`M${n(x1)} ${n(y(t1) + 3)} Q${n(x1 + s * 2)} ${n(tipY + 3)} ${n(tipX)} ${n(tipY)} Q${n(x2 + s * 5)} ${n(y(t1))} ${n(x2)} ${n(y(t2))} Z`, rim)
        : path(`M${n(x1)} ${n(y(t1) + 3)} Q${n(x1)} ${n(tipY)} ${n(tipX)} ${n(tipY)} Q${n(x2 + s * 9)} ${n(tipY + 4)} ${n(x2)} ${n(y(t2))} Z`, skin, ` stroke="${rim}" stroke-width="2"`);
    });
    behind += part(0.12, 0.28, 4 + level * 2, 7 + level * 3);
    if (level >= 3 && head === 'horns') behind += part(0.3, 0.48, 13, 2);
  } else if (head === 'antennae') {
    behind += sides(s => {
      const x = 50 + s * (10 + level * 4), tipY = shape.top - 11 - level;
      return line(`M${50 + s * 3} ${n(y(0.15))} Q${50 + s * 4} ${n(tipY)} ${x} ${n(tipY)}`, rim, 2.5) +
        circle(x, tipY, 3 + level / 2, glow);
    });
  }

  if (limbs !== 'none') {
    behind += sides(s => {
      const t = limbs === 'arms' ? 0.56 : 0.66;
      const x = 50 + s * (w(t) - 5), out = v => n(Math.max(2, Math.min(98, 50 + s * (w(t) + v))));
      if (limbs === 'arms') {
        const hand = `${out(10)} ${n(y(t) + 10)}`;
        return line(`M${n(x)} ${n(y(t))} Q${out(12)} ${n(y(t) - 4)} ${hand}`, skin, 7) +
          line(`M${hand} l${s * 4} 5 M${hand} l0 7 M${hand} l${s * -4} 5`, rim, 2.5);
      }
      return line(`M${n(x)} ${n(y(t))} q${s * 14} -2 ${n(out(11) - x)} -10`, rim, 4.5) +
        line(`M${n(x)} ${n(y(t + 0.15))} Q${out(4)} ${n(y(t + 0.15))} ${out(13)} ${n(y(t + 0.15) + 8)}`, rim, 4.5);
    });
  }

  // Down the right side, along the wispy hem, and up the left side.
  const steps = Array.from({ length: 25 }, (_, i) => i / 24);
  const right = steps.map(t => `${n(50 + w(t))} ${n(y(t))}`);
  const left = steps.map(t => `${n(50 - w(t))} ${n(y(t))}`).reverse();
  const outline = `M${right.join(' L')}${hemPoints(traits.hem, w(1), y(1))} L${left.join(' L')} Z`;
  const bodyPath = path(outline, skin, ` stroke="${rim}" stroke-width="1.8" stroke-linejoin="round"`);

  // Markings
  if (mark === 'spots') {
    front += [[-0.66, 0.52], [0.7, 0.6], [0.55, 0.86], [-0.5, 0.82]]
      .map(([f, t], i) => circle(50 + f * w(t), y(t), 3.5 - i % 2, rim)).join('');
  } else if (mark === 'stripes') {
    front += [0.52, 0.66, 0.8].map(t => sides(s => line(`M${n(50 + s * (w(t) - 2))} ${n(y(t))} l${s * -7} 2`, rim, 3))).join('');
  } else if (mark === 'belly') {
    front += `<ellipse cx="50" cy="${n(y(0.78))}" rx="${n(w(0.78) * 0.55)}" ry="${n(shape.height * 0.17)}" fill="hsl(${hue} 35% 36%)"/>`;
  } else if (mark === 'star') {
    const c = y(0.11) + 1;
    front += path(`M50 ${n(c - 5)} L51.5 ${n(c - 1.5)} L55 ${n(c)} L51.5 ${n(c + 1.5)} L50 ${n(c + 5)} L48.5 ${n(c + 1.5)} L45 ${n(c)} L48.5 ${n(c - 1.5)} Z`, glow, ' opacity="0.8"');
  }

  // Eyes: the largest that fit inside the body at their height.
  const eyeY = y(shape.eye), room = w(shape.eye) - 3;
  const many = traits.eyes > 2;
  const r = traits.eyes === 1
    ? Math.min(11 * traits.eyeSize, room * 0.6)
    : Math.min((many ? 5.5 : 7) * traits.eyeSize, room / 2.35);
  const dx = r * 1.3;
  const eye = (x, cy, size) => {
    const ry = eyeShape === 'oval' ? size * 1.3 : size;
    const white = eyeShape === 'square'
      ? `<rect x="${n(x - size)}" y="${n(cy - size)}" width="${n(size * 2)}" height="${n(size * 2)}" rx="${n(size * 0.35)}" fill="${glow}"/>`
      : `<ellipse cx="${n(x)}" cy="${n(cy)}" rx="${n(eyeShape === 'oval' ? size * 0.85 : size)}" ry="${n(ry)}" fill="${glow}"/>`;
    const pupil = eyeShape === 'slit'
      ? `<ellipse cx="${n(x)}" cy="${n(cy)}" rx="${n(size * 0.18)}" ry="${n(size * 0.8)}" fill="${dark}"/>`
      : circle(x, cy + size * 0.1, size * 0.4, dark);
    const lid = eyeShape === 'sleepy'
      ? path(`M${n(x - size - 0.5)} ${n(cy - size * 0.1)} A${n(size + 0.5)} ${n(size + 0.5)} 0 0 1 ${n(x + size + 0.5)} ${n(cy - size * 0.1)} Z`, skin)
      : '';
    return circle(x, cy, size * 1.35, glow, ' opacity="0.22"') + white + pupil + lid + circle(x - size * 0.3, cy - size * 0.2, size * 0.14, '#fff');
  };
  const main = traits.eyes === 1 ? [[50, r]] : [[50 - dx, r], [50 + dx, r]];
  front += main.map(([x, size]) => eye(x, eyeY, size)).join('');
  if (many) {
    const upY = eyeY - r * 2.1, small = r * 0.7;
    front += (traits.eyes === 3 ? [50] : [50 - dx * 0.75, 50 + dx * 0.75]).map(x => eye(x, upY, small)).join('');
  }
  if (level >= 2) {
    // Brows slanting down to the middle, steeper and heavier at level 3.
    const tilt = r * (level >= 3 ? 0.75 : 0.4), by = eyeY - r * 0.85;
    front += main.length === 1
      ? line(`M${n(50 - r * 1.2)} ${n(by - tilt)} L50 ${n(by)} L${n(50 + r * 1.2)} ${n(by - tilt)}`, dark, level + 0.5)
      : sides(s => line(`M${n(50 + s * (dx + r))} ${n(by - tilt)} L${n(50 + s * (dx - r))} ${n(by + tilt * 0.5)}`, dark, level + 0.5));
  }

  // Mouth
  const my = y(shape.mouth), mw = Math.min(w(shape.mouth) * 0.55, 15);
  const x = f => n(50 + mw * f);
  if (mouth === 'smile') front += line(`M${x(-0.8)} ${n(my - 1)} Q50 ${n(my + 7)} ${x(0.8)} ${n(my - 1)}`, glow, 2);
  else if (mouth === 'wavy') front += line(`M${x(-0.9)} ${n(my)} q${n(mw * 0.45)} -5 ${n(mw * 0.9)} 0 t${n(mw * 0.9)} 0`, glow, 2);
  else if (mouth === 'stitch') {
    front += line(`M${x(-1)} ${n(my)} L${x(1)} ${n(my)}`, glow, 1.8) +
      [-0.66, -0.22, 0.22, 0.66].map(f => line(`M${x(f)} ${n(my - 3)} v6`, glow, 1.6)).join('');
  } else if (mouth === 'open') {
    front += `<ellipse cx="50" cy="${n(my + 1)}" rx="${n(mw * 0.45)}" ry="${n(mw * 0.55)}" fill="${dark}" stroke="${rim}" stroke-width="1.5"/>` +
      path(`M${x(-0.25)} ${n(my - mw * 0.44 + 1)} l${n(mw * 0.12)} 4 l${n(mw * 0.12)} -4 Z`, bone);
  } else {
    const depth = mouth === 'grin' ? mw * 0.85 : mw * 0.6;
    front += path(`M${x(-1)} ${n(my - 2)} Q50 ${n(my + 1)} ${x(1)} ${n(my - 2)} Q50 ${n(my + depth * 1.4)} ${x(-1)} ${n(my - 2)} Z`, dark);
    const tooth = (f, long) => path(`M${x(f - 0.16)} ${n(my - 1)} L${x(f)} ${n(my + long)} L${x(f + 0.16)} ${n(my - 1)} Z`, bone);
    front += mouth === 'grin'
      ? [-0.66, -0.33, 0, 0.33, 0.66].map(f => tooth(f, depth * 0.3)).join('')
      : [-0.5, 0.5].map(f => tooth(f, depth * 0.7)).join('');
  }

  const scale = [0.86, 0.93, 1][level - 1];
  return `<g transform="translate(50 98) scale(${scale}) translate(-50 -98)">${behind}${bodyPath}${front}</g>`;
}

export function drawMonster(place, level, { defeated = false } = {}) {
  const traits = monsterTraits(place, level);
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 100 100');
  el.setAttribute('class', defeated ? 'monster defeated' : 'monster');
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', defeated ? `${traits.name}, the Shadow of this place, defeated` : `${traits.name}, the Shadow of this place`);
  el.innerHTML = monsterMarkup(traits); // numbers and fixed words only, nothing from the place's text
  return el;
}
