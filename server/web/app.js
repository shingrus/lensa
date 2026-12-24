import { ACTION_RADIUS_M, CATEGORY_INGREDIENT, INGREDIENTS } from './game.js';
import { initPlay } from './play.js';
import { paintColor, partContaining, towerFeatures } from './tower.js';

const LONDON = [-0.1276, 51.5072];
const MUNICH = [11.5755, 48.1372]; // Marienplatz
const WALK_KEY = 'lensa.walk'; // the Test walk switch and where it left the player
const COLORS = { landmark: '#ff7a59', culture: '#a66cff', nature: '#2fbf71', food: '#ffb020', civic: '#3b82f6', sport: '#ef4b8c', transit: '#6b7280' };
const $ = id => document.getElementById(id);
const status = t => { $('status').textContent = t || ''; };

let testWalk = false, walkPos = LONDON;
try {
  const saved = JSON.parse(localStorage.getItem(WALK_KEY));
  if (saved?.test === true) testWalk = true;
  const [lon, lat] = saved?.pos ?? [];
  if (Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lat) <= 90) walkPos = [lon, lat];
} catch { /* first start, or no storage */ }
function saveWalk() {
  try { localStorage.setItem(WALK_KEY, JSON.stringify({ test: testWalk, pos: walkPos })); } catch { /* not saved */ }
}

const map = new maplibregl.Map({ container: 'map', style: 'style.json', center: testWalk ? walkPos : LONDON, zoom: 16, pitch: 50, maxPitch: 70 });
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');

// The legend: what each dot colour means and which ingredient its places give.
function legendRow(categories, gives) {
  const li = document.createElement('li');
  for (const c of categories) {
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = COLORS[c];
    dot.setAttribute('aria-hidden', 'true');
    li.append(dot);
  }
  const names = categories.join(', ');
  li.append(`${names[0].toUpperCase()}${names.slice(1)} · ${gives}`);
  return li;
}
const categories = Object.keys(COLORS);
const glowRow = document.createElement('li');
glowRow.textContent = '✨ Gold glow · a place you have lit';
$('legend').append(
  ...categories.filter(c => CATEGORY_INGREDIENT[c]).map(c => legendRow([c], INGREDIENTS[CATEGORY_INGREDIENT[c]])),
  legendRow(categories.filter(c => !CATEGORY_INGREDIENT[c]), 'random'),
  glowRow);
$('legend-btn').onclick = () => {
  const open = $('legend').hidden;
  $('legend').hidden = !open;
  $('legend-btn').setAttribute('aria-expanded', String(open));
};

let player = null;
function circle([lon, lat], r, n = 64) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    pts.push([lon + (r / (111320 * Math.cos(lat * Math.PI / 180))) * Math.cos(a), lat + (r / 111320) * Math.sin(a)]);
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] } };
}
// The coordinates line, latitude first. from: 'walk', the GPS accuracy in metres, or
// nothing for a position that isn't the player's (the London fallback), which hides it.
function showCoords([lon, lat], from) {
  const at = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  $('coords').hidden = from === undefined;
  $('coords').textContent = from === undefined ? '' : from === 'walk' ? `Test walk: ${at}` : `You: ${at} (±${Math.round(from)} m)`;
}
function setPlayer(lngLat, from) {
  if (!player) { const el = document.createElement('div'); el.className = 'player'; player = new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(map); }
  player.setLngLat(lngLat);
  map.getSource('reach')?.setData(circle(lngLat, ACTION_RADIUS_M));
  play.playerMoved();
  showCoords(lngLat, from);
}
const playerPos = () => player ? player.getLngLat().toArray() : null;

let pois = new Map(); // id -> place, as last loaded
function drawPois() {
  map.getSource('pois')?.setData({ type: 'FeatureCollection', features: [...pois.values()].map(p => (
    { type: 'Feature', properties: { ...p, light: play.light(p.id) }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })) });
  shown = ''; // the places or their light changed
  showPlaces();
  showChannels();
}

