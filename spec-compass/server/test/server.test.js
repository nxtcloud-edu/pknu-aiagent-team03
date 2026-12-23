// 서버와 DB를 이어서 본다. 비어 있어도 되는 시험용 DB가 있을 때만 돈다:
//   TEST_DB_NAME=compass_test DB_USER=... DB_PASSWORD=... npm test
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, test } from "node:test";

const name = process.env.TEST_DB_NAME || "", skip = !name ? "TEST_DB_NAME이 없습니다" : /test/i.test(name) ? false : "자료를 지우는 테스트라서 이름에 test가 든 DB에서만 돕니다";
let base, server, fake, db, campus, sent = [], reply = () => ({});

before(async () => {
  if (skip) return;
  // 가짜 Claude API
  fake = http.createServer((req, res) => { let raw = ""; req.on("data", (c) => (raw += c)); req.on("end", () => { sent.push({ headers: req.headers, body: JSON.parse(raw) }); const [status, body] = reply(sent.length); res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); }); });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { TZ: "Asia/Seoul", DB_NAME: process.env.TEST_DB_NAME, ANTHROPIC_API_KEY: "test", ANTHROPIC_BASE_URL: `http://127.0.0.1:${fake.address().port}`, AI_LIMIT: "6", REFRESH_HOURS: "0" });
  db = await import("../src/db.js");
  const { ITEMS } = await import("../data/postings.js"), { CAMPUS, CAMPUS_ITEMS } = await import("../data/campus.js"), { createApp } = await import("../src/app.js");
  campus = CAMPUS; await db.createTables(); await db.savePostings("", [...ITEMS, ...CAMPUS_ITEMS]);
  server = createApp().listen(0, "127.0.0.1"); await new Promise((r) => server.on("listening", r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { if (skip) return; server?.close(); fake?.close(); await db?.close(); });

function browser() {
  let cookie = "";
  const go = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: typeof body === "string" ? body : body && JSON.stringify(body) });
    const set = res.headers.get("set-cookie"); if (set) cookie = set.split(";")[0];
    return [res.status, await res.json(), set];
  };
  // 로그인한 것으로 만든다. 숫자를 메일로 받는 길은 account.test.js에서 본다
  go.signIn = async () => { const user = await db.userFor(`${crypto.randomUUID()}@example.com`, "", crypto.randomBytes(16).toString("hex"), { status: "대학생", years: "4" }), token = crypto.randomBytes(32).toString("hex"); await db.openSession(user, crypto.createHash("sha256").update(token).digest("hex"), 1); cookie = `login=${token}`; };
  return go;
}
const me = { status: "대학생", school: "부경대", region: "부산", field: "공학계열", major: "컴퓨터공학과", grade: "3", interests: "데이터" };

test("첫 방문: 쿠키, 선택지, 기본 정보", { skip }, async () => {
  const [status, data, set] = await browser()("GET", "/start");
  assert.equal(status, 200); assert.match(set, /^sid=[0-9a-f]{32}; .*HttpOnly.*SameSite=Lax/); assert.equal(data.me.status, "대학생"); assert.ok(data.options.schools.length > 150 && data.options.ready.includes("국립부경대학교") && data.ai);
  assert.equal((await browser()("GET", "/health"))[0], 200);
});

test("판별한 목록이 오고, 내 정보와 찜이 DB에 남는다", { skip }, async () => {
  const a = browser(), b = browser(); await a("GET", "/start"); await b("GET", "/start");
  assert.equal((await a("PUT", "/keeps/1"))[0], 401); assert.equal((await a("DELETE", "/keeps/1"))[0], 401); await a.signIn();
  const [, found] = await a("POST", "/match", { ...me, status: "대학생", hack: "<script>", age: { x: 1 } });
  assert.equal(found.campus.name, "국립부경대학교"); assert.equal(found.auto, false); assert.equal(found.items.filter((x) => x.item.school).length, campus["국립부경대학교"].list.length);
  for (const key of ["st", "m", "near", "k"]) assert.ok(found.items.some((x) => x.item[key]?.length), `화면에 ${key} 칸이 오지 않는다`);   // 포스터와 검색이 쓴다
  assert.ok(!("hack" in (await a("GET", "/start"))[1].me)); assert.equal((await a("GET", "/start"))[1].me.school, "국립부경대학교");
  const { id } = found.items[0].item;
  assert.equal((await a("PUT", `/keeps/${id}`))[0], 200); assert.equal((await a("PUT", `/keeps/${id}`))[0], 200); assert.equal((await a("PUT", "/keeps/99999999"))[0], 404); assert.equal((await a("PUT", "/keeps/1%20or%201=1"))[0], 404);
  assert.deepEqual((await a("POST", "/match", me))[1].items.filter((x) => x.kept).map((x) => x.item.id), [id]);
  assert.equal((await b("POST", "/match", me))[1].items.filter((x) => x.kept).length, 0);
  await a("DELETE", `/keeps/${id}`); assert.equal((await a("POST", "/match", me))[1].items.filter((x) => x.kept).length, 0);
  assert.equal((await a("DELETE", `/postings/${id}`))[0], 404);              // 모두가 보는 공고는 지울 수 없다
});

