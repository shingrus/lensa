-- Famous places take a tile's spots first, the rest are still a fixed shuffle.
-- Famous means linked to Wikipedia or Wikidata. Among those, a name in more languages ranks higher.
CREATE OR REPLACE FUNCTION rank_pois() RETURNS void LANGUAGE sql AS $$
  WITH ranked AS (
    SELECT id, row_number() OVER (
      PARTITION BY floor((ST_X(geom::geometry) + 180) / 360 * 65536),
                   floor((1 - asinh(tan(radians(ST_Y(geom::geometry)))) / pi()) / 2 * 65536)
      ORDER BY tags ?| array['wikipedia', 'wikidata'] DESC,
               CASE WHEN tags ?| array['wikipedia', 'wikidata']
                    THEN (SELECT count(*) FROM jsonb_object_keys(tags) k WHERE k LIKE 'name:%') END DESC,
               md5(osm_type || osm_id), id) AS rank
    FROM pois
  )
  UPDATE pois SET tile_rank = ranked.rank
  FROM ranked
  WHERE pois.id = ranked.id AND pois.tile_rank IS DISTINCT FROM ranked.rank;
$$;

SELECT rank_pois();
