const LONDON = [-0.1276, 51.5072];
const ACTION_RADIUS_M = 60; // how close you must be to interact with a POI
const COLORS = { landmark: '#ff7a59', culture: '#a66cff', nature: '#2fbf71', food: '#ffb020', civic: '#3b82f6', sport: '#ef4b8c', transit: '#6b7280' };
const $ = id => document.getElementById(id);
const status = t => { $('status').textContent = t || ''; };

const map = new maplibregl.Map({ container: 'map', style: 'style.json', center: LONDON, zoom: 16, pitch: 50, maxPitch: 70 });
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');

let player = null;
function circle([lon, lat], r, n = 64) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    pts.push([lon + (r / (111320 * Math.cos(lat * Math.PI / 180))) * Math.cos(a), lat + (r / 111320) * Math.sin(a)]);
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] } };
}
function setPlayer(lngLat) {
  if (!player) { const el = document.createElement('div'); el.className = 'player'; player = new maplibregl.Marker({ element: el }).setLngLat(lngLat).addTo(map); }
  player.setLngLat(lngLat);
  map.getSource('reach')?.setData(circle(lngLat, ACTION_RADIUS_M));
}

map.on('load', () => {
  map.addSource('reach', { type: 'geojson', data: circle(LONDON, ACTION_RADIUS_M) });
  map.addLayer({ id: 'reach', type: 'fill', source: 'reach', paint: { 'fill-color': '#3b82f6', 'fill-opacity': 0.12 } });
  map.addLayer({ id: 'reach-line', type: 'line', source: 'reach', paint: { 'line-color': '#3b82f6', 'line-width': 2, 'line-dasharray': [2, 2] } });

  map.addSource('pois', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const color = ['match', ['get', 'category'], ...Object.entries(COLORS).flat(), '#999'];
  map.addLayer({ id: 'poi-halo', type: 'circle', source: 'pois', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 4, 18, 16], 'circle-color': color, 'circle-opacity': 0.25, 'circle-pitch-alignment': 'map' } });
  map.addLayer({ id: 'poi', type: 'circle', source: 'pois', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 18, 9], 'circle-color': color, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'poi-label', type: 'symbol', source: 'pois', minzoom: 16,
    layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-optional': true },
    paint: { 'text-color': '#23422f', 'text-halo-color': '#fff', 'text-halo-width': 2 } });

  map.on('click', 'poi', e => {
    const p = e.features[0].properties;
    new maplibregl.Popup({ offset: 12 }).setLngLat(e.lngLat)
      .setHTML(`<b>${escapeHtml(p.name || 'Unnamed')}</b><br><small>${escapeHtml(p.kind)} · ${escapeHtml(p.category)}</small>`).addTo(map);
  });
  map.on('mouseenter', 'poi', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'poi', () => { map.getCanvas().style.cursor = ''; });

  map.on('moveend', loadPois);
  loadPois();
  locate();
});

const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function loadPois() {
  if (map.getZoom() < 13) { map.getSource('pois').setData({ type: 'FeatureCollection', features: [] }); status('Zoom in to see POIs'); return; }
  const b = map.getBounds();
  const res = await fetch(`/api/pois?bbox=${[b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map(n => n.toFixed(5)).join(',')}`);
  if (!res.ok) return status('Could not load POIs');
  const { pois } = await res.json();
  map.getSource('pois').setData({ type: 'FeatureCollection', features: pois.map(p => ({ type: 'Feature', properties: p, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })) });
  status(`${pois.length} POIs in view`);
}

function locate() {
  if (!navigator.geolocation) return setPlayer(LONDON);
  navigator.geolocation.watchPosition(
    pos => { const ll = [pos.coords.longitude, pos.coords.latitude]; const first = !player; setPlayer(ll); if (first) map.jumpTo({ center: ll }); },
    () => { setPlayer(LONDON); status('Location unavailable, showing London'); },
    { enableHighAccuracy: true });
}
$('locate').onclick = () => player && map.flyTo({ center: player.getLngLat(), zoom: 17 });
$('london').onclick = () => map.flyTo({ center: LONDON, zoom: 16 });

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
