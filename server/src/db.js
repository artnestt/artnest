'use strict';
/* ==========================================================================
   ARTNEST — طبقة قاعدة البيانات (PostgreSQL على Supabase)
   --------------------------------------------------------------------------
   كل الدوال هنا async. الشكل العام قريب من better-sqlite3 القديم عشان كود
   السيرفر يفضل مقروء:

       await db.prepare('SELECT * FROM students WHERE id = ?').get(id)
       await db.prepare('SELECT ... WHERE year = ?').all(year)
       await db.prepare('UPDATE ... WHERE id = ?').run(id)     // => { changes }
       await db.tx(async (t) => { await t.prepare('...').run(...); })

   العلامة ? بتتحول تلقائيًا لـ $1, $2 ... والتحويلات الصغيرة بين SQLite و
   PostgreSQL (زي datetime('now')) بتحصل في tr() تحت.
   ========================================================================== */
const { Pool, types } = require('pg');

/* COUNT(*) بيرجع bigint، و numeric بيرجع نص — نحولهم لأرقام عادية. */
types.setTypeParser(20, (v) => parseInt(v, 10));
types.setTypeParser(1700, (v) => parseFloat(v));

const connectionString = process.env.DATABASE_URL || '';
if (!connectionString) {
  console.error('[ARTNEST] DATABASE_URL غير مضبوط — اضبطه في Vercel (Settings ← Environment Variables) أو في ملف .env محليًا.');
}

/* Supabase بيطلب SSL. على Vercel لازم نستخدم رابط الـ Transaction pooler
   (البورت 6543) لأن كل طلب ممكن يشتغل على نسخة جديدة من السيرفر. */
const pool = new Pool({
  connectionString,
  max: Number(process.env.PG_POOL_MAX || 5),
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000,
  ssl: process.env.PGSSL_DISABLE === '1' ? false : { rejectUnauthorized: false }
});
pool.on('error', (e) => console.error('[db] idle client error:', e.message));

const NOW_TXT = "to_char(now() at time zone 'utc','YYYY-MM-DD HH24:MI:SS')";

/* تحويل صيغة SQL: ? -> $n  و datetime('now'[, '-1 hour']) -> نص UTC */
function tr(sql) {
  let s = String(sql);
  s = s.replace(/datetime\('now'\s*,\s*'(-?\d+)\s+(second|minute|hour|day)s?'\)/gi,
    (m, n, unit) => `to_char((now() at time zone 'utc') + interval '${n} ${unit}','YYYY-MM-DD HH24:MI:SS')`);
  s = s.replace(/datetime\('now'\)/gi, NOW_TXT);
  let i = 0;
  s = s.replace(/\?/g, () => `$${++i}`);
  return s;
}

function stmt(runner, sql) {
  const text = tr(sql);
  return {
    async get(...params) { const r = await runner.query(text, params); return r.rows[0]; },
    async all(...params) { const r = await runner.query(text, params); return r.rows; },
    async run(...params) { const r = await runner.query(text, params); return { changes: r.rowCount }; }
  };
}

const db = {
  prepare(sql) { return stmt(pool, sql); },
  exec(sql) { return pool.query(sql); },
  /* معاملة (transaction): كل اللي جوه fn بيتنفذ كوحدة واحدة. */
  async tx(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const t = { prepare(sql) { return stmt(client, sql); }, exec(sql) { return client.query(sql); } };
      const out = await fn(t);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
      throw e;
    } finally {
      client.release();
    }
  },
  pool
};

/* ---------------------------- settings ---------------------------------- */
async function getSetting(key, fallback) {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch (e) { return row.value; }
}

let yearCache = { v: null, t: 0 };
async function setSetting(key, value) {
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
  if (key === 'current_year') yearCache = { v: null, t: 0 };
}

/* السنة الدراسية الحالية — بنخزنها في الذاكرة 30 ثانية عشان ما نسألش القاعدة كل طلب. */
async function currentYear() {
  if (yearCache.v && Date.now() - yearCache.t < 30000) return yearCache.v;
  let y = await getSetting('current_year', null);
  if (y == null) {
    y = new Date().getFullYear();
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING')
      .run('current_year', JSON.stringify(y));
  }
  y = Number(y);
  yearCache = { v: y, t: Date.now() };
  return y;
}

/* سجل العمليات — عمره ما يكسر طلب. */
async function audit(actorId, action, meta, ip) {
  try {
    await db.prepare('INSERT INTO audit_log (actor_id, action, meta, ip) VALUES (?, ?, ?, ?)')
      .run(actorId || null, action, meta ? JSON.stringify(meta) : null, ip || null);
  } catch (e) { /* audit must never break a request */ }
}

module.exports = { db, pool, tr, getSetting, setSetting, currentYear, audit };
