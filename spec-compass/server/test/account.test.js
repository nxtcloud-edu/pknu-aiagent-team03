// 로그인, 즐겨찾기, 마감 하루 전 알림. 가짜 메일 서버로 본다. 시험용 DB가 있을 때만 돈다(server.test.js 참고).
import assert from "node:assert/strict";
import net from "node:net";
import mysql from "mysql2/promise";
import { after, before, test } from "node:test";

const name = process.env.TEST_DB_NAME || "", skip = !name ? "TEST_DB_NAME이 없습니다" : /test/i.test(name) ? false : "자료를 지우는 테스트라서 이름에 test가 든 DB에서만 돕니다";
let smtp, server, base, db, alerts, mails = [], refuse = false;
const sql = async (text, args = []) => { const e = process.env, link = await mysql.createConnection({ host: e.DB_HOST || "127.0.0.1", port: Number(e.DB_PORT || 3306), user: e.DB_USER, password: e.DB_PASSWORD, database: e.TEST_DB_NAME, dateStrings: true, allowPublicKeyRetrieval: true }); try { return (await link.query(text, args))[0]; } finally { await link.end(); } };
const text = (raw) => { const [head, ...body] = raw.split("\r\n\r\n"), b = body.join("\r\n\r\n"); return /base64/i.test(head) ? Buffer.from(b, "base64").toString("utf8") : Buffer.from(b.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8"); };

before(async () => {
  if (skip) return;
  smtp = net.createServer((s) => { let data = false, raw = "", to = ""; s.on("error", () => {}); s.write("220 test\r\n"); s.on("data", (chunk) => {
    if (data) { raw += chunk; if (raw.endsWith("\r\n.\r\n")) { mails.push({ to, raw, text: text(raw.slice(0, -5)) }); data = false; raw = ""; s.write("250 ok\r\n"); } return; }
    for (const line of String(chunk).split("\r\n").filter(Boolean)) { if (/^RCPT/i.test(line)) to = /<(.+?)>/.exec(line)[1]; if (/^DATA/i.test(line)) { data = true; s.write("354 go\r\n"); } else if (/^RCPT/i.test(line) && refuse) s.write("550 no\r\n"); else if (/^QUIT/i.test(line)) { s.write("221 bye\r\n"); s.end(); } else s.write("250 ok\r\n"); }
  }); });
  await new Promise((r) => smtp.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { TZ: "Asia/Seoul", DB_NAME: process.env.TEST_DB_NAME, MAIL_HOST: "127.0.0.1", MAIL_PORT: String(smtp.address().port), MAIL_FROM: "compass@example.com", SITE_URL: "https://compass.example.com/", REFRESH_HOURS: "0", LOGIN_LIMIT: "3", LOGIN_IP_LIMIT: "40" });
  db = await import("../src/db.js"); alerts = await import("../src/alerts.js"); await db.createTables();
  await db.savePostings("", [["가 장학금", "2099-03-01"], ["나 공모전", "2099-03-01"], ["다 시험", "2099-03-02"], ["라 상시", undefined]].map(([t, e]) => ({ cat: "장학금", t, org: "알림시험", url: "https://example.org/a", e, d: "설명입니다." })));
  server = (await import("../src/app.js")).createApp().listen(0, "127.0.0.1"); await new Promise((r) => server.on("listening", r)); base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { if (skip) return; await sql("DELETE FROM opportunities WHERE org = '알림시험'"); server?.close(); smtp?.close(); await db?.close(); });

function browser() {
  const jar = {};
  const go = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "), ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); if (v) jar[k] = v; else delete jar[k]; go.cookie = c; }
    return [res.status, await res.json()];
  };
  return Object.assign(go, { jar });
}
const quietly = async (work) => { const { error } = console; console.error = () => {}; try { return await work(); } finally { console.error = error; } };
const code = () => /숫자는 (\d{6})/.exec(mails.at(-1).text)[1];
const enter = async (b, email) => { await b("POST", "/login", { email }); return b("POST", "/login/check", { email, code: code() }); };
const mail = (name) => `${name}-${process.pid}-${Date.now()}@example.com`;
const id = async (b, t) => (await b("POST", "/match", { status: "대학생" }))[1].items.find((x) => x.item.t === t).item.id;

test("로그인해야 즐겨찾기하고, 로그인 전에 넣은 내 정보가 이어진다", { skip }, async () => {
  const a = browser(), email = mail("a"); const [, start] = await a("GET", "/start"); assert.equal(start.user, null); assert.equal(start.login, true);
  await a("POST", "/match", { status: "직장인", region: "부산" }); const sid = a.jar.sid;
  const one = await id(a, "가 장학금"); await a("POST", "/match", { status: "직장인", region: "부산" });
  assert.equal((await a("PUT", `/keeps/${one}`))[0], 401);
  assert.equal((await a("POST", "/login", { email: "틀린 주소" }))[0], 400); assert.equal((await a("POST", "/login", { email: `x@y.com\r\nBcc: z@z.com` }))[0], 400);
  const [ok, data] = await enter(a, `  ${email.toUpperCase()} `); assert.equal(ok, 200); assert.deepEqual(data.user, { email, alert: true });
  assert.match(a.cookie, /HttpOnly/); assert.notEqual(a.jar.sid, sid); assert.equal(a.jar.login.length, 64);
  const [, again] = await a("GET", "/start"); assert.deepEqual([again.me.status, again.me.region, again.user.email], ["직장인", "부산", email]);
  assert.equal((await a("PUT", `/keeps/${one}`))[0], 200);
  // 예전 방문자 번호로는 계정의 것을 볼 수 없다
  const old = browser(); old.jar.sid = sid; assert.equal((await old("GET", "/start"))[1].me.status, "대학생");
  // 다른 브라우저에서 로그인해도 그대로 보인다
  const b = browser(); await new Promise((r) => setTimeout(r, 0)); await db.dropCode(email); await b("POST", "/match", { status: "휴학생" });
  assert.equal((await b("POST", "/login", { email }))[0], 200); await b("POST", "/login/check", { email, code: code() });
  assert.equal((await b("GET", "/start"))[1].me.status, "직장인"); assert.ok((await b("POST", "/match", { status: "직장인" }))[1].items.find((x) => x.item.id === one).kept);
  await b("POST", "/logout"); assert.equal((await b("GET", "/start"))[1].user, null); assert.equal((await a("GET", "/start"))[1].user.email, email);
});

test("로그인한 채로 다른 이메일로 들어가도 모두가 보는 공고와 앞 계정은 그대로다", { skip }, async () => {
  const a = browser(), first = mail("g"), second = mail("h"), all = async () => (await db.shared("category", "장학금")).length, n = await all(); assert.ok(n >= 4);
  await enter(a, first); await a("POST", "/match", { status: "직장인" }); const [, two] = await enter(a, second);
  assert.equal(two.user.email, second); assert.equal((await a("GET", "/start"))[1].me.status, "대학생"); assert.equal(await all(), n);
  await db.dropCode(first); await enter(a, first); assert.equal((await a("GET", "/start"))[1].me.status, "직장인");
  await a("DELETE", "/account"); assert.equal(await all(), n);
});

test("숫자는 한 번만 쓰고, 5번 틀리면 못 쓰고, 1분 안에 다시 받지 못한다", { skip }, async () => {
  const a = browser(), email = mail("b"); await a("POST", "/login", { email }); const right = code(), wrong = right === "000000" ? "111111" : "000000";
  assert.equal((await a("POST", "/login", { email }))[0], 429);
  for (let i = 0; i < 5; i++) assert.equal((await a("POST", "/login/check", { email, code: wrong }))[0], 400);
  assert.equal((await a("POST", "/login/check", { email, code: right }))[0], 400); assert.equal((await a("GET", "/start"))[1].user, null);
  const c = browser(), other = mail("c"); await enter(c, other); assert.equal((await browser()("POST", "/login/check", { email: other, code: code() }))[0], 400);
  refuse = true; assert.equal((await quietly(() => c("POST", "/login", { email: mail("d") })))[0], 502); refuse = false;
});

test("마감 하루 전에 한 번만 알리고, 끄면 보내지 않고, 실패하면 다시 보낸다", { skip }, async () => {
  const a = browser(), b = browser(), ea = mail("e"), eb = mail("f"); await enter(a, ea); await enter(b, eb);
  for (const t of ["가 장학금", "나 공모전", "다 시험", "라 상시"]) assert.equal((await a("PUT", `/keeps/${await id(a, t)}`))[0], 200);
  await b("PUT", `/keeps/${await id(b, "가 장학금")}`); assert.equal((await b("PUT", "/alert", { on: false }))[1].user.alert, false);
  const to = (email) => mails.filter((m) => m.to === email && m.text.includes("마감")), day = (d, h = 9) => new Date(2099, 1, d, h);
  await alerts.sendAlerts(day(26)); assert.equal(to(ea).length, 0);                       // 이틀 전
  refuse = true; await quietly(() => alerts.sendAlerts(day(28))); refuse = false; assert.equal(to(ea).length, 0);
  await Promise.all([alerts.sendAlerts(day(28)), alerts.sendAlerts(day(28))]); await alerts.sendAlerts(day(28, 15));
  assert.equal(to(ea).reduce((n, m) => n + (m.text.match(/■/g) || []).length, 0), 2); assert.ok(!to(ea).some((m) => m.text.includes("다 시험") || m.text.includes("라 상시")));
  assert.match(to(ea)[0].text, /내일\(3월 1일\) 마감/); assert.match(to(ea)[0].text, /https:\/\/compass\.example\.com\n/); assert.equal(to(eb).length, 0);
  await alerts.sendAlerts(new Date(2099, 2, 1, 9)); assert.equal(to(ea).filter((m) => m.text.includes("다 시험")).length, 1);
  // 마감이 늦춰지면 새 날짜로 다시 알린다
  await db.savePostings("", [{ cat: "장학금", t: "가 장학금", org: "알림시험", url: "https://example.org/a", e: "2099-03-10", d: "" }]);
  await alerts.sendAlerts(new Date(2099, 2, 9, 9)); assert.match(to(ea).at(-1).text, /3월 10일/);
  // 계정을 지우면 모두 사라진다
  assert.equal((await a("DELETE", "/account"))[0], 200); assert.equal((await a("GET", "/start"))[1].user, null); assert.equal((await browser()("DELETE", "/account"))[0], 401);
  await db.savePostings("", [{ cat: "장학금", t: "가 장학금", org: "알림시험", url: "https://example.org/a", e: "2099-03-20", d: "" }]); const n = to(ea).length; await alerts.sendAlerts(new Date(2099, 2, 19, 9)); assert.equal(to(ea).length, n);
});

test("로그인 숫자는 이메일마다 세고, 같은 IP의 다른 사람은 막지 않는다", { skip }, async () => {
  const email = mail("i"), ask = (to) => browser()("POST", "/login", { email: to });
  for (let i = 0; i < 3; i++) { assert.equal((await ask(email))[0], 200); await db.dropCode(email); }
  assert.equal((await ask(` ${email.toUpperCase()}`))[0], 429); assert.equal((await ask(mail("j")))[0], 200);
  let last = 200; for (let i = 0; i < 45 && last !== 429; i++) [last] = await ask("틀린 주소"); assert.equal(last, 429);   // 한 곳에서 끝없이 부탁하지는 못한다
});

test("다녀간 때를 새로 적고, 로그인하지 않은 오래된 정보만 지운다", { skip }, async () => {
  const a = browser(), b = browser(), me = { status: "취업준비생" }, old = "UPDATE visitors SET seen_at = NOW() - INTERVAL 200 DAY WHERE id = ?", there = async (id) => (await sql("SELECT id FROM visitors WHERE id = ?", [id])).length;
  await a("POST", "/match", me); await sql(old, [a.jar.sid]); await a("POST", "/match", me); await db.sweep(); assert.equal(await there(a.jar.sid), 1);   // 정보가 그대로여도 다시 들어오면 남는다
  await db.savePostings(a.jar.sid, [{ cat: "공모전", t: "내가 더한 것", org: "알림시험", url: "https://example.org/a", d: "" }]);
  const user = await db.userFor(mail("k"), "", "f".repeat(20) + String(Date.now()).slice(-12), me); await sql(old, [a.jar.sid]); await sql(old, [user.visitor]);
  await db.sweep(); assert.equal(await there(a.jar.sid), 0); assert.equal(await there(user.visitor), 1); assert.equal((await sql("SELECT id FROM opportunities WHERE owner_id = ?", [a.jar.sid])).length, 0);
  assert.ok((await db.shared("category", "장학금")).length); await db.removeUser(user);
});

test("알림 글: 제목은 한 줄이고 여러 개면 묶는다", () => import("../src/alerts.js").then(({ alertMail }) => {
  const one = { t: "이름\n두 줄", org: "기관", cat: "공모전", d: "설명", url: "https://a.kr", e: "2027-01-04" };
  assert.equal(alertMail([one]).subject, "내일 마감: 이름 두 줄"); assert.equal(alertMail([one, one, one]).subject, "내일 마감: 이름 두 줄 외 2개"); assert.match(alertMail([one]).text, /내일\(1월 4일\)/);
}));
