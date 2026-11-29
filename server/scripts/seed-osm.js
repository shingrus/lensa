// Usage:
//   npm run seed:london                         # all of Greater London (takes a few minutes)
//   npm run seed -- --lat 51.5074 --lon -0.1278 --radius 2000
//   npm run seed -- --file fixtures/sample.json # load a saved Overpass response (offline)
import fs from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pool } from '../src/db.js';
import { migrate } from './migrate.js';
import { LONDON_BBOX, tileBbox, importBbox, parseElements, upsertPois } from '../src/osm.js';

const { values } = parseArgs({ options: {
  london: { type: 'boolean' }, lat: { type: 'string' }, lon: { type: 'string' },
  radius: { type: 'string', default: '2000' }, file: { type: 'string' },
} });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  await migrate();
  if (values.file) {
    const data = JSON.parse(await fs.readFile(values.file, 'utf8'));
    console.log('upserted', await upsertPois(parseElements(data.elements || [])));
    return;
  }
  let bbox;
  if (values.london) bbox = LONDON_BBOX;
  else if (values.lat && values.lon) {
    const lat = +values.lat, lon = +values.lon, r = +values.radius;
    const dLat = r / 111320, dLon = r / (111320 * Math.cos(lat * Math.PI / 180));
    bbox = { south: lat - dLat, north: lat + dLat, west: lon - dLon, east: lon + dLon };
  } else throw new Error('pass --london, --lat/--lon[/--radius], or --file');

  const tiles = tileBbox(bbox);
  let total = 0;
  for (const [i, t] of tiles.entries()) {
    for (let attempt = 1; ; attempt++) {
      try {
        const n = await importBbox(t);
        total += n;
        console.log(`tile ${i + 1}/${tiles.length}: ${n} POIs (total ${total})`);
        break;
      } catch (e) {
        if (attempt >= 4) throw e;
        console.warn(`tile ${i + 1} failed (${e.message}), retrying`);
        await sleep(5000 * attempt);
      }
    }
    await sleep(1000); // be polite to the public Overpass server
  }
  console.log('done,', total, 'POIs');
}

main().then(() => pool.end()).catch(e => { console.error(e); process.exit(1); });
