'use strict';
/* ==========================================================================
   ARTNEST — تخزين الصور والملفات على Supabase Storage
   --------------------------------------------------------------------------
   بدل ما الصور تتخزن كنص ضخم (data URL) جوه قاعدة البيانات، السيرفر بيرفعها
   لـ bucket اسمه "artnest" ويحفظ الرابط بس. الواجهة ما اتغيرتش: هي بتعرض أي
   رابط صورة عادي.

   لو المتغيرين SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY مش مضبوطين، الدالة
   بترجّع الصورة زي ما هي (يعني تتخزن في القاعدة زي زمان) فمفيش حاجة بتقع.
   ========================================================================== */
const crypto = require('crypto');

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const BUCKET = String(process.env.SUPABASE_BUCKET || 'artnest');
const ENABLED = !!(SUPABASE_URL && SERVICE_KEY);

const EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/gif': 'gif', 'application/pdf': 'pdf'
};

function parseDataUrl(s) {
  const m = /^data:([a-z0-9/+.-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(s || ''));
  if (!m) return null;
  return { mime: m[1].toLowerCase(), buf: Buffer.from(m[2].replace(/\s/g, ''), 'base64') };
}

/* يرفع بايتات لـ Storage ويرجّع الرابط العام. */
async function putObject(folder, mime, buf) {
  const ext = EXT[mime];
  if (!ENABLED || !ext) throw new Error('storage-disabled-or-bad-type');
  const name = `${folder}/${Date.now().toString(36)}-${crypto.randomBytes(16).toString('hex')}.${ext}`;
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${name}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SERVICE_KEY}`,
      apikey: SERVICE_KEY,
      'Content-Type': mime,
      'x-upsert': 'false',
      'Cache-Control': 'max-age=31536000'
    },
    body: buf
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`storage upload failed ${res.status} ${t.slice(0, 200)}`);
  }
  return { url: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${name}`, path: name };
}

/* لو القيمة data URL لصورة/PDF: ارفعها وارجع الرابط. غير كده ارجع القيمة زي ما هي. */
async function storeDataUrl(value, folder) {
  const v = String(value == null ? '' : value);
  if (!ENABLED || v.slice(0, 5) !== 'data:') return v;
  const p = parseDataUrl(v);
  if (!p || !p.buf.length || !EXT[p.mime]) return v;
  try {
    return (await putObject(folder, p.mime, p.buf)).url;
  } catch (e) {
    console.error('[storage]', e.message);
    return v; /* فشل الرفع: نحتفظ بالصورة في القاعدة بدل ما نضيعها */
  }
}

module.exports = { ENABLED, BUCKET, parseDataUrl, putObject, storeDataUrl };
