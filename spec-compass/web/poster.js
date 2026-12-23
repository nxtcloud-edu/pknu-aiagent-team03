// 공고 포스터. 공고의 이름, 기관, 기간, 혜택으로 만든다. 기관이 만든 공식 포스터가 아니다.
// 공고에 img(기관에서 허락받은 포스터 파일)가 있으면 finder.js가 그것을 먼저 쓴다.
const hash = (text) => [...String(text)].reduce((n, ch) => Math.imul(n ^ ch.codePointAt(0), 16777619) >>> 0, 2166136261);
const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);      // 공고의 글은 모두 이것을 거쳐 들어간다

// 설명에서 눈에 띄는 혜택 하나를 짧게 뽑는다: "상금 200만원", "매달 30만원", "등록금 전액", "147명 모집", "시험 2.27".
// 내가 내는 돈이나 자격으로 적힌 금액은 뽑지 않는다. 분명하지 않으면 비워 둔다.
const WON = "(?:\\d+만 [\\d,]+|[\\d,.]+(?:억|천만|백만|만)|\\d{1,3},\\d{3}) ?원";
const COST = /소득[^세]|재산|미만|넘으면|수강료|응시료|참가비|내면|내고|내야|냅니다|보증금|저축|넣으면|인정|지난해/;
const OFTEN = { "한 달에": "매달", "한 달": "매달", 달마다: "매달", 월: "매달", "한 학기에": "학기마다", "한 시간에": "시간당" };
export const hookOf = (item) => hook(item).replace(/\s+/g, " ").replace(/(최대)(.*) 최대 /, "$1$2 ").trim();
function hook(item) {
  const d = String(item.d || ""), said = d.split(/(?<=\.)\s+/), tight = (x) => x.replace(/ 원$/, "원");
  let m = d.match(/(수업료|등록금|입학금|학비|교육비)[^\d.]{0,10}?전액(이나|, |을 |를 |$)?([^.]*)/);
  if (m) return `${/이나|, /.test(m[2] || "") || /일부|절반|\d%|분의/.test(m[3]) ? "최대 " : ""}${m[1]} 전액`;
  for (const s of said) {
    if (/[았었였]습니다/.test(s)) continue;                    // 지난해 금액은 이번에 다를 수 있다
    if ((m = s.match(new RegExp(`(총 ?상금|상금)[^\\d.]{0,8}(${WON})`)))) return `상금 ${tight(m[2])}`;
    if (item.cat === "공모전" && (m = s.match(new RegExp(`(대상|1등|최우수상|우수작|상)(?:은|에게|의)?[^\\d.]{0,8}(${WON})`)))) return `${m[1] === "상" ? "상금" : m[1]} ${tight(m[2])}`;
    for (const part of s.split(/,\s+(?=\D)/)) {
      if (COST.test(part)) continue;
      if ((m = part.match(new RegExp(`(최대|매달|달마다|한 달에|한 달|월|한 학기에|학기마다|1년에|하루|시간당|한 시간에)? ?(최대 )?(${WON})(?=[^.]*(?:받|줍|주고|주거나|지원|지급|돌려|깎|줄여|빌려|이나|, |$))`)))) return `${/빌려/.test(part) ? "대출 " : ""}${OFTEN[m[1]] || m[1] || ""} ${m[2] || ""}${tight(m[3])}${/^ 상당/.test(part.slice(m.index + m[0].length)) ? " 상당" : ""}`.trim();
    }
    if ((m = s.match(/(수업료|등록금|입학금|학비)[^\d.]{0,10}?(절반|반액|(?:최대 )?\d+(?:~\d+)?%)([^.]*)/))) return `${/\d%|절반/.test(m[3]) ? "최대 " : ""}${m[1]} ${m[2]}`;
  }
  if (/전액/.test(d)) return "전액 지원";
  if ((m = d.match(/([\d,]+)명(?:을|이|에게|까지)?[^.]{0,8}(?:뽑|모집|채용)/))) return `${m[1]}명 모집`;
  if (item.cat === "자격증" && (m = d.match(/(시험|필기)[은이]? ?(\d+)월 ?(\d+)일?/))) return `${m[1]} ${m[2]}.${m[3]}`;
  if ((m = d.match(/(\d+(?:~\d+)?)%[^.]{0,14}(?:깎|줄여|감면|면제|돌려)/))) return `${m[1]}% ${/깎|돌려/.test(m[0]) && item.cat !== "지원금" ? "할인" : "감면"}`;
  if (item.cat === "채용·인턴" && (m = `${item.t} ${d}`.match(/체험형 ?인턴|체험형 청년인턴|청년인턴|인턴|정규직|무기계약직|공채/))) return m[0] === "정규직" ? "정규직 채용" : m[0];
  return /무료/.test(d) ? "무료" : "";
}

