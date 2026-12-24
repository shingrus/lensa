// Run from server/: node --test web/tower.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as t from './tower.js';

const place = { id: 7, lon: -0.1276, lat: 51.5072 };
const COLOR = '#3b82f6';
const perLon = 111320 * Math.cos(place.lat * Math.PI / 180);

const span = (f, axis) => { const v = f.geometry.coordinates[0].map(p => p[axis]); return Math.max(...v) - Math.min(...v); };
// The pieces by kind, told apart by their width in metres. The cap is as wide as a brick, so it goes by colour.
function parts(light) {
  const all = t.towerFeatures(place, light, COLOR);
  const wide = w => all.filter(f => Math.abs(span(f, 0) * perLon - w) < 0.01);
  const cap = wide(t.CAP_WIDTH).filter(f => f.properties.color === '#fffdf5');
  return {
    all, cap,
    plate: wide(t.PLATE_WIDTH),
    bricks: wide(t.BRICK_WIDTH).filter(f => !cap.includes(f)),
    lamp: wide(t.LAMP_WIDTH),
    studs: wide(2 * t.STUD_RADIUS),
    plateStuds: wide(2 * t.PLATE_STUD_RADIUS),
  };
}

test('a dark tower has 2 bricks and no lamp or cap', () => {
  const p = parts(0);
  assert.equal(p.bricks.length, 2);
  assert.equal(p.lamp.length, 0);
  assert.equal(p.cap.length, 0);
  assert.equal(p.all.length, 1 + 4 + 2 + 4);
});

test('a lit tower grows with its light level, up to 12', () => {
  for (const [light, bricks] of [[1, 3], [8, 7], [12, 9], [22, 9]]) {
    const p = parts(light);
    assert.equal(p.bricks.length, bricks, `light ${light}`);
    assert.equal(p.lamp.length, 1);
    assert.equal(p.cap.length, 1);
    assert.equal(p.all.length, 1 + 4 + bricks + 2 + 4);
  }
});

test('every piece sits exactly on the one below', () => {
  for (const light of [0, 1, 8, 22]) {
    const p = parts(light);
    assert.equal(p.plate[0].properties.base, 0);
    let top = p.plate[0].properties.height;
    for (const s of p.plateStuds) assert.equal(s.properties.base, top);
    for (const f of [...p.bricks, ...p.lamp, ...p.cap]) {
      assert.equal(f.properties.base, top);
      top = f.properties.height;
    }
    assert.equal(p.plateStuds.length, 4);
    assert.equal(p.studs.length, 4);
    const topPiece = p.cap[0] ?? p.bricks.at(-1);
    for (const s of p.studs) {
      assert.equal(s.properties.base, top);
      assert.equal(s.properties.color, topPiece.properties.color);
    }
  }
});

test('every feature carries the place id and is a closed polygon ring', () => {
  for (const light of [0, 5]) {
    for (const f of t.towerFeatures(place, light, COLOR)) {
      assert.equal(f.properties.id, place.id);
      assert.equal(f.geometry.type, 'Polygon');
      const ring = f.geometry.coordinates[0];
      assert.ok(ring.length >= 5);
      assert.deepEqual(ring[0], ring.at(-1));
      assert.ok(f.properties.height > f.properties.base);
    }
  }
});

test('a dark tower is a softer shade of its category colour, on a pale plate', () => {
  const p = parts(0);
  assert.deepEqual(p.bricks.map(f => f.properties.color), ['#8cb1ed', '#a9c5f2']); // paintColor, then 25% to white
  assert.equal(p.bricks[0].properties.color, t.paintColor(COLOR, 0));
  for (const f of [...p.plate, ...p.plateStuds]) assert.equal(f.properties.color, '#f4f1ea');
  const bricksOf = color => t.towerFeatures(place, 0, color).filter(f => Math.abs(span(f, 0) * perLon - t.BRICK_WIDTH) < 0.01).map(f => f.properties.color);
  assert.notDeepEqual(bricksOf('#e74c3c'), bricksOf(COLOR));
});

test('the footprint of a brick is about 11 m wide', () => {
  const brick = parts(0).bricks[0];
  assert.ok(Math.abs(span(brick, 0) * perLon - 11) < 0.11);
  assert.ok(Math.abs(span(brick, 1) * 111320 - 11) < 0.11);
});

test('lit bricks alternate with a lighter tint, also from a short colour', () => {
  assert.deepEqual(parts(2).bricks.map(f => f.properties.color), [COLOR, '#6ca1f8', COLOR, '#6ca1f8']);
  assert.equal(t.towerFeatures(place, 1, '#999').some(f => f.properties.color === '#b3b3b3'), true);
});

test('a building is pale when dark and gets its full colour by level 10', () => {
  assert.equal(t.paintColor('#000000', 0), '#6b6966'); // 45% of the way to the pale tone
  const red = light => parseInt(t.paintColor(COLOR, light).slice(1, 3), 16);
  assert.ok(red(1) > red(10));
  assert.equal(t.paintColor(COLOR, 10), COLOR);
  assert.equal(t.paintColor(COLOR, 22), COLOR);
  assert.equal(t.paintColor('#999', 10), '#999999');
  assert.equal(t.paintColor('#999', 0), '#bfbdba');
});

const square = x => [[[x, 0], [x + 2, 0], [x + 2, 2], [x, 2], [x, 0]]];
const polygon = { type: 'Polygon', coordinates: square(0) };
const multi = { type: 'MultiPolygon', coordinates: [square(0), square(10)] };

test('the part of a building under a point, holes and all', () => {
  const hole = [[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 0.5]];
  const holed = { type: 'Polygon', coordinates: [...square(0), hole] };
  assert.deepEqual(t.partContaining(holed, [1.8, 1.8]), holed.coordinates);
  assert.equal(t.partContaining(polygon, [3, 1]), null);
  assert.equal(t.partContaining(polygon, [1, 3]), null);
  assert.deepEqual(t.partContaining(multi, [11, 1]), square(10));
  assert.deepEqual(t.partContaining(multi, [1, 1]), square(0));
  assert.equal(t.partContaining(multi, [5, 1]), null);
  assert.equal(t.partContaining({ type: 'Point', coordinates: [1, 1] }, [1, 1]), null);
});
