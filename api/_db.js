import { neon } from '@neondatabase/serverless';
import crypto from 'node:crypto';

export function getDb() {
  if (!process.env.DATABASE_URL) {
    throw new Error('Missing DATABASE_URL environment variable');
  }
  return neon(process.env.DATABASE_URL);
}

let schemaReady = false;

export async function ensureSchema(sql) {
  if (schemaReady) return;

  await sql`
    CREATE TABLE IF NOT EXISTS colab_users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      nickname TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS colab_invites (
      code TEXT PRIMARY KEY,
      used_by TEXT,
      used_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS colab_projects (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES colab_users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planned',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS colab_notes (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES colab_users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      project_id TEXT,
      image_url TEXT,
      is_shared BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE colab_notes ADD COLUMN IF NOT EXISTS image_url TEXT`;

  await sql`
    CREATE TABLE IF NOT EXISTS colab_rooms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      is_group BOOLEAN NOT NULL DEFAULT FALSE,
      dm_key TEXT UNIQUE,
      created_by TEXT NOT NULL REFERENCES colab_users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS colab_room_members (
      room_id TEXT NOT NULL REFERENCES colab_rooms(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES colab_users(id) ON DELETE CASCADE,
      joined_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (room_id, user_id)
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS colab_messages (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL REFERENCES colab_rooms(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES colab_users(id) ON DELETE CASCADE,
      body TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      dapic_code TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE colab_messages ADD COLUMN IF NOT EXISTS image_url TEXT`;
  await sql`ALTER TABLE colab_messages ADD COLUMN IF NOT EXISTS dapic_code TEXT`;

  await sql`
    CREATE TABLE IF NOT EXISTS colab_tags (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  schemaReady = true;
}

export function generateId(prefix = '') {
  const rand = crypto.randomBytes(8).toString('base64url');
  return prefix ? `${prefix}_${rand}` : rand;
}

export function generateInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export function generateDaPicCode() {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, stored) {
  const [salt, key] = (stored || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function getSecret() {
  return process.env.AUTH_SECRET || process.env.DATABASE_URL || 'colab-dev-secret';
}

export function signToken(user) {
  const payload = Buffer.from(
    JSON.stringify({ uid: user.id, username: user.username })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const raw = authHeader.slice(7).trim();
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', getSecret()).update(payload).digest('base64url');
  if (sig !== expected) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-admin-key');
}
