import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fit, hookOf, planOf, poster, splitHook, titleOf } from "../../web/poster.js";
import { ITEMS } from "../data/postings.js";

const item = (more) => ({ t: "공고", org: "기관", cat: "장학금", d: "", st: ["대학생"], ...more });

// 포스터에 크게 적히는 숫자라서 틀리면 바로 오해가 된다
test("포스터: 설명에 적힌 혜택을 짧게 뽑는다", () => {
  assert.equal(hookOf(item({ d: "대상은 500만원입니다.", cat: "공모전" })), "대상 500만원");
  assert.equal(hookOf(item({ d: "등록금 전액을 줍니다." })), "등록금 전액");
  assert.deepEqual(splitHook("147명 모집"), { small: "모집", big: "147명" });
  assert.equal(splitHook("정규직 채용"), null);
});
test("포스터: 혜택이 아니거나 지난 금액이면 비워 둔다", () => {
  for (const d of ["지난해에는 매달 40만원을 주었습니다.", "서류를 이메일로 냅니다.", ""]) assert.equal(hookOf(item({ d })), "");
});
test("포스터: 이름에서 해와 차수를 나눈다", () => {
  assert.deepEqual(titleOf(item({ t: "2027년 1학기 국가장학금 1차 신청" })), { main: "국가장학금 1차 신청", sub: "", year: "2027년 1학기", nth: "" });
  assert.equal(titleOf(item({ t: "행정안전부 2027년 제1기 청년인턴" })).main, "행정안전부 청년인턴");
  assert.equal(titleOf(item({ t: "비비드 RE:PLAY 2.5 공모전" })).main, "비비드 RE:PLAY 2.5 공모전");
});
test("포스터: 공고의 글을 그대로 화면 코드로 넣지 않는다", () => {
  for (let i = 0; i < 40; i++) { const svg = poster(item({ t: `<img src=x onerror=alert(${i})> "장학금"`, org: "<b>기관</b>", cat: ["장학금", "공모전", "대외활동", "지원금", "자격증"][i % 5] })); assert.ok(!/<img|<b>|onerror=alert\(\d+\)>/.test(svg)); }
});
test("포스터: 모든 공고에 사진이 있고, 큰 글이 폭을 넘지 않는다", () => {
  for (const x of ITEMS) {
    const plan = planOf(x), svg = poster(x);
    assert.ok(fs.existsSync(new URL(`../../web/photo/${plan.photo}.jpg`, import.meta.url)), plan.photo);
    assert.ok(!/NaN|undefined|Infinity/.test(svg), x.t);
    const b = fit(plan.main, 256, 150); assert.ok(b.size > 12 && b.height <= 151, `${x.t} ${b.size}`);
  }
});
