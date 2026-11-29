// Email magic-link auth. Web gets an httpOnly cookie; the iOS app gets a Bearer token.
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { query } from './db.js';

const LINK_TTL_MIN = 15;
const SESSION_TTL_DAYS = 90;
const RESEND_COOLDOWN_SEC = 60;
export const COOKIE = 'lensa_session';

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const mailer = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;

export async function requestMagicLink(rawEmail, log) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return { error: 'invalid_email', status: 400 };

  const recent = await query(
    `SELECT 1 FROM login_tokens WHERE email = $1 AND created_at > now() - make_interval(secs => $2)`,
    [email, RESEND_COOLDOWN_SEC]);
  if (recent.rowCount) return { error: 'too_many_requests', status: 429 };

  const token = newToken();
  await query(
    `INSERT INTO login_tokens (token_hash, email, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))`,
    [sha256(token), email, LINK_TTL_MIN]);

  // This path is also the iOS Universal Link path (see apple-app-site-association).
  const link = `${process.env.PUBLIC_URL || 'http://localhost:3000'}/auth/verify?token=${token}`;
  if (mailer) {
    await mailer.sendMail({
      from: process.env.MAIL_FROM || 'Lensa <login@example.com>',
      to: email,
      subject: 'Your Lensa sign-in link',
      text: `Tap to sign in to Lensa:\n\n${link}\n\nThe link works once and expires in ${LINK_TTL_MIN} minutes.`,
    });
    return { ok: true };
  }
  log.info({ email, link }, 'magic link (no SMTP_URL set, not emailed)');
  return { ok: true, devLink: link };
}

// Consume a magic-link token and create a session. Returns { sessionToken, user } or null.
export async function verifyMagicLink(token) {
  if (!token || typeof token !== 'string') return null;
  const { rows } = await query(
    `UPDATE login_tokens SET used_at = now()
     WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
     RETURNING email`, [sha256(token)]);
  if (!rows.length) return null;
  const user = (await query(
    `INSERT INTO users (email) VALUES ($1)
     ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id, email`, [rows[0].email])).rows[0];
  const sessionToken = newToken();
  await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [sha256(sessionToken), user.id, SESSION_TTL_DAYS]);
  return { sessionToken, user, maxAge: SESSION_TTL_DAYS * 86400 };
}

function tokenFrom(req) {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return req.cookies?.[COOKIE];
}

export async function currentUser(req) {
  const t = tokenFrom(req);
  if (!t) return null;
  const { rows } = await query(
    `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`, [sha256(t)]);
  return rows[0] || null;
}

export async function logout(req) {
  const t = tokenFrom(req);
  if (t) await query('DELETE FROM sessions WHERE token_hash = $1', [sha256(t)]);
}
