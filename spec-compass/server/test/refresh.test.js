// 스스로 다시 확인하기. 가짜 Claude API로 본다. 시험용 DB가 있을 때만 돈다(server.test.js 참고).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import mysql from "mysql2/promise";
import { CAMPUS } from "../data/campus.js";
import { after, before, test } from "node:test";

const name = process.env.TEST_DB_NAME || "", skip = !name ? "TEST_DB_NAME이 없습니다" : /test/i.test(name) ? false : "자료를 지우는 테스트라서 이름에 test가 든 DB에서만 돕니다";
let fake, db, refresh, server, base, calls = [], answer = () => "[]";
const PK = "국립부경대학교", PN = "부산대학교", PKN = CAMPUS[PK].list.length, PNN = CAMPUS[PN].list.length, PNU = "https://www.pusan.ac.kr/a";
const seed = () => execFileSync("node", ["src/seed.js"], { env: process.env, encoding: "utf8" });
const again = () => db.clearChecks();                        // 하루가 지난 것처럼 만든다
const sql = async (text, args = []) => { const e = process.env, link = await mysql.createConnection({ host: e.DB_HOST || "127.0.0.1", port: Number(e.DB_PORT || 3306), user: e.DB_USER, password: e.DB_PASSWORD, database: e.TEST_DB_NAME, dateStrings: true, allowPublicKeyRetrieval: true }); try { return (await link.query(text, args))[0]; } finally { await link.end(); } };
const names = async (school) => (await db.shared("school", school)).map((x) => x.t);
const quietly = async (work) => { const { log, error } = console, lines = []; console.log = console.error = (x) => lines.push(x); try { await work(); } finally { Object.assign(console, { log, error }); } return lines.join("\n"); };
const run = (topic) => quietly(async () => { await refresh.want(topic); while (await refresh.want(topic)) await new Promise((r) => setTimeout(r, 20)); });

before(async () => {
  if (skip) return;
  fake = http.createServer((req, res) => { let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => {
    const prompt = JSON.parse(raw).messages[0].content; calls.push(prompt);
    const text = answer(prompt), fail = text === 500;
    setTimeout(() => { res.writeHead(fail ? 500 : 200, { "content-type": "application/json" }); res.end(JSON.stringify(fail ? {} : { stop_reason: "end_turn", content: [{ type: "text", text: typeof text === "string" ? text : JSON.stringify(text) }] })); }, 60);
  }); });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { TZ: "Asia/Seoul", DB_NAME: process.env.TEST_DB_NAME, ANTHROPIC_API_KEY: "test", ANTHROPIC_BASE_URL: `http://127.0.0.1:${fake.address().port}`, REFRESH_HOURS: "24", REFRESH_LIMIT: "20" });
  db = await import("../src/db.js"); refresh = await import("../src/refresh.js");
  await db.createTables(); await sql("DELETE FROM opportunities WHERE owner_id = ''"); await sql("DELETE FROM ai_days"); await db.saveSetting("seed", {}); seed(); await signIn();
  server = (await import("../src/app.js")).createApp().listen(0, "127.0.0.1"); await new Promise((r) => server.on("listening", r));
  base = `http://127.0.0.1:${server.address().port}/api/match`;
});
after(async () => { if (skip) return; await db?.saveSetting("seed", {}); server?.close(); fake?.close(); await db?.close(); });

let user, cookie;
async function signIn() { const token = crypto.randomBytes(32).toString("hex"); user = await db.userFor(`${crypto.randomUUID()}@example.com`, "", crypto.randomBytes(16).toString("hex"), { status: "대학생" }); await db.openSession(user, crypto.createHash("sha256").update(token).digest("hex"), 1); cookie = `login=${token}`; }
const match = async (school, headers = { cookie }) => (await fetch(base, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ status: "대학생", school }) })).json();
const find = async (school, t) => (await db.shared("school", school)).find((x) => x.t === t);
const plain = (list) => list.map(({ id, own, ai, missed, school, org, pay, ...x }) => ({ ...x, cat: x.cat === "교내 장학금" ? "장학금" : x.cat }));   // AI가 있던 것을 그대로 답한 꼴

test("로그인하지 않은 사람이 학교를 바꿔 골라도 확인을 시작하지 않는다", { skip }, async () => {
  for (const school of ["부경대", "부산대", "동아대"]) assert.equal((await match(school, {})).campus.checking, false);
  assert.equal(calls.length, 0); assert.equal((await sql("SELECT * FROM ai_days")).length, 0);
});

