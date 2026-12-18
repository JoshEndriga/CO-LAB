import { list } from '@vercel/blob';
import { getDb, ensureSchema, generateInviteCode, hashPassword, setCors } from './_db.js';

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const expectedKey = (process.env.ADMIN_KEY || '').trim();
  if (!expectedKey) {
    return res.status(503).json({
      error: 'ADMIN_KEY is not configured yet in Vercel Environment Variables.',
    });
  }

  const providedKey = (req.headers['x-admin-key'] || '').toString().trim();
  if (!providedKey || providedKey !== expectedKey) {
    return res.status(401).json({ error: 'Invalid admin key.' });
  }

  try {
    const sql = getDb();
    await ensureSchema(sql);

    if (req.method === 'GET') {
      const invites = await sql`
        SELECT i.code, i.used_by, i.used_at, i.created_at, i.expires_at,
               u.nickname AS claimed_nickname, u.username AS claimed_username,
               (i.used_by IS NULL AND i.expires_at IS NOT NULL AND i.expires_at < NOW()) AS is_expired
        FROM colab_invites i
        LEFT JOIN colab_users u ON u.id = i.used_by
        ORDER BY i.created_at DESC
        LIMIT 100
      `;
      const users = await sql`
        SELECT id, username, nickname, created_at
        FROM colab_users
        ORDER BY created_at DESC
      `;
      const sizeRows = await sql`SELECT pg_database_size(current_database())::bigint AS bytes`;
      const countRows = await sql`
        SELECT
          (SELECT COUNT(*)::int FROM colab_users) AS users,
          (SELECT COUNT(*)::int FROM colab_projects) AS projects,
          (SELECT COUNT(*)::int FROM colab_notes) AS notes,
          (SELECT COUNT(*)::int FROM colab_messages) AS messages,
          (SELECT COUNT(*)::int FROM colab_rooms) AS rooms,
          (SELECT COUNT(*)::int FROM colab_tags) AS tags
      `;
      const usedBytes = Number(sizeRows[0]?.bytes || 0);
      const limitBytes = 512 * 1024 * 1024; // 512 MB Neon free tier

      let blobStorage = null;
      if (process.env.BLOB_READ_WRITE_TOKEN) {
        try {
          let blobBytes = 0;
          let blobCount = 0;
          let cursor;
          do {
            const page = await list({ cursor, limit: 1000 });
            for (const b of page.blobs) {
              blobBytes += Number(b.size || 0);
              blobCount += 1;
            }
            cursor = page.hasMore ? page.cursor : undefined;
          } while (cursor);
          blobStorage = {
            usedBytes: blobBytes,
            limitBytes: 1024 * 1024 * 1024, // 1 GB Vercel Blob free tier
            fileCount: blobCount,
          };
        } catch {
          blobStorage = null;
        }
      }

      return res.status(200).json({
        invites,
        users,
        storage: {
          usedBytes,
          limitBytes,
          counts: countRows[0] || {},
          blob: blobStorage,
        },
      });
    }

    if (req.method === 'POST') {
      const rawCount = Number(req.body?.count || 1);
      const count = Math.max(1, Math.min(10, Number.isFinite(rawCount) ? rawCount : 1));
      const expiryHours = Number(req.body?.expiryHours ?? 24);
      const created = [];

      for (let i = 0; i < count; i++) {
        const code = generateInviteCode();
        if (Number.isFinite(expiryHours) && expiryHours > 0) {
          const expiresAt = new Date(Date.now() + expiryHours * 3600 * 1000).toISOString();
          await sql`
            INSERT INTO colab_invites (code, expires_at)
            VALUES (${code}, ${expiresAt})
            ON CONFLICT DO NOTHING
          `;
        } else {
          await sql`
            INSERT INTO colab_invites (code, expires_at)
            VALUES (${code}, NULL)
            ON CONFLICT DO NOTHING
          `;
        }
        created.push(code);
      }
      return res.status(201).json({ created });
    }

    // PUT: reset a user's password to "123456"
    if (req.method === 'PUT') {
      const action = (req.body?.action || '').toString();
      const userId = (req.body?.userId || '').toString().trim();
      if (action === 'resetPassword' && userId) {
        const pwHash = hashPassword('123456');
        const updated = await sql`
          UPDATE colab_users
          SET password_hash = ${pwHash}
          WHERE id = ${userId}
          RETURNING id, username, nickname
        `;
        if (updated.length === 0) return res.status(404).json({ error: 'User not found.' });
        return res.status(200).json({ reset: updated[0] });
      }
      return res.status(400).json({ error: 'Invalid admin update action.' });
    }

    // DELETE: remove an invite code OR remove a user account
    if (req.method === 'DELETE') {
      const targetUserId = (req.query?.userId || req.body?.userId || '').toString().trim();
      if (targetUserId) {
        const deleted = await sql`
          DELETE FROM colab_users
          WHERE id = ${targetUserId}
          RETURNING id, username
        `;
        if (deleted.length === 0) return res.status(404).json({ error: 'User not found.' });
        return res.status(200).json({ removedUser: deleted[0] });
      }

      const targetCode = (req.body?.code || req.query?.code || '').toString().trim().toUpperCase();
      if (!targetCode) return res.status(400).json({ error: 'Missing code or userId.' });
      const deleted = await sql`
        DELETE FROM colab_invites
        WHERE code = ${targetCode}
        RETURNING code
      `;
      if (deleted.length === 0) {
        return res.status(404).json({ error: 'Code not found.' });
      }
      return res.status(200).json({ removedCode: targetCode });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