// ---- 이름 나누기: "2027년 1학기 국가장학금 1차 신청" → 해 "2027년 1학기", 큰 글 "국가장학금 1차 신청" ----
export function titleOf(item) {
  let t = String(item.t || "").trim(), sub = "", year = "", nth = "";
  t = t.replace(/\s*\(([^()]*)\)\s*$/, (_, x) => { sub = x; return ""; }).replace(/\(([^()]*)\)/g, "");
  t = t.replace(/:\s+(.+)$/, (_, x) => { sub = sub || x; return ""; });
  t = t.replace(/(^|\s)(20\d\d(?:년도?|학년도)?(?:[–-]\d\d)?(?: (?:상반기|하반기|\d학기))?(?: 제?\d+[차기회])?)\s+(?!귀속)/, (_, gap, x) => { year = x; return gap; });
  t = t.replace(/\s+제?(\d+(?:기|회|차))$/, (_, x) => { nth = x; return ""; }).replace(/\s+(20\d\d)$/, (_, x) => { year = year || x; return ""; });
  return { main: t.trim() || String(item.t || ""), sub, year, nth };
}

// ---- 글자 놓기. 글꼴마다 글자 폭이 달라서 폭을 셈해 가장 크게 들어가는 크기와 줄바꿈을 찾는다 ----
const FONT = { noto: ["'Noto Sans KR'", 900, 0.885, 0.21, 0.59, 0.7, 0.6, 0.36], han: ["'Black Han Sans','Noto Sans KR'", 900, 0.88, 0.28, 0.6, 0.76, 0.7, 0.36], serif: ["'Nanum Myeongjo','Noto Sans KR'", 800, 0.93, 0.25, 0.54, 0.76, 0.54, 0.34] };
const widthOf = (text, f = "noto") => [...text].reduce((n, ch) => n + (/[가-힣ㄱ-ㆎ一-龥Ⅰ-ⅿ]/.test(ch) ? FONT[f][2] : ch === " " ? FONT[f][3] : /\d/.test(ch) ? FONT[f][4] : /[A-Z&%]/.test(ch) ? FONT[f][5] : /[a-z~]/.test(ch) ? FONT[f][6] : FONT[f][7]), 0);
// 붙여 쓴 긴 낱말은 뜻이 나뉘는 곳에서만 줄을 바꾼다
const TAIL = /^(.{2,}?)(기자단|서포터즈|장학금|장학생|검정시험|관리사|분석사|운용사|기술자격|정보박람회|박람회|디지털홍보|세액공제|저축공제|봉사단|제작단|알림단|멘토단|처리기사|무역사|연구소|관리위원회|위원회|정책원|관리원|정원관리원|개발원|진흥원|영화제|취업지원제도|지원제도|배움카드|분석기사|적성평가|활용능력|미래적금|기회자금|월세지원|지원금|장려금|면접수당|연구원|배분사업|에너지기자단|생활수급|창업농장학금|생활문예대상|지킴이)$/;
function piecesOf(text) {
  return text.replace(/·(?=\S)/g, "·\u0001 ").split(/ +/).filter(Boolean).flatMap((word) => { if (word.endsWith("\u0001")) return [[word.slice(0, -1), true]]; const m = word.length > 5 && word.match(TAIL); return m ? [[m[1], true], [m[2], false]] : word.length > 9 && /^[가-힣]+$/.test(word) ? [[word.slice(0, Math.ceil(word.length / 2)), true], [word.slice(Math.ceil(word.length / 2)), false]] : [[word, false]]; });
}
export function fit(text, w, h, { f = "noto", max = 60, lh = 1.12, most = 5, pieces } = {}) {
  const parts = pieces || piecesOf(text), n = parts.length, line = (a, b) => parts.slice(a, b).map(([x, glued], i, all) => x + (glued || i === all.length - 1 ? "" : " ")).join("");
  let best = { size: 0, lines: [text] };
  for (let rows = 1; rows <= Math.min(most, n); rows++) {
    const memo = {}, go = (from, left) => {
      if (left === 1) return [widthOf(line(from, n), f), [n]];
      return (memo[`${from} ${left}`] ??= (() => { let top = [Infinity, []]; for (let cut = from + 1; cut <= n - left + 1; cut++) { const [rest, cuts] = go(cut, left - 1), wide = Math.max(widthOf(line(from, cut), f), rest); if (wide < top[0]) top = [wide, [cut, ...cuts]]; } return top; })());
    };
    const [wide, cuts] = go(0, rows), size = Math.min(max, w / wide, h / (rows * lh));
    if (size > best.size * 1.02) { let from = 0; best = { size, lines: cuts.map((to) => { const x = line(from, to); from = to; return x; }) }; }
  }
  return { ...best, height: best.size * lh * best.lines.length, lh, f };
}
const text = (x, y, size, fill, value, { f = "noto", weight, anchor = "start", more = "" } = {}) => `<text x="${x}" y="${+y.toFixed(1)}" font-size="${+size.toFixed(1)}" fill="${fill}" font-family="${FONT[f][0]},sans-serif" font-weight="${weight || FONT[f][1]}" text-anchor="${anchor}"${f === "noto" && !weight ? ' letter-spacing="-.035em"' : ""} ${more}>${esc(value)}</text>`;
// fit이 찾은 줄들을 위에서부터 놓는다
const block = (x, y, b, fill, more = {}) => b.lines.map((value, i) => text(x, y + b.size * (0.88 + i * b.lh), b.size, typeof fill === "function" ? fill(i, b.lines.length) : fill, value, { f: b.f, ...more })).join("");
const short = (value, w, size) => { let x = String(value || ""); while (x.length > 2 && widthOf(x) * size > w) x = x.replace(/.…?$/, "") + "…"; return x; };

