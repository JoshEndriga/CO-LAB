import { getDb, ensureSchema, generateId, verifyToken, setCors } from './_db.js';

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const session = verifyToken(req.headers.authorization);
  if (!session?.uid) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const sql = getDb();
    await ensureSchema(sql);

    // Purge individual messages older than 7 days
    await sql`DELETE FROM colab_messages WHERE created_at < NOW() - INTERVAL '7 days'`;

    // GET: list active messages (< 7 days old) in a room (if member)
    if (req.method === 'GET') {
      const roomId = (req.query?.roomId || '').toString().trim();
      if (!roomId) return res.status(400).json({ error: 'Missing roomId.' });

      const memberCheck = await sql`
        SELECT 1 FROM colab_room_members
        WHERE room_id = ${roomId} AND user_id = ${session.uid}
      `;
      if (memberCheck.length === 0) {
        return res.status(403).json({ error: 'Not authorized for this chat room.' });
      }

      const messages = await sql`
        SELECT m.id, m.room_id, m.sender_id, m.body, m.image_url, m.dapic_code, m.created_at,
               (m.created_at + INTERVAL '7 days') AS expires_at,
               u.nickname AS sender_nickname
        FROM colab_messages m
        JOIN colab_users u ON u.id = m.sender_id
        WHERE m.room_id = ${roomId}
          AND m.created_at >= NOW() - INTERVAL '7 days'
        ORDER BY m.created_at ASC
        LIMIT 200
      `;
      return res.status(200).json({ messages });
    }

    // POST: send a message (text and/or image) to a room
    if (req.method === 'POST') {
      const roomId = (req.body?.roomId || '').toString().trim();
      const body = (req.body?.body || '').toString().trim();
      const imageUrl = (req.body?.imageUrl || '').toString().trim() || null;
      const dapicCode = (req.body?.dapicCode || '').toString().trim() || null;

      if (!roomId || (!body && !imageUrl)) {
        return res.status(400).json({ error: 'Message text or image is required.' });
      }
      if (body.length > 4000) {
        return res.status(400).json({ error: 'Message too long (max 4000 chars).' });
      }

      const memberCheck = await sql`
        SELECT 1 FROM colab_room_members
        WHERE room_id = ${roomId} AND user_id = ${session.uid}
      `;
      if (memberCheck.length === 0) {
        return res.status(403).json({ error: 'Not authorized for this chat room.' });
      }

      const id = generateId('msg');
      await sql`
        INSERT INTO colab_messages (id, room_id, sender_id, body, image_url, dapic_code)
        VALUES (${id}, ${roomId}, ${session.uid}, ${body}, ${imageUrl}, ${dapicCode})
      `;
      const rows = await sql`
        SELECT m.id, m.room_id, m.sender_id, m.body, m.image_url, m.dapic_code, m.created_at,
               (m.created_at + INTERVAL '7 days') AS expires_at,
               u.nickname AS sender_nickname
        FROM colab_messages m
        JOIN colab_users u ON u.id = m.sender_id
        WHERE m.id = ${id}
      `;
      return res.status(201).json({ message: rows[0] });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
