// 판별과 자료 점검. DB 없이 돈다: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { CAMPUS, CAMPUS_ITEMS } from "../data/campus.js";
import { ITEMS } from "../data/postings.js";
import { clean, cleanCerts, jsonFrom, merge, schoolPrompt, searchPrompt } from "../src/ask.js";
import { judge, period, rank, sortAsk, usable } from "../src/judge.js";
import { CATS, COLLEGES, FIELDS, FIRST, OPTIONS, REGIONS, SCHOOLS, WHO, schoolKey, schoolName } from "../src/options.js";

const NOW = new Date(2026, 11, 22, 15), ALL = [...ITEMS, ...CAMPUS_ITEMS];
const student = { status: "대학생", age: "21", region: "부산", major: "컴퓨터공학과", field: "공학계열", years: "4", grade: "3", gpa: "3.6", interests: "데이터, 공기업" };
const worker = { ...student, status: "직장인", job: "전기·전자", company: "중소·중견기업", career: "4", edu: "고등학교 졸업", interests: "", school: "부경대" };
const find = (me, name, now = NOW) => rank(me, ALL, now).find((x) => x.item.t.startsWith(name));
const want = (me, name, verdict) => assert.equal(find(me, name)?.verdict, verdict, name);

test("자료: 종류, 주소, 날짜가 맞고 겹치는 공고가 없다", () => {
  const seen = new Set();
  for (const i of ALL) {
    assert.ok(CATS.includes(i.cat) && /^https:\/\//.test(i.url), i.t);
    const key = [i.cat, i.org, i.t].join();
    assert.ok(!seen.has(key), i.t); seen.add(key);
    for (const d of [i.s, i.e].filter(Boolean)) assert.equal(new Date(d + "T00:00:00Z").toISOString().slice(0, 10), d);
    if (i.s && i.e) assert.ok(i.s <= i.e, i.t);
    for (const w of i.st || []) assert.ok(WHO.includes(w));
    for (const r of i.near || []) assert.ok(REGIONS.includes(r));
    for (const f of Object.keys(i.pay || {})) assert.ok(FIELDS.includes(f));
    assert.ok(i.t.length <= 200 && i.org.length <= 100 && i.url.length <= 500, i.t);
    if (i.school) assert.ok(SCHOOLS.includes(i.school) && i.org === i.school && /(\.ac\.kr|\.edu|\.jnue\.kr|\.kcu\.ac)$/.test(new URL(i.url).hostname), i.school + i.t);
  }
});

test("대학생", () => {
  want(student, "협성장학생: 부산", "check");
  want(student, "용운장학생(3학년)", "no"); want({ ...student, gpa: "4.1" }, "용운장학생(3학년)", "check"); want({ ...student, grade: "2", gpa: "4.1" }, "용운장학생(3학년)", "later");
  want(student, "정보처리기사", "later"); want({ ...student, grade: "4" }, "정보처리기사", "check"); want({ ...student, grade: "4" }, "빅데이터분석기사", "ok");
  want({ ...student, age: "35" }, "한국환경공단", "no"); want(student, "국민내일배움카드", "no");
  assert.ok(!find(student, "건축기사").mine);
});

test("직장인: 앞서 적은 학과, 학년, 학교는 쓰지 않는다", () => {
  want(worker, "전기기사", "ok"); want({ ...worker, career: "2" }, "전기기사", "later"); want({ ...worker, career: "2" }, "전기산업기사", "ok");
  want(worker, "국민내일배움카드", "check"); want({ ...worker, company: "공무원·교직원" }, "국민내일배움카드", "no"); want(worker, "고졸 후학습자", "check");
  assert.deepEqual(rank(worker, ALL, NOW).filter((x) => x.item.school || x.words.includes("컴퓨터공학과")), []);
});

test("취업준비생과 직장인에게는 채용과 지원금이 위로 온다", () => {
  const seeker = { status: "취업준비생", age: "26", region: "부산", major: "전기공학과", edu: "4년제 졸업 이상", job: "공공·공기업" }, top = (me, n) => rank(me, ALL, NOW).filter((x) => x.mine).sort((a, b) => b.score - a.score).slice(0, n);
  const jobs = top(seeker, 8).map((x) => x.item.cat); assert.ok(jobs.filter((c) => c === "채용·인턴" || c === "지원금").length >= 5, jobs.join());
  const works = top(worker, 8).map((x) => x.item.cat); assert.ok(works.filter((c) => FIRST.직장인.includes(c)).length >= 5, works.join());
  want(seeker, "국민취업지원제도", "check"); want(worker, "국민취업지원제도", "no"); want({ ...worker, company: "대기업" }, "중소기업 취업자", "no"); want(worker, "중소기업 취업자", "check");
  want({ ...seeker, age: "35" }, "행정안전부 2027년 제1기", "no"); want(seeker, "행정안전부 2027년 제1기", "ok");
  for (const who of ["취업준비생", "직장인"]) for (const cat of FIRST[who]) assert.ok(rank({ ...seeker, status: who, age: "28" }, ALL, NOW).some((x) => x.verdict !== "no" && x.item.cat === cat), who + cat);
  assert.match(searchPrompt(seeker, [], NOW), /채용·인턴, 지원금/); assert.match(searchPrompt(worker, [], NOW), /지원금, 교육 지원/);
});

test("학교 이름: 줄인 말과 합쳐진 학교를 알아본다", () => {
  for (const [short, name] of Object.entries({ 부산교대: "부산교육대학교", 한국외대: "한국외국어대학교", 숭의여대: "숭의여자대학교", KAIST: "한국과학기술원", 원광보건대학교: "원광대학교", 명지전문대: "명지전문대학", 순천향대: "순천향대학교" })) assert.equal(schoolName(short), name);
  assert.equal(new Set(SCHOOLS.map(schoolKey)).size, SCHOOLS.length); assert.ok(COLLEGES.every((x) => SCHOOLS.includes(x)) && COLLEGES.includes("영진전문대학교") && !COLLEGES.includes("국립부경대학교"));
});

test("교내 장학금은 내 학교 것만 나온다", () => {
  const count = (name) => CAMPUS[name].list.length, at = (school, more) => rank({ ...student, school, ...more }, ALL, NOW).filter((x) => x.item.school);
  for (const name of ["국립부경대학교", "부경대학교", "부경대", " 부경대 "]) assert.equal(at(name).length, count("국립부경대학교"), name);
  assert.equal(at("부산대").length, count("부산대학교")); assert.equal(at("부산외국어대").length, count("부산외국어대학교")); assert.equal(at("자료없는대").length, 0); assert.equal(at("").length, 0); assert.equal(at("대학교").length, 0);
  const merit = at("부경대").find((x) => x.item.t === "성적우수 장학금");
  assert.match(merit.extra, /411,000원에서 2,173,500원/);
  assert.equal(at("부경대", { gpa: "2.9" }).find((x) => x.item.t === "성적우수 장학금").verdict, "no");
  assert.equal(schoolKey("국립한밭대학교"), "한밭대"); assert.equal(schoolName("부경대"), "국립부경대학교"); assert.equal(schoolName("없는대학"), "없는대학"); assert.equal(new Set(SCHOOLS).size, SCHOOLS.length);
});

test("날짜: 마감일 당일까지 보이고, 신청 달은 가장 가까운 달이다", () => {
  const last = (now) => find(student, "2027년 1학기 국가장학금 1차", now);
  assert.equal(last(new Date(2027, 0, 7, 23, 59)).when.days, 0); assert.equal(last(new Date(2027, 0, 8)), undefined);
  assert.deepEqual(period({ m: [12, 6] }, NOW), { state: "month", month: 12, now: true });
  assert.deepEqual(period({ m: [12, 6] }, new Date(2027, 0, 3)), { state: "month", month: 6, now: false });
  const family = (now) => find({ ...student, school: "부경대" }, "가족 장학금", now).when;
  assert.equal(family(NOW).days, 13); assert.equal(family(new Date(2027, 0, 4, 12)).days, 0);
  assert.deepEqual(family(new Date(2027, 0, 5)), { state: "month", month: 6, now: false });   // 마감이 지나면 다음 신청 달을 알린다
});

test("빈 정보는 통과로 보지 않는다", () => {
  for (const status of WHO) for (const x of rank({ status }, ALL, NOW)) if (x.item.age || x.item.level || x.item.gpa) assert.notEqual(x.verdict, "ok", x.item.t);
});

test("AI의 답은 정해진 칸과 값만 받는다", () => {
  assert.equal(clean({ cat: "대출", t: "x" }), null); assert.equal(clean({ cat: "교내 장학금", t: "x" }), null); assert.equal(clean("글"), null);
  const x = clean({ cat: "장학금", t: "나눔", org: "가짜", url: "javascript:alert(1)", e: "2026-02-31", grade: [2, "3", 9], gpa: 9, st: ["대학생", "외계인"], k: ["봉사", 3] }, "신라대학교");
  assert.deepEqual([x.cat, x.org, x.school, x.url, x.e, x.grade, x.gpa, x.st, x.k], ["교내 장학금", "신라대학교", "신라대학교", "", undefined, [2, 3], undefined, ["대학생"], ["봉사"]]);
  assert.deepEqual(jsonFrom('찾았습니다 [1].\n```json\n[{"t":"a"}]\n```'), [{ t: "a" }]); assert.deepEqual(jsonFrom("결과: []"), []); assert.equal(jsonFrom("없습니다"), null);
  assert.deepEqual(jsonFrom('확인했습니다 [2]. {"certs":[{"t":"a"}],"cert":null}'), { certs: [{ t: "a" }], cert: null }); assert.deepEqual(jsonFrom('{"t":"a","k":[]}'), { t: "a", k: [] });
  const open = clean({ cat: "공모전", t: "교내 공모전", org: "가짜" }, "신라대학교"); assert.deepEqual([open.cat, open.org, open.school], ["공모전", "신라대학교", "신라대학교"]);
});

test("시험 일정과 응시 자격은 있는 시험과 맞는 값만 고친다", () => {
  const have = [{ cat: "자격증", t: "가", org: "큐넷", s: "2026-01-01", e: "2026-01-05", d: "앞 회차", k: ["전기"] }], good = { t: "가", s: "2027-04-01", e: "2027-04-05", d: "2회입니다." };
  const run = (certs, cert) => cleanCerts({ certs, cert }, have, NOW);
  assert.deepEqual(run([good]).certs, [{ ...have[0], ...good }]);
  for (const wrong of [{ ...good, t: "없는 시험" }, { ...good, e: "2027-03-01" }, { ...good, s: "2027-02-30" }, { ...good, s: "2025-01-01", e: "2025-01-05" }, { ...good, e: "2099-01-01" }, { ...good, d: "" }, null]) assert.deepEqual(run([wrong]).certs, []);
  const cert = { 기사: { year: "last", career: 3 }, 산업기사: { year: "half", career: 2 } };
  assert.deepEqual(run([], cert).cert, cert); assert.equal(run([], { ...cert, 기사: { year: "아무나", career: 0 } }).cert, null); assert.equal(run([]).cert, null);
  assert.equal(rank({ ...worker, career: "3" }, ALL, NOW, cert).find((x) => x.item.t.startsWith("전기기사")).verdict, "ok"); want({ ...worker, career: "3" }, "전기기사", "later");
});

test("검색 글에 나이와 평점을 넣지 않는다", () => {
  const text = searchPrompt({ ...student, age: "27", gpa: "3.21" }, [], NOW).split("대상:")[1].split("\n")[0];
  assert.ok(!text.includes("27") && !text.includes("3.21") && text.includes("부산"));
  assert.ok(schoolPrompt("신라대학교", [], NOW).includes("신라대학교"));
});

test("판별 글: 평점은 둘째 자리까지, 다른 지역과 다시 찾지 못한 공고는 확인하라고 알린다", () => {
  const me = usable({ status: "대학생", region: "부산", gpa: "1.8" }), why = (item) => judge(me, { cat: "장학금", t: "가", org: "나", ...item }).checks.map((c) => `${c.r} ${c.why}`);
  assert.deepEqual([1.75, 2.51, 3, 3.5].map((gpa) => /평점 (.+?)\//.exec(why({ gpa })[0])[1]), ["1.75", "2.51", "3.0", "3.5"]); assert.match(why({ gpa: 1.75 })[0], /^ok/);
  assert.deepEqual(why({ near: ["서울"] }), ["check 서울 지역 공고입니다. 부산에 살아도 되는지 확인하세요."]); assert.deepEqual(why({ near: ["부산"] }), ["ok 부산 지역 공고입니다."]);
  assert.match(why({ missed: true })[0], /^check .*찾지 못했습니다/);
});

test("AI가 다시 읽은 내용 합치기: 비워 둔 칸과 아직 지나지 않은 마감일은 남긴다", () => {
  const today = new Date(2027, 0, 10), old = { cat: "교내 장학금", t: "가", org: "나", d: "앞", s: "2027-01-05", e: "2027-01-20", grade: [2], ask: ["앞 조건"], pay: 1 };
  assert.deepEqual(merge(old, { cat: "장학금", t: "가", d: "새", grade: undefined, ask: [] }, today), { ...old, d: "새" });
  assert.deepEqual([merge(old, { e: "2027-02-01" }, today)].map((x) => [x.s, x.e]), [[undefined, "2027-02-01"]]);
  assert.equal(merge({ ...old, e: "2027-01-09" }, {}, today).e, undefined);              // 지난 마감일은 새로 찾지 못했으면 비운다
});

test("조건과 참고 나누기: 금액과 신청 방법은 세지 않고, 헷갈리는 것은 조건으로 둔다", () => {
  for (const s of ["금액은 학교 안내에서 확인하세요.", "2026년 2학기 공지 기준입니다.", "학기마다 신청합니다.", "모집 시기는 학교 공지에서 확인하세요."]) assert.deepEqual(sortAsk(s), { need: "", note: s });
  for (const s of ["직전 학기 평점이 2.0 이상이어야 합니다.", "조건과 금액은 학교에 확인하세요.", "소득 구간과 성적 기준은 신청한 뒤 심사합니다.", "경주 WISE캠퍼스 학생만 됩니다.", "휴학생과 대학원생은 빠집니다.", "아직 받고 있는지 공고에서 확인하세요.", "AI가 읽은 공고입니다. 날짜와 자격을 원문에서 확인하세요."]) assert.deepEqual(sortAsk(s), { need: s, note: "" });
  assert.deepEqual(sortAsk("재직증명서가 필요합니다. 금액은 학교에 확인하세요."), { need: "재직증명서가 필요합니다.", note: "금액은 학교에 확인하세요." });
  const me = usable({ status: "대학생" }), of = (ask) => judge(me, { cat: "장학금", t: "가", org: "나", st: ["대학생"], ask });
  assert.equal(of(["금액은 학교에 확인하세요."]).verdict, "ok"); assert.equal(of(["추천서가 필요합니다. 금액은 학교에 확인하세요."]).checks.filter((c) => c.r === "check").length, 1);
  // 확인할 것이 적은 공고가 위로 온다
  const list = [["둘", ["서류가 필요합니다.", "면접을 봐야 합니다."]], ["하나", ["서류가 필요합니다."]], ["없음", []]].map(([t, ask]) => ({ cat: "장학금", t, org: "나", ask })), by = rank({ status: "대학생" }, list, new Date()).sort((a, b) => b.score - a.score).map((x) => x.item.t);
  assert.deepEqual(by, ["없음", "하나", "둘"]);
});

test("학교 목록: 보이는 이름 그대로 가나다순이고, 국립도 이름의 첫 글자로 묶인다", () => {
  const shown = OPTIONS.schools.map((name) => OPTIONS.labels[name] || name);
  assert.deepEqual(shown, [...shown].sort((a, b) => a.localeCompare(b, "ko")));
  assert.equal(new Set(shown).size, shown.length);
  assert.equal(schoolName("공주대"), "국립공주대학교"); assert.equal(schoolName("한국교통대학교"), "국립한국교통대학교");
});
