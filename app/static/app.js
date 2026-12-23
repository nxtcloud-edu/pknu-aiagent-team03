// 내 에이전트 플랫폼의 화면 코드. dashboard.py의 JSON API를 부르는 클라이언트다.
// 새 기능은 먼저 dashboard.py에 API를 더하고, 여기서 그 API를 부른다.
// 화면은 엔진 이름을 따로 다루지 않는다. 엔진 목록은 /api/engines에서 받는다.
//
// 흐름: 처음에 /api/state로 지금 상태를 읽는다. 그 뒤로는 /api/events로 서버의 사건을 받아 화면에 옮긴다.

const $ = (id) => document.getElementById(id);

// 화면의 상태. 서버에서 받은 것을 한곳에 둔다.
const S = {
  engines: [],          // 엔진 목록(로그인 상태 포함)
  conversation: null,   // 지금 대화(메시지 포함)
  state: "idle",        // 서버가 열어 둔 엔진 세션의 상태
  engine: null,         // 그 세션의 엔진
  login: {},            // 엔진 이름 → 마지막 로그인 사건
};
let last = 0;           // 마지막으로 받은 사건 번호
let epoch = null;       // 서버를 켤 때마다 바뀌는 값. 바뀌면 처음부터 다시 읽는다
let answer = null;      // 지금 쓰는 중인 답 칸
let lastBubble = null;  // 가장 나중에 그린 코치의 말풍선
let turnRaw = "";       // 이번 차례에 받은 답 글(표시를 지우기 전). 기록을 저장한 답인지 보려고 모은다
const cards = {};       // 허락 카드: 번호 → 칸

// ---- 도구 ----

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    const error = new Error(data.error || res.statusText);
    error.status = res.status;               // 404처럼 상태에 따라 달리 다루려고 남긴다
    throw error;
  }
  return data;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, onclick, className) {
  const b = el("button", className || "", label);
  b.type = "button";
  b.onclick = onclick;
  return b;
}

const busy = () => S.state === "starting" || S.state === "busy";
const firstLine = (text) => (text || "").split("\n")[0].slice(0, 120);
const showError = (e) => add("note error", e.message);

// ---- 이름과 색 (custom/brand.json) ----

async function loadBrand() {
  const brand = await api("GET", "/api/brand");
  document.title = `${brand.name} — 수면·기상 코치`;
  $("brand-name").textContent = brand.name;
  $("brand").title = brand.tagline || "";        // 한 줄 소개는 로고에 마우스를 올리면 보인다
  window.BRAND_ACCENT = brand.accent;           // 강조색은 아침 테마에서만 쓴다(theme.js)
  if (window.DayTheme) DayTheme.apply();
}

// ---- 대화 글에서 표시 숨기기 ----
// 에이전트는 답에 `[기록 | 날짜=... | ...]`, `[코칭 | ...]` 표시를 적고, 앱 서버가 그 표시를 읽어 저장한다.
// 지난 실습의 `[할일 ...]` 표시도 같이 숨긴다. 스트리밍 중 아직 닫히지 않은 표시도 숨긴다.

const MARK_LINE = /^[ \t]*\[(?:할일\s+(?:등록|완료|예정|삭제)|(?:기록|코칭)\s*\|)[^\]\n]*\][ \t]*\n?/gm;
const MARK_INLINE = /\[(?:할일\s+(?:등록|완료|예정|삭제)|(?:기록|코칭)\s*\|)[^\]\n]*\]/g;
const MARK_OPEN = /\[(?:할일|(?:기록|코칭)\s*\|)[^\]\n]*$/;
const SAVE_MARK = /\[(?:기록|코칭)\s*\|/;      // 기록이나 코칭을 저장하는 표시가 든 답인가

function visible(text) {
  return (text || "").replace(MARK_LINE, "").replace(MARK_INLINE, "").replace(MARK_OPEN, "");
}

const hasSaveMark = (text) => SAVE_MARK.test(text || "");

// ---- 시각과 시간 말 다듬기: 서버가 계산한 값을 화면에 맞게 보여 준다 ----

const pointText = (p) => (p.day > 0 ? "다음날 " : "") + p.time;
const pointDate = (p) => new Date(`${p.date}T${p.time}:00`);
const shortDate = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}`;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

function weekdayOf(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return WEEKDAYS[new Date(y, m - 1, d).getDay()];
}

const dateLabel = (iso) => `${shortDate(iso)}(${weekdayOf(iso)})`;

function shiftDate(iso, days) {
  const [y, m, d] = iso.split("-").map(Number);
  const moved = new Date(y, m - 1, d + days);
  return `${moved.getFullYear()}-${String(moved.getMonth() + 1).padStart(2, "0")}-${String(moved.getDate()).padStart(2, "0")}`;
}

// 분을 "4시간 16분"처럼 쓴다.
function minutesText(total) {
  const minutes = Math.max(0, Math.round(total));
  const h = Math.floor(minutes / 60), m = minutes % 60;
  if (!h) return `${m}분`;
  return m ? `${h}시간 ${m}분` : `${h}시간`;
}

const hoursText = (hours) => minutesText(hours * 60);
const scoreWord = (score) => (score <= 2 ? "낮음" : score === 3 ? "보통" : "높음");

// ---- 데이브릿지 데이터: 서버가 계산한 값을 받아 둔다 (/api/daybridge/...) ----

const DAY = { today: null, records: [], summary: null };     // 서버에서 받은 최근 기록과 패턴 요약
const PLAN = { date: null, record: null, dirty: false };     // 오늘 플랜 탭이 보는 날, 그 날의 기록, 폼을 고치는 중인지

const recordOf = (iso) => DAY.records.find((r) => r.date === iso) || null;
const todayRecord = () => recordOf(DAY.today);

// 코칭 기준 취침: 기준 점수가 1~2점이면 "넉넉한 취침(9시간 숙면)", 아니면 "권장 취침(7시간 30분 숙면)"
const bedKey = (plan) => (plan.mode === "넉넉" ? "generous_bed" : "recommended_bed");
const bedLabel = (plan) => (plan.mode === "넉넉" ? "넉넉한 취침" : "권장 취침");
const targetHours = (plan) => (plan.mode === "넉넉" ? 9 : 7.5);

function showDayError(message) {
  for (const id of ["plan-error", "log-error"]) {
    $(id).hidden = !message;
    $(id).textContent = message || "";
  }
}

async function loadDay() {
  try {
    const [records, summary] = await Promise.all([api("GET", "/api/daybridge/records?days=14"), api("GET", "/api/daybridge/summary")]);
    DAY.today = records.today;
    DAY.records = records.records;
    DAY.summary = summary;
    if (!PLAN.date) PLAN.date = DAY.today;
    showDayError("");
    renderStreak();
    renderSide();
    renderLogPage();
    await loadPlanRecord(false);
    fillChipSlots();
  } catch (e) {
    showDayError(e.message);
  }
}

// 그 날의 기록을 찾아 카드를 그린다. 폼은 고치는 중이 아닐 때만(또는 force일 때) 다시 채운다.
async function loadPlanRecord(force) {
  const date = PLAN.date;
  let record = recordOf(date);
  if (!record && date !== DAY.today) {
    try {
      record = await api("GET", `/api/daybridge/records/${date}`);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  if (PLAN.date !== date) return;                  // 기다리는 사이에 다른 날을 골랐다
  PLAN.record = record;
  renderPlan();
  if (force || !PLAN.dirty) fillForm(record);
}

function planLine(r) {
  if (!r.plan) return "내일 기상 시각을 알려 주면 취침과 카페인 시각을 계산해요.";
  const { mode, score, bedtime } = r.plan;
  // 오늘 점수가 비어 있으면 서버가 전날 점수를 코칭 기준으로 쓴다. 그 사실을 먼저 알린다.
  const fromYesterday = r.plan.score_source === "전날";
  const head = fromYesterday ? `오늘 점수가 비어 있어서 전날(${shortDate(r.plan.score_date)}) 점수 ${score}점을 따라요. ` : "";
  const lead = fromYesterday ? "" : `상쾌함 ${score}점이라 `;
  if (mode === "넉넉") return `${head}${lead}넉넉한 취침(9시간 숙면) ${pointText(bedtime)} 기준으로 안내해요. 카페인 마감을 앞당기고 가벼운 저녁을 권해요.`;
  if (mode === "유지") return `${head}${lead}기본 공식으로 안내하고, 어제 잘 맞았던 패턴을 이어 가도록 권해요.`;
  return score ? `${head}${lead}기본 공식으로 안내해요.` : "상쾌함 점수가 없어 기본 공식으로 안내해요.";
}

// 작은 SVG를 만든다. 그림은 index.html 맨 위에 모아 둔 <symbol>을 가져다 쓴다.
function svgUse(symbol, className, viewBox) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  if (className) svg.setAttribute("class", className);
  svg.setAttribute("viewBox", viewBox || "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", `#${symbol}`);
  svg.append(use);
  return svg;
}