test("학교를 고르면 있던 자료를 먼저 보여 주고, 뒤에서 확인한 내용으로 바꾼다", { skip }, async () => {
  const have = await db.shared("school", PK), list = have.map((x) => ({ cat: "장학금", t: x.t, url: x.url, d: x.d, m: x.m, gpa: x.gpa, k: x.k, ask: x.ask }));
  const drop = list.pop(), edit = list.find((x) => x.t === "가족 장학금"); Object.assign(edit, { s: "2099-06-01", e: "2099-06-20", gpa: 3 });
  answer = () => [...list, { t: "새 장학금", url: "https://www.pknu.ac.kr/x", ask: ["새 조건"] }, { t: "다른 누리집", url: "https://blog.example.com/x" }];
  await quietly(async () => {
    const first = await match("부경대"); assert.equal(first.campus.checking, true); assert.equal(first.auto, true); assert.equal(first.items.filter((x) => x.item.school).length, PKN);
    await match("부경대"); let now; do { await new Promise((r) => setTimeout(r, 30)); now = await match("부경대"); } while (now.campus.checking);
    const at = now.items.filter((x) => x.item.school), got = (t) => at.find((x) => x.item.t === t);
    assert.equal(at.length, PKN + 1); assert.equal(got("가족 장학금").item.e, "2099-06-20"); assert.ok(got("새 장학금")); assert.ok(got(drop.t) && !got("다른 누리집"));   // 한 번 빠졌다고 지우지 않는다
    assert.deepEqual([got("새 장학금").item.ai, got("가족 장학금").item.ai, got(drop.t).item.ai], [now.today, now.today, undefined]);                        // AI가 넣거나 고친 것만 표시한다
    assert.equal(now.campus.updated, now.today); assert.ok(at.every((x) => !x.item.own));
    assert.equal(new Set(at.map((x) => x.item.t)).size, at.length);   // 종류를 다르게 답해도 같은 이름이 둘이 되지 않는다
  });
  assert.equal(calls.length, 1);                             // 여러 번 물어도 하루에 한 번만 부른다
  assert.ok(have.find((x) => x.pay)); assert.ok((await db.shared("school", PK)).find((x) => x.pay));   // 계열별 금액은 남는다
});

test("잘못 읽은 듯한 답은 있던 자료를 지우지 않는다", { skip }, async () => {
  const have = await names(PN); assert.equal(have.length, PNN);
  answer = () => [{ t: have[0], url: PNU }]; await run(`school:${PN}`); assert.deepEqual((await names(PN)).sort(), [...have].sort());
  await again(); answer = () => "학교 누리집을 열지 못했습니다. []"; const n = calls.length;
  assert.match(await run(`school:${PN}`), /확인하지 못함/); assert.equal((await names(PN)).length, PNN); assert.equal(calls.length, n + 1); assert.ok(!(await db.checkTimes()).has(`school:${PN}`));
});

test("답에 거듭 빠져도 자료 파일의 공고와 즐겨찾기한 공고는 지우지 않는다", { skip }, async () => {
  const marked = (await db.shared("school", PN)).filter((x) => x.ai).map((x) => x.t), list = plain(await db.shared("school", PN)), out = list.pop().t, more = { t: "AI 장학금", url: PNU }, kept = { t: "찜한 AI 장학금", url: PNU }, topic = `school:${PN}`;
  const last = plain([await find(PN, out)])[0]; answer = () => [...list, last, more, kept];
  await again(); await run(topic); assert.ok(await find(PN, "AI 장학금")); assert.deepEqual((await db.shared("school", PN)).filter((x) => x.ai).map((x) => x.t).sort(), [...marked, "AI 장학금", "찜한 AI 장학금"].sort());   // 그대로 답한 것에는 표시하지 않는다
  await db.keep(user.visitor, (await find(PN, "찜한 AI 장학금")).id, true); answer = () => list;
  await again(); await run(topic); assert.equal((await names(PN)).length, PNN + 2); assert.equal((await find(PN, out)).missed, undefined);
  await again(); await run(topic); const left = await names(PN);
  assert.ok(!left.includes("AI 장학금")); assert.ok(left.includes("찜한 AI 장학금") && left.includes(out)); assert.equal(left.length, PNN + 1); assert.equal((await db.keeps(user.visitor)).size, 1);
  const seen = (await match("부산대")).items.find((x) => x.item.t === out); assert.ok(seen.checks.some((c) => /찾지 못했습니다/.test(c.why)));
  answer = () => [...list, last]; await again(); await run(topic); assert.equal((await find(PN, out)).missed, undefined);                 // 다시 보이면 표시를 푼다
});

test("AI가 비워 둔 조건과 아직 지나지 않은 마감일은 남긴다", { skip }, async () => {
  await db.savePostings("", [{ cat: "교내 장학금", school: PN, org: PN, t: "조건 많은 장학금", url: PNU, d: "앞 설명", e: "2099-05-01", grade: [3, 4], gpa: 3.25, ask: ["앞 조건"] }]);
  answer = () => [{ t: "조건 많은 장학금", url: PNU, d: "새 설명" }]; await again(); await run(`school:${PN}`);
  const x = await find(PN, "조건 많은 장학금"); assert.deepEqual([x.d, x.e, x.grade, x.gpa, x.ask], ["새 설명", "2099-05-01", [3, 4], 3.25, ["앞 조건"]]); assert.ok(x.ai);
  await sql("DELETE FROM opportunities WHERE title = '조건 많은 장학금'");
});

