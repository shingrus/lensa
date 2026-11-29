import pg from 'pg';

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://lensa:lensa@localhost:5432/lensa',
});

export const query = (text, params) => pool.query(text, params);