function mascot(extra) {
  const box = el("span", "mascot" + (extra ? ` ${extra}` : ""));
  box.setAttribute("aria-hidden", "true");
  box.append(svgUse("m-sun", "only-morning", "0 0 64 64"), svgUse("m-moon", "only-night", "0 0 64 64"));
  return box;
}

// ---- 연속 기록 일수 배지 (서버가 실제 기록 날짜로 센다) ----

function renderStreak() {
  const days = DAY.summary ? DAY.summary.streak : 0;
  for (const badge of document.querySelectorAll("[data-streak]")) {
    badge.hidden = !days;
    badge.textContent = days ? `🔥 연속 기록 ${days}일째` : "";
  }
}

// ---- 다음 마감: 카페인 마감 → 저녁 마감 → 목표 취침 → 기상 ----

function milestones(r) {
  if (!r || !r.plan || !r.calc) return [];
  return [
    { key: "caffeine", icon: "☕", label: "카페인 마감", point: r.plan.caffeine_cutoff },
    { key: "dinner", icon: "🍽️", label: "저녁 마감", point: r.plan.dinner_deadline },
    { key: "bed", icon: "🌙", label: "목표 취침", point: r.plan.bedtime },
    { key: "wake", icon: "⏰", label: "내일 기상", point: r.calc.wake },
  ].map((m) => ({ ...m, at: pointDate(m.point) }));
}

// 지금 이후의 가장 가까운 마감. 진행률은 앞 마감(첫 마감이면 그날 06:00)에서 이 마감까지 얼마나 왔는지다.
function nextMilestone(r, now) {
  const list = milestones(r);
  const index = list.findIndex((m) => m.at > now);
  if (index < 0) return null;
  const start = index > 0 ? list[index - 1].at : new Date(`${r.date}T06:00:00`);
  const span = list[index].at - start;
  const progress = span > 0 ? Math.min(1, Math.max(0, (now - start) / span)) : 0;
  return { ...list[index], index, progress, minutesLeft: (list[index].at - now) / 60000 };
}

function renderSide() {
  renderCheckChips();
  renderCountdown();
}

// 오늘 기록 체크: 점심, 카페인, 기상, 저녁, 점수. 입력된 것은 ✓, 아직이면 ·
function renderCheckChips() {
  const r = todayRecord();
  const items = [["점심", !!(r && r.lunch)], ["카페인", !!(r && r.caffeine.length)], ["기상", !!(r && r.wake)],
                 ["저녁", !!(r && r.dinner)], ["점수", !!(r && r.score !== null)]];
  $("check-chips").replaceChildren(...items.map(([label, done]) => el("span", `chip ${done ? "on" : "off"}`, `${label} ${done ? "✓" : "·"}`)));
}

function renderCountdown() {
  const box = $("countdown");
  box.replaceChildren();
  const r = todayRecord();
  if (!r || !r.plan) {
    box.append(el("p", "muted", "내일 기상 시각을 알려 주면 오늘의 마감을 계산해요."));
    return;
  }
  const next = nextMilestone(r, new Date());
  if (!next) {
    box.append(el("p", "muted", "오늘의 마감이 모두 지났어요. 푹 쉬세요."));
    return;
  }
  const meter = el("div", "meter");
  const fill = el("span");
  fill.style.width = `${Math.round(next.progress * 100)}%`;
  meter.append(fill);
  box.append(el("div", "cd-label", `${next.icon} ${next.label}`), el("div", "cd-time", pointText(next.point)),
             el("span", "cd-left", `${minutesText(next.minutesLeft)} 남음`), meter);
}

// ---- 대화 속 "오늘 플랜에 반영됨" 카드 ----

function chipCard() {
  const r = todayRecord();
  if (!r || !r.plan) return null;
  const plan = r.plan, c = r.coaching;
  const dinner = c ? `${c.kind === "피하기" ? "피할 음식" : "추천 저녁"}: ${c.menu}` : "추천 저녁: 아직 없어요";
  const card = el("div", "reflect");
  const chips = el("div", "chips");
  for (const text of [`🌙 ${bedLabel(plan)} ${pointText(plan.bedtime)}`, `☕ 카페인 마감 ${pointText(plan.caffeine_cutoff)}`,
                      `🍽️ 저녁 마감 ${pointText(plan.dinner_deadline)}`, `🍲 ${dinner}`]) chips.append(el("span", "chip", text));
  const foot = el("div", "reflect-foot");
  foot.append(el("span", "", "✓ 오늘 플랜에 반영됨"), button("오늘 플랜 보기 →", () => showTab("plan")));
  card.append(chips, foot);
  return card;
}

