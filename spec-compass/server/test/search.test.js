import test from "node:test";
import assert from "node:assert/strict";
import { cut, foundIn, reasonOf } from "../../web/search.js";

const aid = { t: "2027년 청년월세지원", cat: "지원금", org: "국토교통부", d: "월세를 돕습니다.", near: ["부산"] };
const grant = { t: "봉앤설 엘리멘탈 트랙 장학생", cat: "장학금", org: "봉앤설이니셔티브", d: "등록금을 줍니다. 성장지원금 200만원도 줍니다." };

test("검색: 종류 이름으로도 찾고, 설명에만 있는 것은 뒤로 보낸다", () => {
  assert.equal(foundIn({ ...aid, t: "청년 근속지원금" }, "지원금"), 4);
  assert.equal(foundIn(aid, "지원금"), 3);
  assert.equal(foundIn(grant, "지원금"), 1);
  assert.equal(foundIn(grant, "공모전"), 0);
});
test("검색: 여러 낱말은 모두 맞아야 하고, 칸이 이어져 맞는 일은 없다", () => {
  assert.ok(foundIn(aid, "부산 지원금"));
  assert.equal(foundIn(aid, "서울 지원금"), 0);
  assert.ok(foundIn({ t: "청년인턴", cat: "채용·인턴" }, "채용 인턴"));
  assert.equal(foundIn({ t: "취업 지원", cat: "교육", org: "금융감독원" }, "지원금"), 0);
});
test("검색: 찾은 말을 짚고, 카드에 안 보이는 곳에서 찾았으면 이유를 적는다", () => {
  assert.equal(reasonOf(grant, "지원금"), "성장지원금 200만원도 줍니다.");
  assert.equal(reasonOf(aid, "지원금"), "");
  assert.equal(reasonOf(aid, "부산 지원금"), "부산 지역 공고");
  assert.equal(reasonOf({ ...grant, k: ["데이터"] }, "데이터"), "분야: 데이터");
  assert.deepEqual(cut("성장지원금 200만원", "지원금"), [["성장", false], ["지원금", true], [" 200만원", false]]);
  assert.deepEqual(cut("C++(기초)", "c++("), [["C++(", true], ["기초)", false]]);
});
