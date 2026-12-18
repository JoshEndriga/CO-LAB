import { getDb, ensureSchema, generateId, verifyToken, setCors } from './_db.js';

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const session = verifyToken(req.headers.authorization);
  if (!session?.uid) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const sql = getDb();
    await ensureSchema(sql);

    if (req.method === 'GET') {
      const tags = await sql`
        SELECT id, name
        FROM colab_tags
        ORDER BY LOWER(name) ASC
      `;
      return res.status(200).json({ tags });
    }

    if (req.method === 'POST') {
      const name = (req.body?.name || '').toString().trim();
      if (name.length < 1 || name.length > 28) {
        return res.status(400).json({ error: 'Tag must be 1–28 characters.' });
      }
      const dup = await sql`SELECT id FROM colab_tags WHERE LOWER(name) = LOWER(${name})`;
      if (dup.length > 0) {
        return res.status(409).json({ error: 'Tag already exists.' });
      }
      const id = generateId('tag');
      await sql`INSERT INTO colab_tags (id, name) VALUES (${id}, ${name})`;
      return res.status(201).json({ tag: { id, name } });
    }

    if (req.method === 'PUT') {
      const id = (req.body?.id || '').toString().trim();
      const name = (req.body?.name || '').toString().trim();
      if (!id || name.length < 1 || name.length > 28) {
        return res.status(400).json({ error: 'Valid tag id and name (1–28 chars) required.' });
      }
      const existing = await sql`SELECT id, name FROM colab_tags WHERE id = ${id}`;
      if (existing.length === 0) return res.status(404).json({ error: 'Tag not found.' });

      const dup = await sql`SELECT id FROM colab_tags WHERE LOWER(name) = LOWER(${name}) AND id <> ${id}`;
      if (dup.length > 0) return res.status(409).json({ error: 'Tag name already exists.' });

      await sql`UPDATE colab_tags SET name = ${name} WHERE id = ${id}`;
      return res.status(200).json({ tag: { id, name } });
    }

    if (req.method === 'DELETE') {
      const id = (req.query?.id || req.body?.id || '').toString().trim();
      if (!id) return res.status(400).json({ error: 'Missing tag id.' });
      const deleted = await sql`DELETE FROM colab_tags WHERE id = ${id} RETURNING id`;
      if (deleted.length === 0) return res.status(404).json({ error: 'Tag not found.' });
      return res.status(200).json({ deleted: id });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