const box = (x, y, w, h, fill, more = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" ${more}/>`;
const dot = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const rule = (x, y, w, fill, thick = 1.5) => box(x, y, w, thick, fill);
const shot = (name, x = 0, y = 0, w = 300, h = 400, more = "") => `<image href="photo/${name}.jpg" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" ${more}/>`;
let made = 0;
const named = (build) => build(`po${++made}`);

// ---- 색. b 바탕, i 글, a 강조, s 옆에 놓는 색 ----
const COLORS = [
  { b: "#1c3fa8", i: "#ffffff", a: "#ffd23f", s: "#0f2872" }, { b: "#d9362b", i: "#ffffff", a: "#ffe3a3", s: "#8f1a16" }, { b: "#ffcb2e", i: "#1a1712", a: "#d9362b", s: "#f0a500" },
  { b: "#0d5a46", i: "#ffffff", a: "#ffc94a", s: "#083a2d" }, { b: "#bcdcfb", i: "#10264d", a: "#1f5fd6", s: "#8fc1f3" }, { b: "#ffc4d0", i: "#4a0f26", a: "#d11a56", s: "#ff9db1" },
  { b: "#ff7d2e", i: "#1f0f04", a: "#ffffff", s: "#d95a0c" }, { b: "#f3f5f8", i: "#141a24", a: "#1f5fd6", s: "#d5dbe5" }, { b: "#12203f", i: "#ffffff", a: "#ff8a66", s: "#24365f" },
  { b: "#bfe8d6", i: "#0b3b30", a: "#0b7a58", s: "#8fd3b7" }, { b: "#d8cffb", i: "#25165a", a: "#5a35d6", s: "#b7a7f2" }, { b: "#eceae4", i: "#1d1b18", a: "#c4321f", s: "#cfcabd" },
];
const WEEK = "일월화수목금토", day = (d, week = true) => `${+d.slice(5, 7)}.${+d.slice(8)}${week ? `(${WEEK[new Date(d + "T00:00:00Z").getUTCDay()]})` : ""}`;
const whenOf = (item, week = true) => (item.s && item.e ? `${day(item.s, week)} – ${day(item.e, week)}` : item.e ? `~ ${day(item.e, week)}` : item.m?.length ? `해마다 ${item.m.join("·")}월` : item.s ? `${day(item.s, week)}부터` : item.school ? "학교 일정에 맞춰" : "상시 신청");

// 혜택을 작은 글과 큰 글로 나눈다: "모집 147명", "매달 최대 20만원"
export function splitHook(hook) {
  if (!/\d|전액|무료|절반|반액/.test(hook || "")) return null;               // "정규직 채용"처럼 숫자가 없는 것은 크게 쓰지 않는다
  const parts = hook.split(" "), tail = { 모집: "모집", 채용: "채용", 할인: "할인", 감면: "감면", 지원: "지원", 상당: "상품" }[parts.at(-1)] || "";
  if (tail) parts.pop();
  const big = parts.splice(/^\d+만$/.test(parts.at(-2) || "") ? -2 : -1).join(" ");
  return { small: [tail, ...parts].filter(Boolean).join(" "), big };
}

// ---- 디자인. 가로 300, 세로 400 안에 놓는다 ----
const foot = (d, y, fill, { left = 22, right = 278, size = 12 } = {}) => text(left, y, size, fill, d.when, { weight: 700 }) + text(right, y, size, fill, short(d.org, 130, size), { weight: 700, anchor: "end" });
const seal = (d, x, y, r, back, ink) => (d.hook ? named(() => { const b = fit(d.hook.big, r * 1.62, r * 0.8, { f: "han", max: r * 0.62, most: 2 }), up = d.hook.small ? r * 0.2 : 0; return dot(x, y, r, back) + `<g transform="rotate(-8 ${x} ${y})">${d.hook.small ? text(x, y - r * 0.32, r * 0.27, ink, d.hook.small, { weight: 700, anchor: "middle" }) : ""}${block(x, y - b.height / 2 + up, b, ink, { anchor: "middle" })}</g>`; }) : "");
const corner = (d) => (d.main.includes(d.org) ? d.kind : d.org);                                  // 큰 글에 이미 있는 기관 이름은 되풀이하지 않는다
const dates = (d) => (/^[\d~]/.test(d.when) ? "접수 " + d.when : d.when);
const benefit = (d) => (d.hook.small === "모집" ? ["모집", d.hook.big] : ["혜택", d.hookText]);
const kicker = (d) => [d.year, d.nth].filter(Boolean).join(" ") || (d.main.includes(d.org) ? "" : d.kind);

const LOOKS = {
  // 사진을 가득 채우고 아래에 큰 제목
  full(d, c) {
    const b = fit(d.main, 256, 150, { max: 54, lh: 1.1 });
    let y = 352 - b.height;
    if (d.sub) y -= 24;
    return shot(d.photo) + named((id) => `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".46"/><stop offset=".3" stop-color="#000" stop-opacity=".05"/><stop offset=".5" stop-color="#000" stop-opacity=".18"/><stop offset="1" stop-color="#000" stop-opacity=".86"/></linearGradient><rect width="300" height="400" fill="url(#${id})"/>`)
      + text(22, 36, 14, "#fff", short(corner(d), 170, 14)) + text(278, 36, 13, "#fff", kicker(d), { anchor: "end", weight: 700 }) + (d.hook ? text(22, y - 10, 17, "#ffd84d", d.hookText) : "") + block(22, y, b, "#fff") + (d.sub ? text(22, y + b.height + 16, 14, "#fff", short(d.sub, 256, 14), { weight: 700 }) : "") + text(22, 379, 13, "#fff", dates(d), { weight: 700 });
  },
  // 위는 사진, 아래는 색
  half(d, c) {
    const b = fit(d.main, 256, 108, { max: 46, lh: 1.12 });
    return box(0, 0, 300, 400, c.b) + shot(d.photo, 0, 0, 300, 222) + block(22, 243 + (108 - b.height) / 2.6, b, c.i) + (d.sub && b.height < 84 ? text(22, 243 + (108 - b.height) / 2.6 + b.height + 15, 13.5, c.i, short(d.sub, 256, 13.5), { weight: 700 }) : "") + foot(d, 379, c.i) + seal(d, 240, 192, 40, c.a, c.a === "#ffffff" ? c.i : c.b === "#f3f5f8" || c.b === "#eceae4" ? "#fff" : c.i === "#ffffff" ? "#1a1712" : "#fff");
  },
  // 글자만으로 채운 포스터
  type(d, c) {
    const b = fit(d.main, 258, 214, { f: "han", max: 92, lh: 1.02 }), rows = [["접수", d.when], ["대상", d.sub && /출신|학년|자녀|대상/.test(d.sub) ? d.sub : d.who], ["주관", d.org]].filter(([, x]) => x);
    if (d.hook) rows.splice(1, 0, benefit(d));
    return box(0, 0, 300, 400, c.b) + text(21, 36, 14, c.i, kicker(d) || d.kind) + rule(21, 48, 258, c.i, 2.5) + block(20, 60, b, c.i) + rule(21, 306, 258, c.i, 2.5)
      + rows.slice(0, 4).map(([k, v], i) => text(21, 328 + i * 18.5, 12.5, c.i, k, { weight: 700 }) + text(66, 328 + i * 18.5, 12.5, /혜택|모집/.test(k) ? c.a : c.i, short(v, 212, 12.5), { weight: /혜택|모집/.test(k) ? 900 : 500 })).join("");
  },
  // 아치 모양 사진과 명조 제목
  arch(d, c) {
    const b = fit(d.main, 244, 96, { f: "serif", max: 40, lh: 1.24, most: 3 });
    return box(0, 0, 300, 400, c.b) + text(150, 34, 12.5, c.i, short(d.sub ? `${d.org}  ${d.sub}` : d.org, 250, 12.5), { weight: 700, anchor: "middle" }) + block(150, 48 + (96 - b.height) / 2, b, c.i, { anchor: "middle" }) + text(150, 162, 12.5, c.i, d.when, { weight: 700, anchor: "middle" })
      + named((id) => `<clipPath id="${id}"><path d="M54 400V276a96 96 0 0 1 192 0v124z"/></clipPath>${shot(d.photo, 54, 180, 192, 220, `clip-path="url(#${id})"`)}`) + (d.hook ? seal(d, 252, 214, 34, c.a, c.a === "#ffffff" ? "#1a1712" : "#fff") : "");
  },
  // 색 바탕 안에 사진 창
  window(d, c) {
    const b = fit(d.main, 262, 128, { max: 56, lh: 1.1 });
    const more = d.sub ? 20 : 0;
    return box(0, 0, 300, 400, c.b) + block(19, 20, b, c.i) + (more ? text(20, 34 + b.height, 14, c.i, short(d.sub, 260, 14), { weight: 700 }) : "") + shot(d.photo, 19, 34 + more + b.height, 262, 326 - more - b.height) + (d.hook ? text(19, 379, 12.5, c.i, d.when, { weight: 700 }) + text(281, 380, 15, c.a, d.hookText, { anchor: "end" }) : foot(d, 379, c.i, { left: 19, right: 281 }));
  },
  // 혜택 숫자를 가장 크게
  number(d, c) {
    const b = fit(d.main, 256, 74, { max: 30, lh: 1.2, most: 3 }), n = fit(d.hook.big, 264, 128, { f: "han", max: 104, lh: 1, most: 1 });
    return box(0, 0, 300, 400, c.b) + dot(214, 236, 142, c.s) + text(22, 36, 13, c.i, short(corner(d), 160, 13), { weight: 700 }) + text(278, 36, 13, c.i, kicker(d), { weight: 700, anchor: "end" }) + block(22, 52, b, c.i)
      + (d.hook.small ? text(22, 258 - n.size * 0.42, 22, c.i, d.hook.small) : "") + text(18, 258 + n.size * 0.5, n.size, c.a, d.hook.big, { f: "han" }) + box(0, 352, 300, 48, c.i) + text(22, 381, 14, c.b, dates(d)) + text(278, 381, 12.5, c.b, short(d.who, 92, 12.5), { weight: 700, anchor: "end" });
  },
  // 두 가지 색으로 물들인 사진 위에 큰 제목
  duo(d, c) {
    const b = fit(d.main, 262, 220, { f: "han", max: 84, lh: 1.03 }), [light, dark, ink] = DUO[d.n % DUO.length];
    return `<g class="duo">${shot(d.photo, 0, 0, 300, 400, 'class="gray"')}<rect width="300" height="400" fill="${light}" class="mul"/><rect width="300" height="400" fill="${dark}" class="lit"/></g>` + block(19, 20, b, ink) + text(21, 362, 13, ink, d.org, { weight: 700 }) + text(21, 381, 13, ink, `${kicker(d)}  ${d.when}`, { weight: 700 }) + (d.hook ? text(279, 381, 18, ink, d.hook.big, { f: "han", anchor: "end" }) : "");
  },
  // 도형을 짜 맞춘 포스터
  grid(d, c) {
    const b = fit(d.main, 260, 112, { max: 44, lh: 1.12 }), colors = [c.i, c.a, c.s, c.i], cell = (x, y, k, f) => [`<path d="M${x} ${y}h75a75 75 0 0 1-75 75z" fill="${f}"/>`, `<path d="M${x + 75} ${y + 75}h-75a75 75 0 0 1 75-75z" fill="${f}"/>`, dot(x + 37.5, y + 37.5, 37.5, f), `<path d="M${x} ${y}h75v75z" fill="${f}"/>`, box(x, y, 75, 75, f), `<path d="M${x} ${y + 37.5}a37.5 37.5 0 0 1 75 0z M${x} ${y + 75}a37.5 37.5 0 0 1 75 0z" fill="${f}"/>`, [0, 1, 2, 3].map((k) => box(x, y + k * 18.75, 75, 9.4, f)).join("")][k];
    return box(0, 0, 300, 400, c.b) + block(20, 20, b, c.i) + text(21, 154, 12.5, c.i, d.when, { weight: 700 }) + text(279, 154, 12.5, c.i, short(d.org, 130, 12.5), { weight: 700, anchor: "end" }) + Array.from({ length: 12 }, (_, i) => { const n = hash(d.main + i); return cell((i % 4) * 75, 175 + Math.floor(i / 4) * 75, n % 7, colors[(n >>> 5) % 4]); }).join("");
  },
  // 제목 한 줄마다 색 띠
  strip(d, c) {
    if (piecesOf(d.main).length < 2) return LOOKS.type(d, c);
    const b = fit(d.main, 262, 236, { f: "han", max: 74, lh: 1.18, most: 4 }), rows = b.lines.length, tall = 292 / rows, tones = [[c.b, c.i], [c.i, c.b], [c.a, c.a === "#ffffff" || c.a === "#ffd23f" || c.a === "#ffe3a3" || c.a === "#ffc94a" ? "#1a1712" : "#fff"], [c.s, c.i]];
    return box(0, 0, 300, 400, c.b) + text(20, 35, 13.5, c.i, short(corner(d), 190, 13.5)) + text(280, 35, 13.5, c.i, kicker(d), { anchor: "end", weight: 700 }) + b.lines.map((x, i) => box(0, 54 + i * tall, 300, tall + 0.5, tones[(i + 1) % 4][0]) + text(18, 54 + i * tall + tall / 2 + b.size * 0.35, b.size, tones[(i + 1) % 4][1], x, { f: "han" })).join("") + text(20, 378, 13, c.i, dates(d), { weight: 700 }) + (d.hook ? text(280, 379, 16, c.i, d.hookText, { anchor: "end" }) : "");
  },
  // 학교 게시판에 붙는 안내문
  paper(d, c) {
    const b = fit(d.main, 246, 112, { max: 48, lh: 1.14, most: 3 }), dark = c.i === "#ffffff" ? c.b : c.i, rows = [["신청", d.when], d.hook ? benefit(d) : ["", ""], ["대상", d.who]].filter(([, x]) => x).slice(0, 3);
    return box(0, 0, 300, 400, "#fff") + box(0, 0, 300, 62, dark) + text(150, 39, 19, "#fff", d.org, { anchor: "middle" }) + text(150, 95, 14, dark, d.year || "교내 장학금 안내", { anchor: "middle", weight: 700 }) + block(150, 106 + (112 - b.height) / 2, b, dark, { anchor: "middle" })
      + rule(27, 232, 246, dark, 2) + rows.map(([k, v], i) => text(27, 256 + i * 21, 13, dark, k, { weight: 900 }) + text(70, 256 + i * 21, 13, "#2b3340", short(v, 200, 13), { weight: 500 }) + rule(27, 263.500 + i * 21, 246, "#dfe3ea", 0.8)).join("") + shot(d.photo, 0, 326, 300, 74);
  },
  // 결이 있는 바탕에 얇은 테두리
  wave(d) {
    const pale = d.photo === "wave3", ink = pale ? "#1b1240" : "#fff", b = fit(d.main, 236, 210, { max: 52, lh: 1.14 });
    return shot(d.photo) + (pale ? "" : box(0, 0, 300, 400, "#0b0720", 'opacity=".36"')) + `<rect x="14" y="14" width="272" height="372" fill="none" stroke="${ink}" stroke-width="1.5"/>` + text(32, 46, 13, ink, short(corner(d), 160, 13), { weight: 700 }) + block(32, 200 - b.height / 2, b, ink) + (d.hook ? text(32, 342, 21, ink, d.hookText) : "") + text(32, 366, 13, ink, d.when, { weight: 700 }) + text(268, 46, 13, ink, kicker(d), { anchor: "end", weight: 700 });
  },
  // 시험: 답안지의 동그라미
  mark(d, c) {
    const sign = (d.full.match(/[A-Za-z]{3,}/) || [])[0], rest = sign ? d.full.replace(/[()]/g, " ").replace(sign, "").replace(/\s+/g, " ").trim() : "", cut = !sign && d.main.match(/^(\S{2,}?)(분석기사|처리기사|산업기사|기사|기능사|테스트|관리사|분석사|운용사|무역사|검정시험|시험)( \d급)?$/), b = fit(sign || d.main, 262, sign ? 92 : 178, { f: "han", max: 110, lh: 1.02, pieces: cut && [[cut[1], true], [cut[2], false], ...(cut[3] ? [[cut[3].trim(), false]] : [])] }), r = fit(rest, 258, 60, { max: 30, most: 2 });
    const marks = Array.from({ length: 30 }, (_, i) => { const x = 27 + (i % 10) * 27.3, y = 268 + Math.floor(i / 10) * 24, on = (d.n >>> (i % 23)) % 5 === (i % 5); return on ? dot(x, y, 8.500, c.a) : `<circle cx="${x}" cy="${y}" r="8" fill="none" stroke="${c.i}" stroke-width="1.4" opacity=".55"/>`; }).join("");
    return box(0, 0, 300, 400, c.b) + text(20, 36, 13.500, c.i, short(d.org, 200, 13.5), { weight: 700 }) + block(18, 52, b, c.i) + (rest ? block(20, 60 + b.height, r, c.i) : "") + marks + rule(20, 344, 260, c.i, 2) + text(20, 368, 13, c.i, dates(d)) + (d.hookText ? text(20, 387, 13, c.i, d.hookText, { weight: 700 }) : "");
  },
  // 지원금: 영수증
  receipt(d, c) {
    const b = fit(d.main, 196, 92, { max: 34, lh: 1.16, most: 3 }), n = d.hook ? fit(d.hook.big, 196, 52, { f: "han", max: 46, most: 1 }) : null, y = 92 + b.height, teeth = Array.from({ length: 14 }, (_, i) => `l8.143 8 8.143-8`).join("");
    const rows = [["신청", d.when], ["기관", d.org]], base = n ? y + 74 : y + 14, bars = Array.from({ length: 46 }, (_, i) => ((d.n >>> (i % 29)) & 1 ? box(52 + i * 4.3, 316, 1 + (hash(d.main + i) % 3) * 0.9, 32, "#20242c") : "")).join("");
    return box(0, 0, 300, 400, c.b) + `<path d="M36 34h228v334${teeth.replace(/8\.143/g, "-8.143").replace(/-8\.143 -?8 -8\.143-8/g, "-8.143 8-8.143-8")}z" fill="#fff"/>` + text(150, 64, 12, "#5a6472", d.kind, { anchor: "middle", weight: 700 }) + `<path d="M52 76h196" stroke="#a9b1bd" stroke-dasharray="4 3"/>` + block(52, 86, b, "#171b22")
      + (n ? text(52, y + 20, 13, "#5a6472", d.hook.small || "혜택", { weight: 700 }) + text(248, y + 26 + n.size * 0.7, n.size, c.i === "#ffffff" ? c.b : c.a === "#ffffff" ? c.b : c.a, d.hook.big, { f: "han", anchor: "end" }) : "") + `<path d="M52 ${base + 10}h196" stroke="#a9b1bd" stroke-dasharray="4 3"/>` + rows.map(([k, v], i) => text(52, base + 31 + i * 19, 12, "#5a6472", k, { weight: 700 }) + text(248, base + 31 + i * 19, 12, "#171b22", short(v, 150, 12), { weight: 700, anchor: "end" })).join("") + bars;
  },
  // 채용과 활동: 목걸이 이름표
  tag(d, c) {
    const b = fit(d.main, 156, 78, { max: 28, lh: 1.16, most: 3 });
    return box(0, 0, 300, 400, c.b) + `<path d="M98 0h26l30 78h-12z M202 0h-26l-30 78h12z" fill="${c.a}"/>` + box(136, 70, 28, 22, c.i, 'rx="4"') + box(52, 86, 196, 270, "#fff", 'rx="12"') + box(130, 97, 40, 7, c.b, 'rx="3.5"') + shot(d.photo, 66, 114, 168, 112) + block(66, 238, b, "#171b22") + text(66, 340, 12, "#5a6472", short(d.org, 168, 12), { weight: 700 }) + text(150, 383, 14, c.i, dates(d), { anchor: "middle" });
  },
};
const DUO = [["#3f6fe8", "#0c1646", "#fff"], ["#d8457a", "#3a0a35", "#fff"], ["#2a9d82", "#06302f", "#fff"], ["#e2622b", "#4a0d1c", "#fff"], ["#8357d9", "#1e0f4f", "#fff"]];

// ---- 사진 고르기. 앞에 있는 낱말이 먼저다 ----
const TOPIC = [
  [/해양|항만|선박|수산|바다|인천항|카페리|조선업|어업|제주|부산/, "sea sunset pine"], [/환경|기후|탄소|농업|농장|식물|산림|수목|정원|생태|푸루미|신재생/, "forest valley mist meadow pine"], [/남이섬|겨울/, "snow pine"], [/해외|교환|국제|항공|여행|관광|유학|파견|KOTRA|무역|국외|글로벌|휴가/, "canal bridge canyon cliff"],
  [/음악|음원|공연|예술의전당|합창|국악|무용/, "stage neonman"], [/영상|영화|숏폼|필름|방송|MBC|CBS|미디어|제작단|크리에이터|시네마/, "neon neonman trail stage"], [/사진|SNS|콘텐츠|디자인|웹툰|브랜드|캐릭터|축제|게임/, "map facade wave2 neon"],
  [/반도체|NPU|인공지능|\bAI\b|로봇/i, "wave1 wave4 wave6 code"], [/개발(?!원)|소프트웨어|컴퓨터|코딩|프로그래밍|IT|디지털|데이터|SQL|DBA|클라우드|정보/i, "code laptop work desk"], [/월세|주거|주택|기숙|전세|생활관/, "house room"], [/전기|전력|에너지|한전|발전 |원자력|KPS/, "trail citynight night"],
  [/과학|연구|표준|우주/, "space night"], [/건축|건설|안전|도시/, "facade street office"], [/금융|은행|증권|보험|경제|회계|재무|투자|세무|생명|기업경영|저축|적금/, "skyline fog hall meeting"], [/창업|스타트업|아이디어/, "paper pencil coffee team"], [/기자|문학|문예|에세이|수기|신문|독서|논문/, "paper note typing pencil"],
  [/봉사|나눔|복지|사랑|멘토|서포터즈|동아리|크루|또래/, "team coffee canyon bridge"], [/공무원|국가직|행정|공공기관|공채/, "hall office street"], [/면접|취업|채용|인턴|신입/, "office meeting desk skyline"], [/영어|어학|외국어|한국어/, "canal note bridge"],
];
const PLAIN = { "교내 장학금": "note pencil hall typing desk peak cliff lake", 장학금: "cliff bridge pencil peak note valley lake", 공모전: "wave2 facade pencil trail wave5", 대외활동: "team canyon coffee bridge map", 자격증: "note pencil", "교육 지원": "laptop typing work note", "채용·인턴": "office skyline meeting desk citynight", 지원금: "coffee note skyline sea" };
const STYLE = { "교내 장학금": "paper type number arch half strip paper window", 장학금: "number half type arch full window", 공모전: "full type duo grid strip window number full", 대외활동: "full strip tag window duo half type", 자격증: "mark", "교육 지원": "type half strip window full", "채용·인턴": "half full tag type window duo", 지원금: "receipt number receipt type half" };

export function planOf(item) {
  const n = hash(`${item.t}|${item.org}`), pick = (list, k) => { const all = list.split(" "); return all[(n >>> k) % all.length]; };
  const topic = TOPIC.find(([words]) => words.test(item.t)) || TOPIC.find(([words]) => words.test(`${item.org === item.school ? "" : item.org || ""} ${(item.k || []).join(" ")}`));
  const photo = pick(topic?.[1] || PLAIN[item.cat] || PLAIN.장학금, 3), hook = splitHook(hookOf(item)), hookText = hook ? hookOf(item) : "", who = (item.st || []).length > 3 ? "누구나" : (item.st || []).join("·");
  let look = pick(STYLE[item.cat] || STYLE.장학금, 9);
  if (look === "number" && !(hook && /\d|전액/.test(hook.big) && hook.big.length < 9)) look = "type";
  if (/^wave/.test(photo) && /half|full|window|duo|tag/.test(look)) look = n % 3 ? "wave" : look === "duo" ? "wave" : look;
  if (look === "grid" && !/디자인|로고|아이디어|웹툰|보드게임|어워드/.test(item.t)) look = "type";
  return { ...titleOf(item), full: item.t, org: item.org || item.school || "", kind: item.cat, when: whenOf(item), who, hook, hookText, photo, look, n, color: COLORS[(/pencil|paper/.test(photo) && (n >>> 15) % COLORS.length === 2 ? 4 : n >>> 15) % COLORS.length] };
}
export const poster = (item) => { const d = planOf(item); return `<svg viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${LOOKS[d.look](d, d.color)}</svg>`; };
