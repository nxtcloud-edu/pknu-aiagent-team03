// 검색. 제목, 종류, 기관, 키워드, 지역, 설명에서 찾고, 어디에서 찾았는지로 순서를 정한다.
const tidy = (x) => String(x || "").replace(/[\s·]/g, "").toLowerCase();
export const partsOf = (q) => String(q || "").split(/[\s·]+/).filter(Boolean);

// 띄어 쓴 말은 모두 있어야 찾은 것으로 본다. 칸마다 따로 견줘서, 앞 칸 끝과 뒤 칸 처음이 이어져 맞는 일을 막는다.
// 돌려주는 값: 4 제목, 3 종류, 2 기관·키워드·지역, 1 설명, 0 없음
export function foundIn(item, q) {
  const has = (words, word) => words.some((x) => tidy(x).includes(tidy(word)));
  const places = [[4, [item.t]], [3, [item.cat]], [2, [item.org, ...(item.k || []), ...(item.near || [])]], [1, [item.d]]];
  const ranks = partsOf(q).map((word) => places.find(([, words]) => has(words, word))?.[0] || 0);
  return ranks.length ? Math.min(...ranks) : 0;
}

// 찾은 말이 들어 있는 부분을 [글, 찾은 말인지]로 나눈다. "지원금"은 "지원 금"처럼 띄어 쓴 것도 찾는다
export function cut(text, q) {
  const words = partsOf(q).map((w) => [...w].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s·]*"));
  if (!words.length) return [[String(text || ""), false]];
  return String(text || "").split(new RegExp(`(${words.join("|")})`, "gi")).map((part, i) => [part, i % 2 === 1]).filter(([part]) => part);
}

// 제목, 종류, 기관은 카드에 보인다. 거기에 없는 말을 찾았으면 어디에서 찾았는지 한 줄로 알려 준다
export function reasonOf(item, q) {
  const hits = (text) => cut(text, q).some(([, hit]) => hit), left = partsOf(q).filter((word) => foundIn({ t: item.t, cat: item.cat, org: item.org }, word) === 0);
  if (!left.length) return "";
  q = left.join(" ");
  const fields = (item.k || []).filter(hits), regions = (item.near || []).filter(hits);
  if (regions.length) return `${regions.join(", ")} 지역 공고`;
  if (fields.length) return `분야: ${fields.join(", ")}`;
  return String(item.d || "").split(/(?<=다\.)\s+/).find(hits) || "";
}
