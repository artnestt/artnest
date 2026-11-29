'use strict';
require('dotenv').config();

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { db, getSetting, setSetting, currentYear, audit } = require('./db');
const { resetAcademicYear, maybeAutoReset } = require('./reset');
const storage = require('./storage');

/* ------------------------------------------------------------------ */
/* Config                                                              */
/* ------------------------------------------------------------------ */
const PUBLIC_DIR = path.resolve(process.env.PUBLIC_DIR || path.join(__dirname, '..', '..', 'public'));
const EMAIL_DOMAIN = String(process.env.EMAIL_DOMAIN || 'artnest.edu').toLowerCase();
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const MAX_STATE_BYTES = Number(process.env.MAX_STATE_BYTES || 512 * 1024);
/* bcrypt cost: 10 = ~70ms, strong enough and 4x faster than 12. */
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 10);
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 2 * 1024 * 1024);
const CURRENT_YEAR = () => currentYear();

let JWT_SECRET = process.env.JWT_SECRET || '';
if (!JWT_SECRET) {
  /* على Vercel كل طلب ممكن يروح لنسخة سيرفر مختلفة، فمفتاح مؤقت معناه إن تسجيل
     الدخول يقع بشكل عشوائي. عشان كده نوقف التشغيل بوضوح بدل ما نكمل بمفتاح عشوائي. */
  if (process.env.VERCEL) {
    throw new Error('JWT_SECRET غير مضبوط — أضفه في Vercel ← Settings ← Environment Variables');
  }
  JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[ARTNEST] JWT_SECRET غير مضبوط — تم توليد مفتاح مؤقت للتجربة المحلية فقط.');
}

const ADMIN_EMAILS = String(process.env.ADMIN_EMAILS || '')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH || '';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const uid = (p) => `${p || 'id'}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
const nowISO = () => new Date().toISOString();

function sanitizeText(v, max = 2000) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, max);
}
function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '')); }

/* ------------------------------------------------------------------ */
/* Email ownership (single source of truth)                            */
/*                                                                     */
/* One email address can belong to exactly ONE identity on the whole   */
/* platform: an admin, a lecturer, or a student. The browser may have  */
/* a stale local copy, but every write goes through these checks so    */
/* the rule holds on every device.                                     */
/* ------------------------------------------------------------------ */
const RESERVED_EMAILS = new Set(ADMIN_EMAILS);
async function emailOwner(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return null;
  if (RESERVED_EMAILS.has(e)) return 'admin';
  try {
    if (await db.prepare('SELECT 1 FROM students WHERE email = ? LIMIT 1').get(e)) return 'student';
  } catch (_) {}
  try {
    if (await db.prepare('SELECT 1 FROM lecturers WHERE email = ? LIMIT 1').get(e)) return 'lecturer';
  } catch (_) {}
  return null;
}
function emailTakenMessage(owner) {
  if (owner === 'student') return 'الإيميل ده مستخدم قبل كده لحساب طالب — استخدم إيميل تاني.';
  if (owner === 'lecturer') return 'الإيميل ده مستخدم قبل كده لحساب محاضر — استخدم إيميل تاني.';
  if (owner === 'admin') return 'الإيميل ده مستخدم قبل كده لحساب إدارة — استخدم إيميل تاني.';
  return 'الإيميل ده مستخدم قبل كده — استخدم إيميل تاني.';
}
function isPhone(v) { return /^01[0-9]{9}$/.test(String(v || '').replace(/\D/g, '')); }
function normPhone(v) { return String(v || '').replace(/\D/g, ''); }
function genSid() { return 'ARTNEST' + String(Math.floor(100000 + Math.random() * 900000)); }
function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id, name: row.name, email: row.email, phone: row.phone, gov: row.gov,
    sid: row.sid, backup: row.backup, photo: row.photo, level: row.level,
    status: row.status, role: row.role, year: row.year, createdAt: row.created_at
  };
}
function publicLecturer(row) {
  if (!row) return null;
  return {
    id: row.id, name: row.name, title: row.title, email: row.email,
    recovery: row.recovery, rating: row.rating, sessions: row.sessions,
    photo: row.photo, status: row.status, year: row.year, createdAt: row.created_at
  };
}
/* ------------------------------------------------------------------ */
/* Single active session per account                                   */
/* ------------------------------------------------------------------ */
/* Every login claims the account for one device. The JWT carries the
   device id (`did`) and a session id (`jti`); both must still match the
   row in `students`, otherwise the token is dead — this is what makes
   "logging in on a new phone kicks the old phone" work across devices
   instead of only inside one browser's localStorage. */

function newSid() { return crypto.randomBytes(12).toString('hex'); }

/* MULTI-DEVICE: every successful login opens its OWN session row instead of
   kicking the previous device. The account can be open on a phone, a tablet
   and a laptop at the same time; each device restores its full state from
   `student_state`, so nothing is lost when you switch devices. A session is
   only invalidated when that device logs out (or the owner revokes it). */
async function claimDevice(userId, deviceId, userAgent) {
  const sid = newSid();
  await db.prepare('INSERT INTO sessions (sid, student_id, device_id, user_agent, last_seen) VALUES (?,?,?,?,?)')
    .run(sid, userId, deviceId || '', String(userAgent || '').slice(0, 200), nowISO());
  /* keep the students row pointing at the newest session (informational only) */
  await db.prepare('UPDATE students SET active_device = ?, active_sid = ?, session_at = ? WHERE id = ?')
    .run(deviceId || null, sid, nowISO(), userId);
  /* housekeeping: cap live sessions at 20 per account */
  try {
    await db.prepare(`DELETE FROM sessions WHERE student_id = ? AND revoked = 0 AND sid NOT IN (
      SELECT sid FROM sessions WHERE student_id = ? AND revoked = 0 ORDER BY last_seen DESC LIMIT 20
    )`).run(userId, userId);
  } catch (e) {}
  return sid;
}

async function sign(user, deviceId, sid) {
  return jwt.sign({
    sub: user.id,
    email: user.email,
    role: user.role || 'student',
    year: await CURRENT_YEAR(),
    did: deviceId || '',
    jti: sid
  }, JWT_SECRET, { expiresIn: '7d' });
}
function verifyToken(token) {
  try { return jwt.verify(token, JWT_SECRET); } catch (e) { return null; }
}

/* 401 with a machine-readable code so the frontend can distinguish
   "you were kicked by another device" from "please log in". */
function kicked(res) {
  return res.status(401).json({
    error: 'تم تسجيل الدخول لحسابك من جهاز آخر، فتم إنهاء الجلسة على هذا الجهاز.',
    code: 'SESSION_KICKED'
  });
}

async function auth(req, res, next) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const payload = token ? verifyToken(token) : null;
  if (!payload) return res.status(401).json({ error: 'مطلوب تسجيل الدخول', code: 'NO_TOKEN' });
  const row = await db.prepare('SELECT * FROM students WHERE id = ?').get(payload.sub);
  if (!row) return res.status(401).json({ error: 'الحساب غير موجود', code: 'NO_ACCOUNT' });

  /* --- multi-device session check ---
     A token stays valid as long as its own session row exists and was not
     revoked. Signing in on another device no longer kills this one. */
  if (payload.jti) {
    const sess = await db.prepare('SELECT sid, revoked FROM sessions WHERE sid = ?').get(payload.jti);
    if (sess) {
      if (sess.revoked) return kicked(res);
      try { await db.prepare('UPDATE sessions SET last_seen = ? WHERE sid = ?').run(nowISO(), payload.jti); } catch (e) {}
    }
    /* no row => token issued before the multi-device migration: keep it valid */
  }
  req.user = row;
  req.session = { did: payload.did, jti: payload.jti };
  next();
}
function fail(res, code, msg) { return res.status(code).json({ error: msg }); }

/* State keys allowed to sync (au_* + a few shared UI keys). */
const SHARED_STATE_KEYS = new Set([
  'artnest_gallery_meta_v1', 'artnest_settings_v1', 'fanoon_platform_settings_v1'
]);
function normalizeStateKey(k) {
  let key = String(k || '');
  key = key.replace(/__u[0-9a-z]+$/i, '');
  if (key.startsWith('au_') || SHARED_STATE_KEYS.has(key)) return key;
  return null;
}

/* ------------------------------------------------------------------ */
/* App                                                                 */
/* ------------------------------------------------------------------ */
const app = express();

/* Express 4 مبيلقطش أخطاء الدوال async — فبنلف كل handler هنا عشان أي خطأ
   يوصل لمعالج الأخطاء بدل ما الطلب يعلّق. */
function wrapAsync(fn) {
  return function (req, res, next) {
    try {
      const r = fn(req, res, next);
      if (r && typeof r.catch === 'function') r.catch(next);
    } catch (e) { next(e); }
  };
}
['get', 'post', 'put', 'delete', 'patch', 'use'].forEach(function (m) {
  const orig = app[m].bind(app);
  app[m] = function () {
    const args = Array.prototype.slice.call(arguments).map(function (a) {
      return (typeof a === 'function' && a.length < 4) ? wrapAsync(a) : a;
    });
    return orig.apply(null, args);
  };
});

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: false, // frontend uses inline scripts/styles
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));
app.use(cors({
  origin: ALLOWED_ORIGIN === '*' ? true : ALLOWED_ORIGIN.split(',').map((s) => s.trim()),
  credentials: false
}));
app.use(express.json({ limit: '12mb' }));

/* Rate limits are tunable from .env so a real 2000-student day can be
   accommodated without weakening brute-force protection on auth.
   RATE_LIMIT_DISABLED=1 is ONLY for load testing — never in production. */
const RL_OFF = String(process.env.RATE_LIMIT_DISABLED || '') === '1';
const RL_GLOBAL = Number(process.env.RATE_LIMIT_GLOBAL || 60000);  // per minute, per IP (NAT-safe: حرم جامعي كامل)
/* Auth is limited per ACCOUNT, not per IP. A whole campus sits behind one
   NAT address, so an IP-based cap of 20 would lock out thousands of
   students. Per-email throttling still stops brute force on any account. */
const RL_AUTH = Number(process.env.RATE_LIMIT_AUTH || 10);          // per 15 min, per account
const RL_AUTH_IP = Number(process.env.RATE_LIMIT_AUTH_IP || 2000);  // per 15 min, per IP (NAT-safe)
const RL_WRITE = Number(process.env.RATE_LIMIT_WRITE || 3000);      // per hour, per ACCOUNT

const passThrough = (req, res, next) => next();
const globalLimiter = RL_OFF ? passThrough : rateLimit({ windowMs: 60 * 1000, max: RL_GLOBAL, standardHeaders: true, legacyHeaders: false });

/* Key: the account being attacked (email), falling back to IP. */
const authKey = (req) => {
  const b = req.body || {};
  const em = String(b.email || '').trim().toLowerCase();
  return em ? 'acct:' + em : 'ip:' + (req.ip || 'unknown');
};
const authLimiter = RL_OFF ? passThrough : rateLimit({
  windowMs: 15 * 60 * 1000, max: RL_AUTH,
  standardHeaders: true, legacyHeaders: false, keyGenerator: authKey,
  message: { error: 'محاولات كثيرة على هذا الحساب — انتظر 15 دقيقة' }
});
/* A very high per-IP ceiling that only stops a real flood, not a campus. */
const authIpLimiter = RL_OFF ? passThrough : rateLimit({
  windowMs: 15 * 60 * 1000, max: RL_AUTH_IP,
  standardHeaders: true, legacyHeaders: false,
  message: { error: 'محاولات كثيرة — انتظر 15 دقيقة' }
});
/* الكتابة محدودة لكل حساب مش لكل IP — الحرم الجامعي كله بيخرج من IP واحد (NAT) */
const writeKey = (req) => {
  if (req.user && req.user.id) return 'u:' + req.user.id;
  const b = req.body || {};
  if (b.email) return 'acct:' + String(b.email).toLowerCase();
  return 'ip:' + (req.ip || 'unknown');
};
const writeLimiter = RL_OFF ? passThrough : rateLimit({ windowMs: 60 * 60 * 1000, max: RL_WRITE, standardHeaders: true, legacyHeaders: false, keyGenerator: writeKey });
app.use('/api/', async (req, res, next) => { await boot(); next(); });
app.use('/api/', globalLimiter);

/* Health + config */
app.get('/api/health', async (req, res) => {
  try {
    await db.prepare('SELECT 1').get();
    res.json({ ok: true, year: await CURRENT_YEAR(), uptime: process.uptime(), time: nowISO(), storage: storage.ENABLED });
  } catch (e) { console.error('[health]', e.message); res.status(500).json({ ok: false, error: 'db' }); }
});
/* Public directory used by the frontend to render names/photos everywhere
   (reviews, comments, gallery) on any device. Keep this allow-list deliberately
   small: phone, governorate, backup email and other contact data are private. */
app.get('/api/accounts/public', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 3000, 5000);
  const rows = await db.prepare(`SELECT name,email,sid,photo,level,status,role,year
                           FROM students WHERE year = ? ORDER BY created_at ASC LIMIT ?`)
    .all(await CURRENT_YEAR(), limit);
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ accounts: rows.map((r) => ({
    name: r.name, email: r.email, sid: r.sid, photo: r.photo, level: r.level, status: r.status,
    role: r.role, year: r.year
  })) });
});

app.get('/api/config', async (req, res) => {
  res.json({
    year: await CURRENT_YEAR(),
    emailDomain: EMAIL_DOMAIN,
    maxUploadBytes: MAX_UPLOAD_BYTES,
    registrationOpen: String(await getSetting('registration_open', true)) === 'true'
  });
});

/* Public email availability probe used by the registration wizard and the
   admin "add lecturer" form. Returns only a boolean + role, never any data
   about the account itself. */
app.get('/api/auth/email-status', authIpLimiter, async (req, res) => {
  const email = String(req.query.email || '').trim().toLowerCase();
  if (!isEmail(email)) return res.json({ valid: false, taken: false, owner: null });
  const owner = await emailOwner(email);
  res.set('Cache-Control', 'no-store');
  res.json({ valid: true, taken: !!owner, owner });
});

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */
app.post('/api/auth/register', authIpLimiter, authLimiter, async (req, res) => {
  try {
    if (String(await getSetting('registration_open', true)) !== 'true') return fail(res, 403, 'التسجيل مغلق حاليًا');
    const b = req.body || {};
    const name = sanitizeText(b.name, 80);
    const email = String(b.email || '').trim().toLowerCase();
    const phone = normPhone(b.phone);
    const gov = sanitizeText(b.gov, 60);
    const backup = sanitizeText(b.backup, 120);
    const pass = String(b.pass || b.password || '');
    let sid = sanitizeText(b.sid, 32) || genSid();

    if (name.length < 3) return fail(res, 400, 'الاسم قصير جدًا');
    if (!isEmail(email)) return fail(res, 400, 'بريد غير صحيح');
    if (EMAIL_DOMAIN && !email.endsWith('@' + EMAIL_DOMAIN)) return fail(res, 400, 'البريد لازم ينتهي بـ @' + EMAIL_DOMAIN);
    if (!isPhone(phone)) return fail(res, 400, 'رقم موبايل مصري غير صحيح');
    if (pass.length < 6) return fail(res, 400, 'كلمة المرور 6 أحرف على الأقل');

    /* Reserved admin accounts and lecturer accounts can never be registered
       as students — checked against the database, not the browser cache. */
    const owner = await emailOwner(email);
    if (owner) return fail(res, 409, emailTakenMessage(owner));

    const exists = await db.prepare('SELECT id FROM students WHERE email = ? OR phone = ? OR sid = ?').get(email, phone, sid);
    if (exists) return fail(res, 409, 'البريد أو الرقم أو رقم الطالب مستخدم بالفعل');

    const id = uid('stu');
    /* async hash: bcryptjs yields to the event loop between rounds, so a
       burst of registrations no longer freezes every other request. */
    const hash = await bcrypt.hash(pass, BCRYPT_ROUNDS);
    await db.prepare(`INSERT INTO students (id,name,email,phone,gov,sid,pass_hash,backup,photo,role,year)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, name, email, phone, gov, sid, hash, backup, '', 'student', await CURRENT_YEAR());
    const row = await db.prepare('SELECT * FROM students WHERE id = ?').get(id);
    await audit(id, 'register', { email }, req.ip);
    const deviceId = sanitizeText((req.body || {}).device, 64) || '';
    const sessId = await claimDevice(id, deviceId, req.headers['user-agent']);
    res.status(201).json({ token: await sign(row, deviceId, sessId), user: publicUser(row), device: deviceId });
  } catch (e) {
    console.error('[register]', e);
    fail(res, 500, 'تعذر إنشاء الحساب');
  }
});

