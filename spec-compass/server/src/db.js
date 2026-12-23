// DB(MySQL, AWS에서는 RDS)를 읽고 쓴다. SQL은 이 파일과 sql/schema.sql에만 있다.
import fs from "node:fs";
import mysql from "mysql2/promise";

const env = process.env;
const pool = mysql.createPool({
  host: env.DB_HOST || "127.0.0.1", port: Number(env.DB_PORT || 3306), user: env.DB_USER || "compass", password: env.DB_PASSWORD || "",
  database: env.DB_NAME || "compass", charset: "utf8mb4", dateStrings: true, connectionLimit: 10,
  // RDS: 인증서 묶음의 경로를 DB_SSL_CA에 넣어 암호화해 연결한다. MySQL 8은 암호화하지 않은 연결의 로그인을 막는다.
  // 같은 컴퓨터의 도커 DB에만 DB_LOCAL=1을 쓴다. 네트워크 너머의 DB에 쓰면 비밀번호를 빼앗길 수 있다.
  ...(env.DB_SSL_CA ? { ssl: { ca: fs.readFileSync(env.DB_SSL_CA) } } : env.DB_LOCAL === "1" ? { allowPublicKeyRetrieval: true } : {}),
});

const MISSES = 2;                                            // 이만큼 잇달아 찾지 못하면 '다시 찾지 못했다'고 본다
const parsed = (value) => (typeof value === "string" ? JSON.parse(value) : value);   // JSON 칸을 글로 주는 DB도 있다
const itemFrom = (r) => ({ ...parsed(r.rules), id: r.id, own: r.owner_id !== "", cat: r.category, school: r.school || undefined, t: r.title, org: r.org, url: r.url,
  s: r.starts_on || undefined, e: r.ends_on || undefined, d: r.summary, ai: r.ai_on || undefined, missed: r.misses >= MISSES || undefined });

export function rowFrom(owner, item) {
  const { cat, school, t, org, url, s, e, d, id, own, ai, missed, ...rules } = item;
  return [owner, cat, school || null, t, org || "", url || "", s || null, e || null, d || "", JSON.stringify(rules)];
}

export const ping = () => pool.query("SELECT 1");
export const close = () => pool.end();

export async function createTables() {
  const sql = fs.readFileSync(new URL("../sql/schema.sql", import.meta.url), "utf8").replace(/^--.*$/gm, "");
  for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) await pool.query(statement);
  // 앞 판에서 만든 표에는 없는 칸을 더한다
  const [have] = await pool.query("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'opportunities'");
  for (const [name, type] of [["origin", "VARCHAR(4) NOT NULL DEFAULT 'seed'"], ["ai_on", "DATE NULL"], ["misses", "TINYINT NOT NULL DEFAULT 0"]])
    if (!have.some((c) => c.name === name)) await pool.query(`ALTER TABLE opportunities ADD COLUMN ${name} ${type}`);
}

// 모두가 보는 공고와 이 방문자가 더한 공고. 마감이 지난 것은 뺀다. 교내 장학금은 다음 신청 달을 보여 줘야 해서 남긴다.
export async function postings(visitor, today) {
  const [rows] = await pool.execute("SELECT * FROM opportunities WHERE owner_id IN ('', ?) AND (ends_on IS NULL OR ends_on >= ? OR school IS NOT NULL)", [visitor, today]);
  return rows.map(itemFrom);
}

// 넣거나 고친다. day를 주면 그날 AI가 저절로 넣거나 고친 것으로 적는다.
export async function savePostings(owner, items, day = null) {
  if (!items.length) return;
  await pool.query(`INSERT INTO opportunities (owner_id, category, school, title, org, url, starts_on, ends_on, summary, rules, origin, ai_on) VALUES ?
    ON DUPLICATE KEY UPDATE school = VALUES(school), url = VALUES(url), starts_on = VALUES(starts_on), ends_on = VALUES(ends_on), summary = VALUES(summary), rules = VALUES(rules),
      origin = IF(VALUES(origin) = 'seed', 'seed', origin), ai_on = VALUES(ai_on), misses = 0`,
  [items.map((item) => [...rowFrom(owner, item), owner || day ? "ai" : "seed", day])]);
}

