CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE pois (
  id          bigserial PRIMARY KEY,
  osm_type    text   NOT NULL,          -- node | way | relation
  osm_id      bigint NOT NULL,
  name        text,
  kind        text   NOT NULL,          -- OSM key=value, e.g. tourism=museum
  category    text   NOT NULL,          -- coarse game category: culture, nature, food, ...
  tags        jsonb  NOT NULL DEFAULT '{}',
  geom        geography(Point, 4326) NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (osm_type, osm_id)
);
CREATE INDEX pois_geom_idx ON pois USING gist (geom);

CREATE TABLE users (
  id          bigserial PRIMARY KEY,
  email       text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Magic link tokens: only the sha256 of the token is stored.
CREATE TABLE login_tokens (
  token_hash  text PRIMARY KEY,
  email       text NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_tokens_email_idx ON login_tokens (email, created_at DESC);

-- Opaque session tokens (cookie on web, Bearer on iOS). Only the hash is stored.
CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,
  user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
