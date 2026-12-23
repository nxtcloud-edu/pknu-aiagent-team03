// 애플리케이션 계층. 화면의 요청을 받아 DB에서 공고를 읽고, 조건을 판별해 돌려준다.
import express from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { CAMPUS } from "../data/campus.js";
import { CERT, CHECKED } from "../data/status.js";
import { emailFrom, login, logout, mustLogin, sendCode, shown, visitor } from "./account.js";
import { aiReady, askClaude } from "./ai.js";
import { clean, dateKey, jsonFrom, readPrompt, schoolPrompt, searchPrompt } from "./ask.js";
import * as db from "./db.js";
import { period, rank, usable } from "./judge.js";
import { mailReady } from "./mail.js";
import { COMPANIES, EDUS, FIELDS, JOBS, OPTIONS, REGIONS, SCHOOLS, WHO, checkedOn, schoolKey, schoolName } from "./options.js";
import { isWorking, refreshOn, schoolTopic, want } from "./refresh.js";

const ready = (names) => SCHOOLS.filter((s) => names.includes(s));
const DEFAULT = { status: "대학생", years: "4" };
const bad = (status, message) => Object.assign(new Error(message), { status });

// 화면에서 받은 내 정보를 정해진 칸과 값만 남긴다.
export function cleanProfile(body) {
  const x = body && typeof body === "object" ? body : {};
  const text = (v, n) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, n) : "");
  const pick = (v, list, or = "") => (list.includes(v) ? v : or);
  return { status: pick(x.status, WHO, "대학생"), age: text(x.age, 3), region: pick(x.region, REGIONS), school: schoolName(text(x.school, 40)), years: pick(text(x.years, 1), ["2", "3", "4"], "4"),
    major: text(x.major, 40), field: pick(x.field, FIELDS), grade: text(x.grade, 1), gpa: text(x.gpa, 4), company: pick(x.company, COMPANIES),
    career: text(x.career, 2), edu: pick(x.edu, EDUS), job: pick(x.job, Object.keys(JOBS)), interests: text(x.interests, 120) };
}