// 자료 파일에서 빠진 것을 지운다. AI가 찾은 것과 방문자가 더한 것은 건드리지 않는다. 누가 즐겨찾기한 것은 지우지 않고 다시 찾지 못했다고만 적는다.
export async function dropMissing(items) {
  const [rows] = await pool.query("SELECT id, category, org, title FROM opportunities WHERE owner_id = '' AND origin = 'seed'");
  const keep = new Set(items.map((i) => [i.cat, i.org, i.t].join("\n")));
  const gone = rows.filter((r) => !keep.has([r.category, r.org, r.title].join("\n"))).map((r) => r.id);
  if (!gone.length) return 0;
  await pool.query("UPDATE opportunities SET misses = ? WHERE id IN (?)", [MISSES, gone]);
  const [r] = await pool.query("DELETE FROM opportunities WHERE id IN (?) AND id NOT IN (SELECT opportunity_id FROM keeps)", [gone]);
  return r.affectedRows;
}

// ---- 스스로 다시 확인하기 ----
export async function shared(where, value) {
  const column = { school: "school", category: "category" }[where];
  const [rows] = await pool.execute(`SELECT * FROM opportunities WHERE owner_id = '' AND ${column} = ?`, [value]);
  return rows.map(itemFrom);
}

// 자료가 있는 학교. 대학교 목록의 맨 위에 묶는다.
export async function schoolsReady() {
  const [rows] = await pool.query("SELECT DISTINCT school FROM opportunities WHERE owner_id = '' AND school IS NOT NULL");
  return rows.map((r) => r.school);
}

// 다시 확인한 답에 빠진 것(gone)과 있는 것(here)을 적는다. 자료 파일에서 온 공고와 누가 즐겨찾기한 공고는 지우지 않는다.
// 즐겨찾기를 지우면 마감 알림까지 말없이 사라지기 때문이다. AI가 찾은 공고만, 잇달아 빠졌을 때 지운다.
export async function markSeen(here, gone) {
  if (here.length) await pool.query("UPDATE opportunities SET misses = 0 WHERE owner_id = '' AND id IN (?)", [here]);
  if (!gone.length) return;
  await pool.query("UPDATE opportunities SET misses = LEAST(misses + 1, 100) WHERE owner_id = '' AND id IN (?)", [gone]);
  await pool.query("DELETE FROM opportunities WHERE owner_id = '' AND origin = 'ai' AND misses >= ? AND id IN (?) AND id NOT IN (SELECT opportunity_id FROM keeps)", [MISSES, gone]);
}

// 하루 상한 안이면 한 번 쓴 것으로 세고 true. 여러 서버가 함께 세어도 넘지 않는다.
export async function spend(day, limit) {
  await pool.execute("INSERT IGNORE INTO ai_days (day) VALUES (?)", [day]);
  const [r] = await pool.query("UPDATE ai_days SET used = used + 1 WHERE day = ? AND used < ?", [day, limit]);
  return r.affectedRows === 1;
}

