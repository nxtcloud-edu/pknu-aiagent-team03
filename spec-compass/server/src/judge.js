// 조건 판별. DB와 화면을 모르는 순수한 함수만 있다. 결과: ok 맞음, check 확인 필요, later 나중에 가능, no 안 맞음. note는 참고할 말이라 판별에 넣지 않는다
import { CERT } from "../data/status.js";
import { FIRST, JOBS, schoolKey } from "./options.js";

export const squash = (x) => String(x || "").replace(/\s/g, "").toLowerCase();
const same = (a, b) => { a = squash(a); b = squash(b); return a.length > 1 && b.length > 1 && (a.includes(b) || b.includes(a)); };
const isStudent = (me) => me.status === "대학생" || me.status === "휴학생";
export const num = (x) => (x === "" || x == null || !Number.isFinite(+x) ? null : +x);

// 신분에 맞는 칸만 남긴다. 직장인으로 바꾸면 앞서 적은 학과와 학년은 판별에 쓰지 않는다.
export function usable(raw) {
  const me = { ...raw, age: num(raw.age), interests: String(raw.interests || "").split(",").map((w) => w.trim()).filter(Boolean) };
  const student = isStudent(me), worker = me.status === "직장인";
  return { ...me, years: +me.years || 4,
    major: worker ? "" : me.major || "", field: student ? me.field : "", school: student ? me.school || "" : "",
    grade: student ? num(me.grade) : null, gpa: student ? num(me.gpa) : null,
    company: worker ? me.company : "", career: worker ? num(me.career) : null,
    edu: student ? "" : me.edu, job: student ? "" : me.job };
}

function matched(me, item) {
  const mine = [me.major, ...me.interests].filter(Boolean).filter((w) => (item.k || []).some((k) => same(k, w)));
  if (me.job && (JOBS[me.job] || []).some((w) => (item.k || []).some((k) => same(k, w)))) mine.push(me.job);
  return [...new Set(mine)];
}

function judgeCert(me, item, add, cert) {
  const rule = cert[item.level] || CERT[item.level], senior = rule.year === "last";
  const related = item.any || (me.major && item.k.some((k) => same(k, me.major)));
  const tell = "큐넷 자가진단에서 확인하세요.";
  if (isStudent(me)) {
    if (senior && me.years < 4) return add("check", `전문대 졸업생은 경력이 더 있어야 합니다. ${tell}`);
    const from = senior || me.years < 4 ? me.years : Math.floor(me.years / 2) + 1;
    if (me.grade == null) return add("check", `${from}학년부터 볼 수 있습니다. 내 학년을 골라 주세요.`);
    if (me.grade < from) return add("later", `${from}학년부터 볼 수 있습니다.`);
    if (item.feb && me.grade === from) add("check", `${from}학년부터 볼 수 있습니다. 제1회 필기는 학년이 바뀌기 전일 수 있어 ${tell}`);
    else if (me.status === "휴학생") add("check", `휴학 중에도 인정되는지 ${tell}`);
    else add("ok", `${from}학년부터 볼 수 있습니다.`);
    if (!related) add("check", `관련 학과인지 ${tell}`);
    return;
  }
  const need = rule.career;
  if (me.status === "직장인" && me.career != null && me.career >= need && (item.any || matched(me, item).includes(me.job)))
    return add("ok", `같은 분야 경력이 ${need}년 이상이면 볼 수 있습니다.`);
  if (me.edu === "4년제 졸업 이상" || (!senior && me.edu === "전문대 졸업"))
    return related ? add("ok", "관련 학과를 졸업하면 볼 수 있습니다.") : add("check", `관련 학과를 졸업했거나 같은 분야 경력이 ${need}년 이상이면 볼 수 있습니다.`);
  if (me.status === "직장인" && me.career != null && me.career < need && me.edu === "고등학교 졸업")
    return add("later", `같은 분야 경력이 ${need}년이 되면 볼 수 있습니다.`);
  add("check", `관련 학과 졸업이나 같은 분야 경력 ${need}년 같은 조건이 있습니다. ${tell}`);
}