let channelsShown = ''; // the Base and lines drawn now
// From saved progress, not the places loaded, so lines reach places off screen.
function showChannels() {
  if (!map.getSource('channels')) return;
  const base = play.base(), lines = play.channels();
  const next = JSON.stringify([base, lines]);
  if (next === channelsShown) return;
  channelsShown = next;
  map.getSource('channels').setData({ type: 'FeatureCollection', features: lines.map(({ from, to, light }) => (
    { type: 'Feature', properties: { light }, geometry: { type: 'LineString', coordinates: [from, to] } })) });
  map.getSource('base').setData({ type: 'FeatureCollection', features: base
    ? [{ type: 'Feature', properties: { id: base.id }, geometry: { type: 'Point', coordinates: base.at } }] : [] });
}

const buildings = new Map(); // place id -> the building parts it is in, [] on open ground
let shown = ''; // what is painted and built now

// Redraws each place's building in its colour, and puts a tower on each place on open ground. A place
// not yet looked up gets neither. Does nothing without a change, because a redraw ends in another `idle`.
function showPlaces() {
  if (!map.getSource('towers')) return;
  const painted = new Map(), open = []; // building part -> { light, feature }, and the places for towers
  for (const p of pois.values()) {
    const parts = buildings.get(p.id);
    if (!parts) continue;
    if (!parts.length) open.push(p);
    const light = play.light(p.id), color = paintColor(COLORS[p.category] ?? '#999', light);
    for (const { coordinates, height, base } of parts) {
      const key = JSON.stringify([coordinates[0][0], height]); // places sharing a part: the brightest wins
      if (painted.has(key) && light <= painted.get(key).light) continue;
      painted.set(key, { light, feature: { type: 'Feature', properties: { id: p.id, color, height, base }, geometry: { type: 'Polygon', coordinates } } });
    }
  }
  const features = [...painted.values()].map(v => v.feature);
  const next = JSON.stringify([features.map(f => JSON.stringify(f)).sort(), open.map(p => p.id).sort((a, b) => a - b)]);
  if (next === shown) return;
  shown = next;
  map.getSource('painted').setData({ type: 'FeatureCollection', features });
  map.getSource('towers').setData({ type: 'FeatureCollection', features: open.flatMap(p => towerFeatures(p, play.light(p.id), COLORS[p.category] ?? '#999')) });
}
// Looks up the buildings under the places on screen; off screen there is nothing to query, which
// would pass for open ground. A place once found in a building stays in it.
function findBuildings() {
  if (map.getZoom() < 14) return; // as far out as buildings are drawn
  const { clientWidth, clientHeight } = map.getCanvas();
  for (const p of pois.values()) {
    const at = [p.lon, p.lat], point = map.project(at);
    if (point.x < 0 || point.y < 0 || point.x > clientWidth || point.y > clientHeight) continue;
    const parts = map.queryRenderedFeatures(point, { layers: ['building-3d'] }).flatMap(f => {
      const coordinates = partContaining(f.geometry, at);
      return coordinates ? [{ coordinates, height: f.properties.render_height ?? 6, base: f.properties.render_min_height ?? 0 }] : [];
    });
    if (parts.length || !buildings.get(p.id)?.length) buildings.set(p.id, parts);
  }
  showPlaces();
}

const collected = t => { $('collected').textContent = t; $('collected').hidden = false; };
const play = initPlay({ getPlayer: playerPos, getPlaces: () => pois.values(), onLightChange: drawPois, onCollect: collected });
if (testWalk) setPlayer(walkPos, 'walk');