app.post('/api/auth/login', authIpLimiter, authLimiter, async (req, res) => {
  try {
    const email = String((req.body || {}).email || '').trim().toLowerCase();
    const pass = String((req.body || {}).pass || (req.body || {}).password || '');
    const row = await db.prepare('SELECT * FROM students WHERE email = ?').get(email);
    if (!row || !(await bcrypt.compare(pass, row.pass_hash))) return fail(res, 401, 'البريد أو كلمة المرور غلط');
    if (row.status && row.status !== 'نشط') return fail(res, 403, 'الحساب موقوف — راجع الإدارة');
    const deviceId = sanitizeText((req.body || {}).device, 64) || '';
    const sessId = await claimDevice(row.id, deviceId, req.headers['user-agent']);
    await audit(row.id, 'login', { device: deviceId }, req.ip);
    res.json({ token: await sign(row, deviceId, sessId), user: publicUser(row), device: deviceId });
  } catch (e) {
    console.error('[login]', e);
    fail(res, 500, 'تعذر تسجيل الدخول');
  }
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

/* ------------------------------------------------------------------ */
/* Per-student inbox                                                   */
/*                                                                     */
/* The admin writes a message for ONE student. It is stored against     */
/* that student's keys and returned only to that account — a student    */
/* can never read another student's inbox, on any device.              */
/* ------------------------------------------------------------------ */
function myKeys(user) {
  const keys = [];
  if (!user) return keys;
  if (user.id) keys.push(String(user.id));
  if (user.sid) keys.push(String(user.sid));
  if (user.email) keys.push(String(user.email).toLowerCase());
  /* NOTE: we deliberately do NOT match on the display name — two students
     can share a name, and a name key would leak messages between accounts. */
  return keys;
}

app.get('/api/messages', auth, async (req, res) => {
  const keys = myKeys(req.user);
  if (!keys.length) return res.json({ messages: [] });
  const ph = keys.map(() => '?').join(',');
  /* one row per recipient key, but the student may match several keys —
     GROUP BY id collapses them into a single message */
  const rows = await db.prepare(`SELECT id, MAX(title) AS title, MAX(body) AS body, MAX(kind) AS kind,
                                  MAX(created_at) AS created_at, MAX(read_at) AS read_at
                           FROM student_messages WHERE student_key IN (${ph})
                           GROUP BY id ORDER BY MAX(created_at) DESC LIMIT 100`).all(...keys);
  res.json({ messages: rows.map((r) => ({
    id: r.id, title: r.title, body: r.body, kind: r.kind,
    time: r.created_at, unread: !r.read_at
  })) });
});

app.post('/api/messages/:id/read', auth, async (req, res) => {
  const keys = myKeys(req.user);
  if (!keys.length) return fail(res, 400, 'no keys');
  const ph = keys.map(() => '?').join(',');
  const info = await db.prepare(`UPDATE student_messages SET read_at = datetime('now')
                           WHERE id = ? AND student_key IN (${ph})`).run(req.params.id, ...keys);
  res.json({ ok: true, updated: info.changes });
});

app.post('/api/admin/messages', adminAuth, writeLimiter, async (req, res) => {
  const b = req.body || {};
  const title = sanitizeText(b.title || '', 200);
  const body = sanitizeText(b.body || '', 4000);
  let to = Array.isArray(b.to) ? b.to.map((x) => sanitizeText(x, 120)).filter(Boolean) : [];
  /* drop display-name keys (they are not unique and would leak between
     accounts with the same name) and de-duplicate */
  to = Array.from(new Set(to.filter((k) => !/^name:/i.test(k))));
  if (!title || !body) return fail(res, 400, 'title and body are required');
  if (!to.length) return fail(res, 400, 'recipient is required');
  if (to.length > 20000) return fail(res, 400, 'too many recipients');
  const id = 'msg' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const kind = sanitizeText(b.kind || 'system', 20);
  await db.tx(async (t) => {
    const ins = t.prepare('INSERT INTO student_messages (id, student_key, title, body, kind) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING');
    for (const k of to) await ins.run(id, k, title, body, kind);
  });
  await audit('admin:' + req.admin.email, 'student_message', { to: to.length }, req.ip);
  res.json({ ok: true, id });
});

app.delete('/api/admin/messages/:id', adminAuth, writeLimiter, async (req, res) => {
  await db.prepare('DELETE FROM student_messages WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Session liveness                                                    */
/* ------------------------------------------------------------------ */
/* Cheap endpoint the client polls so an idle device finds out quickly
   that it was kicked. Returns 401 SESSION_KICKED via the auth middleware. */
app.get('/api/session/ping', auth, (req, res) => {
  res.json({ ok: true, at: nowISO(), device: req.session.did || '' });
});

/* Voluntary logout from this device — releases the claim so the account
   can be opened elsewhere without waiting for the next login. */
app.post('/api/session/logout', auth, async (req, res) => {
  /* MULTI-DEVICE: revoke ONLY this device's session. Every other device the
     account is open on keeps working. */
  if (req.session.jti) {
    await db.prepare('UPDATE sessions SET revoked = 1 WHERE sid = ? AND student_id = ?')
      .run(req.session.jti, req.user.id);
  }
  await audit(req.user.id, 'logout', null, req.ip);
  res.json({ ok: true });
});

/* Sign out one of my OTHER devices (from the "الأجهزة" screen). */
app.post('/api/session/revoke', auth, writeLimiter, async (req, res) => {
  const sid = String((req.body || {}).sid || '');
  if (!sid) return fail(res, 400, 'sid is required');
  await db.prepare('UPDATE sessions SET revoked = 1 WHERE sid = ? AND student_id = ?').run(sid, req.user.id);
  await audit(req.user.id, 'revoke_device', { sid }, req.ip);
  res.json({ ok: true });
});

/* Who is currently signed in on the account (for the "الأجهزة" screen). */
app.get('/api/session/current', auth, async (req, res) => {
  const rows = await db.prepare(
    'SELECT sid, device_id, user_agent, created_at, last_seen FROM sessions WHERE student_id = ? AND revoked = 0 ORDER BY last_seen DESC'
  ).all(req.user.id);
  res.json({
    device: req.user.active_device || '',
    since: req.user.session_at || '',
    thisDevice: req.session.did || '',
    thisSid: req.session.jti || '',
    devices: rows.map((r) => ({
      sid: r.sid, device: r.device_id || '', ua: r.user_agent || '',
      since: r.created_at, lastSeen: r.last_seen, current: r.sid === req.session.jti
    }))
  });
});

app.put('/api/me', auth, async (req, res) => {
  const b = req.body || {};
  const fields = {};
  if (b.name != null) fields.name = sanitizeText(b.name, 80);
  if (b.phone != null) fields.phone = normPhone(b.phone);
  if (b.gov != null) fields.gov = sanitizeText(b.gov, 60);
  if (b.backup != null) fields.backup = sanitizeText(b.backup, 120);
  if (b.level != null) fields.level = sanitizeText(b.level, 80);
  if (b.photo != null) {
    const rawPhoto = String(b.photo);
    /* الصورة الجديدة بتتحول لرابط على Supabase Storage بدل ما تتخزن كنص ضخم في القاعدة */
    fields.photo = rawPhoto.slice(0, 5) === 'data:' && storage.ENABLED
      ? await storage.storeDataUrl(rawPhoto, 'avatars')
      : rawPhoto.slice(0, 3 * 1024 * 1024);
  }
  const keys = Object.keys(fields);
  if (!keys.length) return fail(res, 400, 'لا يوجد تغيير');
  if (fields.phone && !isPhone(fields.phone)) return fail(res, 400, 'رقم غير صحيح');
  const set = keys.map((k) => `${k} = ?`).join(', ');
  await db.prepare(`UPDATE students SET ${set}, updated_at = datetime('now') WHERE id = ?`)
    .run(...keys.map((k) => fields[k]), req.user.id);
  const row = await db.prepare('SELECT * FROM students WHERE id = ?').get(req.user.id);
  res.json({ user: publicUser(row) });
});

/* ------------------------------------------------------------------ */
/* Student state sync (localStorage mirror)                            */
/* ------------------------------------------------------------------ */
app.get('/api/state', auth, async (req, res) => {
  const rows = await db.prepare('SELECT key, value, updated_at FROM student_state WHERE student_id = ?').all(req.user.id);
  const items = {};
  /* Contract: every value is the exact string localStorage should hold.
     Rows written by /api/state are already strings; rows written by the
     admin wallet endpoint are objects — normalise both here. */
  rows.forEach((r) => {
    let v;
    try { v = JSON.parse(r.value); } catch (e) { v = r.value; }
    items[r.key] = typeof v === 'string' ? v : JSON.stringify(v);
  });
  res.json({ items, year: await CURRENT_YEAR(), updatedAt: rows.reduce((a, r) => Math.max(a, Date.parse(r.updated_at) || 0), 0) });
});

app.put('/api/state', auth, writeLimiter, async (req, res) => {
  const body = req.body || {};
  const incoming = body.items && typeof body.items === 'object' ? body.items : null;
  if (!incoming) return fail(res, 400, 'items مطلوبة');
  let saved = 0;
  const skipped = [];
  await db.tx(async (t) => {
    const upsert = t.prepare(`INSERT INTO student_state (student_id, key, value, updated_at)
                             VALUES (?, ?, ?, datetime('now'))
                             ON CONFLICT(student_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`);
    for (const rawKey of Object.keys(incoming)) {
      const key = normalizeStateKey(rawKey);
      if (!key) continue;
      const str = JSON.stringify(incoming[rawKey] == null ? null : incoming[rawKey]);
      if (Buffer.byteLength(str, 'utf8') > MAX_STATE_BYTES) { skipped.push(key); continue; }
      await upsert.run(req.user.id, key, str);
      saved++;
    }
  });
  res.json({ ok: true, saved, skipped });
});

app.delete('/api/state/:key', auth, async (req, res) => {
  const key = normalizeStateKey(req.params.key);
  if (!key) return fail(res, 400, 'مفتاح غير مسموح');
  await db.prepare('DELETE FROM student_state WHERE student_id = ? AND key = ?').run(req.user.id, key);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Reviews                                                             */
/* ------------------------------------------------------------------ */
app.get('/api/reviews', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const rows = await db.prepare(`SELECT id,name,email,sid,role,text,stars,featured,photo,created_at
                           FROM reviews WHERE approved = 1 AND year = ?
                           ORDER BY featured DESC, created_at DESC LIMIT ? OFFSET ?`)
    .all(await CURRENT_YEAR(), limit, offset);
  res.json({ reviews: rows.map((r) => ({
    id: r.id, name: r.name, email: r.email, sid: r.sid, role: r.role, text: r.text, stars: r.stars,
    featured: !!r.featured, photo: r.photo, at: Date.parse(r.created_at) || Date.now()
  })) });
});

app.post('/api/reviews', auth, writeLimiter, async (req, res) => {
  const text = sanitizeText((req.body || {}).text, 1200);
  const stars = Math.max(1, Math.min(5, Number((req.body || {}).stars) || 5));
  if (text.length < 10) return fail(res, 400, 'الرأي قصير جدًا');
  const recent = (await db.prepare(`SELECT COUNT(*) c FROM reviews WHERE student_id = ? AND created_at > datetime('now','-1 hour')`).get(req.user.id)).c;
  if (recent >= 5) return fail(res, 429, 'عدد آراء كثير في وقت قصير');
  const id = uid('rv');
  await db.prepare(`INSERT INTO reviews (id,student_id,name,email,sid,photo,role,text,stars,approved,year)
              VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, req.user.id, req.user.name, req.user.email, req.user.sid, req.user.photo || '',
      'طالب في ARTNEST', text, stars, 1, await CURRENT_YEAR());
  const row = await db.prepare('SELECT * FROM reviews WHERE id = ?').get(id);
  res.status(201).json({ review: {
    id: row.id, name: row.name, role: row.role, text: row.text, stars: row.stars,
    photo: row.photo, at: Date.parse(row.created_at) || Date.now()
  } });
});

app.delete('/api/reviews/:id', auth, async (req, res) => {
  const row = await db.prepare('SELECT * FROM reviews WHERE id = ?').get(req.params.id);
  if (!row) return fail(res, 404, 'الرأي غير موجود');
  if (row.student_id !== req.user.id && req.user.role !== 'admin') return fail(res, 403, 'غير مسموح');
  await db.prepare('DELETE FROM reviews WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Uploads (avatars / work photos)                                     */
/* ------------------------------------------------------------------ */
const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
app.post('/api/upload', auth, writeLimiter, async (req, res) => {
  try {
    if (!storage.ENABLED) return fail(res, 503, 'تخزين الصور غير مفعّل على السيرفر (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)');
    const dataUrl = String((req.body || {}).dataUrl || '');
    const p = storage.parseDataUrl(dataUrl);
    if (!p) return fail(res, 400, 'صيغة الصورة غير صحيحة');
    const mime = p.mime;
    if (!MIME_EXT[mime]) return fail(res, 400, 'مسموح JPG/PNG/WEBP فقط');
    const buf = p.buf;
    if (!buf.length || buf.length > MAX_UPLOAD_BYTES) return fail(res, 413, 'حجم الصورة أكبر من المسموح');
    /* Verify magic bytes, not just the declared mime. */
    const sig = buf.slice(0, 12);
    const isJpg = sig[0] === 0xff && sig[1] === 0xd8 && sig[2] === 0xff;
    const isPng = sig[0] === 0x89 && sig[1] === 0x50 && sig[2] === 0x4e && sig[3] === 0x47;
    const isWebp = sig.slice(0, 4).toString() === 'RIFF' && sig.slice(8, 12).toString() === 'WEBP';
    if (!(isJpg || isPng || isWebp)) return fail(res, 400, 'الملف ليس صورة صحيحة');
    const id = uid('up');
    const stored = await storage.putObject('uploads', mime, buf);
    await db.prepare('INSERT INTO uploads (id,student_id,mime,path,bytes) VALUES (?,?,?,?,?)')
      .run(id, req.user.id, mime, stored.path, buf.length);
    const url = stored.url;
    if ((req.body || {}).purpose === 'avatar') {
      await db.prepare("UPDATE students SET photo = ?, updated_at = datetime('now') WHERE id = ?").run(url, req.user.id);
    }
    res.status(201).json({ url, bytes: buf.length });
  } catch (e) {
    console.error('[upload]', e);
    fail(res, 500, 'تعذر رفع الصورة');
  }
});

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */
/* The admin password lives ONLY on the server: a bcrypt hash in the
   `settings` table. The browser never receives it. Changing it from inside
   the dashboard rewrites that hash, so the new password becomes the only
   one that works — from any device, including the login page. */
const ADMIN_PASS_KEY = 'admin_pass_hash';
/* (no hard-coded admin password — see adminHash() below) */

async function adminHash() {
  const stored = await getSetting(ADMIN_PASS_KEY, null);
  if (stored) return String(stored);
  /* First boot: seed the hash from the environment.
     We prefer an explicit bcrypt hash (ADMIN_PASSWORD_HASH) so the plain
     password never has to exist in any file; ADMIN_PASSWORD is only a
     convenience for a local run. There is deliberately NO hard-coded
     default — a fresh deployment must never come up with a publicly
     known admin password. If neither variable is set, admin login simply
     fails until the operator configures one. */
  const envHash = String(ADMIN_PASSWORD_HASH || '').trim();
  if (/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(envHash)) {
    await setSetting(ADMIN_PASS_KEY, envHash);
    return envHash;
  }
  const plain = String(process.env.ADMIN_PASSWORD || '').trim();
  if (plain.length >= 8) {
    const h = await bcrypt.hash(plain, BCRYPT_ROUNDS);
    await setSetting(ADMIN_PASS_KEY, h);
    return h;
  }
  return '';
}

async function adminPassOk(pass) {
  const h = await adminHash();
  if (!h) return false;
  try { return await bcrypt.compare(String(pass || ''), h); }
  catch (e) { return false; }
}

app.post('/api/admin/login', authIpLimiter, authLimiter, async (req, res) => {
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  const pass = String((req.body || {}).pass || (req.body || {}).password || '');
  if (!ADMIN_EMAILS.includes(email)) return fail(res, 401, '\u0628\u064a\u0627\u0646\u0627\u062a \u0627\u0644\u0623\u062f\u0645\u0646 \u063a\u064a\u0631 \u0635\u062d\u064a\u062d\u0629');
  if (!(await adminPassOk(pass))) return fail(res, 401, '\u0643\u0644\u0645\u0629 \u0645\u0631\u0648\u0631 \u0627\u0644\u0623\u062f\u0645\u0646 \u063a\u0644\u0637');
  const token = jwt.sign({ sub: 'admin:' + email, email, role: 'admin', year: await CURRENT_YEAR() },
    JWT_SECRET, { expiresIn: '12h' });
  await audit('admin:' + email, 'admin_login', null, req.ip);
  res.json({ token, user: { email, role: 'admin', name: '\u0625\u062f\u0627\u0631\u0629 ARTNEST' } });
});

/* ------------------------------------------------------------------ */
/* Lecturer (mentor) accounts                                          */
/*                                                                     */
/* A lecturer is created by the admin dashboard and stored here with a */
/* bcrypt hash. This is what lets the same lecturer sign in from any   */
/* phone/laptop with the same e-mail and password.                     */
/* ------------------------------------------------------------------ */
app.post('/api/auth/lecturer-login', authIpLimiter, authLimiter, async (req, res) => {
  try {
    const email = String((req.body || {}).email || '').trim().toLowerCase();
    const pass = String((req.body || {}).pass || (req.body || {}).password || '');
    const row = await db.prepare('SELECT * FROM lecturers WHERE email = ?').get(email);
    if (!row || !(await bcrypt.compare(pass, row.pass_hash))) return fail(res, 401, 'البريد أو كلمة المرور غلط');
    if (row.status && row.status !== 'نشط') return fail(res, 403, 'حساب المحاضر موقوف — راجع الإدارة');
    const token = jwt.sign({
      sub: 'lec:' + row.id, id: row.id, email: row.email, role: 'lecturer', year: await CURRENT_YEAR()
    }, JWT_SECRET, { expiresIn: '12h' });
    await audit('lec:' + row.id, 'lecturer_login', null, req.ip);
    res.json({ token, user: publicLecturer(row) });
  } catch (e) {
    console.error('[lecturer-login]', e);
    fail(res, 500, 'تعذر تسجيل الدخول');
  }
});

async function lecturerAuth(req, res, next) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const payload = token ? verifyToken(token) : null;
  if (!payload || payload.role !== 'lecturer') return fail(res, 403, 'صلاحيات المحاضر مطلوبة');
  const row = await db.prepare('SELECT * FROM lecturers WHERE id = ?').get(payload.id || String(payload.sub || '').replace(/^lec:/, ''));
  if (!row) return fail(res, 401, 'حساب المحاضر غير موجود');
  req.lecturer = row;
  next();
}

app.get('/api/lecturer/me', lecturerAuth, (req, res) => res.json({ user: publicLecturer(req.lecturer) }));

/* Admin: list / create / update / delete lecturer accounts. The password
   is hashed here and never returned to the browser. */
app.get('/api/admin/lecturers', adminAuth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM lecturers ORDER BY created_at DESC').all();
  res.json({ lecturers: rows.map(publicLecturer) });
});

app.post('/api/admin/lecturers', adminAuth, writeLimiter, async (req, res) => {
  try {
    const b = req.body || {};
    const name = sanitizeText(b.name, 80);
    const title = sanitizeText(b.title, 120);
    const email = String(b.email || '').trim().toLowerCase();
    const pass = String(b.pass || b.password || '');
    const recovery = sanitizeText(b.recovery, 120);
    const rating = Number(b.rating);
    const sessions = Number(b.sessions);
    const photo = await storage.storeDataUrl(String(b.photo || ''), 'lecturers');
    if (name.length < 3) return fail(res, 400, 'اسم المحاضر قصير جدًا');
    if (!isEmail(email)) return fail(res, 400, 'بريد غير صحيح');
    if (pass.length < 4) return fail(res, 400, 'كلمة المرور 4 أحرف على الأقل');

    const existing = await db.prepare('SELECT * FROM lecturers WHERE email = ?').get(email);
    /* Updating the same lecturer is fine, but a student/admin email can never
       be turned into a lecturer account (and vice-versa). */
    if (!existing) {
      const owner = await emailOwner(email);
      if (owner) return fail(res, 409, emailTakenMessage(owner));
    }
    const id = sanitizeText(b.id, 64) || (existing && existing.id) || uid('lec');
    const hash = await bcrypt.hash(pass, BCRYPT_ROUNDS);
    if (existing) {
      await db.prepare(`UPDATE lecturers SET name=?, title=?, pass_hash=?, recovery=?, rating=?, sessions=?,
                  photo=?, status=?, year=?, updated_at=datetime('now') WHERE id=?`)
        .run(name, title, hash, recovery, Number.isFinite(rating) ? rating : existing.rating,
          Number.isFinite(sessions) ? sessions : existing.sessions, photo || existing.photo,
          sanitizeText(b.status, 20) || existing.status, await CURRENT_YEAR(), existing.id);
      const row = await db.prepare('SELECT * FROM lecturers WHERE id = ?').get(existing.id);
      await audit('admin:' + req.admin.email, 'lecturer_update', { email }, req.ip);
      return res.json({ ok: true, lecturer: publicLecturer(row) });
    }
    await db.prepare(`INSERT INTO lecturers (id,name,title,email,pass_hash,recovery,rating,sessions,photo,status,year)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, name, title, email, hash, recovery, Number.isFinite(rating) ? rating : 5,
        Number.isFinite(sessions) ? sessions : 0, photo, sanitizeText(b.status, 20) || 'نشط', await CURRENT_YEAR());
    const row = await db.prepare('SELECT * FROM lecturers WHERE id = ?').get(id);
    await audit('admin:' + req.admin.email, 'lecturer_create', { email }, req.ip);
    res.status(201).json({ ok: true, lecturer: publicLecturer(row) });
  } catch (e) {
    console.error('[admin/lecturers]', e);
    fail(res, 500, 'تعذر حفظ المحاضر');
  }
});

app.delete('/api/admin/lecturers/:id', adminAuth, writeLimiter, async (req, res) => {
  const row = await db.prepare('SELECT id FROM lecturers WHERE id = ?').get(String(req.params.id));
  if (!row) return fail(res, 404, 'المحاضر غير موجود');
  await db.prepare('DELETE FROM lecturers WHERE id = ?').run(row.id);
  await audit('admin:' + req.admin.email, 'lecturer_delete', { id: row.id }, req.ip);
  res.json({ ok: true });
});

function adminAuth(req, res, next) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const payload = token ? verifyToken(token) : null;
  if (!payload || payload.role !== 'admin') return fail(res, 403, 'صلاحيات الأدمن مطلوبة');
  req.admin = payload;
  next();
}

/* Verify the admin password without changing anything (used by the
   "kick device" confirmation so the plain password never sits in the browser). */
app.post('/api/admin/verify', adminAuth, async (req, res) => {
  const pass = String((req.body || {}).pass || (req.body || {}).password || '');
  if (!(await adminPassOk(pass))) return fail(res, 401, '\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u063a\u0644\u0637');
  res.json({ ok: true });
});

/* Change the admin password. The new bcrypt hash replaces the old one in the
   database, so the previous password stops working everywhere immediately. */
app.post('/api/admin/password', adminAuth, async (req, res) => {
  const cur = String((req.body || {}).current || (req.body || {}).cur || '');
  const next = String((req.body || {}).next || (req.body || {}).new || '');
  if (!(await adminPassOk(cur))) return fail(res, 401, '\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0627\u0644\u062d\u0627\u0644\u064a\u0629 \u063a\u0644\u0637');
  if (next.length < 6) return fail(res, 400, '\u0643\u0644\u0645\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0627\u0644\u062c\u062f\u064a\u062f\u0629 \u0644\u0627\u0632\u0645 6 \u0623\u062d\u0631\u0641 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644');
  await setSetting(ADMIN_PASS_KEY, await bcrypt.hash(next, 10));
  await audit('admin:' + req.admin.email, 'admin_password_change', null, req.ip);
  res.json({ ok: true });
});

app.get('/api/admin/stats', adminAuth, async (req, res) => {
  const year = await CURRENT_YEAR();
  const students = (await db.prepare('SELECT COUNT(*) c FROM students WHERE year = ?').get(year)).c;
  const reviews = (await db.prepare('SELECT COUNT(*) c FROM reviews WHERE year = ?').get(year)).c;
  const pending = (await db.prepare('SELECT COUNT(*) c FROM reviews WHERE year = ? AND approved = 0').get(year)).c;
  res.json({ year, students, reviews, pending, lastReset: await getSetting('last_reset_at', null) });
});

app.get('/api/admin/students', adminAuth, async (req, res) => {
  const q = '%' + sanitizeText(req.query.q || '', 60) + '%';
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const rows = await db.prepare(`SELECT s.id,s.name,s.email,s.phone,s.gov,s.sid,s.photo,s.status,s.role,s.year,s.created_at,
                             (SELECT artnest_balance(value) FROM student_state
                                WHERE student_id = s.id AND key = 'au_wallet') AS balance
                           FROM students s WHERE s.year = ? AND (s.name ILIKE ? OR s.email ILIKE ? OR s.sid ILIKE ?)
                           ORDER BY s.created_at DESC LIMIT ?`).all(await CURRENT_YEAR(), q, q, q, limit);
  res.json({ students: rows.map(function (r) { var u = publicUser(r); u.balance = Number(r.balance) || 0; return u; }) });
});

/* ------------------------------------------------------------------ */
/* Purchases — who bought which skills lecture / workshop / product.   */
/* Written by the student device at checkout, read by the admin        */
/* dashboard from any device. Idempotent per (student, kind, item).    */
/* ------------------------------------------------------------------ */
app.post('/api/purchases', auth, writeLimiter, async (req, res) => {
  try {
    const b = req.body || {};
    const kind = sanitizeText(b.kind || 'lecture', 20) || 'lecture';
    const itemKey = sanitizeText(b.item_key || b.key || '', 200);
    if (!itemKey) return fail(res, 400, 'مفتاح العنصر مطلوب');
    const id = uid('pur');
    const info = await db.prepare(`INSERT INTO purchases (id,student_id,email,name,sid,kind,item_key,item_title,subject,price)
                             VALUES (?,?,?,?,?,?,?,?,?,?)
                             ON CONFLICT(student_id,kind,item_key) DO NOTHING`)
      .run(id, req.user.id, req.user.email || '', req.user.name || '', req.user.sid || '',
        kind, itemKey, sanitizeText(b.item_title || b.title || '', 200), sanitizeText(b.subject || '', 120),
        Number(b.price) || 0);
    await audit('stu:' + req.user.email, 'purchase', { kind, itemKey }, req.ip);
    res.status(201).json({ ok: true, created: info.changes > 0 });
  } catch (e) {
    console.error('[purchases]', e);
    fail(res, 500, 'تعذّر تسجيل الشراء');
  }
});

app.get('/api/admin/purchases', adminAuth, async (req, res) => {
  const kind = sanitizeText(req.query.kind || '', 20);
  const rows = kind
    ? await db.prepare('SELECT * FROM purchases WHERE kind = ? ORDER BY created_at DESC LIMIT 2000').all(kind)
    : await db.prepare('SELECT * FROM purchases ORDER BY created_at DESC LIMIT 2000').all();
  res.json({ purchases: rows });
});

app.get('/api/my/purchases', auth, async (req, res) => {
  const rows = await db.prepare('SELECT kind,item_key,item_title,subject,price,created_at FROM purchases WHERE student_id = ? ORDER BY created_at DESC')
    .all(req.user.id);
  res.json({ purchases: rows });
});

app.post('/api/admin/reset-year', adminAuth, async (req, res) => {
  const { year, confirm } = req.body || {};
  if (confirm !== 'RESET') return fail(res, 400, 'أرسل confirm=RESET للتأكيد');
  try {
    const out = await resetAcademicYear(Number(year), req.admin.email);
    res.json({ ok: true, ...out });
  } catch (e) { fail(res, 400, e.message); }
});

app.get('/api/admin/audit', adminAuth, async (req, res) => {
  const rows = await db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 200').all();
  res.json({ audit: rows });
});

/* ------------------------------------------------------------------ */
/* Shared platform content                                             */
/*                                                                     */
/* The admin publishes ONE document. It is stored twice:                */
/*   admin_db_full   -> complete DB (students, wallet, activity)        */
/*                      served ONLY to a valid admin token.             */
/*   admin_db_public -> sanitized copy (subjects, schedule, lectures,   */
/*                      exams, workshops, products, notifications,      */
/*                      gallery, mentors, library, settings) served to  */
/*                      every student on every device.                  */
/* This is what makes admin-published content appear for 2,000 students */
/* on any device without a single byte of student private data leaking. */
/* ------------------------------------------------------------------ */
const CONTENT_KEY = 'admin_db_public';
const CONTENT_FULL_KEY = 'admin_db_full';
const CONTENT_REV_KEY = 'admin_db_rev';
const CONTENT_AT_KEY = 'admin_db_updated_at';
/* Vercel serverless requests are limited to roughly 4.5 MB. Leave headroom
   for JSON and HTTP overhead instead of advertising an 8 MB payload that can
   never arrive at this function in production. */
const MAX_CONTENT_BYTES = Number(process.env.MAX_CONTENT_BYTES || 4 * 1024 * 1024);

const PUBLIC_DB_KEYS = ['subjects', 'days', 'schedule', 'lectures', 'library', 'exams',
  'posts', 'mentors', 'workshops', 'products', 'notifications', 'settings',
  'skills', 'tutorials', 'msgcards', 'platform_settings'];
const SECRET_FIELDS = new Set(['password', 'pass', 'token', 'secret', 'jwt', 'apikey', 'api_key']);

/* Deep-copy while dropping anything that looks like a credential. */
function scrub(v, depth) {
  if (depth > 8 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(function (x) { return scrub(x, depth + 1); });
  const out = {};
  Object.keys(v).forEach(function (k) {
    if (SECRET_FIELDS.has(String(k).toLowerCase())) return;
    out[k] = scrub(v[k], depth + 1);
  });
  return out;
}
function sanitizeContent(db) {
  const out = {};
  PUBLIC_DB_KEYS.forEach(function (k) {
    if (db && db[k] !== undefined) out[k] = scrub(db[k], 0);
  });
  return out;
}

/* Lightweight token check used by the client at boot so a stale admin
   flag in localStorage can never open the dashboard. */
app.get('/api/admin/session', adminAuth, (req, res) => {
  res.json({ ok: true, email: req.admin.email, role: req.admin.role, year: req.admin.year });
});

/* Public content — read by every student, on every device. */
app.get('/api/content', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const raw = await getSetting(CONTENT_KEY, null);
  const rev = Number(await getSetting(CONTENT_REV_KEY, 0)) || 0;
  const updatedAt = await getSetting(CONTENT_AT_KEY, null);
  if (!raw) return res.json({ rev: 0, updatedAt: null, db: null });
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch (e) { return res.json({ rev: 0, updatedAt: null, db: null }); }
  res.json({ rev: rev, updatedAt: updatedAt, db: parsed });
});

/* Full DB — admin only (this is where student records live). */
app.get('/api/admin/content', adminAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const raw = await getSetting(CONTENT_FULL_KEY, null);
  const rev = Number(await getSetting(CONTENT_REV_KEY, 0)) || 0;
  const updatedAt = await getSetting(CONTENT_AT_KEY, null);
  if (!raw) return res.json({ rev: 0, updatedAt: null, db: null });
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch (e) { return res.json({ rev: 0, updatedAt: null, db: null }); }
  /* The dashboard reads student rows from this document. The `students`
     table is the authoritative source (accounts are created there on
     register), so rebuild the array from it and merge any extra display
     fields the document still carries. This removes stale/phantom rows
     left over from deleted accounts and always injects the live wallet
     balance — otherwise the dashboard shows 0 or ghosts on other devices. */
  try {
    if (parsed && typeof parsed === 'object') {
      const docRows = Array.isArray(parsed.students) ? parsed.students : [];
      const byEmail = {}, byId = {};
      docRows.forEach((s) => {
        if (!s) return;
        if (s.email) byEmail[String(s.email).toLowerCase()] = s;
        if (s.id) byId[s.id] = s;
      });
      const rows = await db.prepare(`SELECT s.id, s.email, s.name, s.phone, s.gov, s.sid,
          s.status, s.photo, s.level, s.created_at,
          (SELECT artnest_balance(value) FROM student_state
            WHERE student_id = s.id AND key = 'au_wallet') AS balance
        FROM students s ORDER BY s.created_at ASC`).all();
      parsed.students = rows.map((r) => {
        const extra = byId[r.id] || byEmail[String(r.email || '').toLowerCase()] || {};
        const out = Object.assign({}, extra, {
          id: r.id, email: r.email, name: r.name || extra.name || '',
          phone: r.phone || '', gov: r.gov || '', sid: r.sid || '',
          status: r.status || extra.status || 'نشط',
          photo: r.photo || '', level: r.level || extra.level || '',
          balance: Number(r.balance) || 0
        });
        return out;
      });
    }
  } catch (e) { /* never break the content response */ }
  res.json({ rev: rev, updatedAt: updatedAt, db: parsed });
});

/* Publishing is allowed for the owner admin AND for lecturers. A lecturer
   may only touch the teaching sections (lectures, exams, workshops,
   library) — everything else in the document is preserved from the
   current server copy, so a lecturer can never wipe students, wallet,
   subjects or settings. */
const LECTURER_CONTENT_KEYS = ['lectures', 'exams', 'workshops', 'library'];

function contentAuth(req, res, next) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const payload = token ? verifyToken(token) : null;
  if (payload && payload.role === 'admin') { req.admin = payload; return next(); }
  if (payload && payload.role === 'lecturer') { req.lecturer = payload; return next(); }
  return fail(res, 403, 'صلاحيات الأدمن مطلوبة');
}

app.put('/api/content', contentAuth, writeLimiter, async function (req, res) {
  const body = req.body || {};
  let dbObj = body.db;
  if (!dbObj || typeof dbObj !== 'object') return fail(res, 400, 'db \u0645\u0637\u0644\u0648\u0628');
  if (req.lecturer) {
    let base = null;
    try { base = JSON.parse(await getSetting(CONTENT_FULL_KEY, null) || 'null'); } catch (e) { base = null; }
    if (!base || typeof base !== 'object') base = {};
    LECTURER_CONTENT_KEYS.forEach(function (k) {
      if (Array.isArray(dbObj[k])) base[k] = dbObj[k];
    });
    dbObj = base;
  }
  let fullStr, pubStr;
  try {
    fullStr = JSON.stringify(dbObj);
    pubStr = JSON.stringify(sanitizeContent(dbObj));
  } catch (e) { return fail(res, 400, 'JSON \u063a\u064a\u0631 \u0635\u0627\u0644\u062d'); }
  if (Buffer.byteLength(fullStr, 'utf8') > MAX_CONTENT_BYTES) {
    return fail(res, 413, '\u062d\u062c\u0645 \u0627\u0644\u0645\u062d\u062a\u0648\u0649 \u0623\u0643\u0628\u0631 \u0645\u0646 \u0627\u0644\u062d\u062f \u0627\u0644\u0645\u0633\u0645\u0648\u062d');
  }
  const curRev = Number(await getSetting(CONTENT_REV_KEY, 0)) || 0;
  const clientRev = Number(body.rev);
  /* Optimistic concurrency: a device that was offline for a while cannot
     silently overwrite newer content published from another device. */
  if (Number.isFinite(clientRev) && clientRev < curRev) {
    return res.status(409).json({ error: '\u062a\u0645 \u062a\u062d\u062f\u064a\u062b \u0627\u0644\u0645\u062d\u062a\u0648\u0649 \u0645\u0646 \u062c\u0647\u0627\u0632 \u0622\u062e\u0631', rev: curRev });
  }
  const nextRev = curRev + 1;
  const now = new Date().toISOString();
  await setSetting(CONTENT_FULL_KEY, fullStr);
  await setSetting(CONTENT_KEY, pubStr);
  await setSetting(CONTENT_REV_KEY, String(nextRev));
  await setSetting(CONTENT_AT_KEY, now);
  const actor = req.admin ? ('admin:' + req.admin.email) : ('lec:' + (req.lecturer.email || req.lecturer.id));
  await audit(actor, 'content_publish', 'rev ' + nextRev, req.ip);
  /* المحاضرين اللي اتنشروا في المحتوى (بإيميل وكلمة سر) يتحولوا لحسابات حقيقية على السيرفر */
  try { await seedLecturersFromDoc(dbObj); } catch (e) { console.error('[seed-lecturers]', e.message); }
  res.json({ ok: true, rev: nextRev, updatedAt: now });
});

/* ------------------------------------------------------------------ */
/* Gallery posts + likes + comments (server-authoritative)             */
/*                                                                     */
/* Everything the gallery shows is stored here, not in localStorage.   */
/* A like or a comment made on a phone is therefore visible on the     */
/* laptop, for the student, the admin and the lecturer alike.          */
/* ------------------------------------------------------------------ */
async function anyAuth(req, res, next) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const payload = token ? verifyToken(token) : null;
  if (!payload) return res.status(401).json({ error: '\u0645\u0637\u0644\u0648\u0628 \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062f\u062e\u0648\u0644', code: 'NO_TOKEN' });
  if (payload.role === 'admin') {
    req.actor = { id: 'admin:' + payload.email, role: 'admin', name: '\u0625\u062f\u0627\u0631\u0629 ARTNEST', email: payload.email, photo: '' };
    req.admin = payload;
    return next();
  }
  if (payload.role === 'lecturer') {
    const row = await db.prepare('SELECT * FROM lecturers WHERE id = ?').get(payload.id || String(payload.sub || '').replace(/^lec:/, ''));
    if (!row) return res.status(401).json({ error: '\u062d\u0633\u0627\u0628 \u0627\u0644\u0645\u062d\u0627\u0636\u0631 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f' });
    req.actor = { id: 'lec:' + row.id, role: 'lecturer', name: row.name, email: row.email, photo: row.photo || '' };
    req.lecturer = row;
    return next();
  }
  const row = await db.prepare('SELECT * FROM students WHERE id = ?').get(payload.sub);
  if (!row) return res.status(401).json({ error: '\u0627\u0644\u062d\u0633\u0627\u0628 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f', code: 'NO_ACCOUNT' });
  if (payload.jti) {
    const sess = await db.prepare('SELECT sid, revoked FROM sessions WHERE sid = ?').get(payload.jti);
    if (sess && sess.revoked) return kicked(res);
    if (sess) { try { await db.prepare('UPDATE sessions SET last_seen = ? WHERE sid = ?').run(nowISO(), payload.jti); } catch (e) {} }
  }
  req.actor = { id: row.id, role: 'student', name: row.name, email: row.email, photo: row.photo || '', sid: row.sid };
  req.user = row;
  next();
}

function commentOut(c, actorId) {
  return {
    id: c.id, by: c.actor_name || '\u0637\u0627\u0644\u0628', av: String(c.actor_name || '\u0637').charAt(0),
    photo: c.actor_photo || '', role: c.actor_role === 'lecturer' ? 'mentor' : c.actor_role,
    txt: c.text, at: Date.parse(c.created_at) || 0, mine: c.actor_id === actorId
  };
}
async function postOut(row, actorId) {
  let liked = false;
  try { liked = !!(await db.prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND actor_id = ?').get(row.id, actorId)); } catch (e) {}
  let comments = [];
  try {
    comments = (await db.prepare('SELECT * FROM post_comments WHERE post_id = ? ORDER BY created_at ASC').all(row.id))
      .map(function (c) { return commentOut(c, actorId); });
  } catch (e) {}
  return {
    id: row.id, title: row.title, desc: row.desc || '', cat: row.subject || '\u0639\u0627\u0645',
    img: row.file || '', thumb: row.thumb || '', author: row.owner_name || '\u0637\u0627\u0644\u0628',
    photo: row.owner_photo || '', date: String(row.created_at || '').slice(0, 10),
    d: Date.parse(row.created_at) || 0, likes: Number(row.likes) || 0, liked: liked,
    comments: comments, status: row.status, pending: row.status === 'pending',
    mine: row.owner_id === actorId, ownerId: row.owner_id, ownerRole: row.owner_role,
    ownerEmail: row.owner_email, ownerSid: row.owner_sid,
    rejectReason: row.reject_reason || '', approvedAt: row.approved_at || null
  };
}

/* Create a notification for a recipient (never for yourself). */
async function notify(recipientKey, opts) {
  if (!recipientKey || !opts) return;
  try {
    await db.prepare(`INSERT INTO notifications (id, recipient_key, kind, title, body, link, actor_name, actor_photo, post_id)
                VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(uid('ntf'), recipientKey, opts.kind || 'system', sanitizeText(opts.title, 160),
        sanitizeText(opts.body, 400), opts.link || null, sanitizeText(opts.actorName, 80),
        String(opts.actorPhoto || ''), opts.postId || null);
  } catch (e) { /* notifications must never break a write */ }
}

/* ---- list posts ---- */
app.get('/api/posts', anyAuth, async function (req, res) {
  const year = await CURRENT_YEAR();
  const limit = Math.min(Number(req.query.limit) || 200, 500);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const scope = String(req.query.scope || '');
  const a = req.actor;
  let where = 'year = ?';
  const args = [year];
  if (a.role === 'student') {
    if (scope === 'mine') { where += ' AND owner_id = ?'; args.push(a.id); }
    else { where += " AND (status = 'published' OR owner_id = ?)"; args.push(a.id); }
  } else if (scope === 'pending') {
    where += " AND status = 'pending'";
  } else if (scope === 'mine') {
    where += ' AND owner_id = ?'; args.push(a.id);
  }
  const rows = await db.prepare(`SELECT * FROM posts WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset);
  res.json({ posts: await Promise.all(rows.map(function (r) { return postOut(r, a.id); })), year: year });
});

/* ---- create post ---- */
app.post('/api/posts', anyAuth, writeLimiter, async function (req, res) {
  try {
    const b = req.body || {};
    const a = req.actor;
    const title = sanitizeText(b.title, 120);
    const desc = sanitizeText(b.desc || b.description, 2000);
    const subject = sanitizeText(b.cat || b.subject, 80) || '\u0639\u0627\u0645';
    /* صورة العمل والمصغّرة بتتحول لروابط على Supabase Storage (لو مفعّل)، وإلا بتتخزن زي زمان */
    const rawFile = String(b.img || b.file || b.dataUrl || '');
    const rawThumb = String(b.thumb || '');
    const file = (rawFile.slice(0, 5) === 'data:' && storage.ENABLED)
      ? await storage.storeDataUrl(rawFile, 'posts') : rawFile.slice(0, 4 * 1024 * 1024);
    const thumb = (rawThumb.slice(0, 5) === 'data:' && storage.ENABLED)
      ? await storage.storeDataUrl(rawThumb, 'thumbs') : rawThumb.slice(0, 4 * 1024 * 1024);
    if (title.length < 2) return fail(res, 400, '\u0639\u0646\u0648\u0627\u0646 \u0627\u0644\u0639\u0645\u0644 \u0642\u0635\u064a\u0631 \u062c\u062f\u064b\u0627');
    if (!file) return fail(res, 400, '\u0635\u0648\u0631\u0629 \u0627\u0644\u0639\u0645\u0644 \u0645\u0637\u0644\u0648\u0628\u0629');
    /* students may publish at most 2 works per day */
    if (a.role === 'student') {
      const c = (await db.prepare("SELECT COUNT(*) c FROM posts WHERE owner_id = ? AND left(created_at, 10) = left(datetime('now'), 10)").get(a.id)).c;
      if (c >= 2) return fail(res, 429, '\u0627\u0644\u062d\u062f \u0627\u0644\u064a\u0648\u0645\u064a \u0639\u0645\u0644\u064a\u0646 \u0641\u0642\u0637 \u2014 \u062c\u0631\u0651\u0628 \u0628\u0643\u0631\u0629');
    }
    const status = a.role === 'student' ? 'pending' : 'published';
    const id = uid('post');
    await db.prepare(`INSERT INTO posts (id, owner_id, owner_role, owner_email, owner_name, owner_sid, owner_photo,
                title, "desc", subject, file, thumb, status, likes, year, approved_at, approved_by)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?)`)
      .run(id, a.id, a.role, a.email || '', a.name || '', a.sid || '', a.photo || '',
        title, desc, subject, file, thumb, status, await CURRENT_YEAR(),
        status === 'published' ? nowISO() : null, status === 'published' ? a.id : null);
    if (status === 'pending') {
      for (const em of ADMIN_EMAILS) {
        await notify('admin:' + em, { kind: 'post', title: '\u0639\u0645\u0644 \u062c\u062f\u064a\u062f \u0628\u0627\u0646\u062a\u0638\u0627\u0631 \u0627\u0644\u0645\u0631\u0627\u062c\u0639\u0629', body: title, actorName: a.name, actorPhoto: a.photo, postId: id, link: 'gallery' });
      }
    }
    const row = await db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
    await audit(a.id, 'post_create', { id: id, status: status }, req.ip);
    res.status(201).json({ ok: true, post: await postOut(row, a.id) });
  } catch (e) {
    console.error('[posts/create]', e);
    fail(res, 500, '\u062a\u0639\u0630\u0631 \u0631\u0641\u0639 \u0627\u0644\u0639\u0645\u0644');
  }
});

/* ---- delete own post (or admin) ---- */
app.delete('/api/posts/:id', anyAuth, writeLimiter, async function (req, res) {
  const row = await db.prepare('SELECT * FROM posts WHERE id = ?').get(String(req.params.id));
  if (!row) return fail(res, 404, '\u0627\u0644\u0645\u0646\u0634\u0648\u0631 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
  if (req.actor.role !== 'admin' && row.owner_id !== req.actor.id) return fail(res, 403, '\u0644\u0627 \u062a\u0645\u0644\u0643 \u0635\u0644\u0627\u062d\u064a\u0629 \u062d\u0630\u0641 \u0647\u0630\u0627 \u0627\u0644\u0645\u0646\u0634\u0648\u0631');
  await db.prepare('DELETE FROM posts WHERE id = ?').run(row.id);
  await audit(req.actor.id, 'post_delete', { id: row.id }, req.ip);
  res.json({ ok: true });
});

/* ---- toggle like ---- */
app.post('/api/posts/:id/like', anyAuth, writeLimiter, async function (req, res) {
  const row = await db.prepare('SELECT * FROM posts WHERE id = ?').get(String(req.params.id));
  if (!row) return fail(res, 404, '\u0627\u0644\u0645\u0646\u0634\u0648\u0631 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
  const a = req.actor;
  let liked;
  await db.tx(async function (t) {
    /* بنمسح الأول: لو اتمسح صف يبقى كان معمول لايك قبل كده */
    const del = await t.prepare('DELETE FROM post_likes WHERE post_id = ? AND actor_id = ?').run(row.id, a.id);
    if (del.changes > 0) {
      await t.prepare('UPDATE posts SET likes = GREATEST(0, likes - 1) WHERE id = ?').run(row.id);
      liked = false;
    } else {
      const ins = await t.prepare('INSERT INTO post_likes (post_id, actor_id, actor_role, actor_name) VALUES (?,?,?,?) ON CONFLICT DO NOTHING')
        .run(row.id, a.id, a.role, a.name || '');
      if (ins.changes > 0) await t.prepare('UPDATE posts SET likes = likes + 1 WHERE id = ?').run(row.id);
      liked = true;
    }
  });
  if (liked && row.owner_id !== a.id) {
    await notify(row.owner_id, { kind: 'like', title: '\u0623\u0639\u062c\u0628 \u0628\u0639\u0645\u0644\u0643', body: row.title, actorName: a.name, actorPhoto: a.photo, postId: row.id, link: 'gallery' });
  }
  const fresh = await db.prepare('SELECT likes FROM posts WHERE id = ?').get(row.id);
  res.json({ ok: true, liked: liked, likes: Number(fresh.likes) || 0 });
});

/* ---- comments ---- */
app.get('/api/posts/:id/comments', anyAuth, async function (req, res) {
  const row = await db.prepare('SELECT id FROM posts WHERE id = ?').get(String(req.params.id));
  if (!row) return fail(res, 404, '\u0627\u0644\u0645\u0646\u0634\u0648\u0631 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
  const rows = await db.prepare('SELECT * FROM post_comments WHERE post_id = ? ORDER BY created_at ASC').all(row.id);
  res.json({ comments: rows.map(function (c) { return commentOut(c, req.actor.id); }) });
});

app.post('/api/posts/:id/comments', anyAuth, writeLimiter, async function (req, res) {
  const row = await db.prepare('SELECT * FROM posts WHERE id = ?').get(String(req.params.id));
  if (!row) return fail(res, 404, '\u0627\u0644\u0645\u0646\u0634\u0648\u0631 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
  if (row.status !== 'published') return fail(res, 403, '\u0627\u0644\u0645\u0646\u0634\u0648\u0631 \u0644\u0633\u0647 \u0642\u064a\u062f \u0627\u0644\u0645\u0631\u0627\u062c\u0639\u0629');
  const text = sanitizeText((req.body || {}).text || (req.body || {}).txt, 1000);
  if (text.length < 1) return fail(res, 400, '\u0627\u0643\u062a\u0628 \u062a\u0639\u0644\u064a\u0642\u0643 \u0627\u0644\u0623\u0648\u0644');
  const a = req.actor;
  const id = uid('cmt');
  await db.prepare('INSERT INTO post_comments (id, post_id, actor_id, actor_role, actor_name, actor_photo, text) VALUES (?,?,?,?,?,?,?)')
    .run(id, row.id, a.id, a.role, a.name || '', a.photo || '', text);
  if (row.owner_id !== a.id) {
    await notify(row.owner_id, { kind: 'comment', title: '\u062a\u0639\u0644\u064a\u0642 \u062c\u062f\u064a\u062f \u0639\u0644\u0649 \u0639\u0645\u0644\u0643', body: text, actorName: a.name, actorPhoto: a.photo, postId: row.id, link: 'gallery' });
  }
  const c = await db.prepare('SELECT * FROM post_comments WHERE id = ?').get(id);
  res.status(201).json({ ok: true, comment: commentOut(c, a.id) });
});

app.delete('/api/posts/:id/comments/:cid', anyAuth, writeLimiter, async function (req, res) {
  const c = await db.prepare('SELECT * FROM post_comments WHERE id = ? AND post_id = ?').get(String(req.params.cid), String(req.params.id));
  if (!c) return fail(res, 404, '\u0627\u0644\u062a\u0639\u0644\u064a\u0642 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
  if (req.actor.role !== 'admin' && c.actor_id !== req.actor.id) return fail(res, 403, '\u0644\u0627 \u062a\u0645\u0644\u0643 \u0635\u0644\u0627\u062d\u064a\u0629 \u062d\u0630\u0641 \u0647\u0630\u0627 \u0627\u0644\u062a\u0639\u0644\u064a\u0642');
  await db.prepare('DELETE FROM post_comments WHERE id = ?').run(c.id);
  res.json({ ok: true });
});

/* ---- admin moderation ---- */
app.get('/api/admin/posts', adminAuth, async function (req, res) {
  const limit = Math.min(Number(req.query.limit) || 300, 500);
  const status = String(req.query.status || '');
  let rows;
  if (status) rows = await db.prepare('SELECT * FROM posts WHERE year = ? AND status = ? ORDER BY created_at DESC LIMIT ?').all(await CURRENT_YEAR(), status, limit);
  else rows = await db.prepare('SELECT * FROM posts WHERE year = ? ORDER BY created_at DESC LIMIT ?').all(await CURRENT_YEAR(), limit);
  res.json({ posts: await Promise.all(rows.map(function (r) { return postOut(r, 'admin:' + req.admin.email); })) });
});

app.post('/api/admin/posts/:id/approve', adminAuth, writeLimiter, async function (req, res) {
  const row = await db.prepare('SELECT * FROM posts WHERE id = ?').get(String(req.params.id));
  if (!row) return fail(res, 404, '\u0627\u0644\u0645\u0646\u0634\u0648\u0631 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
  await db.prepare("UPDATE posts SET status = 'published', reject_reason = NULL, approved_at = ?, approved_by = ? WHERE id = ?")
    .run(nowISO(), 'admin:' + req.admin.email, row.id);
  await notify(row.owner_id, { kind: 'approve', title: '\u062a\u0645\u062a \u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0639\u0644\u0649 \u0639\u0645\u0644\u0643', body: row.title, actorName: '\u0627\u0644\u0625\u062f\u0627\u0631\u0629', postId: row.id, link: 'gallery' });
  await audit('admin:' + req.admin.email, 'post_approve', { id: row.id }, req.ip);
  res.json({ ok: true, post: await postOut(await db.prepare('SELECT * FROM posts WHERE id = ?').get(row.id), 'admin:' + req.admin.email) });
});

app.post('/api/admin/posts/:id/reject', adminAuth, writeLimiter, async function (req, res) {
  const row = await db.prepare('SELECT * FROM posts WHERE id = ?').get(String(req.params.id));
  if (!row) return fail(res, 404, '\u0627\u0644\u0645\u0646\u0634\u0648\u0631 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
  const reason = sanitizeText((req.body || {}).reason, 300);
  await db.prepare("UPDATE posts SET status = 'rejected', reject_reason = ? WHERE id = ?").run(reason, row.id);
  await notify(row.owner_id, { kind: 'reject', title: '\u062a\u0645 \u0631\u0641\u0636 \u0639\u0645\u0644\u0643', body: reason || row.title, actorName: '\u0627\u0644\u0625\u062f\u0627\u0631\u0629', postId: row.id, link: 'gallery' });
  await audit('admin:' + req.admin.email, 'post_reject', { id: row.id }, req.ip);
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Notifications (per account, server-persisted)                       */
/* ------------------------------------------------------------------ */
app.get('/api/notifications', anyAuth, async function (req, res) {
  const rows = await db.prepare('SELECT * FROM notifications WHERE recipient_key = ? ORDER BY created_at DESC LIMIT 200').all(req.actor.id);
  const items = rows.map(function (r) {
    return {
      id: r.id, kind: r.kind, title: r.title, body: r.body || '', link: r.link || '',
      actorName: r.actor_name || '', actorPhoto: r.actor_photo || '', postId: r.post_id || '',
      at: Date.parse(r.created_at) || 0, read: !!r.read_at
    };
  });
  res.json({ notifications: items, unread: items.filter(function (x) { return !x.read; }).length });
});

app.post('/api/notifications/read', anyAuth, writeLimiter, async function (req, res) {
  const b = req.body || {};
  if (b.all) {
    await db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE recipient_key = ? AND read_at IS NULL").run(req.actor.id);
  } else if (Array.isArray(b.ids) && b.ids.length) {
    await db.tx(async function (t) {
      const stmt = t.prepare("UPDATE notifications SET read_at = datetime('now') WHERE recipient_key = ? AND id = ? AND read_at IS NULL");
      for (const id of b.ids) await stmt.run(req.actor.id, String(id));
    });
  }
  res.json({ ok: true });
});

app.delete('/api/notifications/:id', anyAuth, writeLimiter, async function (req, res) {
  await db.prepare('DELETE FROM notifications WHERE recipient_key = ? AND id = ?').run(req.actor.id, String(req.params.id));
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Admin: wallet credit + per-student state (cross-device)             */
/* ------------------------------------------------------------------ */
app.get('/api/admin/student/:id/state', adminAuth, async function (req, res) {
  const row = await db.prepare('SELECT id FROM students WHERE id = ?').get(String(req.params.id));
  if (!row) return fail(res, 404, '\u0627\u0644\u0637\u0627\u0644\u0628 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
  const rows = await db.prepare('SELECT key, value, updated_at FROM student_state WHERE student_id = ?').all(row.id);
  const items = {};
  rows.forEach(function (r) {
    var v;
    try { v = JSON.parse(r.value); } catch (e) { v = r.value; }
    items[r.key] = typeof v === 'string' ? v : JSON.stringify(v);
  });
  res.json({ items: items });
});

app.post('/api/admin/wallet/credit', adminAuth, writeLimiter, async function (req, res) {
  try {
    const b = req.body || {};
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount === 0) return fail(res, 400, '\u0642\u064a\u0645\u0629 \u063a\u064a\u0631 \u0635\u062d\u064a\u062d\u0629');
    let row = null;
    if (b.studentId) row = await db.prepare('SELECT * FROM students WHERE id = ?').get(String(b.studentId));
    if (!row && b.email) row = await db.prepare('SELECT * FROM students WHERE lower(email) = ?').get(String(b.email).trim().toLowerCase());
    if (!row && b.sid) row = await db.prepare('SELECT * FROM students WHERE sid = ?').get(String(b.sid));
    if (!row && b.phone) row = await db.prepare('SELECT * FROM students WHERE phone = ?').get(normPhone(b.phone));
    if (!row) return fail(res, 404, '\u0627\u0644\u0637\u0627\u0644\u0628 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
    const note = sanitizeText(b.note || b.label, 200) || '\u062a\u062d\u062f\u064a\u062b \u0645\u0646 \u0627\u0644\u0625\u062f\u0627\u0631\u0629';
    const type = b.type === 'out' ? 'out' : 'in';
    const delta = type === 'out' ? -Math.abs(amount) : Math.abs(amount);
    let wallet = { balance: 0, txs: [], used: [] };
    const cur = await db.prepare("SELECT value FROM student_state WHERE student_id = ? AND key = 'au_wallet'").get(row.id);
    if (cur) { try { const p = JSON.parse(cur.value); if (p && typeof p === 'object') wallet = p; } catch (e) {} }
    wallet.balance = Math.max(0, (Number(wallet.balance) || 0) + delta);
    if (!Array.isArray(wallet.txs)) wallet.txs = [];
    if (!Array.isArray(wallet.used)) wallet.used = [];
    wallet.txs.unshift({ t: type, amount: Math.abs(amount), label: note, date: nowISO() });
    wallet.txs = wallet.txs.slice(0, 200);
    await db.prepare(`INSERT INTO student_state (student_id, key, value, updated_at) VALUES (?, 'au_wallet', ?, datetime('now'))
                ON CONFLICT(student_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`)
      .run(row.id, JSON.stringify(wallet));
    await notify(row.id, { kind: 'wallet', title: type === 'out' ? '\u062e\u0635\u0645 \u0645\u0646 \u0645\u062d\u0641\u0638\u062a\u0643' : '\u062a\u0645 \u0634\u062d\u0646 \u0645\u062d\u0641\u0638\u062a\u0643', body: (type === 'out' ? '-' : '+') + Math.abs(amount) + ' \u00b7 ' + note, actorName: '\u0627\u0644\u0625\u062f\u0627\u0631\u0629' });
    await audit('admin:' + req.admin.email, 'wallet_credit', { student: row.id, amount: delta }, req.ip);
    res.json({ ok: true, studentId: row.id, balance: wallet.balance, wallet: wallet });
  } catch (e) {
    console.error('[wallet/credit]', e);
    fail(res, 500, '\u062a\u0639\u0630\u0631 \u0634\u062d\u0646 \u0627\u0644\u0645\u062d\u0641\u0638\u0629');
  }
});


/* ------------------------------------------------------------------ */
/* Wallet recharge requests (server-backed, cross-device)              */
/* ------------------------------------------------------------------ */
function wreqOut(r) {
  return {
    id: r.id, email: r.email || '', name: r.name || '', sid: r.sid || '',
    amount: Number(r.amount) || 0, when: r.when_text || '', last2: r.last2 || '',
    note: r.note || '', shot: r.shot || '', at: Date.parse(r.created_at) || 0,
    status: r.status || 'new', adminAmount: Number(r.admin_amount) || 0,
    adminNote: r.admin_note || '', repliedAt: Date.parse(r.replied_at) || 0,
    studentId: r.student_id
  };
}

app.get('/api/wallet/requests', anyAuth, async (req, res) => {
  let rows;
  if (req.actor.role === 'admin') {
    rows = await db.prepare('SELECT * FROM wallet_requests ORDER BY created_at DESC LIMIT 300').all();
  } else if (req.actor.role === 'student') {
    rows = await db.prepare('SELECT * FROM wallet_requests WHERE student_id = ? ORDER BY created_at DESC LIMIT 50').all(req.actor.id);
  } else {
    return res.json({ requests: [] });
  }
  res.json({ requests: rows.map(wreqOut) });
});

app.post('/api/wallet/requests', anyAuth, writeLimiter, async (req, res) => {
  if (req.actor.role !== 'student') return fail(res, 403, '\u0647\u0630\u0627 \u0627\u0644\u0637\u0644\u0628 \u0644\u0644\u0637\u0644\u0627\u0628 \u0641\u0642\u0637');
  const b = req.body || {};
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0) return fail(res, 400, '\u0642\u064a\u0645\u0629 \u063a\u064a\u0631 \u0635\u062d\u064a\u062d\u0629');
  const shotRaw = typeof b.shot === 'string' ? b.shot : '';
  if (shotRaw.length > 8 * 1024 * 1024) return fail(res, 413, '\u0627\u0644\u0635\u0648\u0631\u0629 \u0643\u0628\u064a\u0631\u0629 \u062c\u062f\u064b\u0627');
  const id = sanitizeText(b.id, 60) || ('wr' + Date.now());
  const exists = await db.prepare('SELECT id FROM wallet_requests WHERE id = ?').get(id);
  if (exists) return res.json({ ok: true, id, duplicate: true });
  /* صورة إيصال التحويل بتتخزن على Supabase Storage بمسار عشوائي طويل (مش بيتخمّن) */
  const shot = await storage.storeDataUrl(shotRaw, 'wallet');
  await db.prepare(`INSERT INTO wallet_requests (id, student_id, email, name, sid, amount, when_text, last2, note, shot, status, created_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,'new',datetime('now'))`)
    .run(id, req.actor.id, req.actor.email || '', req.actor.name || '', req.actor.sid || '',
      amount, sanitizeText(b.when, 80), sanitizeText(b.last2, 8), sanitizeText(b.note, 300), shot);
  for (const em of ADMIN_EMAILS) {
    await notify('admin:' + em, {
      kind: 'wallet_request', title: '\u0637\u0644\u0628 \u0634\u062d\u0646 \u062c\u062f\u064a\u062f',
      body: (req.actor.name || '\u0637\u0627\u0644\u0628') + ' \u0623\u0631\u0633\u0644 \u0637\u0644\u0628 \u0634\u062d\u0646 ' + amount + ' \u062c.\u0645',
      actorName: req.actor.name || '', actorPhoto: req.actor.photo || '', link: 'wallet'
    });
  }
  res.json({ ok: true, id });
});

app.post('/api/admin/wallet/requests/:id/seen', adminAuth, async (req, res) => {
  const row = await db.prepare('SELECT * FROM wallet_requests WHERE id = ?').get(String(req.params.id));
  if (!row) return fail(res, 404, '\u0627\u0644\u0637\u0644\u0628 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
  if (row.status === 'new') await db.prepare("UPDATE wallet_requests SET status='seen' WHERE id = ?").run(row.id);
  res.json({ ok: true, status: 'seen' });
});

app.post('/api/admin/wallet/requests/:id/reply', adminAuth, writeLimiter, async (req, res) => {
  try {
    const row = await db.prepare('SELECT * FROM wallet_requests WHERE id = ?').get(String(req.params.id));
    if (!row) return fail(res, 404, '\u0627\u0644\u0637\u0644\u0628 \u063a\u064a\u0631 \u0645\u0648\u062c\u0648\u062f');
    const b = req.body || {};
    const amount = Math.abs(Number(b.amount) || 0);
    const note = sanitizeText(b.note, 300) || '\u062a\u0645 \u0627\u0633\u062a\u0644\u0627\u0645 \u0627\u0644\u062a\u062d\u0648\u064a\u0644';
    let wallet = { balance: 0, txs: [], used: [] };
    const cur = await db.prepare("SELECT value FROM student_state WHERE student_id = ? AND key = 'au_wallet'").get(row.student_id);
    if (cur) { try { const p = JSON.parse(cur.value); if (p && typeof p === 'object') wallet = p; } catch (e) {} }
    if (amount > 0) {
      wallet.balance = Math.max(0, (Number(wallet.balance) || 0) + amount);
      if (!Array.isArray(wallet.txs)) wallet.txs = [];
      if (!Array.isArray(wallet.used)) wallet.used = [];
      wallet.txs.unshift({ t: 'in', amount, label: note, date: nowISO() });
      wallet.txs = wallet.txs.slice(0, 200);
      await db.prepare(`INSERT INTO student_state (student_id, key, value, updated_at) VALUES (?, 'au_wallet', ?, datetime('now'))
                  ON CONFLICT(student_id, key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`)
        .run(row.student_id, JSON.stringify(wallet));
    }
    await db.prepare(`UPDATE wallet_requests SET status='replied', admin_amount=?, admin_note=?, replied_at=datetime('now') WHERE id = ?`)
      .run(amount, note, row.id);
    await notify(row.student_id, {
      kind: 'wallet', title: '\u062a\u0645 \u0634\u062d\u0646 \u0645\u062d\u0641\u0638\u062a\u0643',
      body: '+' + amount + ' \u062c.\u0645 \u00b7 ' + note, actorName: '\u0627\u0644\u0625\u062f\u0627\u0631\u0629'
    });
    await audit('admin:' + req.admin.email, 'wallet_request_reply', { request: row.id, amount }, req.ip);
    res.json({ ok: true, balance: wallet.balance, wallet });
  } catch (e) {
    console.error('[wallet/request/reply]', e);
    fail(res, 500, '\u062a\u0639\u0630\u0631 \u0627\u0644\u0631\u062f \u0639\u0644\u0649 \u0627\u0644\u0637\u0644\u0628');
  }
});

/* ------------------------------------------------------------------ */
/* Static frontend (للتشغيل المحلي فقط — على Vercel الملفات بتتقدّم من مجلد public) */
/* ------------------------------------------------------------------ */
if (process.env.SERVE_STATIC === '1') {
  app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: 0 }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });
}

/* 404 + errors */
app.use((req, res) => res.status(404).json({ error: 'غير موجود' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error('[error]', err && err.message);
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'الطلب كبير جدًا' });
  res.status(500).json({ error: 'خطأ داخلي' });
});

/* المحاضرين اللي في وثيقة المحتوى المنشورة (mentors) بيتحولوا لحسابات في جدول
   lecturers (بكلمة سر مشفّرة) عشان يقدروا يسجلوا دخول من أي جهاز. بيشتغل مرة
   عند كل نشر للمحتوى، ولمحاضرين مش موجودين بس. */
async function seedLecturersFromDoc(doc) {
  const mentors = (doc && Array.isArray(doc.mentors)) ? doc.mentors : [];
  let added = 0;
  for (const m of mentors) {
    const email = String((m && m.email) || '').trim().toLowerCase();
    const pass = String((m && (m.password || m.pass)) || '');
    if (!email || !pass) continue;
    const exists = await db.prepare('SELECT id FROM lecturers WHERE email = ?').get(email);
    if (exists) continue;
    try {
      await db.prepare(`INSERT INTO lecturers (id,name,title,email,pass_hash,recovery,rating,sessions,photo,status,year)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
        .run(String(m.id || uid('lec')), sanitizeText(m.name, 80) || 'محاضر', sanitizeText(m.title, 120),
          email, await bcrypt.hash(pass, BCRYPT_ROUNDS), sanitizeText(m.recovery, 120),
          Number(m.rating) || 5, Number(m.sessions) || 0, String(m.photo || ''), 'نشط', await CURRENT_YEAR());
      added++;
    } catch (e) { /* duplicate or bad row — skip */ }
  }
  if (added) console.log(`[ARTNEST] imported ${added} lecturer account(s) from published content`);
}

/* ------------------------------------------------------------------ */
/* Boot — مرة واحدة لكل نسخة سيرفر (قبل أول طلب)                      */
/* ------------------------------------------------------------------ */
let bootPromise = null;
function boot() {
  if (!bootPromise) {
    bootPromise = (async () => {
      try {
        const r = await maybeAutoReset();
        if (r) console.log('[ARTNEST] auto yearly reset', r);
      } catch (e) { console.error('[auto-reset]', e.message); }
    })();
  }
  return bootPromise;
}
app.boot = boot;

module.exports = app;