// 공고의 ask에는 자격 조건과 금액·신청 방법 같은 안내가 섞여 있다. 문장마다 나누되, 자격과 상관없는 것이 분명할 때만 참고(note)로 본다.
// 조건을 참고로 잘못 보면 못 받는 사람에게 된다고 말하게 되므로, 헷갈리면 조건으로 둔다.
const ABOUT = /조건|자격|대상|기준|구간|점수|성적|평점|학점|학력|경력|학년|나이|는지|인지|추천|가입|[가-힣]만 |까지만|야 [합하됩]|어야|아야|여야|필요|안 [되됩될된]|못|빠집|빠질|없습니다|않습니다|중복|겹치|함께 받/;
const SOURCE = /(\d{4}|공지|안내|공고|요강|지난).*기준(입니다|이고.*)\.$/;
const HOW = /(하세요|보세요|내세요|신청합니다|신청받습니다|신청받았습니다|신청했습니다|받았습니다|모집했습니다|모집합니다|냅니다|나옵니다|나왔습니다|올라옵니다|공지합니다|다릅니다|달라집니다|정합니다|바뀝니다|줍니다|됩니다|있습니다|예정입니다|였습니다|이었습니다|이어집니다)\.$/;
const isNote = (s) => (SOURCE.test(s) && !/야 [합하됩]|필요/.test(s)) || (HOW.test(s) && !ABOUT.test(s));
export function sortAsk(text) {
  const parts = String(text).split(/(?<=[다요]\.)\s+/), join = (list) => list.join(" ");
  return { need: join(parts.filter((s) => !isNote(s))), note: join(parts.filter(isNote)) };
}

export function judge(me, item, cert = CERT) {
  const checks = [], add = (r, why, about) => checks.push(about ? { r, why, about } : { r, why });
  if (item.st) {
    if (item.st.includes(me.status)) add("ok", `${item.st.join(", ")} 대상입니다.`, "status");
    else if (me.status === "휴학생" && item.st.includes("대학생")) add("check", "대학생 대상입니다. 휴학생도 되는지 확인하세요.");
    else add("no", `${item.st.join(", ")} 대상입니다.`);
  }
  if (item.age) {
    const [low, high] = item.age, span = low && high ? `만 ${low}~${high}세` : low ? `만 ${low}세 이상` : `만 ${high}세 이하`;
    if (me.age == null) add("check", `${span} 대상입니다. 내 나이를 넣어 주세요.`);
    else add((!low || me.age >= low) && (!high || me.age <= high) ? "ok" : "no", `${span} 대상입니다.`);
  }
  if (item.not && me.company && item.not.includes(me.company)) add("no", `${item.not.join(", ")}은 신청할 수 없습니다.`);
  if (item.edu && me.status === "직장인") {
    if (!me.edu) add("check", `${item.edu.join(", ")}인 사람이 대상입니다. 최종 학력을 골라 주세요.`);
    else add(item.edu.includes(me.edu) ? "ok" : "no", `최종 학력이 ${item.edu.join(", ")}이어야 합니다.`);
  }
  if (item.career && me.status === "직장인") {
    const need = me.company === "중소·중견기업" ? item.career.small : item.career.min;
    if (me.career == null) add("check", `재직 기간 ${need}년 이상이 필요합니다. 경력을 넣어 주세요.`);
    else add(me.career >= need ? "ok" : "later", `재직 기간 ${need}년 이상이 필요합니다.`);
  }
  if (isStudent(me)) {
    if (item.y4) add(me.years >= 4 ? "ok" : "no", "4년제 대학 대상입니다.");
    if (item.grade) {
      const names = item.grade.map((g) => g + "학년").join(", ");
      if (me.grade == null) add("check", `${names} 대상입니다. 내 학년을 골라 주세요.`);
      else if (item.grade.includes(me.grade)) add("ok", `${names} 대상입니다.`);
      else add(me.grade < Math.min(...item.grade) ? "later" : "no", `${names} 대상입니다.`);
    }
    if (item.gpa) {
      const why = `평점 ${item.gpa.toFixed(2).replace(/0$/, "")}/4.5 이상이어야 합니다.`;
      add(me.gpa == null ? "check" : me.gpa >= item.gpa ? "ok" : "no", me.gpa == null ? why + " 내 평점을 넣어 주세요." : why);
    }
  }
  const far = item.near && me.region && !item.near.includes(me.region);
  if (item.near) add(far || !me.region ? "check" : "ok", `${item.near.join(", ")} 지역 공고입니다.${far ? ` ${me.region}에 살아도 되는지 확인하세요.` : me.region ? "" : " 사는 곳을 골라 주세요."}`);
  if (item.level) judgeCert(me, item, add, cert);
  const asks = (item.ask || []).map(sortAsk);
  for (const { need } of asks) if (need) add("check", need);
  if (item.missed) add("check", "요즘 다시 확인했을 때 이 공고를 찾지 못했습니다. 없어졌는지 원문에서 확인하세요.");
  for (const { note } of asks) if (note) add("note", note);
  const verdict = ["no", "later", "check"].find((r) => checks.some((c) => c.r === r)) || "ok";
  return { checks, verdict, far, words: matched(me, item) };
}

