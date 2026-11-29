import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { query } from './db.js';
import { COOKIE, requestMagicLink, verifyMagicLink, currentUser, logout } from './auth.js';
import { importBbox } from './osm.js';

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const num = v => (v === undefined || v === '' ? NaN : Number(v));
const secureCookies = () => (process.env.PUBLIC_URL || '').startsWith('https://');

export function buildApp(opts = {}) {
  const app = Fastify({ logger: opts.logger ?? true, trustProxy: true });
  app.register(fastifyCookie);
  app.register(fastifyStatic, { root: publicDir });

  app.decorateRequest('user', null);
  app.addHook('preHandler', async req => { req.user = await currentUser(req); });
  const requireUser = async (req, reply) => { if (!req.user) return reply.code(401).send({ error: 'unauthorized' }); };

  app.get('/health', async () => ({ ok: true }));

  // iOS Universal Links: lets the future app open /auth/verify links directly.
  app.get('/.well-known/apple-app-site-association', async (req, reply) => {
    reply.type('application/json').send({
      applinks: {
        details: [{
          appIDs: [process.env.APPLE_APP_ID || 'ABCDE12345.com.example.lensa'],
          components: [{ '/': '/auth/verify*', comment: 'magic-link sign in' }],
        }],
      },
      webcredentials: { apps: [process.env.APPLE_APP_ID || 'ABCDE12345.com.example.lensa'] },
    });
  });

  // --- auth ---
  app.post('/api/auth/magic-link', async (req, reply) => {
    const r = await requestMagicLink(req.body?.email, req.log);
    if (r.error) return reply.code(r.status).send({ error: r.error });
    return r;
  });

  // Browser lands here from the email (and as the Universal Link fallback when the app isn't installed).
  app.get('/auth/verify', async (req, reply) => {
    const s = await verifyMagicLink(req.query.token);
    if (!s) return reply.redirect('/?login=expired');
    reply.setCookie(COOKIE, s.sessionToken, { path: '/', httpOnly: true, sameSite: 'lax', secure: secureCookies(), maxAge: s.maxAge });
    return reply.redirect('/');
  });

  // The iOS app posts the token it got from the Universal Link and keeps the session token.
  app.post('/api/auth/verify', async (req, reply) => {
    const s = await verifyMagicLink(req.body?.token);
    if (!s) return reply.code(400).send({ error: 'invalid_or_expired' });
    return { sessionToken: s.sessionToken, user: s.user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await logout(req);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', { preHandler: requireUser }, async req => ({ user: req.user }));

  // --- POIs ---
  const poiCols = `id, name, kind, category, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lon`;

  // Nearby, sorted by distance. ?lat=&lon=&radius= (metres, max 5000)
  app.get('/api/pois/nearby', async (req, reply) => {
    const lat = num(req.query.lat), lon = num(req.query.lon);
    const radius = Math.min(num(req.query.radius) || 1000, 5000);
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return reply.code(400).send({ error: 'lat_lon_required' });
    const { rows } = await query(
      `SELECT ${poiCols}, round(ST_Distance(geom, pt)::numeric, 1)::float AS distance_m
       FROM pois, (SELECT ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography AS pt) p
       WHERE ST_DWithin(geom, pt, $3)
       ORDER BY geom <-> pt LIMIT 500`, [lat, lon, radius]);
    return { pois: rows };
  });

  // Everything in the map viewport. ?bbox=west,south,east,north
  app.get('/api/pois', async (req, reply) => {
    const b = String(req.query.bbox || '').split(',').map(Number);
    if (b.length !== 4 || b.some(Number.isNaN)) return reply.code(400).send({ error: 'bbox_required' });
    const [w, s, e, n] = b;
    if ((e - w) * (n - s) > 0.25) return reply.code(400).send({ error: 'bbox_too_large' });
    const { rows } = await query(
      `SELECT ${poiCols} FROM pois
       WHERE geom && ST_MakeEnvelope($1, $2, $3, $4, 4326)::geography
       LIMIT 2000`, [w, s, e, n]);
    return { pois: rows };
  });

  // Signed-in users can pull OSM POIs for the area they're looking at (small areas only).
  app.post('/api/pois/import', { preHandler: requireUser }, async (req, reply) => {
    const { west, south, east, north } = req.body || {};
    if (![west, south, east, north].every(Number.isFinite)) return reply.code(400).send({ error: 'bbox_required' });
    if ((east - west) * (north - south) > 0.01) return reply.code(400).send({ error: 'bbox_too_large' });
    const count = await importBbox({ west, south, east, north });
    return { imported: count };
  });

  return app;
}