test("부르지 못했으면 한 시간 뒤에 다시 한다", { skip }, async () => {
  await again(); answer = () => 500; await run("certs");
  assert.equal(await db.claim("certs", 24), false); assert.equal(await db.claim("certs", 23), false); assert.equal(await db.claim("certs", 22), true);
});

test("시험 일정, 응시 자격, 새 공고를 고친다", { skip }, async () => {
  await again();
  answer = (prompt) => (prompt.includes("응시 자격이 지금도") ? { certs: [{ t: "정보처리기사", s: "2099-04-01", e: "2099-04-05", d: "새 회차입니다." }], cert: { 기사: { year: "half", career: 1 }, 산업기사: { year: "half", career: 1 } } }
    : [{ cat: "공모전", t: "새 공모전", org: "기관", url: "https://example.org/a", e: "2099-01-01" }, { cat: "공모전", t: "마감 없는 공모전", org: "기관", url: "https://example.org/b" }, { cat: "자격증", t: "가짜 시험", org: "기관", url: "https://example.org/c", e: "2099-01-01" }]);
  answer = ((inner) => (p) => { const x = inner(p); if (x.certs) x.certs[0].e = x.certs[0].s = `${new Date().getFullYear() + 1}-11-01`; return x; })(answer);
  await run("certs"); await run("postings");
  const all = await db.postings("", "2000-01-01"), test = all.find((x) => x.t === "정보처리기사");
  assert.match(test.s, /-11-01$/); assert.equal(test.level, "기사"); assert.equal(test.d, "새 회차입니다."); assert.equal((await db.setting("cert")).기사.career, 1);
  assert.ok(all.some((x) => x.t === "새 공모전")); assert.ok(!all.some((x) => ["마감 없는 공모전", "가짜 시험"].includes(x.t)));
});

test("다시 켜도 고친 내용이 남고, 자료 파일이 바뀌면 새로 넣는다", { skip }, async () => {
  assert.match(seed(), /그대로/); assert.equal((await db.setting("cert")).기사.career, 1);
  await db.saveSetting("seed", { hash: "앞 자료" }); assert.match(seed(), /넣었습니다/); assert.equal((await db.setting("cert")).기사.career, 4);
  const now = await db.shared("school", PK); assert.equal(now.filter((x) => !x.ai).length, PKN); assert.equal(now.length, PKN + 1);   // 파일의 내용으로 돌아가고, AI가 찾은 것은 남는다
});

test("하루에 부르는 횟수를 넘지 않고, 목록에 없는 학교는 부르지 않는다", { skip }, async () => {
  assert.equal(refresh.schoolTopic("없는대학교"), ""); assert.equal(await refresh.want(""), false);
  await sql("DELETE FROM ai_days"); const n = calls.length;
  answer = () => []; for (let i = 0; i < 22; i++) { await again(); await run(`school:${PN}`); }
  assert.equal(calls.length - n, 18);                        // 2번은 시험 일정과 새 공고 몫으로 남긴다
  for (let i = 0; i < 4; i++) { await again(); await run("certs"); } assert.equal(calls.length - n, 20); assert.equal((await sql("SELECT used FROM ai_days"))[0].used, 20);
  const day = "2001-01-01", got = await Promise.all(Array.from({ length: 9 }, () => db.spend(day, 5))); assert.equal(got.filter(Boolean).length, 5);   // 한꺼번에 와도 넘지 않는다
});

test("오래전에 확인한 학교부터, 로그인한 사람의 학교를 먼저 확인한다", { skip }, async () => {
  await sql("DELETE FROM visitors WHERE id <> ?", [user.visitor]); await again(); const visit = (n, school) => db.saveProfile(String(n).padStart(32, "0"), { status: "대학생", school });
  await visit(1, PK); await visit(2, "동아대학교"); await db.saveProfile(user.visitor, { status: "대학생", school: PN }); await db.claim(`school:${PN}`, 24); await db.claim(`school:${PK}`, 24);
  assert.deepEqual(await db.schoolsInUse(), [PN, "동아대학교", PK]);
});

test("앞 판에서 만든 표에도 새 칸을 더한다", { skip }, async () => {
  await sql("ALTER TABLE opportunities DROP COLUMN origin, DROP COLUMN ai_on, DROP COLUMN misses"); await db.createTables(); await db.createTables();
  assert.equal((await names(PN)).length >= PNN, true); await db.saveSetting("seed", {}); assert.match(seed(), /넣었습니다/);
});
