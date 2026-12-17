import { getDb, ensureSchema, generateId, verifyToken, setCors } from './_db.js';

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const session = verifyToken(req.headers.authorization);
  if (!session?.uid) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const sql = getDb();
    await ensureSchema(sql);

    // GET: list all DMs and Group Chats that current user belongs to
    if (req.method === 'GET') {
      await sql`DELETE FROM colab_messages WHERE created_at < NOW() - INTERVAL '7 days'`;

      const rooms = await sql`
        SELECT r.id, r.name, r.is_group, r.created_by, r.created_at,
               (
                 SELECT m.body FROM colab_messages m
                 WHERE m.room_id = r.id
                 ORDER BY m.created_at DESC LIMIT 1
               ) AS last_message,
               (
                 SELECT m.created_at FROM colab_messages m
                 WHERE m.room_id = r.id
                 ORDER BY m.created_at DESC LIMIT 1
               ) AS last_message_at
        FROM colab_rooms r
        JOIN colab_room_members rm ON rm.room_id = r.id
        WHERE rm.user_id = ${session.uid}
        ORDER BY COALESCE(
          (SELECT MAX(m2.created_at) FROM colab_messages m2 WHERE m2.room_id = r.id),
          r.created_at
        ) DESC
      `;

      const roomIds = rooms.map((r) => r.id);
      let membersByRoom = {};
      if (roomIds.length > 0) {
        const memberRows = await sql`
          SELECT rm.room_id, u.id, u.username, u.nickname
          FROM colab_room_members rm
          JOIN colab_users u ON u.id = rm.user_id
          WHERE rm.room_id = ANY(${roomIds})
          ORDER BY LOWER(u.nickname) ASC
        `;
        for (const row of memberRows) {
          if (!membersByRoom[row.room_id]) membersByRoom[row.room_id] = [];
          membersByRoom[row.room_id].push({
            id: row.id,
            username: row.username,
            nickname: row.nickname,
          });
        }
      }

      const enriched = rooms.map((r) => ({
        ...r,
        members: membersByRoom[r.id] || [],
      }));
      return res.status(200).json({ rooms: enriched });
    }

    // POST: create/open a Direct Chat (DM) OR create a new Group Chat
    if (req.method === 'POST') {
      const isGroup = req.body?.isGroup === true;

      if (!isGroup) {
        const targetUserId = (req.body?.targetUserId || '').toString().trim();
        if (!targetUserId || targetUserId === session.uid) {
          return res.status(400).json({ error: 'Select another member for Direct Chat.' });
        }
        const pair = [session.uid, targetUserId].sort();
        const dmKey = `${pair[0]}:${pair[1]}`;

        const existing = await sql`SELECT id FROM colab_rooms WHERE dm_key = ${dmKey}`;
        if (existing.length > 0) {
          return res.status(200).json({ roomId: existing[0].id, existed: true });
        }

        const roomId = generateId('dm');
        await sql`
          INSERT INTO colab_rooms (id, name, is_group, dm_key, created_by)
          VALUES (${roomId}, '', FALSE, ${dmKey}, ${session.uid})
        `;
        await sql`
          INSERT INTO colab_room_members (room_id, user_id)
          VALUES (${roomId}, ${session.uid}), (${roomId}, ${targetUserId})
          ON CONFLICT DO NOTHING
        `;
        return res.status(201).json({ roomId, existed: false });
      }

      // Create Group Chat
      const name = (req.body?.name || '').toString().trim();
      if (name.length < 2 || name.length > 48) {
        return res.status(400).json({ error: 'Group chat name must be 2–48 characters.' });
      }
      const rawMembers = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
      const memberSet = new Set([session.uid, ...rawMembers.map((x) => String(x).trim()).filter(Boolean)]);

      const roomId = generateId('grp');
      await sql`
        INSERT INTO colab_rooms (id, name, is_group, dm_key, created_by)
        VALUES (${roomId}, ${name}, TRUE, NULL, ${session.uid})
      `;
      for (const uid of memberSet) {
        await sql`
          INSERT INTO colab_room_members (room_id, user_id)
          VALUES (${roomId}, ${uid})
          ON CONFLICT DO NOTHING
        `;
      }
      return res.status(201).json({ roomId });
    }

    // PUT: rename a group chat OR add a member to a group chat
    if (req.method === 'PUT') {
      const roomId = (req.body?.roomId || '').toString().trim();
      if (!roomId) return res.status(400).json({ error: 'Missing roomId.' });

      const membership = await sql`
        SELECT r.id, r.is_group
        FROM colab_rooms r
        JOIN colab_room_members rm ON rm.room_id = r.id
        WHERE r.id = ${roomId} AND rm.user_id = ${session.uid}
      `;
      if (membership.length === 0) {
        return res.status(403).json({ error: 'You are not a member of this chat.' });
      }
      if (!membership[0].is_group) {
        return res.status(400).json({ error: 'Direct chats cannot be renamed or expanded.' });
      }

      if (req.body?.name !== undefined) {
        const newName = req.body.name.toString().trim();
        if (newName.length < 2 || newName.length > 48) {
          return res.status(400).json({ error: 'Group name must be 2–48 characters.' });
        }
        await sql`UPDATE colab_rooms SET name = ${newName} WHERE id = ${roomId}`;
      }

      if (req.body?.addUserId) {
        const addUid = req.body.addUserId.toString().trim();
        if (addUid) {
          await sql`
            INSERT INTO colab_room_members (room_id, user_id)
            VALUES (${roomId}, ${addUid})
            ON CONFLICT DO NOTHING
          `;
        }
      }

      return res.status(200).json({ ok: true, roomId });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
