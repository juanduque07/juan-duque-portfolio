// Comentarios de Amulettos sobre cada pieza de la parrilla, con imágenes de referencia.
// Cada comentario es un JSON en el Vercel Blob privado; cada imagen, un JPEG privado
// que solo se sirve a quien trae la clave del link.
import { put, get, list, del } from '@vercel/blob';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const KEY_HASH = 'c16cf04b1dcec3c0f8b70d48cf097f8085ed5b3b6b36cf1108c34d2c682f50c1';
const DIR = 'amulettos/comentarios/';
const IMG = 'amulettos/comentarios-img/';
const MAX_IMGS = 4;
const MAX_IMG_BYTES = 1_000_000;
const ID_RE = /^[0-9]{13}-[a-f0-9]{8}$/;
const IMG_RE = /^[0-9]{13}-[a-f0-9]{8}-[0-9]$/;
const POST_RE = /^[A-Za-z0-9-]{1,12}$/;


function authorized(req) {
  const k = String(req.headers['x-key'] || '');
  if (!k || k.length > 200) return false;
  const a = Buffer.from(createHash('sha256').update(k).digest('hex'));
  return timingSafeEqual(a, Buffer.from(KEY_HASH));
}

const clean = (s, n) => String(s || '').replace(/\r\n?/g, '\n').trim().slice(0, n);

async function readJson(pathname) {
  const r = await get(pathname, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  try { return JSON.parse(await new Response(r.stream).text()); } catch { return null; }
}

async function listAll() {
  const out = [];
  let cursor;
  do {
    const r = await list({ prefix: DIR, cursor, limit: 1000 });
    out.push(...r.blobs.map((b) => b.pathname));
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return out;
}

const save = (c) => put(DIR + c.id + '.json', JSON.stringify(c), {
  access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json',
});

export default async function handler(req, res) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!authorized(req)) { res.setHeader('Cache-Control', 'no-store'); return res.status(401).json({ error: 'unauthorized' }); }
  if (!process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID) {
    return res.status(503).json({ error: 'storage' });
  }
  try {
    // imagen de referencia
    if (req.method === 'GET' && req.query.img) {
      const id = String(req.query.img);
      if (!IMG_RE.test(id)) return res.status(400).json({ error: 'bad_request' });
      const r = await get(IMG + id + '.jpg', { access: 'private' });
      if (!r || r.statusCode !== 200 || !r.stream) return res.status(404).json({ error: 'not_found' });
      const buf = Buffer.from(await new Response(r.stream).arrayBuffer());
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      return res.status(200).send(buf);
    }
    res.setHeader('Cache-Control', 'no-store');

    // todos los comentarios
    if (req.method === 'GET') {
      const paths = await listAll();
      const docs = await Promise.all(paths.map(readJson));
      const comments = docs.filter(Boolean).sort((a, b) => a.at.localeCompare(b.at));
      return res.status(200).json({ comments });
    }

    // nuevo comentario
    if (req.method === 'POST') {
      const b = req.body || {};
      const post = String(b.post || '');
      const author = clean(b.author, 60);
      const text = clean(b.text, 4000);
      const imgs = Array.isArray(b.images) ? b.images : [];
      if (!POST_RE.test(post) || !author || (!text && !imgs.length) || imgs.length > MAX_IMGS) {
        return res.status(400).json({ error: 'bad_request' });
      }
      const bufs = [];
      for (const s of imgs) {
        const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(s));
        if (!m) return res.status(400).json({ error: 'bad_image' });
        const buf = Buffer.from(m[1], 'base64');
        if (buf.length > MAX_IMG_BYTES || buf[0] !== 0xff || buf[1] !== 0xd8) return res.status(400).json({ error: 'bad_image' });
        bufs.push(buf);
      }
      const id = Date.now() + '-' + randomBytes(4).toString('hex');
      const images = bufs.map((_, i) => id + '-' + i);
      await Promise.all(bufs.map((buf, i) => put(IMG + images[i] + '.jpg', buf, {
        access: 'private', addRandomSuffix: false, contentType: 'image/jpeg',
      })));
      const c = { id, post, author, text, images, at: new Date().toISOString(), resolved: false };
      await save(c);
      return res.status(200).json({ comment: c });
    }

    // marcar resuelto o reabrir
    if (req.method === 'PATCH') {
      const { id, resolved, by } = req.body || {};
      if (!ID_RE.test(String(id)) || typeof resolved !== 'boolean') return res.status(400).json({ error: 'bad_request' });
      const c = await readJson(DIR + id + '.json');
      if (!c) return res.status(404).json({ error: 'not_found' });
      c.resolved = resolved;
      c.resolvedBy = resolved ? clean(by, 60) : '';
      c.resolvedAt = resolved ? new Date().toISOString() : '';
      await save(c);
      return res.status(200).json({ comment: c });
    }

    // borrar
    if (req.method === 'DELETE') {
      const id = String(req.query.id || '');
      if (!ID_RE.test(id)) return res.status(400).json({ error: 'bad_request' });
      const c = await readJson(DIR + id + '.json');
      if (!c) return res.status(404).json({ error: 'not_found' });
      await del([DIR + id + '.json', ...(c.images || []).map((i) => IMG + i + '.jpg')]);
      return res.status(200).json({ ok: true });
    }

    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    console.error('amulettos comentarios', e);
    return res.status(500).json({ error: 'server' });
  }
}
