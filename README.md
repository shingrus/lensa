# Lensa

Location-based faction strategy game. Towers and sources are real-world POIs from OpenStreetMap.

This is the first backend + browser prototype: Postgres/PostGIS for POIs, a small Go API with email
magic-link auth, and a MapLibre page that shows a stylized map and the POIs around you. The iOS app comes later.

## Stack

- **Go 1.24** server (`server/`), one binary with subcommands `serve`, `migrate`, `seed`. Standard library HTTP router,
  `pgx` for Postgres. The map page and SQL migrations are embedded, so the binary is all you deploy.
- **Postgres 16 + PostGIS** (`docker-compose.yml`). POIs live in `pois` with a `geography(Point)` GiST index.
- **OpenStreetMap** for POIs, read from Geofabrik's Greater London download and kept in local CSV files.
- **MapLibre GL JS** on the web, with our own cartoon-style map (`server/web/style.json`) drawn on
  **OpenFreeMap** vector tiles (free, no API key, OpenMapTiles schema). Because the style is ours, the
  look (colours, 3D buildings, which labels show) is fully editable, and the same style JSON works in MapLibre Native on iOS.
  Ordinary buildings are grey; a place's own building is redrawn in its category colour, and a place on open ground gets a
  Lego-style block tower that grows with its light level (`server/web/tower.js`).

## Run it

```sh
docker compose up -d            # Postgres + PostGIS on :5432
cd server
cp .env.example .env
go run ./cmd/lensa seed -central # central London from a CSV in the repo, takes seconds
go run ./cmd/lensa serve        # http://localhost:3000
```

Which places to load:

| Command (`go run ./cmd/lensa ...`) | Data |
| --- | --- |
| `seed -central` | Central London from `server/testdata/central-london.csv`, committed to the repo. No network |
| `seed -london` | All of Greater London from `server/data/london.csv` (git-ignored). The first run downloads the ~125 MB Geofabrik file and builds the CSV |
| `seed -london -refresh` | Downloads the latest Geofabrik file and rebuilds the CSV |
| `seed -lat 51.4 -lon -0.1 -radius 2000` | One spot anywhere, through the public Overpass server (often busy) |

POI data © OpenStreetMap contributors, available under the [ODbL](https://www.openstreetmap.org/copyright).

Without `SMTP_URL` the sign-in link is printed in the server log and shown on the page (dev mode). That is only for an
http `PUBLIC_URL`: with any other, the site and the map run, but sign-in is off.

Tests: `go test ./...` (the API tests create their own `lensa_test` database on the `docker compose` Postgres, so your
seeded data is untouched; they are skipped if it isn't running).

## Play the prototype

Open http://localhost:3000. No sign-in is needed, and progress is saved in the browser's `localStorage`.

1. **Walk.** The game follows your real location by default. To play at a desk, turn on **Test walk** and click an empty spot on the map to move there.
2. **Fight.** Click a place to see its Shadow, a monster drawn from the place's coordinates, and the reward. Within 60 m,
   press Fight. Your dice are rolled, 3 at first; tap one to reroll it. All the dice share the rerolls shown under
   them. Then attack: all your dice count, and poker hands such as a pair, a straight or a full house add a bonus. If the Shadow survives, it
   rolls its own dice and hits back.
3. **Collect.** A win gives XP, an ingredient, and sometimes a recipe piece; a loss gives a little XP. The third Shadow you beat
   at a place lights it, and every 3 more raise its light level. XP raises your level
   (up to 20), which brings more dice, rerolls, health and damage. A lit place then has a stronger Shadow waiting,
   gives its ingredient once a day when you come near, and allows practice fights from anywhere:
   3 an hour, plus 1 for every 5 lit places, shared by all lit places.
   The first place you light becomes your **Base**, and a line of light runs from it to every other lit place,
   brighter with its light level. It is only a picture and changes no rules.
   You can move the Base to any lit place from its card.
4. **Brew.** Open **Base**. **Brew** lists the potions you know how to make, and a dot on the button means one can be
   made now. You start with 2 Herb, enough for a Tonic. **Recipe book** has all 13 recipes: Tonic and Fire are known,
   the others are found a piece at a time.
5. **Use them.** Every potion you own comes into each fight, and you can use any number of them. A used potion is gone,
   even if you lose.

**Reset progress** is at the bottom of Base.

The rules are in `server/web/game.js`, and the numbers to tune (the level and Shadow tables, hand bonuses, reach,
recipe chance, potion effects, the recipe table, XP and practice rewards) are the constants at its top. Test them from `server/` with
`node --test web/game.test.mjs web/tower.test.mjs tools/balance.test.mjs`. `node tools/balance.mjs` prints the win chances for every level;
run it before and after changing the numbers (see its first lines). The monsters and their names are in `server/web/monster.js`.
All the rules, and why they are that way, are in [docs/game-design.md](docs/game-design.md).

## Deploy

One Ubuntu 24.04 VM behind Cloudflare: see [infra/README.md](infra/README.md).

## API

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/pois/nearby?lat=&lon=&radius=` | Sorted by distance, radius ≤ 5000 m, max 500 |
| GET | `/api/pois?bbox=w,s,e,n` | Map viewport, max 2000 |
| POST | `/api/pois/import` | Signed in. `{west,south,east,north}`, small areas only. Pulls OSM POIs for that box |
| POST | `/api/auth/magic-link` | `{email}`. One link per email per minute, valid 15 min, single use. 503 `sign_in_off` if `SMTP_URL` is empty and `PUBLIC_URL` is not http |
| GET | `/auth/verify?token=` | Web: sets an httpOnly session cookie and redirects to `/` |
| POST | `/api/auth/verify` | App: `{token}` → `{sessionToken, user}`; send it as `Authorization: Bearer …` |
| GET | `/api/me` | Current user |
| POST | `/api/auth/logout` | Ends the session |
| GET | `/.well-known/apple-app-site-association` | Universal Links for `/auth/verify*` (set `APPLE_APP_ID`) |

For iOS Universal Links, `PUBLIC_URL` must be the real https domain that serves the AASA file, and the app
needs the `applinks:<domain>` associated-domains entitlement.

## How "what's around me" works

`pois.geom` is a PostGIS `geography(Point)` with a GiST index (an R-tree of bounding boxes). `/api/pois/nearby`
runs `ST_DWithin(geom, me, radius)`, which uses the index to jump to the handful of rows near you, then orders by
`geom <-> me` (index-assisted distance). It never scans the table. The client should fetch a ~1 km ring and refetch
only after the player has moved a few hundred metres, not on every GPS update.

## POI categories

OSM tags are mapped to coarse game categories in `server/internal/osm/osm.go` (`POI_KINDS`):
landmark, culture, nature, food, civic, sport, transit. Shops and other everyday places are left out on purpose.

## How many places show

Every place is stored, but the API returns only `POIS_PER_TILE` (default 7) per zoom-16 map tile, about 380 m across
in London. Places linked to Wikipedia or Wikidata come first, those named in the most languages leading. The rest are a
random pick fixed by OSM id, so all players see the same places every time. Change the number
and restart the server; no reseed is needed.