// 날짜는 보는 사람의 오늘을 기준으로 센다.
const toDate = (text) => { const [y, m, d] = text.split("-").map(Number); return new Date(y, m - 1, d); };
const daysTo = (text, today) => Math.round((toDate(text) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 864e5);
export function period(item, today) {
  const past = item.e && daysTo(item.e, today) < 0;
  if (past && !item.m) return { state: "closed" };
  if (item.s && daysTo(item.s, today) > 0) return { state: "soon", days: daysTo(item.s, today) };
  if (item.m && (past || !item.e)) {  // 해마다 정해진 달에 신청한다. 가장 가까운 달을 고른다
    const now = today.getMonth() + 1, month = [...item.m].sort((a, b) => ((a - now + 12) % 12) - ((b - now + 12) % 12))[0];
    return { state: "month", month, now: month === now && !past };
  }
  return item.e ? { state: "open", days: daysTo(item.e, today) } : { state: "always" };
}

export function rank(raw, items, today, cert = CERT) {
  const me = usable(raw), here = schoolKey(me.school), first = FIRST[me.status] || [];
  // 취업준비생과 직장인에게는 채용과 지원금이, 마지막 학년에게는 채용이 위로 온다
  const liked = (cat) => (first.includes(cat) ? 2 - first.indexOf(cat) * 0.5 : cat === "채용·인턴" && me.grade != null && me.grade >= me.years ? 1 : 0);
  // 다른 학교의 교내 장학금은 목록에 넣지 않는다
  return items.filter((item) => !item.school || (here && schoolKey(item.school) === here)).map((item) => ({ item, ...judge(me, item, cert), when: period(item, today) })).filter((x) => x.when.state !== "closed").map((x) => {
    // 확인할 것이 적을수록 위로 온다
    const base = x.verdict === "check" ? 2.4 - Math.min(x.checks.filter((c) => c.r === "check").length, 5) * 0.2 : { ok: 3, later: 0, no: -9 }[x.verdict];
    const urgent = x.when.state === "open" && x.when.days <= 14 ? 1 : 0;
    // 내 분야와 겹치지 않는 자격증은 처음에 감춘다
    const mine = x.verdict !== "no" && (x.item.cat !== "자격증" || x.words.length > 0);
    const pay = x.item.pay && x.item.pay[me.field];
    const extra = pay ? `${me.field} 등록금 기준으로 한 학기에 ${pay[1].toLocaleString("ko-KR")}원에서 ${pay[0].toLocaleString("ko-KR")}원입니다.` : "";
    return { ...x, mine, extra, score: base + liked(x.item.cat) + Math.min(x.words.length, 2) * 1.5 + urgent + (x.item.must ? 3 : 0) + (x.item.school ? 1 : 0) + (x.when.now ? 1 : 0) - (x.far ? 3 : 0) };
  });
}