async function match(id, me, user) {
  const today = new Date();
  const { school } = usable(me), topic = schoolTopic(school);
  // 확인할 때가 된 학교면 뒤에서 확인을 시작한다. 로그인하지 않은 사람이 학교를 바꿔 고르는 것만으로 하루 몫을 다 쓰지 못하게, 바로 시작하는 것은 로그인한 사람만 한다
  const checking = user ? await want(topic) : isWorking(topic);
  const [items, kept, cert, times] = await Promise.all([db.postings(id, dateKey(today)), db.keeps(id), db.setting("cert"), db.checkTimes()]);
  const list = rank(me, items, today, cert || CERT).map(({ item, ...x }) => ({ ...x, item: { id: item.id, own: item.own, cat: item.cat, school: item.school, t: item.t, org: item.org, url: item.url, s: item.s, e: item.e, d: item.d, m: item.m, st: item.st, near: item.near, img: item.img, k: item.k, ai: item.ai }, kept: kept.has(item.id) }));
  const here = schoolKey(school), known = Object.entries(CAMPUS).find(([name]) => here && schoolKey(name) === here), ours = items.find((x) => x.school && !x.own && schoolKey(x.school) === here);
  const latest = Math.max(...["certs", "postings"].map((t) => +(times.get(t) || 0)));
  return { today: dateKey(today), items: list, auto: refreshOn(), updated: latest ? dateKey(new Date(latest)) : CHECKED,
    campus: here && (ours || checking) ? { name: ours?.school || school, url: known?.[1].url || ours?.url || "", base: known && !times.has(topic) ? known[1].base : "", updated: times.has(topic) ? dateKey(times.get(topic)) : ours ? checkedOn(known?.[1]) : "", checking } : null };
}

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", Number(process.env.PROXY_HOPS || 1));   // 앞에 있는 것의 수. Nginx 하나면 1, 그 앞에 ALB까지 두면 2. 틀리면 모두가 같은 IP로 보인다
  // 학교 와이파이처럼 여럿이 IP 하나를 함께 쓸 수 있어서, IP마다 세는 것은 넉넉하게 둔다
  app.use("/api", rateLimit({ windowMs: 60_000, limit: 600, message: { error: "요청이 너무 많습니다. 잠시 뒤에 다시 해 주세요." } }));
  app.get("/api/health", async (req, res) => { await db.ping(); res.json({ ok: true }); });
  app.use(express.json({ limit: "60kb" }), visitor);

  app.get("/api/start", async (req, res) => res.json({ options: { ...OPTIONS, ready: ready(await db.schoolsReady()) }, me: (await db.profile(req.visitor)) || DEFAULT, ai: aiReady(), user: shown(req.user), login: mailReady() }));

  // 로그인. 숫자는 이메일마다 세고, IP로는 한 곳에서 여러 주소로 메일을 뿌리는 것만 막는다. 맞춰 보는 횟수는 DB가 숫자마다 5번으로 막는다
  const few = (limit, keyGenerator = (req) => ipKeyGenerator(req.ip)) => rateLimit({ windowMs: 3600_000, limit, keyGenerator, message: { error: "너무 여러 번 했습니다. 한 시간 뒤에 다시 해 주세요." } });
  const crowd = Number(process.env.LOGIN_IP_LIMIT || 100);
  app.post("/api/login", few(crowd), (req, res, next) => { req.email = emailFrom(req.body?.email); next(); }, few(Number(process.env.LOGIN_LIMIT || 10), (req) => req.email), async (req, res) => { await sendCode(req.email); res.json({ ok: true }); });
  app.post("/api/login/check", few(crowd * 3), async (req, res) => res.json({ user: await login(req, res, DEFAULT) }));
  app.post("/api/logout", async (req, res) => { await logout(req, res); res.json({ ok: true }); });
  app.put("/api/alert", async (req, res) => { mustLogin(req); await db.setAlert(req.user, req.body?.on === true); res.json({ user: { ...shown(req.user), alert: req.body?.on === true } }); });
  app.delete("/api/account", async (req, res) => { mustLogin(req); await db.removeUser(req.user); await logout(req, res); res.json({ ok: true }); });

  // 내 정보를 저장하고 판별한 목록을 돌려준다
  app.post("/api/match", async (req, res) => {
    const me = cleanProfile(req.body);
    await db.saveProfile(req.visitor, me);
    res.json(await match(req.visitor, me, req.user));
  });

  app.put("/api/keeps/:id", async (req, res) => {
    mustLogin(req);
    if (!/^\d+$/.test(req.params.id) || !(await db.keep(req.visitor, Number(req.params.id), true))) throw bad(404, "그런 공고가 없습니다.");
    res.json({ ok: true });
  });
  app.delete("/api/keeps/:id", async (req, res) => {
    mustLogin(req);
    if (!/^\d+$/.test(req.params.id)) throw bad(404, "그런 공고가 없습니다.");
    await db.keep(req.visitor, Number(req.params.id), false);
    res.json({ ok: true });
  });
  app.delete("/api/postings/:id", async (req, res) => {
    if (!/^\d+$/.test(req.params.id) || !(await db.removePosting(req.visitor, Number(req.params.id)))) throw bad(404, "내가 더한 공고만 지울 수 있습니다.");
    res.json({ ok: true });
  });

  // AI로 공고 더하기. kind: search 새 공고, school 교내 장학금, read 붙여 넣은 글
  // 로그인했으면 계정마다 센다. 로그인하지 않으면 같은 IP를 쓰는 사람들이 한 몫을 나눠 쓴다
  const slow = rateLimit({ windowMs: 3600_000, limit: Number(process.env.AI_LIMIT || 10), keyGenerator: (req) => (req.user ? `user ${req.user.id}` : ipKeyGenerator(req.ip)),
    message: (req) => ({ error: `AI는 한 시간에 정해진 만큼만 쓸 수 있습니다. ${req.user || !mailReady() ? "나중에 다시 해 주세요." : "같은 인터넷을 쓰는 사람과 나눠 쓰고 있을 수 있습니다. 로그인하면 따로 셉니다."}` }) });
  app.post("/api/ask/:kind", slow, async (req, res) => {
    if (!aiReady()) throw bad(503, "AI 키가 없어 이 기능은 꺼져 있습니다.");
    const me = (await db.profile(req.visitor)) || DEFAULT, today = new Date(), { kind } = req.params;
    const seen = rank(me, await db.postings(req.visitor, dateKey(today)), today), school = usable(me).school;
    let prompt;
    if (kind === "read") {
      const text = String(req.body?.text || "").trim();
      if (text.length < 20) throw bad(400, "공고 내용을 붙여 넣어 주세요.");
      prompt = readPrompt(text);
    } else if (kind === "school") {
      if (schoolKey(school).length < 2) throw bad(400, "대학교 이름을 넣어 주세요.");
      prompt = schoolPrompt(school, seen.filter((x) => x.item.school).map((x) => x.item.t), today);
    } else if (kind === "search") prompt = searchPrompt(me, seen.filter((x) => x.mine).map((x) => x.item.t), today);
    else throw bad(404, "없는 주소입니다.");

    const answer = jsonFrom(await askClaude(prompt, { search: kind !== "read" }));
    if (!answer) throw bad(502, "AI의 답을 읽지 못했습니다. 다시 눌러 주세요.");
    const known = new Set(seen.map((x) => `${x.item.t}|${x.item.org}`));
    const fresh = (Array.isArray(answer) ? answer : [answer]).slice(0, 15).map((x) => clean(x, kind === "school" ? school : ""))
      .filter((x) => x && !known.has(`${x.t}|${x.org}`) && period(x, today).state !== "closed");
    await db.saveProfile(req.visitor, me);
    await db.savePostings(req.visitor, fresh);
    res.json({ added: fresh.map((x) => x.t) });
  });

  app.use("/api", () => { throw bad(404, "없는 주소입니다."); });
  app.use((error, req, res, next) => {
    const status = error.status || 500;
    if (status >= 500 && !(error.status)) console.error(error);
    res.status(status).json({ error: error.status && error.status !== 413 && !error.type ? error.message : status < 500 ? "요청을 읽지 못했습니다." : "서버에 문제가 있습니다. 잠시 뒤에 다시 해 주세요." });
  });
  return app;
}