// 확인할 차례이면 표시하고 true. 여러 요청이 함께 와도 하나만 true를 받는다.
export async function claim(topic, hours) {
  await pool.execute("INSERT IGNORE INTO checks (topic) VALUES (?)", [topic]);
  const [r] = await pool.query("UPDATE checks SET tried_at = NOW() WHERE topic = ? AND (tried_at IS NULL OR tried_at < NOW() - INTERVAL ? HOUR)", [topic, hours]);
  return r.affectedRows === 1;
}
export const checked = (topic) => pool.execute("UPDATE checks SET checked_at = NOW() WHERE topic = ?", [topic]);
export const retryLater = (topic, hours) => pool.query("UPDATE checks SET tried_at = NOW() - INTERVAL ? HOUR WHERE topic = ?", [Math.max(0, hours - 1), topic]);
export async function checkTimes() {
  const [rows] = await pool.query("SELECT topic, UNIX_TIMESTAMP(checked_at) AS at FROM checks WHERE checked_at IS NOT NULL");
  return new Map(rows.map((r) => [r.topic, new Date(Number(r.at) * 1000)]));
}
export const clearChecks = () => pool.query("DELETE FROM checks");
// 한 달 안에 쓰인 학교. 로그인한 사람의 학교를 먼저, 그 가운데 오래전에 확인한 학교를 먼저 준다.
export async function schoolsInUse() {
  const [rows] = await pool.query(`SELECT seen.school, MAX(checks.tried_at) AS tried FROM
    (SELECT JSON_UNQUOTE(JSON_EXTRACT(profile, '$.school')) AS school, users.id AS member FROM visitors LEFT JOIN users ON users.visitor_id = visitors.id WHERE seen_at > NOW() - INTERVAL 30 DAY) seen
    LEFT JOIN checks ON checks.topic = CONCAT('school:', seen.school) GROUP BY seen.school ORDER BY COUNT(seen.member) > 0 DESC, tried`);
  return rows.map((r) => r.school).filter(Boolean);
}
export async function setting(name) {
  const [rows] = await pool.execute("SELECT value FROM settings WHERE name = ?", [name]);
  return rows.length ? parsed(rows[0].value) : null;
}
export const saveSetting = (name, value) => pool.execute("INSERT INTO settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [name, JSON.stringify(value)]);

export async function removePosting(visitor, id) {
  const [result] = await pool.execute("DELETE FROM opportunities WHERE id = ? AND owner_id = ?", [id, visitor]);
  return result.affectedRows > 0;
}

export async function profile(visitor) {
  const [rows] = await pool.execute("SELECT profile FROM visitors WHERE id = ?", [visitor]);
  return rows.length ? parsed(rows[0].profile) : null;
}

// 내 정보가 그대로여도 다녀간 때를 새로 적는다
export const saveProfile = (visitor, me) =>
  pool.execute("INSERT INTO visitors (id, profile) VALUES (?, ?) ON DUPLICATE KEY UPDATE profile = VALUES(profile), seen_at = CURRENT_TIMESTAMP", [visitor, JSON.stringify(me)]);

// 로그인하지 않은 사람의 정보는 쿠키가 끝나는 180일 동안 쓰이지 않으면 지운다. 시간이 지난 로그인 기록도 지운다.
export async function sweep(days = 180) {
  const [r] = await pool.query("DELETE visitors FROM visitors LEFT JOIN users ON users.visitor_id = visitors.id WHERE users.id IS NULL AND seen_at < NOW() - INTERVAL ? DAY", [days]);
  await pool.query("DELETE opportunities FROM opportunities LEFT JOIN visitors ON visitors.id = owner_id WHERE owner_id <> '' AND visitors.id IS NULL");
  await pool.query("DELETE FROM login_codes WHERE sent_at < NOW() - INTERVAL 1 DAY");
  await pool.query("DELETE FROM sessions WHERE expires_at < NOW()");
  return r.affectedRows;
}

export async function keeps(visitor) {
  const [rows] = await pool.execute("SELECT opportunity_id FROM keeps WHERE visitor_id = ?", [visitor]);
  return new Set(rows.map((r) => r.opportunity_id));
}

// 볼 수 있는 공고만 즐겨찾기한다. 없는 공고면 false.
export async function keep(visitor, id, on) {
  if (!on) { await pool.execute("DELETE FROM keeps WHERE visitor_id = ? AND opportunity_id = ?", [visitor, id]); return true; }
  const [found] = await pool.execute("SELECT id FROM opportunities WHERE id = ? AND owner_id IN ('', ?)", [id, visitor]);
  if (!found.length) return false;
  await pool.execute("INSERT IGNORE INTO keeps (visitor_id, opportunity_id) VALUES (?, ?)", [visitor, id]);
  return true;
}

// ---- 계정 ----
const userFrom = (r) => (r ? { id: r.id, email: r.email, visitor: r.visitor_id, alert: Boolean(r.alert) } : null);

// 숫자를 새로 정한다. 1분 안에 다시 부탁하면 false.
export async function saveCode(email, hash) {
  const [r] = await pool.execute("INSERT IGNORE INTO login_codes (email, code_hash, tries, sent_at) VALUES (?, ?, 0, NOW())", [email, hash]);
  if (r.affectedRows) return true;
  const [again] = await pool.execute("UPDATE login_codes SET code_hash = ?, tries = 0, sent_at = NOW() WHERE email = ? AND sent_at < NOW() - INTERVAL 1 MINUTE", [hash, email]);
  return again.affectedRows === 1;
}
export const dropCode = (email) => pool.execute("DELETE FROM login_codes WHERE email = ?", [email]);

// 맞으면 그 숫자를 지우고 true. 먼저 횟수를 세서, 여러 요청이 함께 와도 5번을 넘기지 못한다.
export async function useCode(email, hash) {
  const [r] = await pool.execute("UPDATE login_codes SET tries = tries + 1 WHERE email = ? AND tries < 5 AND sent_at > NOW() - INTERVAL 10 MINUTE", [email]);
  if (!r.affectedRows) return false;
  const [used] = await pool.execute("DELETE FROM login_codes WHERE email = ? AND code_hash = ?", [email, hash]);
  return used.affectedRows === 1;
}

// 계정을 찾거나 만든다. 처음이면 로그인 전에 넣은 내 정보와 더한 공고를 새 번호로 옮긴다.
export async function userFor(email, visitor, fresh, fallback) {
  const find = async () => userFrom((await pool.execute("SELECT * FROM users WHERE email = ?", [email]))[0][0]);
  const found = await find();
  if (found) return found;
  const link = await pool.getConnection();
  try {
    await link.beginTransaction();
    const move = /^[0-9a-f]{32}$/.test(visitor);             // 빈 번호는 모두가 보는 공고를 뜻하므로 절대 옮기지 않는다
    const [old] = move ? await link.execute("SELECT profile FROM visitors WHERE id = ?", [visitor]) : [[]];
    await link.execute("INSERT INTO visitors (id, profile) VALUES (?, ?)", [fresh, JSON.stringify(old.length ? parsed(old[0].profile) : fallback)]);
    await link.execute("INSERT INTO users (email, visitor_id) VALUES (?, ?)", [email, fresh]);
    if (move) {
      await link.execute("UPDATE opportunities SET owner_id = ? WHERE owner_id = ?", [fresh, visitor]);
      await link.execute("DELETE FROM visitors WHERE id = ?", [visitor]);
    }
    await link.commit();
  } catch (error) {
    await link.rollback();
    if (error.code !== "ER_DUP_ENTRY") throw error;          // 같은 이메일로 두 번 함께 들어왔다. 먼저 만든 계정을 쓴다
  } finally { link.release(); }
  return find();
}

export async function openSession(user, hash, days) {
  await pool.query("DELETE FROM sessions WHERE expires_at < NOW()");
  await pool.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL ? DAY)", [hash, user.id, days]);
}
export const closeSession = (hash) => pool.execute("DELETE FROM sessions WHERE token_hash = ?", [hash]);
export async function sessionUser(hash) {
  const [rows] = await pool.execute("SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires_at > NOW()", [hash]);
  return userFrom(rows[0]);
}
export const setAlert = (user, on) => pool.execute("UPDATE users SET alert = ? WHERE id = ?", [on ? 1 : 0, user.id]);
// 계정과 내 정보, 즐겨찾기, 내가 더한 공고를 모두 지운다.
export async function removeUser(user) {
  await pool.execute("DELETE FROM login_codes WHERE email = ?", [user.email]);
  await pool.execute("DELETE FROM opportunities WHERE owner_id = ?", [user.visitor]);
  await pool.execute("DELETE FROM visitors WHERE id = ?", [user.visitor]);
}