map.on('load', () => {
  // The places' own buildings, redrawn in colour right over the map's grey ones. Heights follow
  // building-3d in style.json, a touch taller so our roof wins over the map's.
  const layers = map.getStyle().layers;
  map.addSource('painted', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'painted', type: 'fill-extrusion', source: 'painted', minzoom: 14, paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['*', 0.6, ['get', 'base']], 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14, 0, 16, ['+', ['*', 0.6, ['get', 'height']], 0.3]], 'fill-extrusion-opacity': 1 } },
    layers[layers.findIndex(l => l.id === 'building-3d') + 1]?.id);
  map.addSource('reach', { type: 'geojson', data: circle(playerPos() ?? LONDON, ACTION_RADIUS_M) });
  map.addLayer({ id: 'reach', type: 'fill', source: 'reach', paint: { 'fill-color': '#3b82f6', 'fill-opacity': 0.12 } });
  map.addLayer({ id: 'reach-line', type: 'line', source: 'reach', paint: { 'line-color': '#3b82f6', 'line-width': 2, 'line-dasharray': [2, 2] } });

  map.addSource('pois', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const color = ['match', ['get', 'category'], ...Object.entries(COLORS).flat(), '#999'];
  const lit = ['>', ['get', 'light'], 0];
  // Lit places glow gold, more the higher their light, up to level 10; the others are a little dimmed.
  const glow = (size, perLevel) => ['+', size, ['*', ['min', ['get', 'light'], 10], perLevel]];
  map.addLayer({ id: 'poi-glow', type: 'circle', source: 'pois', filter: lit, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, glow(8, 0.6), 18, glow(30, 2)], 'circle-color': '#ffd000', 'circle-blur': 0.6, 'circle-opacity': ['interpolate', ['linear'], ['get', 'light'], 1, 0.75, 10, 1], 'circle-pitch-alignment': 'map' } });
  // Light channels lie on the ground, under the buildings: a wide faint glow and a brighter core.
  map.addSource('channels', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  for (const [id, near, far, blur, opacity] of [['channels-glow', glow(4, 0.6), glow(14, 2), 6, [0.15, 0.35]], ['channels', glow(1.5, 0.25), glow(5, 0.7), 1.5, [0.6, 0.95]]]) {
    map.addLayer({ id, type: 'line', source: 'channels', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffd000', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, near, 18, far], 'line-blur': blur, 'line-opacity': ['interpolate', ['linear'], ['get', 'light'], 1, opacity[0], 10, opacity[1]] } }, 'building-3d');
  }
  // The Base is also a place, so its ring goes under the place's dot.
  map.addSource('base', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'base', type: 'circle', source: 'base', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 8, 18, 22], 'circle-color': '#fff', 'circle-stroke-color': '#f5a800', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 18, 7], 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: 'poi-halo', type: 'circle', source: 'pois', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 4, 18, 16], 'circle-color': color, 'circle-opacity': 0.2, 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: 'poi', type: 'circle', source: 'pois', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 18, 9], 'circle-color': ['case', lit, '#fff3a0', color], 'circle-opacity': ['case', lit, 1, 0.75], 'circle-stroke-color': ['case', lit, '#f5a800', '#fff'], 'circle-stroke-width': ['case', lit, 4, 2.5] } });
  map.addSource('towers', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'towers', type: 'fill-extrusion', source: 'towers', minzoom: 14, paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': true } });
  map.addLayer({ id: 'poi-label', type: 'symbol', source: 'pois', minzoom: 16,
    layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-optional': true },
    paint: { 'text-color': '#23422f', 'text-halo-color': '#fff', 'text-halo-width': 2 } });

  map.addLayer({ id: 'base-label', type: 'symbol', source: 'base',
    layout: { 'text-field': 'Base', 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-offset': [0, -1.6], 'text-anchor': 'bottom', 'text-allow-overlap': true },
    paint: { 'text-color': '#8a5a00', 'text-halo-color': '#fff', 'text-halo-width': 2 } });
  showChannels();

  map.on('click', onMapClick);
  for (const layer of ['poi', 'towers', 'painted', 'base', 'base-label']) {
    map.on('mouseenter', layer, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layer, () => { map.getCanvas().style.cursor = ''; });
  }

  map.on('moveend', loadPois);
  map.on('idle', findBuildings);
  loadPois();
  if (!testWalk) startGps();
});

