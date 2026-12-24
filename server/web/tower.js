// How a place looks on the map: its building redrawn in colour, or, on open ground, a Lego-style block
// tower as polygons for a fill-extrusion layer. All sizes in metres.

export const PLATE_WIDTH = 16, PLATE_HEIGHT = 1.2;
export const BRICK_WIDTH = 11, BRICK_HEIGHT = 4.5;
export const DARK_BRICKS = 2, LIT_BRICKS = 3, LIGHT_PER_BRICK = 2, LIGHT_CAP = 12; // light above the cap adds nothing
export const LAMP_WIDTH = 8, LAMP_HEIGHT = 4;
export const CAP_WIDTH = 11, CAP_HEIGHT = 1.2;
export const STUD_OFFSET = 2.75, STUD_RADIUS = 1.8, STUD_HEIGHT = 1.1;
export const PLATE_STUD_OFFSET = 6.4, PLATE_STUD_RADIUS = 1.3, PLATE_STUD_HEIGHT = 0.8;

const LIT_PLATE = '#f4f1ea', DARK_PLATE = '#b8bdba';
const DARK_BRICK_COLORS = ['#9aa19e', '#aab0ad'];
const LAMP_COLOR = '#ffd23a', CAP_COLOR = '#fffdf5';
const TINT = 0.25; // how far every second lit brick is mixed towards white
// A dark place's building is mixed this far towards the pale tone. A lit one starts this far towards
// white and loses a step per light level, down to its full colour.
const PALE = '#eeeae2', DARK_PALENESS = 0.45, LIT_PALENESS = 0.35, PALENESS_PER_LIGHT = 0.035, FULL_COLOR_LIGHT = 10;

// `color` mixed `share` of the way towards `to`, each '#rgb' or '#rrggbb'.
function mix(color, to, share) {
  const channels = c => (c.length === 4 ? c.slice(1).replace(/./g, '$&$&') : c.slice(1)).match(/../g).map(h => parseInt(h, 16));
  const goal = channels(to);
  return '#' + channels(color).map((v, i) => Math.round(v + (goal[i] - v) * share).toString(16).padStart(2, '0')).join('');
}

export function paintColor(color, light) {
  if (!light) return mix(color, PALE, DARK_PALENESS);
  return mix(color, '#ffffff', Math.max(0, LIT_PALENESS - PALENESS_PER_LIGHT * Math.min(light, FULL_COLOR_LIGHT)));
}

// The rings of the one polygon of a Polygon or MultiPolygon whose outer ring holds [lon, lat], or null.
// Map tiles merge many buildings into one MultiPolygon, so only that part is the place's building.
// A point in a hole counts as inside.
export function partContaining({ type, coordinates }, [x, y]) {
  const polygons = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? coordinates : [];
  return polygons.find(([ring]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      if ((ay > y) !== (by > y) && x < ax + (y - ay) / (by - ay) * (bx - ax)) inside = !inside;
    }
    return inside;
  }) ?? null;
}

export function towerFeatures(place, light, color) {
  const perLat = 111320, perLon = perLat * Math.cos(place.lat * Math.PI / 180);
  const features = [];
  // One piece: a ring of [east, north] metres from the place, from `base` up to `height`.
  const add = (ring, base, height, fill) => {
    const pts = ring.map(([x, y]) => [place.lon + x / perLon, place.lat + y / perLat]);
    pts.push(pts[0]);
    features.push({ type: 'Feature', properties: { id: place.id, base, height, color: fill }, geometry: { type: 'Polygon', coordinates: [pts] } });
  };
  // A square block centred on the place. Returns its top.
  const block = (width, base, tall, fill) => {
    const r = width / 2;
    add([[-r, -r], [r, -r], [r, r], [-r, r]], base, base + tall, fill);
    return base + tall;
  };
  // Four 8-sided studs, at the corners of a square.
  const studs = (offset, radius, base, tall, fill) => {
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const ring = Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * 2 * Math.PI;
        return [sx * offset + radius * Math.cos(a), sy * offset + radius * Math.sin(a)];
      });
      add(ring, base, base + tall, fill);
    }
  };

  const lit = light > 0;
  const plate = lit ? LIT_PLATE : DARK_PLATE;
  let top = block(PLATE_WIDTH, 0, PLATE_HEIGHT, plate);
  studs(PLATE_STUD_OFFSET, PLATE_STUD_RADIUS, top, PLATE_STUD_HEIGHT, plate);

  const colors = lit ? [color, mix(color, '#ffffff', TINT)] : DARK_BRICK_COLORS;
  const bricks = lit ? LIT_BRICKS + Math.floor(Math.min(light, LIGHT_CAP) / LIGHT_PER_BRICK) : DARK_BRICKS;
  let topColor;
  for (let i = 0; i < bricks; i++) {
    topColor = colors[i % 2];
    top = block(BRICK_WIDTH, top, BRICK_HEIGHT, topColor);
  }
  if (lit) {
    top = block(LAMP_WIDTH, top, LAMP_HEIGHT, LAMP_COLOR);
    topColor = CAP_COLOR;
    top = block(CAP_WIDTH, top, CAP_HEIGHT, topColor);
  }
  studs(STUD_OFFSET, STUD_RADIUS, top, STUD_HEIGHT, topColor);
  return features;
}
