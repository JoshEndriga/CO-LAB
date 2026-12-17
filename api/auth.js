import {
  getDb,
  ensureSchema,
  generateId,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  setCors,
} from './_db.js';

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const sql = getDb();
    await ensureSchema(sql);

    // GET: verify session + return current user & all registered members (for DMs / Group Chats)
    if (req.method === 'GET') {
      const session = verifyToken(req.headers.authorization);
      if (!session?.uid) return res.status(401).json({ error: 'Unauthorized' });

      const meRows = await sql`
        SELECT id, username, nickname, created_at
        FROM colab_users
        WHERE id = ${session.uid}
      `;
      if (meRows.length === 0) return res.status(401).json({ error: 'User not found' });

      const users = await sql`
        SELECT id, username, nickname
        FROM colab_users
        ORDER BY LOWER(nickname) ASC
      `;
      return res.status(200).json({ user: meRows[0], users });
    }

    // PUT: update own nickname
    if (req.method === 'PUT') {
      const session = verifyToken(req.headers.authorization);
      if (!session?.uid) return res.status(401).json({ error: 'Unauthorized' });

      const nickname = (req.body?.nickname || '').toString().trim();
      if (nickname.length < 2 || nickname.length > 32) {
        return res.status(400).json({ error: 'Nickname must be 2–32 characters.' });
      }
      const updated = await sql`
        UPDATE colab_users
        SET nickname = ${nickname}
        WHERE id = ${session.uid}
        RETURNING id, username, nickname
      `;
      return res.status(200).json({ user: updated[0] });
    }

    // POST: login or register
    if (req.method === 'POST') {
      const action = (req.query?.action || req.body?.action || 'login').toString().toLowerCase();
      const rawUsername = (req.body?.username || '').toString().trim().toLowerCase();
      const password = (req.body?.password || '').toString();

      if (action === 'register') {
        const nickname = (req.body?.nickname || '').toString().trim();
        const inviteCode = (req.body?.inviteCode || '').toString().trim().toUpperCase();

        if (!/^[a-z0-9_.-]{3,24}$/.test(rawUsername)) {
          return res.status(400).json({
            error: 'Username must be 3–24 characters (letters, numbers, _, ., -).',
          });
        }
        if (nickname.length < 2 || nickname.length > 32) {
          return res.status(400).json({ error: 'Nickname must be 2–32 characters.' });
        }
        if (password.length < 6) {
          return res.status(400).json({ error: 'Password must be at least 6 characters.' });
        }
        if (!inviteCode) {
          return res.status(403).json({ error: 'A unique invite code is required to register.' });
        }

        const invRows = await sql`
          SELECT code, used_by, (expires_at IS NOT NULL AND expires_at < NOW()) AS is_expired
          FROM colab_invites
          WHERE code = ${inviteCode}
        `;
        if (invRows.length === 0 || invRows[0].used_by !== null) {
          return res.status(403).json({ error: 'Invalid or already used invite code.' });
        }
        if (invRows[0].is_expired) {
          return res.status(403).json({ error: 'This invite code has expired.' });
        }

        const existing = await sql`SELECT id FROM colab_users WHERE username = ${rawUsername}`;
        if (existing.length > 0) {
          return res.status(409).json({ error: 'Username is already taken.' });
        }

        const userId = generateId('u');
        const pwHash = hashPassword(password);

        const claimed = await sql`
          UPDATE colab_invites
          SET used_by = ${userId}, used_at = NOW()
          WHERE code = ${inviteCode}
            AND used_by IS NULL
            AND (expires_at IS NULL OR expires_at > NOW())
          RETURNING code
        `;
        if (claimed.length === 0) {
          return res.status(403).json({ error: 'Invite code was already claimed or expired.' });
        }

        await sql`
          INSERT INTO colab_users (id, username, nickname, password_hash)
          VALUES (${userId}, ${rawUsername}, ${nickname}, ${pwHash})
        `;

        const user = { id: userId, username: rawUsername, nickname };
        const token = signToken(user);
        return res.status(201).json({ token, user });
      }

      // Login
      if (!rawUsername || !password) {
        return res.status(400).json({ error: 'Username and password are required.' });
      }
      const rows = await sql`
        SELECT id, username, nickname, password_hash
        FROM colab_users
        WHERE username = ${rawUsername}
      `;
      if (rows.length === 0 || !verifyPassword(password, rows[0].password_hash)) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }
      const user = {
        id: rows[0].id,
        username: rows[0].username,
        nickname: rows[0].nickname,
      };
      const token = signToken(user);
      return res.status(200).json({ token, user });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