function addChipSlot(bubble) {
  if (!bubble || !bubble.col || bubble.col.querySelector(".chips-slot")) return;
  bubble.col.append(el("div", "chips-slot"));
  fillChipSlots();
}

function fillChipSlots() {
  if (!DAY.today) return;
  for (const slot of document.querySelectorAll(".chips-slot")) {
    slot.replaceChildren();
    const card = chipCard();
    if (card) slot.append(card);
  }
}

// ---- 오늘 플랜 탭 ----

function renderPlan() {
  const r = PLAN.record;
  $("plan-day-label").textContent = `(${PLAN.date})`;
  if ($("plan-date").value !== PLAN.date) $("plan-date").value = PLAN.date;
  renderBanner(r);
  renderTimeline(r);
  renderTiles(r);
  renderDinner(r);
  renderChecklist(r);
  renderCompare(r);
  $("plan-wake").textContent = r && r.wake ? r.wake : "-";
  renderStreak();
}

function renderBanner(r) {
  const plan = r && r.plan;
  const fromYesterday = plan && plan.score_source === "전날";
  $("plan-headline").textContent = !plan ? "내일 기상 시각을 알려 주면 오늘 플랜을 만들어요"
    : plan.mode === "넉넉" ? (fromYesterday ? "어제보다 가벼운 아침을 준비해요!" : "오늘은 넉넉하게 쉬어 가요!")
    : plan.mode === "유지" ? "어제처럼 개운한 아침을 이어 가요!" : "오늘도 가볍게 하루를 마무리해요!";
  const badges = $("plan-badges");
  badges.replaceChildren();
  const streak = el("span", "badge streak");
  streak.dataset.streak = "";
  badges.append(streak);
  if (plan) {
    badges.append(el("span", "badge teal", `코칭 기준 · ${bedLabel(plan)} ${pointText(plan.bedtime)}`));
    const when = fromYesterday ? (PLAN.date === DAY.today ? "어제" : "전날") : (PLAN.date === DAY.today ? "오늘" : "당일");
    badges.append(el("span", "badge", plan.score ? `${when} 상쾌함 ${plan.score}점 (${scoreWord(plan.score)})` : "상쾌함 점수 없음"));
  }
  $("plan-line").textContent = r ? planLine(r) : "이 날의 기록이 아직 없어요. 아래에 입력하거나 대화 탭에서 알려 주세요.";
}

function renderTimeline(r) {
  const list = milestones(r);
  const now = new Date();
  const isToday = PLAN.date === DAY.today;
  const next = isToday ? nextMilestone(r, now) : null;
  const items = list.length ? list : [["☕", "카페인 마감"], ["🍽️", "저녁 마감"], ["🌙", "목표 취침"], ["⏰", "내일 기상"]]
    .map(([icon, label]) => ({ icon, label, key: "none", point: null }));
  $("plan-timeline").replaceChildren(...items.map((m, index) => {
    const li = el("li", (m.key === "bed" ? "coach " : "") + (next && next.index === index ? "next " : "") + (isToday && m.at && m.at < now ? "past" : ""));
    const label = m.key === "bed" ? bedLabel(r.plan) : m.label;
    const when = !m.point ? "-" : m.key === "bed" ? `${m.point.time} (코칭 기준)` : m.point.time;
    li.append(el("span", "node", m.icon), el("b", "", label), el("span", "when", when));
    return li;
  }));
}

// 시각 카드 한 장
function tile(className, label, time, subs, extra) {
  const card = el("div", `tcard ${className || ""}`.trim());
  card.append(el("span", "t-label", label), time);
  for (const sub of subs) card.append(sub);
  for (const node of extra || []) card.append(node);
  return card;
}

function timeNode(point) {
  const node = el("span", "t-time", point ? point.time : "-");
  if (point && point.day > 0) node.prepend(el("small", "t-day", "다음날"));
  return node;
}

function renderTiles(r) {
  const plan = r && r.plan, calc = r && r.calc;
  const sub = (text, className) => el("span", className || "t-sub", text);
  const key = plan ? bedKey(plan) : null;
  const who = plan && plan.score_source === "전날" ? "어제" : "오늘";
  const tiles = [];

  const generous = tile(key === "generous_bed" ? "basis" : "", "🌙 넉넉한 취침", timeNode(calc && calc.generous_bed),
                        [sub("9시간 숙면"), sub(`잠드는 시간 15분 포함${plan && plan.mode === "넉넉" ? ` · ${who} 피곤해서 추천` : ""}`)]);
  if (key === "generous_bed") generous.prepend(sub("코칭 기준", "t-tag"));
  tiles.push(generous);

  const recommended = tile(key === "recommended_bed" ? "basis" : "", "🛏️ 권장 취침", timeNode(calc && calc.recommended_bed),
                           [sub("7시간 30분 숙면"), sub("잠드는 시간 15분 포함 · 평소 적정량")]);
  if (key === "recommended_bed") recommended.prepend(sub("코칭 기준", "t-tag"));
  tiles.push(recommended);

  // 취침 마지노선: 은은한 코랄 경고. 지금이 마지노선을 넘겼으면 문구가 바뀐다.
  const latest = tile("latest", "취침 마지노선", timeNode(calc && calc.latest_bed), [
    sub("⚠️ 좀비 모드 주의보", "zombie"),
    sub(latestAlarm(r), "alarm"),
  ]);
  latest.querySelector(".t-label").prepend(svgUse("i-battery", "battery"));      // 배터리 방전 아이콘
  tiles.push(latest);

  const adjusted = plan && plan.mode === "넉넉";
  const base = (name) => (calc ? calc[name].time : "-");
  tiles.push(tile("", "☕ 카페인 마감", timeNode(plan && plan.caffeine_cutoff), [sub("취침 8시간 전")],
                  adjusted ? [sub(`점수 반영으로 앞당겼어요 (기본 ${base("caffeine_cutoff")})`, "adjust")] : []));
  tiles.push(tile("", "🍽️ 저녁 마감", timeNode(plan && plan.dinner_deadline), [sub("취침 3시간 전")],
                  adjusted ? [sub(`점수 반영으로 앞당겼어요 (기본 ${base("dinner_deadline")})`, "adjust")] : []));
  $("plan-tiles").replaceChildren(...tiles);
}

// 마지노선 카드의 문구. 오늘 플랜을 보는 중이고 지금이 마지노선을 넘겼다면 눈 감으라고 알린다.
function latestAlarm(r, now) {
  const calc = r && r.calc;
  const moment = now || new Date();
  if (calc && PLAN.date === DAY.today && moment > pointDate(calc.latest_bed) && moment < pointDate(calc.wake)) {
    return "🚨 지금이라도 눈 감는 게 이득이에요!";
  }
  return "최소 6시간 수면 · 이때도 못 자면 내일 아침 지장 있어요!";
}