// A place near the click opens its card. Otherwise, with Test walk on, the player moves there.
function onMapClick({ point, lngLat }) {
  const slop = 8; // px, for fingers
  const hits = map.queryRenderedFeatures([[point.x - slop, point.y - slop], [point.x + slop, point.y + slop]], { layers: ['poi', 'poi-label', 'towers', 'painted', 'base', 'base-label'] });
  const away = p => { const at = map.project([p.lon, p.lat]); return Math.hypot(at.x - point.x, at.y - point.y); };
  const near = hits.map(f => pois.get(f.properties.id)).filter(Boolean).sort((a, b) => away(a) - away(b))[0];
  if (near) return play.openCard(near);
  if (!testWalk) return;
  walkPos = lngLat.wrap().toArray();
  saveWalk();
  setPlayer(walkPos, 'walk');
}

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function loadPois() {
  if (map.getZoom() < 13) { pois = new Map(); drawPois(); status('Zoom in to see POIs'); return; }
  const b = map.getBounds();
  const res = await fetch(`/api/pois?bbox=${[b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map(n => n.toFixed(5)).join(',')}`);
  if (!res.ok) return status('Could not load POIs');
  const body = await res.json();
  pois = new Map(body.pois.map(p => [p.id, p]));
  play.placesLoaded(); // first, so what it remembers is drawn
  drawPois();
  status(`${pois.size} POIs in view${testWalk ? '. Test walk: click the map to move.' : ''}`);
}

let gpsWatch = null;
function stopGps() {
  if (gpsWatch !== null) navigator.geolocation.clearWatch(gpsWatch);
  gpsWatch = null;
}
function startGps() {
  stopGps();
  if (!navigator.geolocation) { if (!player) setPlayer(LONDON); return status('Location unavailable'); }
  let first = true;
  // A callback can still arrive after clearWatch, so each one checks that its watch is the current one.
  const id = navigator.geolocation.watchPosition(
    pos => {
      if (testWalk || gpsWatch !== id) return;
      const ll = [pos.coords.longitude, pos.coords.latitude];
      setPlayer(ll, pos.coords.accuracy);
      if (first) map.jumpTo({ center: ll });
      first = false;
    },
    () => {
      if (testWalk || gpsWatch !== id) return;
      if (!player) { setPlayer(LONDON); status('Location unavailable, showing London'); }
      else status('Location unavailable');
    },
    { enableHighAccuracy: true });
  gpsWatch = id;
}
$('test-walk').checked = testWalk;
$('test-walk').onchange = e => {
  testWalk = e.target.checked;
  if (testWalk) {
    stopGps();
    walkPos = playerPos() ?? walkPos;
    setPlayer(walkPos, 'walk');
    status('Test walk: click the map to move.');
  } else {
    status('Following your location.');
    $('coords').hidden = true; // until the first real fix
    startGps();
  }
  saveWalk();
};
$('locate').onclick = () => player && map.flyTo({ center: player.getLngLat(), zoom: 17 });
$('london').onclick = () => map.flyTo({ center: LONDON, zoom: 16 });
$('munich').onclick = () => map.flyTo({ center: MUNICH, zoom: 16 });

// --- auth ---
async function refreshMe() {
  const res = await fetch('/api/me');
  const signedIn = res.ok;
  $('auth-in').hidden = !signedIn; $('auth-out').hidden = signedIn;
  if (signedIn) $('me').textContent = (await res.json()).user.email;
}
$('login').onsubmit = async e => {
  e.preventDefault();
  const res = await fetch('/api/auth/magic-link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: $('email').value }) });
  const body = await res.json();
  const msg = $('login-msg');
  if (body.error === 'sign_in_off') msg.textContent = "Sign-in isn't available yet.";
  else if (!res.ok) msg.textContent = body.error === 'too_many_requests' ? 'Link already sent, wait a minute.' : 'Could not send link.';
  else if (body.devLink) msg.innerHTML = `Dev mode (no SMTP): <a href="${escapeHtml(body.devLink)}">sign in</a>`;
  else msg.textContent = 'Check your email for the sign-in link.';
};
$('logout').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST' }); refreshMe(); };
$('import').onclick = async () => {
  const b = map.getBounds(), btn = $('import');
  btn.disabled = true; status('Importing from OpenStreetMap…');
  const res = await fetch('/api/pois/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() }) });
  btn.disabled = false;
  const body = await res.json();
  status(res.ok ? `Imported ${body.imported} POIs` : `Import failed: ${body.error || res.status}${body.error === 'bbox_too_large' ? ' (zoom in)' : ''}`);
  if (res.ok) loadPois();
};
if (new URLSearchParams(location.search).get('login') === 'expired') $('login-msg').textContent = 'That link expired or was already used.';
refreshMe();
