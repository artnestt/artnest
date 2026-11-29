'use strict';
const { db, getSetting, setSetting, currentYear, audit } = require('./db');

/**
 * Archive the current academic year and start a clean one.
 * - Copies students / student_state / reviews into archive_<table>_<year>.
 * - Deletes the live rows (صور Supabase Storage بتفضل موجودة — امسحها من لوحة Supabase لو عايز).
 * - Never touches settings or audit_log.
 * بتشتغل جوه transaction واحدة + قفل (advisory lock) عشان لو أكتر من نسخة سيرفر
 * حاولت تعمل reset في نفس اللحظة، واحدة بس تنفذ.
 */
async function resetAcademicYear(newYear, actorId) {
  const tables = ['students', 'student_state', 'reviews'];
  const out = await db.tx(async (t) => {
    await t.exec('SELECT pg_advisory_xact_lock(7771001)');
    const row = await t.prepare('SELECT value FROM settings WHERE key = ?').get('current_year');
    let current = new Date().getFullYear();
    if (row) { try { current = Number(JSON.parse(row.value)); } catch (e) { current = Number(row.value) || current; } }
    const target = Number(newYear) || (current + 1);
    if (target === current) throw new Error('السنة الجديدة مساوية للسنة الحالية');

    for (const tbl of tables) {
      const archive = `archive_${tbl}_${current}`;
      await t.exec(`CREATE TABLE IF NOT EXISTS ${archive} AS SELECT * FROM ${tbl} WHERE false`);
      await t.exec(`ALTER TABLE ${archive} ENABLE ROW LEVEL SECURITY`);
      await t.exec(`INSERT INTO ${archive} SELECT * FROM ${tbl}`);
    }
    await t.exec('DELETE FROM student_state');
    await t.exec('DELETE FROM reviews');
    await t.exec('DELETE FROM uploads');
    await t.exec('DELETE FROM students');
    const up = t.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    await up.run('current_year', JSON.stringify(target));
    await up.run('last_reset_at', JSON.stringify(new Date().toISOString()));
    await up.run('last_reset_from', JSON.stringify(current));
    return { from: current, to: target };
  });
  await setSetting('current_year', out.to); // يفضّي الكاش
  await audit(actorId || 'system', 'reset_year', { from: out.from, to: out.to });
  return out;
}

/** Auto-reset when the academic year rolls over (checked once per server instance). */
async function maybeAutoReset() {
  if (String(process.env.AUTO_YEARLY_RESET || 'true') !== 'true') return null;
  const current = await currentYear();
  const now = new Date();
  // Academic year rolls over on 1 September.
  const academic = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
  if (academic > current) {
    return resetAcademicYear(academic, 'auto');
  }
  return null;
}

module.exports = { resetAcademicYear, maybeAutoReset };