function renderDinner(r) {
  const box = $("plan-dinner");
  box.replaceChildren();
  const c = r && r.coaching;
  box.append(svgUse("i-bowl", "bowl", "0 0 64 64"));
  const body = el("div", "dinner-body");
  if (!c) {
    body.append(el("b", "", "아직 저녁 추천이 없어요"), el("p", "", "대화 탭에서 \"오늘 저녁 뭐 먹을까?\"라고 물어보세요."));
    box.append(body);
    return;
  }
  body.append(el("b", "", c.kind === "피하기" ? `오늘 피할 음식: ${c.menu}` : `추천 저녁 메뉴: ${c.menu}`), el("p", "", c.reason));
  const tags = el("div", "tags");
  if (r.plan && r.plan.mode === "넉넉") tags.append(el("span", "tag soft", "가벼운 저녁 권장"));
  if (c.avoid) tags.append(el("span", "tag avoid", `피할 음식: ${c.avoid}`));
  if (tags.children.length) body.append(tags);
  box.append(body);
}

// 수면 체크리스트: 체크 상태는 이 브라우저에 날짜별로 저장한다.
const checkKey = () => `daybridge-check-${DAY.today}`;

function checkState() {
  try { return JSON.parse(localStorage.getItem(checkKey()) || "{}"); } catch (e) { return {}; }
}

function renderChecklist(r) {
  const plan = r && r.plan;
  const state = checkState();
  const dinner = plan ? `${plan.dinner_deadline.time} 전 가벼운 저녁` : "저녁 마감 전 가벼운 저녁";
  const items = [["caffeine", "카페인 마감 지키기"], ["dinner", dinner], ["phone", "취침 30분 전 폰 멀리하기"]];
  $("plan-checklist").replaceChildren(...items.map(([id, text]) => {
    const li = el("li");
    const label = el("label");
    const box = el("input");
    box.type = "checkbox";
    box.checked = !!state[id];
    box.onchange = () => {
      const next = checkState();
      next[id] = box.checked;
      try { localStorage.setItem(checkKey(), JSON.stringify(next)); } catch (e) { /* 저장하지 못해도 이번 화면에서는 체크된다 */ }
    };
    label.append(box, el("span", "", text));
    li.append(label);
    return li;
  }));
}

// 어제와 비교: 전날의 실제 수면 시간과 점수, 오늘 목표 수면 시간
function renderCompare(r) {
  const box = $("plan-compare");
  box.replaceChildren();
  const label = PLAN.date === DAY.today ? "어제" : "전날";
  const before = recordOf(shiftDate(PLAN.date, -1));
  if (!before) {
    box.append(el("p", "cmp-note", `${label} 기록이 없어요. 기록이 쌓이면 ${label}와 비교해 드려요.`));
    return;
  }
  const slept = before.sleep ? before.sleep.hours : null;
  const plan = r && r.plan;
  const left = el("div", "cmp-box");
  left.append(el("small", "", label), el("b", "", `${before.score ? `${before.score}점` : "점수 없음"} · ${slept !== null ? `${hoursText(slept)} 수면` : "수면 기록 없음"}`));
  const right = el("div", "cmp-box goal");
  right.append(el("small", "", "오늘 목표"), el("b", "", plan ? hoursText(targetHours(plan)) : "-"));
  const row = el("div", "cmp-row");
  row.append(left, el("span", "cmp-arrow", "→"), right);
  box.append(row);
  if (slept !== null && plan) {
    const diff = targetHours(plan) * 60 - slept * 60;
    box.append(el("div", "cmp-chip", diff > 0 ? `+${minutesText(diff)} 더 확보` : diff < 0 ? `${minutesText(-diff)} 덜 자도 충분해요` : `${label}와 같은 수면 시간이에요`));
  } else {
    box.append(el("p", "cmp-note", slept === null ? `${label} 실제 수면 시간(기상·취침 시각)이 없어 비교하지 못했어요.` : "기상 시각을 알려 주면 목표와 비교해요."));
  }
}

// ---- 오늘 플랜 탭: 입력·수정 폼 ----

function caffeineRow(kind, time) {
  const row = el("div", "caffeine-row");
  const name = el("input");
  name.type = "text";
  name.maxLength = 30;
  name.placeholder = "종류 (예: 아메리카노)";
  name.value = kind || "";
  name.setAttribute("aria-label", "카페인 종류");
  const at = el("input");
  at.type = "time";
  at.value = time || "";
  at.setAttribute("aria-label", "마신 시각");
  const remove = button("삭제", () => { row.remove(); PLAN.dirty = true; }, "link");
  row.append(name, at, remove);
  return row;
}

function fillForm(r) {
  $("f-lunch").value = r ? r.lunch : "";
  $("f-dinner").value = r ? r.dinner : "";
  $("f-wake").value = r ? r.wake : "";
  $("f-bed").value = r ? r.actual_bed : "";
  $("f-score").value = r && r.score ? String(r.score) : "";
  $("f-nap").checked = !!(r && r.nap);
  $("f-exercise").checked = !!(r && r.exercise);
  $("f-caffeine").replaceChildren(...((r && r.caffeine) || []).map((c) => caffeineRow(c.kind, c.time)));
  $("f-coach-kind").value = r && r.coaching ? r.coaching.kind : "";
  $("f-coach-menu").value = r && r.coaching ? r.coaching.menu : "";
  $("f-coach-reason").value = r && r.coaching ? r.coaching.reason : "";
  $("f-coach-avoid").value = r && r.coaching && r.coaching.avoid ? r.coaching.avoid : "";
  PLAN.dirty = false;
  setPlanMessage("");
}

function setPlanMessage(text, isError) {
  $("plan-msg").textContent = text;
  $("plan-msg").classList.toggle("error", !!isError);
}

// 폼의 값을 API가 받는 꼴로 바꾼다. 틀린 곳이 있으면 Error로 알린다.
function readForm() {
  const caffeine = [];
  for (const row of $("f-caffeine").children) {
    const [kind, time] = row.querySelectorAll("input");
    if (!kind.value.trim() && !time.value) continue;
    if (!kind.value.trim() || !time.value) throw new Error("카페인은 종류와 마신 시각을 모두 적어 주세요.");
    caffeine.push({ kind: kind.value.trim(), time: time.value });
  }
  const kind = $("f-coach-kind").value, menu = $("f-coach-menu").value.trim(), reason = $("f-coach-reason").value.trim();
  const avoid = $("f-coach-avoid").value.trim();
  return {
    lunch: $("f-lunch").value.trim(), dinner: $("f-dinner").value.trim(), caffeine,
    wake: $("f-wake").value, actual_bed: $("f-bed").value, nap: $("f-nap").checked, exercise: $("f-exercise").checked,
    score: $("f-score").value ? Number($("f-score").value) : null,
    coaching: kind || menu || reason || avoid ? { kind, menu, reason, ...(avoid ? { avoid } : {}) } : null,
  };
}

