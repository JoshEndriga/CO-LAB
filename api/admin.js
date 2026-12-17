import { getDb, ensureSchema, generateInviteCode, setCors } from './_db.js';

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
      return res.status(200).json({ invites });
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

    if (req.method === 'DELETE') {
      const targetCode = (req.body?.code || req.query?.code || '').toString().trim().toUpperCase();
      if (!targetCode) return res.status(400).json({ error: 'Missing code to revoke.' });
      const deleted = await sql`
        DELETE FROM colab_invites
        WHERE code = ${targetCode} AND used_by IS NULL
        RETURNING code
      `;
      if (deleted.length === 0) {
        return res.status(404).json({ error: 'Code not found or already claimed.' });
      }
      return res.status(200).json({ revoked: targetCode });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
