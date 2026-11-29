// Needs a Postgres+PostGIS at DATABASE_URL. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { migrate } from '../scripts/migrate.js';
import { pool } from '../src/db.js';
import { parseElements, upsertPois, buildOverpassQuery } from '../src/osm.js';
import fs from 'node:fs/promises';

const app = buildApp({ logger: false });

test.before(async () => {
  await migrate();
  const data = JSON.parse(await fs.readFile(new URL('../fixtures/sample-overpass.json', import.meta.url)));
  await upsertPois(parseElements(data.elements));
});
test.after(async () => { await app.close(); await pool.end(); });

test('overpass query and parsing', () => {
  assert.match(buildOverpassQuery({ south: 51.5, west: -0.13, north: 51.51, east: -0.12 }), /out center tags/);
  const parsed = parseElements([{ type: 'node', id: 9, lat: 1, lon: 2, tags: { shop: 'x', name: 'n' } }]);
  assert.equal(parsed.length, 0);
});

test('nearby POIs sorted by distance', async () => {
  const r = await app.inject({ url: '/api/pois/nearby?lat=51.508&lon=-0.128&radius=500' });
  assert.equal(r.statusCode, 200);
  const { pois } = r.json();
  assert.equal(pois[0].name, "Nelson's Column");
  assert.ok(pois.every(p => p.distance_m <= 500));
  assert.ok(!pois.some(p => p.name === 'Some shop'));
});

test('bbox POIs', async () => {
  const r = await app.inject({ url: '/api/pois?bbox=-0.14,51.50,-0.11,51.51' });
  assert.equal(r.json().pois.length, 5);
  assert.equal((await app.inject({ url: '/api/pois?bbox=-1,50,1,52' })).statusCode, 400);
});

test('apple-app-site-association', async () => {
  const r = await app.inject({ url: '/.well-known/apple-app-site-association' });
  assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(r.json().applinks.details[0].components[0]['/'], '/auth/verify*');
});

test('magic link flow (web cookie and app bearer)', async () => {
  const email = `t${Date.now()}@example.com`;
  const r1 = await app.inject({ method: 'POST', url: '/api/auth/magic-link', payload: { email } });
  assert.equal(r1.statusCode, 200);
  const token = new URL(r1.json().devLink).searchParams.get('token');
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/magic-link', payload: { email } })).statusCode, 429);

  const v = await app.inject({ url: `/auth/verify?token=${token}` });
  assert.equal(v.statusCode, 302);
  const cookie = v.cookies.find(c => c.name === 'lensa_session');
  assert.ok(cookie?.httpOnly);
  const me = await app.inject({ url: '/api/me', cookies: { lensa_session: cookie.value } });
  assert.equal(me.json().user.email, email);

  // token is single-use
  assert.equal((await app.inject({ method: 'POST', url: '/api/auth/verify', payload: { token } })).statusCode, 400);

  const email2 = `b${Date.now()}@example.com`;
  const t2 = new URL((await app.inject({ method: 'POST', url: '/api/auth/magic-link', payload: { email: email2 } })).json().devLink).searchParams.get('token');
  const a = await app.inject({ method: 'POST', url: '/api/auth/verify', payload: { token: t2 } });
  const bearer = a.json().sessionToken;
  assert.equal((await app.inject({ url: '/api/me', headers: { authorization: `Bearer ${bearer}` } })).json().user.email, email2);
  await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { authorization: `Bearer ${bearer}` } });
  assert.equal((await app.inject({ url: '/api/me', headers: { authorization: `Bearer ${bearer}` } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/pois/import', payload: {} })).statusCode, 401);
});