$("plan-form").onsubmit = async (event) => {
  event.preventDefault();
  $("plan-save").disabled = true;
  try {
    await api("POST", `/api/daybridge/records/${PLAN.date}`, readForm());
    PLAN.dirty = false;
    await loadDay();
    fillForm(PLAN.record);
    setPlanMessage("저장했어요. 시각을 다시 계산했어요.");
  } catch (e) {
    setPlanMessage(e.message, true);
  } finally {
    $("plan-save").disabled = false;
  }
};

for (const id of ["f-lunch", "f-dinner", "f-wake", "f-bed", "f-score", "f-nap", "f-exercise", "f-coach-kind", "f-coach-menu", "f-coach-reason", "f-coach-avoid", "f-caffeine"]) {
  $(id).addEventListener("input", () => { PLAN.dirty = true; });
  $(id).addEventListener("change", () => { PLAN.dirty = true; });
}
$("f-caffeine-add").onclick = () => { $("f-caffeine").append(caffeineRow("", "")); PLAN.dirty = true; };

$("plan-date").onchange = () => {
  if (PLAN.dirty && !confirm("저장하지 않은 입력이 사라집니다. 다른 날을 볼까요?")) { $("plan-date").value = PLAN.date; return; }
  PLAN.date = $("plan-date").value || DAY.today;
  PLAN.dirty = false;
  loadPlanRecord(true).catch((e) => showDayError(e.message));
};

function openPlan(date) {
  PLAN.date = date;
  PLAN.dirty = false;
  showTab("plan");
  loadPlanRecord(true).catch((e) => showDayError(e.message));
}

// 오늘 플랜 탭 안내 줄의 "?" 버튼: 설명을 접고 편다
$("plan-help").onclick = () => {
  const open = $("plan-tip").hidden;
  $("plan-tip").hidden = !open;
  $("plan-help").setAttribute("aria-expanded", String(open));
};

// 내일 기상 목표: 직접 고치거나, 대화에서 고친다
$("plan-wake-edit").onclick = () => {
  $("plan-form-card").open = true;
  $("plan-form-card").scrollIntoView({ behavior: "smooth", block: "start" });
  $("f-wake").focus({ preventScroll: true });
};

$("plan-wake-chat").onclick = () => {
  showTab("chat");
  const input = $("text");
  input.value = "내일 기상 시각 바꿀래: ";
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
};

// ---- 기록·패턴 탭: 점수 추이, 최근 기록, 패턴 요약 ----

// 점수와 일수(예: 평균 2.0점(1일))는 줄바꿈으로 쪼개지지 않게 묶는다.
function nowrapped(text) {
  const out = document.createDocumentFragment();
  const re = /(?:평균 )?\d+(?:\.\d+)?점(?:\(\d+일\))?/g;
  let from = 0, found;
  while ((found = re.exec(text))) {
    if (found.index > from) out.append(text.slice(from, found.index));
    out.append(el("span", "nw", found[0]));
    from = found.index + found[0].length;
  }
  if (from < text.length) out.append(text.slice(from));
  return out;
}

const GRAPH_DAYS = 7;       // 그래프는 최근 7일만 보여 준다. 막대가 넓어야 점수 차이가 한눈에 보인다

function renderTrend() {
  const box = $("trend");
  box.replaceChildren();
  const byDate = new Map(DAY.records.map((r) => [r.date, r]));
  for (let back = GRAPH_DAYS - 1; back >= 0; back--) {
    const date = shiftDate(DAY.today, -back);
    const score = (byDate.get(date) || {}).score || 0;
    const col = el("div", "bar-col" + (score ? ` s${score}` : " empty"));
    col.title = score ? `${shortDate(date)} 상쾌함 ${score}점` : `${shortDate(date)} 점수 없음`;
    const bar = el("div", `bar s${score}`);
    bar.style.height = `${score * 20}%`;                 // 1점 20% ~ 5점 100%
    const track = el("div", "bar-track");
    track.append(bar);
    col.append(el("span", "bar-stars", "★".repeat(score)), el("span", "bar-value", score ? `${score}점` : "-"), track,
               el("span", "bar-label", dateLabel(date)));
    box.append(col);
  }
}

function recordItem(r) {
  const li = el("li", "day-item");
  const caffeine = r.caffeine.length ? r.caffeine.map((c) => c.time).join(", ") : "없음";
  const parts = [`점심: ${r.lunch || "-"}`, `저녁: ${r.dinner || "-"}`, `카페인: ${caffeine}`, `기상: ${r.wake || "-"}`];
  if (r.actual_bed) parts.push(`실제 취침: ${r.actual_bed}`);
  li.append(el("span", "d-date", `${shortDate(r.date)} (${weekdayOf(r.date)})`),
            el("span", `score s${r.score || 0}`, r.score ? `상쾌함 ${r.score}점` : "점수 없음"),
            el("span", "d-arrow", "→"), el("span", "d-text", parts.join(" · ")),
            button("수정", () => openPlan(r.date), "link"));
  return li;
}

// 내 수면 패턴 요약 2×2: 실제 저장된 기록으로 서버가 집계한 문장을 보여 준다.
const PATTERN_CARDS = [
  { icon: "☕", title: "카페인 컷오프", keys: ["late_caffeine"] },
  { icon: "🌙", title: "취침 타이밍", keys: ["late_bed"] },
  { icon: "👟", title: "운동 & 활동", keys: ["exercise", "nap"] },
  { icon: "🍲", title: "저녁 식사", keys: ["light_dinner"] },
];

function patternSentence(summary, keys) {
  for (const key of keys) {
    const found = summary.patterns.find((p) => p.key === key);
    if (found && found.sentence) return found.sentence;
  }
  return null;
}

function renderPatterns(summary) {
  $("pattern-grid").replaceChildren(...PATTERN_CARDS.map((card) => {
    const box = el("div", "pcard");
    const text = el("p");
    const sentence = patternSentence(summary, card.keys);
    if (sentence) text.append(nowrapped(sentence)); else text.textContent = "기록이 더 쌓이면 알려 드릴게요.";
    box.append(el("div", "p-icon", card.icon), el("h4", "", card.title), text);
    return box;
  }));
}

// 평균 배지: 기록이 7일을 채우지 못했으면 "최근 7일"이라고 하지 않는다.
function averageText(s) {
  if (!s.scored) return "아직 점수가 없어요";
  return `${s.records >= s.days ? `최근 ${s.days}일` : "최근 기록"} 평균 ${Number(s.average_score).toFixed(1)}점`;
}

