// Pull game-worthy POIs from OpenStreetMap via the Overpass API and upsert them.
import { query } from './db.js';

const OVERPASS_URL = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';

// OSM key -> values we care about, and the coarse game category each maps to.
export const POI_KINDS = {
  tourism: { attraction: 'landmark', museum: 'culture', gallery: 'culture', artwork: 'culture', viewpoint: 'nature' },
  historic: { monument: 'landmark', memorial: 'landmark', castle: 'landmark', ruins: 'landmark', archaeological_site: 'landmark' },
  amenity: {
    place_of_worship: 'landmark', fountain: 'landmark', library: 'culture', theatre: 'culture', arts_centre: 'culture',
    cinema: 'culture', townhall: 'civic', community_centre: 'civic', marketplace: 'food', pub: 'food', cafe: 'food',
  },
  leisure: { park: 'nature', garden: 'nature', nature_reserve: 'nature', stadium: 'sport', sports_centre: 'sport' },
  man_made: { lighthouse: 'landmark', water_tower: 'landmark', tower: 'landmark' },
  railway: { station: 'transit' },
};

// Greater London, split into tiles so each Overpass request stays small.
export const LONDON_BBOX = { west: -0.51, south: 51.28, east: 0.34, north: 51.70 };

export function categorize(tags) {
  for (const [key, values] of Object.entries(POI_KINDS)) {
    const v = tags[key];
    if (v && values[v]) return { kind: `${key}=${v}`, category: values[v] };
  }
  return null;
}

export function buildOverpassQuery({ south, west, north, east }) {
  const b = `${south},${west},${north},${east}`;
  const parts = [];
  for (const [key, values] of Object.entries(POI_KINDS)) {
    const re = Object.keys(values).join('|');
    // Named features only; artworks and viewpoints are often unnamed but still interesting.
    parts.push(`nwr["${key}"~"^(${re})$"]["name"](${b});`);
  }
  parts.push(`node["tourism"~"^(artwork|viewpoint)$"][!"name"](${b});`);
  return `[out:json][timeout:120];(${parts.join('')});out center tags;`;
}

export function parseElements(elements) {
  const out = [];
  for (const el of elements) {
    const tags = el.tags || {};
    const c = categorize(tags);
    if (!c) continue;
    const lat = el.lat ?? el.center?.lat;
    const lon = el.lon ?? el.center?.lon;
    if (lat == null || lon == null) continue;
    out.push({ osm_type: el.type, osm_id: el.id, name: tags.name || null, ...c, tags, lat, lon });
  }
  return out;
}

export async function fetchOverpass(bbox) {
  const res = await fetch(OVERPASS_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'lensa-prototype' },
    body: 'data=' + encodeURIComponent(buildOverpassQuery(bbox)),
  });
  if (!res.ok) throw new Error(`Overpass ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).elements || [];
}

export async function upsertPois(pois) {
  const chunk = 500;
  for (let i = 0; i < pois.length; i += chunk) {
    const rows = pois.slice(i, i + chunk);
    await query(
      `INSERT INTO pois (osm_type, osm_id, name, kind, category, tags, geom)
       SELECT r.osm_type, r.osm_id, r.name, r.kind, r.category, r.tags,
              ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326)::geography
       FROM jsonb_to_recordset($1::jsonb) AS r(osm_type text, osm_id bigint, name text, kind text, category text, tags jsonb, lat float8, lon float8)
       ON CONFLICT (osm_type, osm_id) DO UPDATE
         SET name = EXCLUDED.name, kind = EXCLUDED.kind, category = EXCLUDED.category,
             tags = EXCLUDED.tags, geom = EXCLUDED.geom, updated_at = now()`,
      [JSON.stringify(rows)],
    );
  }
  return pois.length;
}

export function tileBbox(bbox, step = 0.1) {
  const tiles = [];
  for (let s = bbox.south; s < bbox.north; s += step)
    for (let w = bbox.west; w < bbox.east; w += step)
      tiles.push({ south: +s.toFixed(4), west: +w.toFixed(4), north: +Math.min(s + step, bbox.north).toFixed(4), east: +Math.min(w + step, bbox.east).toFixed(4) });
  return tiles;
}

export async function importBbox(bbox) {
  return upsertPois(parseElements(await fetchOverpass(bbox)));
}
