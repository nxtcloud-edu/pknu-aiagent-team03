// 자료를 스스로 다시 확인한다. AI 키가 있을 때만 돈다.
// - 한 시간마다 살펴서, 확인한 지 REFRESH_HOURS(기본 24시간)가 지난 것을 다시 확인한다: 시험 일정과 응시 자격, 새 공고, 쓰이는 학교의 교내 장학금.
// - 로그인한 사람이 학교를 고르면 그 학교를 바로 확인한다. 그동안은 있던 자료를 보여 준다.
// - 요금이 끝없이 들지 않게 하루에 REFRESH_LIMIT번(기본 10번)까지만 한다. 그 가운데 2번은 시험 일정과 새 공고 몫이라 학교 확인에 쓰지 않는다.
import { aiReady, askClaude } from "./ai.js";
import { clean, cleanCerts, dateKey, jsonFrom, merge, newPostingsPrompt, updateCertPrompt, updateSchoolPrompt } from "./ask.js";
import { CERT } from "../data/status.js";
import * as db from "./db.js";
import { period } from "./judge.js";
import { SCHOOLS } from "./options.js";

const HOURS = Number(process.env.REFRESH_HOURS || 24), LIMIT = Number(process.env.REFRESH_LIMIT || 10);
export const refreshOn = () => aiReady() && HOURS > 0 && LIMIT > 0;
const working = new Map();                                   // 지금 확인하는 것: topic → Promise
const ALWAYS = 2;                                           // 시험 일정과 새 공고 몫
const same = (a, b) => JSON.stringify(db.rowFrom("", a)) === JSON.stringify(db.rowFrom("", b));

async function ask(prompt) {
  const answer = jsonFrom(await askClaude(prompt, { search: true }));
  if (!answer) throw new Error("답에서 자료를 찾지 못했다");
  return answer;
}

async function checkSchool(school) {
  const today = new Date(), have = await db.shared("school", school), by = new Map(have.map((x) => [x.t, x])), now = have.filter((x) => period(x, today).state !== "closed");
  const answer = await ask(updateSchoolPrompt(school, now, today));
  const official = (url) => { try { return /(\.ac\.kr|\.edu|\.jnue\.kr|\.kcu\.ac)$/.test(new URL(url).hostname); } catch { return false; } };
  const items = (Array.isArray(answer) ? answer : []).slice(0, 25).map((x) => clean(x, school, true)).filter((x) => x && official(x.url))
    .map((x) => (by.has(x.t) ? merge(by.get(x.t), x, today) : { ...x, st: x.st || ["대학생"] }));
  if (!items.length) throw Object.assign(new Error("학교 누리집에서 확인하지 못했다"), { nothing: true });
  await db.savePostings("", items.filter((x) => !by.has(x.t) || !same(x, by.get(x.t))), dateKey(today));   // 그대로인 것은 AI가 고쳤다고 적지 않는다
  // 답에 빠진 것은 횟수만 센다. 절반 넘게 빠지면 잘못 읽은 것으로 보고 세지도 않는다.
  const names = new Set(items.map((x) => x.t)), gone = now.filter((x) => !names.has(x.t));
  await db.markSeen(now.filter((x) => names.has(x.t)).map((x) => x.id), gone.length <= now.length / 2 ? gone.map((x) => x.id) : []);
}

async function checkCerts() {
  const today = new Date(), now = await db.shared("category", "자격증"), by = new Map(now.map((x) => [x.t, x])), cert = (await db.setting("cert")) || CERT;
  const found = cleanCerts(await ask(updateCertPrompt(now, cert, today)), now, today);
  await db.savePostings("", found.certs.filter((x) => !same(x, by.get(x.t))), dateKey(today));
  if (found.cert) await db.saveSetting("cert", found.cert);
}

async function findPostings() {
  const today = new Date(), now = await db.postings("", dateKey(today)), known = new Set(now.map((x) => x.t));
  const answer = await ask(newPostingsPrompt(now.filter((x) => !x.school && x.cat !== "자격증").map((x) => x.t), today));
  const items = (Array.isArray(answer) ? answer : []).slice(0, 12).map((x) => clean(x, "", true))
    .filter((x) => x && x.cat !== "자격증" && x.url && x.e && !known.has(x.t) && period(x, today).state !== "closed");
  await db.savePostings("", items, dateKey(today));
}

async function work(topic) {
  try {
    if (topic === "certs") await checkCerts();
    else if (topic === "postings") await findPostings();
    else await checkSchool(topic.slice("school:".length));
    await db.checked(topic);
    console.log(`다시 확인함: ${topic}`);
  } catch (error) {
    console.error(`확인하지 못함: ${topic}: ${error.message}`);
    if (!error.nothing) await db.retryLater(topic, HOURS).catch(() => {});   // 부르지 못했으면 한 시간 뒤에 다시 한다. 찾지 못했으면 다음 차례를 기다린다
  } finally { working.delete(topic); }
}

export const schoolTopic = (school) => (SCHOOLS.includes(school) ? `school:${school}` : "");   // 목록에 있는 학교만 저절로 확인한다

export const isWorking = (topic) => working.has(topic);

// 확인할 때가 되었으면 시작한다. 지금 확인하고 있으면 true.
export async function want(topic) {
  if (!topic || !refreshOn()) return false;
  if (working.has(topic)) return true;
  if (!(await db.claim(topic, HOURS)) || working.has(topic)) return working.has(topic);
  if (!(await db.spend(dateKey(new Date()), topic.startsWith("school:") ? LIMIT - ALWAYS : LIMIT))) {
    await db.retryLater(topic, HOURS);                       // 오늘 몫을 다 썼다. 한 시간마다 다시 보다가 날이 바뀌면 확인한다
    return false;
  }
  working.set(topic, work(topic));
  return true;
}

export async function round() {
  const schools = await db.schoolsInUse();
  for (const topic of ["certs", "postings", ...schools.map(schoolTopic).filter(Boolean)]) if (await want(topic)) await working.get(topic);
}

export function startRefresh() {
  if (!refreshOn()) return;
  const go = () => round().catch((e) => console.error(`자동 확인 오류: ${e.message}`));
  setTimeout(go, 10_000).unref();
  setInterval(go, 3600_000).unref();
}