function renderLogPage() {
  renderTrend();
  const recent = DAY.records.slice(0, 3);                    // 서버가 새 날짜부터 주므로 앞의 3일이 최근 3일이다
  $("day-records").replaceChildren(...recent.map(recordItem));
  if (!recent.length) $("day-records").append(el("li", "muted", "기록이 없어요."));
  renderPatterns(DAY.summary);
  const avg = $("log-avg");
  avg.replaceChildren(nowrapped(averageText(DAY.summary)));
  avg.hidden = false;
}

$("day-reset").onclick = () => {
  if (!confirm("모든 기록을 지우고 예시 3일치로 되돌립니다. 계속할까요?")) return;
  api("POST", "/api/daybridge/reset", { confirm: true }).then(() => { PLAN.dirty = false; }).catch(showError).finally(() => loadDay());
};

// ---- 탭: 대화, 오늘 플랜, 기록·패턴 ----

const TABS = ["chat", "plan", "log"];

function showTab(name) {
  for (const tab of TABS) {
    $("page-" + tab).hidden = tab !== name;
    $("tab-" + tab).setAttribute("aria-selected", String(tab === name));
  }
  history.replaceState(null, "", "#" + name);      // 새로 고쳐도 보던 탭이 남는다
  window.scrollTo({ top: 0 });
  if (name === "chat") scrollDown();
  else loadDay();
}

for (const tab of TABS) $("tab-" + tab).onclick = () => showTab(tab);

// 대화 탭의 빠른 질문: 누르면 입력창에 들어간다(보내지는 않는다)
for (const chip of document.querySelectorAll("[data-quick]")) {
  chip.onclick = () => {
    $("text").value = chip.dataset.quick;
    $("text").focus();
    autosize();
  };
}

function autosize() {
  const box = $("text");
  box.style.height = "auto";
  box.style.height = `${Math.min(box.scrollHeight, 140)}px`;
}

// ---- 설정 팝오버: 화면 테마와 엔진 연결 ----
// 상태 배지와 "설정" 버튼 어느 쪽을 눌러도 같은 팝오버가 열린다. X 버튼, 바깥 클릭, Esc로 닫는다.

let settingsTrigger = null;

function openSettings(open, trigger) {
  $("settings").hidden = !open;
  for (const id of ["status", "settings-open"]) $(id).setAttribute("aria-expanded", String(open));
  if (open) {
    settingsTrigger = trigger || $("settings-open");
    loadEngines().catch(showError);                // 로그인 상태를 새로 읽는다
    $("settings-close").focus();
  } else if (settingsTrigger) {
    settingsTrigger.focus();
  }
}

for (const id of ["status", "settings-open"]) $(id).onclick = (event) => openSettings($("settings").hidden, event.currentTarget);
$("settings-close").onclick = () => openSettings(false);
document.addEventListener("keydown", (event) => { if (event.key === "Escape" && !$("settings").hidden) openSettings(false); });
document.addEventListener("click", (event) => {
  // 눌린 자리가 팝오버 안인지는 사건이 시작될 때의 경로로 본다(눌러서 카드가 다시 그려져도 안 닫힌다)
  if ($("settings").hidden || event.composedPath().includes($("settings")) || event.target.closest("#status, #settings-open")) return;
  openSettings(false);
});

// 테마 토글 (theme.js)
function syncThemeToggle() {
  const mode = window.DayTheme ? DayTheme.mode() : "auto";
  for (const b of document.querySelectorAll("[data-theme-mode]")) b.setAttribute("aria-pressed", String(b.dataset.themeMode === mode));
}

for (const b of document.querySelectorAll("[data-theme-mode]")) b.onclick = () => window.DayTheme && DayTheme.set(b.dataset.themeMode);
document.addEventListener("themechange", syncThemeToggle);
syncThemeToggle();

// 남은 시간은 30초마다 다시 센다
setInterval(() => {
  if (!DAY.today) return;
  renderCountdown();
  if (!$("page-plan").hidden && PLAN.date === DAY.today) { renderTimeline(PLAN.record); renderTiles(PLAN.record); }
}, 30000);

// ---- 탭 줄: 스크롤해서 위에 붙으면 얇은 막대를 깐다 ----

function markStuckTabbar() {
  const bar = document.querySelector(".tabbar");
  bar.classList.toggle("stuck", bar.getBoundingClientRect().top <= 0 && window.scrollY > 0);
}

window.addEventListener("scroll", markStuckTabbar, { passive: true });
// ---- 맨 아래: 피드백 보내기 (POST /api/feedback) ----

function setFeedbackMessage(text, isError) {
  $("fb-msg").textContent = text;
  $("fb-msg").classList.toggle("error", !!isError);
}

// 폼의 값을 API가 받는 꼴로 바꾼다. 내용이 비었으면 Error로 알린다.
function readFeedback(form) {
  const kind = form.querySelector('input[name="fb-kind"]:checked');
  const rating = form.querySelector('input[name="fb-rating"]:checked');
  const message = $("fb-message").value.trim();
  if (!message) throw new Error("피드백 내용을 적어 주세요.");
  return { kind: kind ? kind.value : "불편·버그", rating: rating ? Number(rating.value) : null, message, contact: $("fb-contact").value.trim() };
}

let feedbackSending = false;      // 보내는 중에는 다시 누르지 못하게 한다

$("feedback-form").onsubmit = async (event) => {
  event.preventDefault();
  if (feedbackSending) return;
  let body;
  try {
    body = readFeedback($("feedback-form"));
  } catch (e) {
    $("fb-message").setAttribute("aria-invalid", "true");
    $("fb-message").focus();
    return setFeedbackMessage(e.message, true);
  }
  $("fb-message").removeAttribute("aria-invalid");
  feedbackSending = true;
  $("fb-send").disabled = true;
  setFeedbackMessage("보내는 중이에요…");
  try {
    await api("POST", "/api/feedback", body);
    $("feedback-form").reset();
    setFeedbackMessage("");
    $("feedback-form").hidden = true;
    $("fb-done").hidden = false;
  } catch (e) {
    setFeedbackMessage(e.message, true);
  } finally {
    feedbackSending = false;
    $("fb-send").disabled = false;
  }
};

$("fb-message").addEventListener("input", () => { $("fb-message").removeAttribute("aria-invalid"); setFeedbackMessage(""); });
$("fb-again").onclick = () => {
  $("fb-done").hidden = true;
  $("feedback-form").hidden = false;
  $("fb-message").focus();
};

// ---- 엔진 세션의 상태 ----

const STATE = { idle: "대기 중", starting: "연결하는 중", ready: "준비됨", busy: "답을 쓰는 중", error: "오류" };

