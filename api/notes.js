import { getDb, ensureSchema, generateId, verifyToken, setCors } from './_db.js';

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const session = verifyToken(req.headers.authorization);
  if (!session?.uid) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const sql = getDb();
    await ensureSchema(sql);

    // GET: list my private planning notes + all shared notes
    if (req.method === 'GET') {
      const notes = await sql`
        SELECT n.id, n.owner_id, n.title, n.content, n.project_id, n.is_shared,
               n.created_at, n.updated_at, u.nickname AS owner_nickname
        FROM colab_notes n
        JOIN colab_users u ON u.id = n.owner_id
        WHERE n.owner_id = ${session.uid} OR n.is_shared = TRUE
        ORDER BY n.updated_at DESC
      `;
      return res.status(200).json({ notes });
    }

    // POST: create a planning note / prompt
    if (req.method === 'POST') {
      const title = (req.body?.title || '').toString().trim();
      const content = (req.body?.content || '').toString();
      const projectId = (req.body?.projectId || '').toString().trim() || null;
      const isShared = req.body?.isShared === true;

      if (!title) return res.status(400).json({ error: 'Note / prompt title is required.' });

      const id = generateId('nt');
      await sql`
        INSERT INTO colab_notes (id, owner_id, title, content, project_id, is_shared)
        VALUES (${id}, ${session.uid}, ${title}, ${content}, ${projectId}, ${isShared})
      `;
      const rows = await sql`
        SELECT n.*, u.nickname AS owner_nickname
        FROM colab_notes n
        JOIN colab_users u ON u.id = n.owner_id
        WHERE n.id = ${id}
      `;
      return res.status(201).json({ note: rows[0] });
    }

    // PUT: update own planning note
    if (req.method === 'PUT') {
      const id = (req.body?.id || '').toString().trim();
      if (!id) return res.status(400).json({ error: 'Missing note id.' });

      const existing = await sql`SELECT * FROM colab_notes WHERE id = ${id}`;
      if (existing.length === 0) return res.status(404).json({ error: 'Note not found.' });
      if (existing[0].owner_id !== session.uid) {
        return res.status(403).json({ error: 'Only the author can edit this note.' });
      }

      const cur = existing[0];
      const title = req.body?.title !== undefined ? req.body.title.toString().trim() : cur.title;
      const content = req.body?.content !== undefined ? req.body.content.toString() : cur.content;
      const projectId =
        req.body?.projectId !== undefined ? (req.body.projectId.toString().trim() || null) : cur.project_id;
      const isShared = req.body?.isShared !== undefined ? req.body.isShared === true : cur.is_shared;

      if (!title) return res.status(400).json({ error: 'Title cannot be empty.' });

      await sql`
        UPDATE colab_notes
        SET title = ${title}, content = ${content}, project_id = ${projectId},
            is_shared = ${isShared}, updated_at = NOW()
        WHERE id = ${id}
      `;
      const rows = await sql`
        SELECT n.*, u.nickname AS owner_nickname
        FROM colab_notes n
        JOIN colab_users u ON u.id = n.owner_id
        WHERE n.id = ${id}
      `;
      return res.status(200).json({ note: rows[0] });
    }

    // DELETE: delete own planning note
    if (req.method === 'DELETE') {
      const id = (req.query?.id || req.body?.id || '').toString().trim();
      if (!id) return res.status(400).json({ error: 'Missing note id.' });
      const deleted = await sql`
        DELETE FROM colab_notes
        WHERE id = ${id} AND owner_id = ${session.uid}
        RETURNING id
      `;
      if (deleted.length === 0) {
        return res.status(403).json({ error: 'Note not found or not owned by you.' });
      }
      return res.status(200).json({ deleted: id });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
