import { put } from '@vercel/blob';
import { generateDaPicCode, verifyToken, setCors } from './_db.js';

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB compressed upload limit

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const session = verifyToken(req.headers.authorization);
  if (!session?.uid) return res.status(401).json({ error: 'Unauthorized' });

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return res.status(503).json({
      error: 'Image storage is not connected yet. Connect DaPic\'s Vercel Blob store to CO-LAB-PH in Vercel Storage.',
    });
  }

  try {
    const { dataBase64, contentType = 'image/jpeg', scope = 'chat' } = req.body || {};
    if (!dataBase64 || typeof dataBase64 !== 'string') {
      return res.status(400).json({ error: 'Missing image data.' });
    }
    if (!contentType.startsWith('image/')) {
      return res.status(400).json({ error: 'Only image files are allowed.' });
    }

    const buffer = Buffer.from(dataBase64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_BYTES) {
      return res.status(400).json({ error: 'Image must be under 4 MB.' });
    }

    const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';
    const folder = scope === 'note' ? 'colab/notes' : 'colab/chat';
    const filename = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const blob = await put(filename, buffer, {
      access: 'public',
      contentType,
      addRandomSuffix: true,
    });

    let dapicCode = null;
    if (scope === 'chat') {
      const dapicBase = (process.env.DAPIC_URL || 'https://da-pic.vercel.app').replace(/\/+$/, '');
      const code = generateDaPicCode();
      try {
        const reg = await fetch(`${dapicBase}/api/save-pic`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, url: blob.url }),
        });
        if (reg.ok) {
          dapicCode = code;
        }
      } catch {
        // Non-fatal: image still works directly in CO-LAB-PH chat
      }
    }

    return res.status(201).json({
      url: blob.url,
      dapicCode,
    });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
}
