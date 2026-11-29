# Lensa

Location-based faction strategy game. Towers and sources are real-world POIs from OpenStreetMap.

This is the first backend + browser prototype: Postgres/PostGIS for POIs, a small Node API with email
magic-link auth, and a MapLibre page that shows a stylized map and the POIs around you. The iOS app comes later.

## Stack

- **Node 20+ / Fastify** API (`server/`), plain JavaScript ESM, no build step.
- **Postgres 16 + PostGIS** (`docker-compose.yml`). POIs live in `pois` with a `geography(Point)` GiST index.
- **OpenStreetMap via Overpass** for POI seeding, scoped to Greater London by default.
- **MapLibre GL JS** on the web, with our own cartoon-style map (`server/public/style.json`) drawn on
  **OpenFreeMap** vector tiles (free, no API key, OpenMapTiles schema). Because the style is ours, the
  look (colours, 3D buildings, which labels show) is fully editable, and the same style JSON works in MapLibre Native on iOS.

## Run it

```sh
docker compose up -d            # Postgres + PostGIS on :5432
cd server
cp .env.example .env
npm install
npm run seed:london             # pulls London POIs from Overpass (~90 tiles, a few minutes)
npm run dev                     # http://localhost:3000
```

Quicker seed for one spot: `npm run seed -- --lat 51.5074 --lon -0.1278 --radius 2000`.
Offline/test data: `npm run seed -- --file fixtures/sample-overpass.json`.

Without `SMTP_URL` the sign-in link is printed in the server log and shown on the page (dev mode).

Tests (needs the database running): `npm test`.

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/pois/nearby?lat=&lon=&radius=` | Sorted by distance, radius ≤ 5000 m, max 500 |
| GET | `/api/pois?bbox=w,s,e,n` | Map viewport, max 2000 |
| POST | `/api/pois/import` | Signed in. `{west,south,east,north}`, small areas only. Pulls OSM POIs for that box |
| POST | `/api/auth/magic-link` | `{email}`. One link per email per minute, valid 15 min, single use |
| GET | `/auth/verify?token=` | Web: sets an httpOnly session cookie and redirects to `/` |
| POST | `/api/auth/verify` | App: `{token}` → `{sessionToken, user}`; send it as `Authorization: Bearer …` |
| GET | `/api/me` | Current user |
| POST | `/api/auth/logout` | Ends the session |
| GET | `/.well-known/apple-app-site-association` | Universal Links for `/auth/verify*` (set `APPLE_APP_ID`) |

For iOS Universal Links, `PUBLIC_URL` must be the real https domain that serves the AASA file, and the app
needs the `applinks:<domain>` associated-domains entitlement.

## POI categories

OSM tags are mapped to coarse game categories in `server/src/osm.js` (`POI_KINDS`):
landmark, culture, nature, food, civic, sport, transit. Shops and other everyday places are left out on purpose.