function setStatus(data) {
  const changed = data.state !== S.state || data.engine !== S.engine;
  S.state = data.state;
  S.engine = data.engine;
  const label = STATE[S.state] || S.state;
  $("status").textContent = S.engine ? `${S.engine} · ${label}` : label;
  $("status").dataset.state = S.state;
  $("send").disabled = busy();
  $("new-chat").disabled = busy();
  $("legacy-new").disabled = busy();
  if (changed) renderEngines();
}

// ---- 엔진 카드: 로그인 상태, 로그인, 연결 ----

async function loadEngines() {
  S.engines = (await api("GET", "/api/engines")).engines;
  renderEngines();
}

function loginBadge(e) {
  if (!e.installed) return ["설치 안 됨", "need"];
  if (e.loggedIn === true) return ["로그인됨", "ok"];
  if (e.loggedIn === false) return ["로그인 필요", "need"];
  return ["알 수 없음", ""];
}

function renderEngines() {
  const list = $("engine-list");
  list.innerHTML = "";
  if (!S.engines.length) list.append(el("p", "muted small", "엔진 목록을 읽는 중…"));
  const current = S.conversation && S.conversation.engine;
  for (const e of S.engines) {
    const card = el("div", "engine" + (e.name === current ? " current" : ""));
    const head = el("div", "engine-head");
    const connected = e.name === S.engine && (S.state === "ready" || S.state === "busy");
    const [text, tone] = connected ? ["준비됨", "ok"] : loginBadge(e);          // 지금 연결된 엔진은 "준비됨"
    head.append(el("span", "avatar", e.name.slice(0, 1).toUpperCase()), el("b", "", e.name), el("span", "badge " + tone, text));
    card.append(head);
    if (e.name === current) card.append(el("p", "muted small", "이 대화의 엔진"));

    const actions = el("div", "actions");
    const connect = button(connected ? "연결됨" : "연결",
                           () => api("POST", "/api/connect", { engine: e.name }).catch(showError));
    connect.disabled = connected || busy() || !e.installed || e.loggedIn === false;
    actions.append(connect);
    if (e.installed && e.loginMode !== "terminal" && e.loggedIn !== true) {
      actions.append(button("로그인", () => api("POST", `/api/login/${e.name}`).catch(showError), "ghost"));
    } else if (e.installed && e.loginMode === "terminal" && e.loggedIn !== true) {
      actions.append(el("code", "", e.loginCommand));
    } else if (e.installed && e.canLogout && e.loggedIn === true) {
      actions.append(button("로그아웃", () => api("POST", `/api/logout/${e.name}`).catch(showError), "link"));
    }
    card.append(actions);
    if (S.login[e.name]) card.append(loginBox(e.name, S.login[e.name]));
    list.append(card);
  }
}

// 로그인 상자: 주소(와 기기 코드)를 보여 주고, 코드 방식이면 받은 코드를 붙여 넣는다.
function loginBox(engine, event) {
  const box = el("div", "login-box");
  const cancel = () => button("취소", () => api("DELETE", `/api/login/${engine}`).catch(showError), "ghost");
  box.append(el("b", "", `${engine} 로그인`));
  switch (event.state) {
    case "started":
      box.append(el("div", "", "로그인 주소를 받는 중…"), cancel());
      break;
    case "waiting": {
      if (event.url) {
        const link = el("a", "", event.url);
        link.href = event.url;
        link.target = "_blank";
        box.append(el("div", "", "1. 이 주소를 열고 구독한 계정으로 로그인합니다."), link);
      }
      if (event.userCode) {
        box.append(el("div", "", "2. 주소의 화면에 이 코드를 넣습니다."), el("div", "code", event.userCode),
                   el("div", "muted small", "다 되면 이 상자가 저절로 바뀝니다."));
      }
      if (event.mode === "code") {
        box.append(el("div", "", "2. 로그인한 뒤 화면에 나온 코드를 복사해 붙여 넣습니다."));
        const input = el("input");
        input.placeholder = "코드 붙여 넣기";
        const row = el("div", "row");
        row.append(input, button("보내기", () => api("POST", `/api/login/${engine}/code`, { code: input.value }).catch(showError)));
        box.append(row);
      }
      box.append(cancel());
      break;
    }
    case "checking": box.append(el("div", "", "코드를 확인하는 중…")); break;
    case "done": box.append(el("div", "", "로그인했습니다. 이제 연결할 수 있습니다.")); break;
    case "logged_out": box.append(el("div", "", "로그아웃했습니다.")); break;
    case "cancelled": box.append(el("div", "", "로그인을 멈췄습니다.")); break;
    default: box.append(el("div", "", `로그인하지 못했습니다. ${event.message || ""}`));
  }
  return box;
}

// ---- 대화 기록 ----

function scrollDown() { $("log").scrollTop = $("log").scrollHeight; }

// 대화 칸에 말풍선을 더한다. 코치(agent)의 말풍선은 마스코트와 함께 놓고, 그 아래에 카드를 붙일 칸(col)을 둔다.
function add(className, text) {
  for (const p of $("log").querySelectorAll(".placeholder")) p.remove();
  const div = el("div", "msg " + className, text);
  if (className === "agent") {
    const col = el("div", "bubble-col");
    col.append(div);
    div.col = col;
    const row = el("div", "row agent");
    row.append(mascot(), col);
    $("log").append(row);
    lastBubble = div;
  } else {
    $("log").append(div);
  }
  scrollDown();
  return div;
}

// 대화를 처음부터 그린다.
function renderLog() {
  updateLegacyNote();
  $("log").innerHTML = "";
  answer = null;
  for (const id of Object.keys(cards)) delete cards[id];
  for (const m of S.conversation.messages) renderMessage(m);
  if (!$("log").children.length) {
    $("log").append(el("p", "placeholder", "왼쪽에서 엔진을 연결한 뒤, 점심과 카페인, 내일 기상 시각 같은 하루를 편하게 말해 주세요."));
  }
}

// 대화 기록의 메시지 하나(conversations.py의 꼴)를 그린다.
function renderMessage(m) {
  if (m.role === "user") return add("user", m.text);
  if (m.role === "preamble") return preambleNote(m);
  if (m.role === "note") return add(m.error ? "note error" : "note", m.text);
  if (m.role !== "agent") return;
  const bubble = add("agent", visible(m.text).trim() || "(저장한 기록이 있습니다)");
  if (hasSaveMark(m.text)) addChipSlot(bubble);                   // 기록을 저장한 답 아래에 "오늘 플랜에 반영됨" 카드
  const summary = [m.stopLabel, `엔진 ${m.engine}`, m.usage].filter(Boolean).join(" · ");
  const lines = [...(m.tools || []).map((t) => "도구 · " + t), ...(m.refused || []).map((t) => "거절 · " + t),
                 ...(m.notices || []).map((t) => "플랫폼 · " + t)];
  if (!lines.length) return add("note", summary);
  const details = el("details", "msg note");
  details.append(el("summary", "", `${summary} · 쓴 도구 ${(m.tools || []).length}개`), el("pre", "", lines.join("\n")));
  $("log").append(details);
}