test("AI가 찾은 교내 장학금은 나만 보고, 나만 지운다", { skip }, async () => {
  const a = browser(), b = browser(), other = { ...me, school: "자료없는대학교" };
  await a("GET", "/start"); await b("GET", "/start"); await b("POST", "/match", other);
  assert.equal((await a("POST", "/match", other))[1].campus, null); assert.ok(!(await a("GET", "/start"))[1].options.ready.includes("자료없는대학교"));
  sent = [];
  reply = (n) => (n === 1 ? [200, { stop_reason: "pause_turn", content: [{ type: "server_tool_use", id: "s1", name: "web_search", input: {} }] }]
    : [200, { stop_reason: "end_turn", content: [{ type: "text", text: "찾았습니다.\n" }, { type: "text", text: '```json\n[{"cat":"장학금","t":"성적 장학금","url":"https://www.example.ac.kr/a","gpa":3.5},{"cat":"공모전","t":"교내 공모전","e":"2099-01-01"},{"cat":"장학금","t":"끝난 장학금","e":"2020-01-01"}]\n```' }] }]);
  assert.deepEqual(await a("POST", "/ask/school").then((r) => r.slice(0, 2)), [200, { added: ["성적 장학금", "교내 공모전"] }]);
  assert.equal(sent.length, 2); assert.equal(sent[0].headers["anthropic-version"], "2026-10-21"); assert.deepEqual(sent[0].body.tools.map((t) => t.type), ["web_search_20250305", "web_fetch_20250910"]);
  assert.deepEqual(sent[1].body.messages[1], { role: "assistant", content: [{ type: "server_tool_use", id: "s1", name: "web_search", input: {} }] });
  const own = (await a("POST", "/match", other))[1].items.find((x) => x.item.t === "성적 장학금");
  assert.equal(own.item.cat, "교내 장학금"); assert.ok(!(await b("POST", "/match", other))[1].items.some((x) => x.item.own));
  assert.equal((await b("DELETE", `/postings/${own.item.id}`))[0], 404); assert.equal((await a("DELETE", `/postings/${own.item.id}`))[0], 200);
  reply = () => [200, { stop_reason: "end_turn", content: [{ type: "text", text: '[{"cat":"공모전","t":"붙여 넣은 공모전","e":"2099-01-01"}]' }] }];
  assert.deepEqual((await a("POST", "/ask/read", { text: "공모전을 엽니다. 마감은 2099년 1월 1일입니다." }))[1], { added: ["붙여 넣은 공모전"] }); assert.ok(!sent.at(-1).body.tools);
});

test("오류: 안쪽 사정을 밖에 보이지 않고, AI 횟수를 막는다", { skip }, async () => {
  const a = browser(); await a("GET", "/start");
  assert.deepEqual((await a("POST", "/match", "{틀림")).slice(0, 2), [400, { error: "요청을 읽지 못했습니다." }]);
  assert.equal((await a("GET", "/nope"))[0], 404); assert.equal((await a("POST", "/ask/read", { text: "짧음" }))[0], 400);
  const log = console.error; console.error = () => {};
  reply = () => [500, { error: "비밀 정보" }];
  const [status, body] = await a("POST", "/ask/search"); console.error = log;
  assert.equal(status, 500); assert.ok(!JSON.stringify(body).includes("비밀"));
  let last; for (let i = 0; i < 7; i++) last = await a("POST", "/ask/read", { text: "짧음" });
  assert.equal(last[0], 429);
  // 같은 IP를 쓰는 다른 사람이 몫을 다 써도, 로그인하면 따로 센다
  const b = browser(); await b.signIn(); for (let i = 0; i < 6; i++) assert.equal((await b("POST", "/ask/read", { text: "짧음" }))[0], 400);
  assert.equal((await b("POST", "/ask/read", { text: "짧음" }))[0], 429); const c = browser(); await c.signIn(); assert.equal((await c("POST", "/ask/read", { text: "짧음" }))[0], 400);
});
