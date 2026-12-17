import { getDb, ensureSchema, generateId, verifyToken, setCors } from './_db.js';

const VALID_STATUSES = new Set(['planned', 'wip', 'done']);

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const session = verifyToken(req.headers.authorization);
  if (!session?.uid) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const sql = getDb();
    await ensureSchema(sql);

    // GET: list ALL users' projects so everyone can check for similar/duplicate ideas
    if (req.method === 'GET') {
      const projects = await sql`
        SELECT p.id, p.owner_id, p.title, p.description, p.tags, p.status,
               p.created_at, p.updated_at, u.nickname AS owner_nickname
        FROM colab_projects p
        JOIN colab_users u ON u.id = p.owner_id
        ORDER BY p.updated_at DESC
      `;
      return res.status(200).json({ projects });
    }

    // POST: create project
    if (req.method === 'POST') {
      const title = (req.body?.title || '').toString().trim();
      const description = (req.body?.description || '').toString().trim();
      const tags = (req.body?.tags || '').toString().trim();
      const rawStatus = (req.body?.status || 'planned').toString().toLowerCase();
      const status = VALID_STATUSES.has(rawStatus) ? rawStatus : 'planned';

      if (!title) return res.status(400).json({ error: 'Project title is required.' });

      const id = generateId('prj');
      await sql`
        INSERT INTO colab_projects (id, owner_id, title, description, tags, status)
        VALUES (${id}, ${session.uid}, ${title}, ${description}, ${tags}, ${status})
      `;
      const rows = await sql`
        SELECT p.*, u.nickname AS owner_nickname
        FROM colab_projects p
        JOIN colab_users u ON u.id = p.owner_id
        WHERE p.id = ${id}
      `;
      return res.status(201).json({ project: rows[0] });
    }

    // PUT: update own project
    if (req.method === 'PUT') {
      const id = (req.body?.id || '').toString().trim();
      if (!id) return res.status(400).json({ error: 'Missing project id.' });

      const existing = await sql`SELECT * FROM colab_projects WHERE id = ${id}`;
      if (existing.length === 0) return res.status(404).json({ error: 'Project not found.' });
      if (existing[0].owner_id !== session.uid) {
        return res.status(403).json({ error: 'Only the project owner can edit this project.' });
      }

      const cur = existing[0];
      const title = req.body?.title !== undefined ? req.body.title.toString().trim() : cur.title;
      const description =
        req.body?.description !== undefined ? req.body.description.toString().trim() : cur.description;
      const tags = req.body?.tags !== undefined ? req.body.tags.toString().trim() : cur.tags;
      const rawStatus = req.body?.status !== undefined ? req.body.status.toString().toLowerCase() : cur.status;
      const status = VALID_STATUSES.has(rawStatus) ? rawStatus : cur.status;

      if (!title) return res.status(400).json({ error: 'Project title cannot be empty.' });

      await sql`
        UPDATE colab_projects
        SET title = ${title}, description = ${description}, tags = ${tags},
            status = ${status}, updated_at = NOW()
        WHERE id = ${id}
      `;
      const rows = await sql`
        SELECT p.*, u.nickname AS owner_nickname
        FROM colab_projects p
        JOIN colab_users u ON u.id = p.owner_id
        WHERE p.id = ${id}
      `;
      return res.status(200).json({ project: rows[0] });
    }

    // DELETE: delete own project
    if (req.method === 'DELETE') {
      const id = (req.query?.id || req.body?.id || '').toString().trim();
      if (!id) return res.status(400).json({ error: 'Missing project id.' });
      const deleted = await sql`
        DELETE FROM colab_projects
        WHERE id = ${id} AND owner_id = ${session.uid}
        RETURNING id
      `;
      if (deleted.length === 0) {
        return res.status(403).json({ error: 'Project not found or not owned by you.' });
      }
      return res.status(200).json({ deleted: id });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