// 플랫폼이 엔진에 보낸 안내. 눌러서 펼치면 실제로 간 글이 보인다.
function preambleNote(item) {
  const details = el("details", "msg note");
  const carried = item.history ? ` · 앞의 대화 ${item.history}개를 넣음` : "";
  details.append(el("summary", "", `플랫폼이 보낸 안내 · 엔진 ${item.engine}${carried}`), el("pre", "", item.text));
  $("log").append(details);
  scrollDown();
}

function permissionCard(event) {
  const card = el("div", "perm");
  const actions = el("div", "actions");
  actions.append(button("허락", () => api("POST", `/api/permissions/${event.id}`, { allow: true }).catch(showError)),
                 button("거절", () => api("POST", `/api/permissions/${event.id}`, { allow: false }).catch(showError), "ghost"));
  card.append(el("b", "", `허락 요청 · ${event.label}`), el("div", "detail", event.detail || ""), actions);
  $("log").append(card);
  scrollDown();
  cards[event.id] = card;
}

// ---- 서버의 사건을 화면에 옮긴다 ----

// 답을 쓰는 중인 차례의 사건. 대화 기록에는 차례가 끝나야 남으므로 그동안은 사건으로 그린다.
const LIVE = ["text", "tool", "permission", "permission_result", "rule", "rule_error", "notice"];

function renderLive(event) {
  switch (event.type) {
    case "text":
      if (!answer) { answer = add("agent", ""); answer.raw = ""; }
      answer.raw += event.text;
      turnRaw += event.text;
      answer.textContent = visible(answer.raw);
      scrollDown();
      return;
    case "tool": add("note", `도구 · ${event.label} · ${firstLine(event.detail)}`); break;
    case "permission": permissionCard(event); break;
    case "permission_result": {
      const card = cards[event.id];
      if (card) card.querySelector(".actions").textContent = event.timeout ? "답이 없어 거절함" : event.allow ? "허락함" : "거절함";
      return;
    }
    case "rule": add("note", `규칙(custom/rules.py) · ${event.allow ? "허락" : "거절"} · ${event.label} · ${firstLine(event.detail)}`); break;
    case "rule_error": add("note error", event.message); break;
    case "notice": add("note", `플랫폼 · ${event.text}`); break;
  }
  answer = null;   // 도구나 알림 뒤에 오는 글은 새 칸에 쓴다
}

// 지난 실습의 할 일 대화가 남아 있으면 "새 대화"로 시작하라고 알린다. 코칭 대화에 할 일 기록이 섞이지 않게 하려는 것이다.
const OLD_PRACTICE = /\[할일|할 일/;

function updateLegacyNote() {
  const messages = (S.conversation && S.conversation.messages) || [];
  const old = messages.some((m) => ["user", "agent", "note"].includes(m.role) && OLD_PRACTICE.test(m.text || ""));
  $("legacy-note").hidden = !old;
}

async function loadConversation(redraw) {
  S.conversation = await api("GET", "/api/conversation");
  if (redraw) renderLog();
  updateLegacyNote();
  renderEngines();
}

function handle(event) {
  if (LIVE.includes(event.type)) return renderLive(event);
  switch (event.type) {
    case "user": add("user", event.text); answer = null; turnRaw = ""; break;
    case "preamble": preambleNote(event); break;
    case "note": add(event.error ? "note error" : "note", event.text); loadConversation(false).catch(showError); break;
    case "todos": break;                       // 지난 실습의 할 일 사건. 화면에서는 쓰지 않는다
    case "daybridge": loadDay(); break;
    case "record_error": add("note error", event.message); break;
    case "done":
      if (lastBubble && hasSaveMark(turnRaw)) addChipSlot(lastBubble);     // 이번 답이 기록을 저장했다면 반영 카드를 붙인다
      add("note", `${event.stopLabel} · ${event.usage}`);
      answer = null;
      break;
    case "status":
      if (event.state === "error" && event.message) add("note error", `오류: ${event.message}`);
      setStatus(event);
      break;
    case "conversation": loadConversation(true).catch(showError); break;
    case "login":
      S.login[event.engine] = event;
      if (["done", "logged_out", "failed", "cancelled"].includes(event.state)) loadEngines().catch(showError);
      else renderEngines();
      break;
  }
}

async function poll() {
  while (true) {
    try {
      const data = await api("GET", `/api/events?after=${last}`);
      if (data.epoch !== epoch) { await start(); continue; }   // 서버를 다시 켰다. 처음부터 다시 읽는다
      for (const event of data.events) handle(event);
      last = data.last;
      setStatus(data);
    } catch (e) {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

// ---- 보내기, 새 대화 ----

$("composer").onsubmit = async (event) => {
  event.preventDefault();
  const text = $("text").value.trim();
  if (!text || busy()) return;
  try {
    await api("POST", "/api/prompt", { text });
    $("text").value = "";
    autosize();
  } catch (e) { showError(e); }
};

$("text").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {   // 한글을 조합하는 중에는 보내지 않는다
    event.preventDefault();
    $("composer").requestSubmit();
  }
});

$("text").addEventListener("input", autosize);

$("new-chat").onclick = () => api("POST", "/api/conversation/new").catch(showError);
$("legacy-new").onclick = $("new-chat").onclick;   // 같은 동작. 화면은 사건을 받아 다시 그린다

// ---- 시작 ----

// 서버의 지금 상태를 읽는다. 답을 쓰는 중인 차례가 있으면 그 사건부터 이어 그린다.
async function start() {
  const state = await api("GET", "/api/state");
  last = state.last;
  epoch = state.epoch;
  S.conversation = state.conversation;
  turnRaw = "";
  renderLog();
  for (const event of state.live) if (LIVE.includes(event.type)) renderLive(event);
  setStatus(state);
  renderEngines();
  loadEngines().catch(showError);   // 로그인 상태를 보는 데 시간이 걸려서 기다리지 않는다
  loadDay();
}

window.addEventListener("focus", () => loadDay());   // 다른 창에서 바꿨을 수 있다

showTab(TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "chat");
if (new URLSearchParams(location.search).has("settings")) openSettings(true);       // 주소에 ?settings를 붙이면 설정 팝오버를 연 채로 시작한다(화면 확인용)
if (new URLSearchParams(location.search).has("feedback")) { $("feedback").open = true; }   // ?feedback: 피드백 폼을 펼친 채로(화면 확인용)
loadBrand().catch(() => {});
start().catch(showError).finally(poll);
