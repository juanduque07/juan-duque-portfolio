// Formulario privado de Amulettos: buyer personas y customer journeys.
// Guarda cada persona y cada journey como un JSON en un Vercel Blob privado.
import { put, get } from '@vercel/blob';
import { createHash, timingSafeEqual } from 'node:crypto';

// SHA-256 de la clave de acceso (la clave viaja solo en el link que comparte Juan).
const KEY_HASH = 'c16cf04b1dcec3c0f8b70d48cf097f8085ed5b3b6b36cf1108c34d2c682f50c1';
const IDS = ['p-A', 'p-B', 'p-C', 'j-A', 'j-B', 'j-C'];
const path = (id) => `amulettos/${id}.json`;

function authorized(req) {
  const k = String(req.headers['x-key'] || '');
  if (!k || k.length > 200) return false;
  const a = Buffer.from(createHash('sha256').update(k).digest('hex'));
  return timingSafeEqual(a, Buffer.from(KEY_HASH));
}

async function readDoc(id) {
  const r = await get(path(id), { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200 || !r.stream) return {};
  try { return JSON.parse(await new Response(r.stream).text()) || {}; } catch { return {}; }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!authorized(req)) return res.status(401).json({ error: 'unauthorized' });
  if (!process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID) {
    return res.status(503).json({ error: 'storage', env: Object.keys(process.env).filter((k) => /BLOB|OIDC/.test(k)) });
  }
  try {
    if (req.method === 'GET') {
      const out = {};
      await Promise.all(IDS.map(async (id) => { out[id] = await readDoc(id); }));
      return res.status(200).json(out);
    }
    if (req.method === 'PUT') {
      const { id, changes } = req.body || {};
      if (!IDS.includes(id) || !changes || typeof changes !== 'object' || Array.isArray(changes)) {
        return res.status(400).json({ error: 'bad_request' });
      }
      const doc = await readDoc(id);
      for (const [k, v] of Object.entries(changes)) {
        if (/^[a-z0-9-]{1,20}$/.test(k) && typeof v === 'string') doc[k] = v.slice(0, 5000);
      }
      const body = JSON.stringify(doc);
      if (body.length > 300000) return res.status(413).json({ error: 'too_large' });
      await put(path(id), body, { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json' });
      return res.status(200).json({ ok: true, savedAt: new Date().toISOString() });
    }
    res.setHeader('Allow', 'GET, PUT');
    return res.status(405).json({ error: 'method_not_allowed' });
  } catch (e) {
    console.error('amulettos api', e);
    return res.status(500).json({ error: 'server' });
  }
}