// ---- 마감 알림 ----
// 그날 마감하는 즐겨찾기 가운데 아직 알리지 않은 것
export async function dueAlerts(day) {
  const [rows] = await pool.execute(`SELECT users.id AS user_id, users.email, o.* FROM users JOIN keeps ON keeps.visitor_id = users.visitor_id JOIN opportunities o ON o.id = keeps.opportunity_id
    LEFT JOIN alerts ON alerts.user_id = users.id AND alerts.opportunity_id = o.id AND alerts.ends_on = o.ends_on
    WHERE users.alert = 1 AND o.ends_on = ? AND alerts.user_id IS NULL ORDER BY users.id, o.id`, [day]);
  return rows.map((r) => ({ user: r.user_id, email: r.email, item: itemFrom(r) }));
}
// 알렸다고 표시한다. 다른 서버가 먼저 표시했으면 false.
export async function markAlert(user, item) {
  const [r] = await pool.execute("INSERT IGNORE INTO alerts (user_id, opportunity_id, ends_on) VALUES (?, ?, ?)", [user, item.id, item.e]);
  return r.affectedRows === 1;
}
export const unmarkAlert = (user, item) => pool.execute("DELETE FROM alerts WHERE user_id = ? AND opportunity_id = ? AND ends_on = ?", [user, item.id, item.e]);
