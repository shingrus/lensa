-- Limits how many places show per map tile (zoom 16, about 380 m across in London).
-- tile_rank is a place's position in a shuffle of its tile. The shuffle is seeded by the OSM id, so every
-- player sees the same places on every load. The API shows only ranks up to POIS_PER_TILE.
ALTER TABLE pois ADD COLUMN tile_rank int;

CREATE FUNCTION rank_pois() RETURNS void LANGUAGE sql AS $$
  WITH ranked AS (
    SELECT id, row_number() OVER (
      PARTITION BY floor((ST_X(geom::geometry) + 180) / 360 * 65536),
                   floor((1 - asinh(tan(radians(ST_Y(geom::geometry)))) / pi()) / 2 * 65536)
      ORDER BY md5(osm_type || osm_id), id) AS rank
    FROM pois
  )
  UPDATE pois SET tile_rank = ranked.rank
  FROM ranked
  WHERE pois.id = ranked.id AND pois.tile_rank IS DISTINCT FROM ranked.rank;
$$;

SELECT rank_pois();
