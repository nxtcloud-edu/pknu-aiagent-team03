// 화면 계층. 내 정보를 서버에 보내고, 판별되어 돌아온 목록을 그린다. 판별은 여기서 하지 않는다.
import { poster } from "./poster.js";
import { icon } from "./icons.js";
import { backend, storeNote } from "./backend.js";
import { cut, foundIn, reasonOf } from "./search.js";

const $ = (id) => document.getElementById(id);
const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const drawn = (className, svg) => make("span", { className, innerHTML: svg });          // poster.js와 icons.js가 만든 그림만 넣는다. 포스터에 들어가는 공고의 글은 poster.js가 안전하게 바꾼다
const TEXTS = ["age", "region", "major", "field", "years", "grade", "gpa", "company", "career", "edu", "interests"];
const VERDICT = { ok: "조건 맞음", check: "확인 필요", later: "나중에 가능", no: "조건 안 맞음" };
const CAMPUS = "교내 장학금", FAV = "즐겨찾기", MISFIT = "안 맞는 것", ALL = "나에게 맞는 공고";
const LEAD = { 취업준비생: "채용과 인턴, 취업 지원금, 교육, 자격증을 골라 드립니다.", 직장인: "지원금과 세금 혜택, 교육, 자격증, 이직 공고를 골라 드립니다." };
const wordsOf = (text) => String(text || "").split(",").map((w) => w.trim()).filter(Boolean);
const dayName = (d) => (d ? `${+d.slice(5, 7)}월 ${+d.slice(8)}일` : "");

let me = {}, options, all = [], campus = null, today = "", ai = false, again;
let user = null, canLogin = false, wanted = null;                        // user: 로그인한 사람, wanted: 로그인하면 바로 즐겨찾기할 공고
let folded = false;                                                     // 내 조건을 태그로 접어 두었는지
const view = { tab: "home", cat: "", pick: "", day: "", month: "", q: "", sort: "fit" };

function say(text, bad) { $("note").hidden = !text; $("note").textContent = text || ""; $("note").className = "notice" + (bad ? " bad" : ""); }
const fail = (e) => say(e.message, true);

// ---- 메뉴. 넓은 화면에서는 위에, 휴대폰에서는 맨 아래에 놓인다 ----
const stroke = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const TABS = { home: ["홈", stroke("M4 11 12 4l8 7v9h-5.5v-5.500h-5V20H4z")], cal: ["마감 달력", stroke("M4 6h16v14H4zM4 10.500h16M8.500 3.500v4M15.500 3.500v4")], fav: [FAV, stroke("M12 4l2.500 5 5.500.8-4 3.900 1 5.500-5-2.600-5 2.600 1-5.500-4-3.900 5.500-.8z")], me: ["내 조건", stroke("M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4.500 20.500c.8-4 3.800-6 7.500-6s6.700 2 7.500 6")] };
function buildTabs() {
  $("tabs").replaceChildren(...Object.entries(TABS).map(([id, [name, svg]]) => { const b = make("button", { type: "button", id: "tab-" + id, onclick: () => go(id) }); b.append(drawn("", svg), name); return b; }));
  $("brand").onclick = () => go("home");
}
// 메뉴나 종류로 옮겨 간다. 고르던 것은 처음으로 돌리고 맨 위를 보여 준다
function go(tab, patch) { open(tab, patch); scrollTo(0, 0); }
// 메뉴를 옮길 때는 고르던 것을 처음으로 돌린다
function open(tab, patch = {}) { Object.assign(view, { cat: "", pick: "", day: "", q: "" }, patch); $("q").value = view.q; if (view.tab === "me" && tab !== "me") folded = began(); show(tab); }
function show(tab) {
  if (view.tab === "me" && tab !== "me") folded = began();
  view.tab = tab;
  for (const id of Object.keys(TABS)) id === tab ? $("tab-" + id).setAttribute("aria-current", "page") : $("tab-" + id).removeAttribute("aria-current");
  $("main").dataset.tab = tab;
  drawForm(); draw();
}

// ---- 내 정보 ----
function drawGrades() {
  $("grade").replaceChildren(make("option", { value: "", textContent: "고르기" }), ...Array.from({ length: +me.years || 4 }, (_, i) => make("option", { value: i + 1, textContent: `${i + 1}학년` })));
  if (+me.grade > +me.years) me.grade = "";
  $("grade").value = me.grade || "";
}

// 처음에는 꼭 필요한 칸만 묻는다. "내 조건" 메뉴에서는 모두 펼친다.
const BASIC = { 대학생: ["school", "grade"], 휴학생: ["school", "grade"], 취업준비생: ["region", "job"], 직장인: ["company", "job"] };
const forMe = (box) => !box.dataset.for || box.dataset.for.split(" ").includes(me.status);
function drawForm() {
  const wide = view.tab === "me";
  $("me-title").textContent = wide ? "내 조건" : "어떤 공고를 찾고 있나요?";
  $("brand-tagline").textContent = wide ? "많이 넣을수록 맞는 공고를 정확히 골라 드립니다." : LEAD[me.status] || "교내 장학금부터 공모전, 대외활동, 자격증까지 골라 드립니다.";
  for (const box of document.querySelectorAll("#me .fields > :not(.row)")) box.hidden = !forMe(box) || !(wide || BASIC[me.status].includes(box.querySelector("select,input,.picks").id));
  $("more").hidden = wide; $("fold").hidden = !wide; $("fold").parentNode.classList.toggle("wide", wide);
  $("job-label").textContent = me.status === "직장인" ? "어떤 일을 하나요" : "어떤 일을 하고 싶나요";
  for (const b of $("job").children) b.setAttribute("aria-pressed", b.textContent === me.job);
  for (const b of $("hot").children) b.setAttribute("aria-pressed", wordsOf(me.interests).includes(b.textContent));
  drawChips();
}

// 넣은 조건을 태그로 접어 보여 준다. 태그를 누르면 그 칸을 바로 고친다. 비어 있는 칸은 점선 태그로 알린다.
const CHIPS = [["status", "신분", (v) => v], ["age", "나이", (v) => `만 ${v}세`], ["region", "사는 곳", (v) => v], ["school", "대학교", (v) => v], ["major", "학과", (v) => v], ["field", "계열", (v) => v], ["grade", "학년", (v) => `${v}학년`], ["gpa", "평점", (v) => `평점 ${v}`],
  ["company", "회사 종류", (v) => v], ["career", "경력", (v) => `경력 ${v}년`], ["edu", "최종 학력", (v) => v], ["job", "직종", (v) => v], ["interests", "관심사", (v) => `관심사 ${wordsOf(v).join(", ")}`]];
const placeOf = (id) => (id === "status" ? $("who").querySelector(":checked") : id === "job" ? $("job").firstChild : id === "school" && !$("school-own").hidden ? $("school-own") : $(id));
function drawChips() {
  const chips = CHIPS.filter(([id]) => id === "status" || forMe($(id).closest(".fields > *"))).map(([id, name, show]) => {
    const value = String(me[id] ?? "").trim(), b = make("button", { type: "button", className: value ? "" : "none", textContent: value ? show(value) : `+ ${name} 넣기`, onclick: () => goTo(id) });
    if (value) b.setAttribute("aria-label", `${name} ${value}, 고치기`);
    return b;
  });
  $("chips").replaceChildren(...chips, make("button", { type: "button", id: "edit", textContent: "조건 고치기", onclick: () => goTo("status") }));
}
function goTo(id) { open("me"); placeOf(id)?.focus(); }                   // 내 조건 메뉴를 열고 그 칸으로 간다
const began = () => ["age", "region", "school", "major", "company", "job", "interests"].some((id) => String(me[id] ?? "").trim());   // 전에 넣은 조건이 있으면 접힌 채로 시작한다

let timer, turn = 0;
function change(patch) { Object.assign(me, patch); view.day = ""; drawForm(); clearTimeout(timer); timer = setTimeout(load, 200); }

// 빨리 여러 번 바꾸면 마지막 것만 그린다.
async function load() {
  const mine = ++turn;
  try {
    const found = await backend.match(me);
    if (mine !== turn) return;
    all = found.items; campus = found.campus; today = found.today;
    $("fresh").textContent = `${dayName(found.updated)}에 확인한 자료입니다.${found.auto ? " 날마다 저절로 다시 확인합니다." : ""}`;
    draw();
    clearTimeout(again);
    if (campus && campus.checking) again = setTimeout(load, 15_000);     // 서버가 학교 누리집을 확인하는 동안 새 내용을 기다린다
  } catch (e) { if (mine === turn) fail(e); }
}

// 대학교는 목록에서 고른다. 보이는 이름 그대로 가나다순으로 묶는다. 교내 자료를 아직 넣지 못한 학교에는 표시를 붙인다.
const OWN = "직접 입력";
function buildSchools() {
  const first = (name) => "ㄱㄱㄴㄷㄷㄹㅁㅂㅂㅅㅅㅇㅈㅈㅊㅋㅌㅍㅎ"[Math.floor((name.charCodeAt(0) - 0xac00) / 588)] || "기타";
  const group = (label, names) => { const g = make("optgroup", { label }); g.append(...names.map((v) => make("option", { value: v, textContent: `${options.labels[v] || v}${options.ready.includes(v) ? "" : " (교내 자료 준비 중)"}` }))); return g; };
  $("school").append(make("option", { value: "", textContent: "고르기" }),
    ...[...new Set(options.schools.map(first))].map((c) => group(c, options.schools.filter((s) => first(s) === c))), make("option", { value: OWN, textContent: "목록에 없음(직접 입력)" }));
  $("school").onchange = () => {
    const own = $("school").value === OWN;
    $("school-own").hidden = !own;
    // 전문대를 고르면 학교 종류를 맞춘다. 3년제이면 직접 바꾼다
    const college = options.colleges.includes($("school").value);
    if (!own && $("school").value && college === (me.years === "4")) { $("years").value = me.years = college ? "2" : "4"; drawGrades(); }
    change({ school: own ? $("school-own").value : $("school").value });
    if (own) $("school-own").focus();
  };
  $("school-own").oninput = () => change({ school: $("school-own").value });
}

// 내 정보를 입력칸에 채운다. 로그인해서 다른 사람의 정보로 바뀔 때도 쓴다.
function fillForm() {
  const listed = !me.school || options.schools.includes(me.school);
  $("school").value = listed ? me.school || "" : OWN;
  $("school-own").value = listed ? "" : me.school;
  $("school-own").hidden = listed;
  for (const input of $("who").querySelectorAll("input")) input.checked = input.value === me.status;
  if (!me.years) me.years = "4";
  for (const id of TEXTS) if (id !== "grade") $(id).value = me[id] ?? "";
  drawGrades();
}

// 11월부터 4월까지는 1학기, 5월부터 10월까지는 2학기 장학금을 신청한다. 학년은 그 학기를 기준으로 묻는다
function term(now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth() + 1;
  return m >= 11 ? `${y + 1}-1학기` : m <= 4 ? `${y}-1학기` : `${y}-2학기`;
}

function buildForm() {
  $("term").textContent = term();
  const fill = (id, list) => $(id).append(make("option", { value: "", textContent: "고르기" }), ...list.map((v) => make("option", { value: v, textContent: v })));
  fill("region", options.regions); fill("field", options.fields); fill("company", options.companies); fill("edu", options.edus);
  buildSchools();
  options.who.forEach((status, i) => {
    const input = make("input", { type: "radio", name: "status", value: status, id: "who-" + i, checked: status === me.status });
    input.onchange = () => change({ status });
    $("who").append(make("label", {}, input, status));
  });
  for (const id of TEXTS) {
    $(id).addEventListener("input", () => { me[id] = $(id).value; if (id === "years") drawGrades(); change({}); });
  }
  for (const job of options.jobs) $("job").append(make("button", { type: "button", textContent: job, onclick: () => change({ job: me.job === job ? "" : job }) }));
  for (const word of options.hot) $("hot").append(make("button", { type: "button", textContent: word, onclick() {
    const words = wordsOf(me.interests);
    $("interests").value = (words.includes(word) ? words.filter((w) => w !== word) : [...words, word]).join(", ");
    change({ interests: $("interests").value });
  } }));
  fillForm();
  $("me").onsubmit = (e) => e.preventDefault();
  $("more").onclick = () => goTo("age");
  $("fold").onclick = () => go("home");
  $("q").oninput = () => { view.q = $("q").value.trim(); only = ""; if (view.tab === "me") show("home"); else draw(); };
  $("sort").onchange = () => { view.sort = $("sort").value; draw(); };
}

// ---- 목록 ----
function dayLabel({ item, when }) {
  const md = (t) => `${+t.slice(5, 7)}.${+t.slice(8)}`;
  if (when.state === "soon") return ["접수 전", `${md(item.s)} 시작`, false];
  if (when.state === "open") return [when.days ? `D-${when.days}` : "오늘", `${md(item.e)} 마감`, when.days <= 7];
  if (when.state === "month") return [`${when.month}월`, when.now ? "이달 신청" : "신청", when.now];
  return item.school ? ["교내", "학교에 확인", false] : ["상시", "일정 확인", false];
}

// 즐겨찾기한 공고에 언제 알릴지 적는다. 알림은 마감 하루 전에 간다.
const nextDay = (d, n) => { const [y, m, day] = d.split("-").map(Number), t = new Date(y, m - 1, day + n); return [t.getFullYear(), String(t.getMonth() + 1).padStart(2, "0"), String(t.getDate()).padStart(2, "0")].join("-"); };
function bell({ item }) {
  if (item.e === today) return "오늘 마감합니다.";
  if (item.e === nextDay(today, 1)) return "내일 마감합니다.";
  if (!user || !user.alert) return "";
  return item.e > today ? `${dayName(nextDay(item.e, -1))}에 마감 알림을 보냅니다.` : "정해진 마감일이 없어 알림이 가지 않습니다. 날짜가 나오면 알립니다.";
}

const linkOf = (item) => (/^https?:\/\//.test(item.url || "") ? item.url : "");
const badge = (x) => {
  const n = x.checks.filter((c) => c.r === "check").length, other = !x.mine && x.verdict !== "no";    // other: 볼 수는 있지만 내 분야와 이어지지 않는 자격증
  const [tone, text] = other ? ["plain", "내 분야 아님"] : x.verdict === "check" ? ["", `확인할 것 ${n}개`] : [x.verdict === "ok" ? "ok" : "plain", VERDICT[x.verdict]];
  return make("span", { className: `badge ${tone}`, textContent: text });
};
// 신분이 맞는 것은 목록에 있는 공고가 모두 그러므로 적지 않는다
const fitsOf = (x) => [x.words.length && `${x.words.join(", ")} 분야와 이어집니다.`, ...x.checks.filter((c) => c.r === "ok" && c.about !== "status").map((c) => c.why)].filter(Boolean);

function starOf(x, after) {
  const star = make("button", { type: "button", className: "star", textContent: x.kept ? "★" : "☆", title: FAV });
  star.setAttribute("aria-pressed", x.kept);
  star.setAttribute("aria-label", `${x.item.t} ${FAV}`);
  star.onclick = async () => {
    if (canLogin && !user) { wanted = x.item.id; $("sheet").close(); return openBox(); }
    star.disabled = true;
    try { await backend.keep(x.item.id, !x.kept); x.kept = !x.kept; draw(); after?.(); } catch (e) { star.disabled = false; $("sheet").close(); fail(e); }
  };
  return star;
}

// 포스터. 기관에서 허락받은 파일(img)이 있으면 그것을 쓰고, 없으면 공고 내용으로 만든다
function posterOf(item) {
  const box = make("span", { className: "poster" }), own = () => { box.innerHTML = poster(item); };
  if (/^official\/[\w.-]+$/.test(item.img || "")) box.append(make("img", { src: item.img, alt: "", loading: "lazy", onerror: own })); else own();
  box.setAttribute("aria-hidden", "true");
  return box;
}

// 공고 카드. 포스터, 이름, 기관, 마감만 짧게 보여 주고, 누르면 자세한 창을 연다.
// 찾는 말은 굵은 색으로 짚고, 제목에 없으면 종류나 설명의 어디에 있는지 보여 준다
const marked = (text) => (view.q ? cut(text, view.q).map(([part, hit]) => (hit ? make("mark", { textContent: part }) : part)) : [text]);
function row(x) {
  const { item } = x, [big, small, soon] = dayLabel(x), reason = view.q ? reasonOf(item, view.q) : "", stop = x.checks.find((c) => c.r === "no" || c.r === "later");
  return make("article", { className: "item" }, posterOf(item),
    make("div", { className: "info" }, make("div", { className: "name" }, make("h3", {}, make("button", { type: "button", onclick: () => openSheet(x) }, ...marked(item.t))), starOf(x)), make("p", { className: "sub" }, ...marked([view.q && item.cat, item.org || "기관 확인"].filter(Boolean).join(" · "))), ...(reason ? [make("p", { className: "said" }, ...marked(reason))] : []), ...(stop ? [make("p", { className: "stop", textContent: stop.why })] : []),
      make("p", { className: "foot-line" }, make("b", { className: soon ? "soon" : "", textContent: big, title: small }), badge(x))));
}

// 자세한 창. 접수 기간, 기관, 내용을 표처럼 적고, 나와 맞는 점과 확인할 것, 참고를 이어서 보여 준다.
const lines = (checks) => make("ul", { className: "why" }, ...checks.map((c) => make("li", { className: c.r, textContent: c.why })));
const span = ({ item, when }) => (when.state === "month" ? `해마다 ${(item.m || [when.month]).map((n) => `${n}월`).join(", ")}에 신청합니다` : item.s && item.e ? `${dayName(item.s)} ~ ${dayName(item.e)}` : item.e ? `${dayName(item.e)}까지` : item.s ? `${dayName(item.s)}부터` : item.school ? "학교에 확인하세요" : "정해진 마감이 없습니다");
function openSheet(x) {
  const { item } = x, [big, , soon] = dayLabel(x), of = (...kinds) => x.checks.filter((c) => kinds.includes(c.r)), url = linkOf(item), who = x.checks.find((c) => c.about === "status");
  const close = make("button", { type: "button", className: "x", textContent: "✕", onclick: () => $("sheet").close() }); close.setAttribute("aria-label", "닫기");
  const table = make("dl", {}), add = (name, ...value) => table.append(make("dt", { textContent: name }), make("dd", {}, ...value));
  add("접수 기간", make("span", { className: `badge ${soon ? "soon" : ""}`, textContent: big }), " ", span(x));
  add("기관", item.org || "공고에서 확인하세요");
  if (who) add("대상", who.why.replace(/ 대상입니다\.$/, ""));
  if (item.d || x.extra) add("내용", [item.d, x.extra].filter(Boolean).join(" "));
  if (of("no", "later").length) add("안 맞는 이유", lines(of("no", "later")));
  if (fitsOf(x).length) add("나와 맞는 점", lines(fitsOf(x).map((why) => ({ r: "ok", why }))));
  if (of("check").length) add("확인할 것", lines(of("check")));
  if (of("note").length) add("참고", lines(of("note")));
  const body = make("div", { className: "sheet" }, make("div", { className: "tags" }, ...[item.cat, ...(item.k || []).slice(0, 4)].map((word) => make("span", { textContent: word }))),
    make("figure", {}, posterOf(item), ...(item.img ? [] : [make("figcaption", { textContent: "스펙나침반 제작" })])), make("div", { className: "who-is" }, badge(x), make("h2", { id: "sheet-title", textContent: item.t }), make("p", { className: "sub", textContent: item.org || "기관 확인" }), ...(x.kept && bell(x) ? [make("p", { className: "bell", textContent: bell(x) })] : [])), table);
  if (item.ai) body.append(make("p", { className: "by-ai", textContent: `${dayName(item.ai)}에 AI가 저절로 확인해 넣은 내용입니다. 원문에서 확인하세요.` }));
  if (item.own) body.append(make("button", { type: "button", className: "drop", textContent: "목록에서 지우기", onclick: () => backend.remove(item.id).then(() => { $("sheet").close(); say(""); return load(); }).catch((e) => { $("sheet").close(); fail(e); }) }));
  const acts = make("div", { className: "acts" }, starOf(x, () => openSheet(x)));
  if (url) acts.append(make("a", { className: "main", href: url, target: "_blank", rel: "noopener noreferrer", textContent: "공고 원문 보기" }));
  $("sheet").replaceChildren(close, body, acts);
  if (!$("sheet").open) $("sheet").showModal();
  $("sheet").scrollTop = 0;
}
$("sheet").onclick = (e) => { if (e.target === $("sheet")) $("sheet").close(); };      // 창 바깥을 누르면 닫는다

// 달력. 이번 달부터 마지막 마감이 있는 달까지 고를 수 있다.
function drawCalendar(list) {
  const due = {}, [y, m] = today.split("-").map(Number), pad = (n) => String(n).padStart(2, "0");
  for (const x of list) if (x.item.e >= today) due[x.item.e] = (due[x.item.e] || 0) + 1;
  const last = Object.keys(due).sort().at(-1) || today, span = (+last.slice(0, 4) - y) * 12 + (+last.slice(5, 7) - m);
  const months = Array.from({ length: Math.min(Math.max(span, 2), 11) + 1 }, (_, i) => { const d = new Date(y, m - 1 + i, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; });
  if (!months.includes(view.month)) view.month = months[0];
  $("months").replaceChildren(...months.map((id) => {
    const n = Object.entries(due).reduce((sum, [day, c]) => sum + (day.startsWith(id) ? c : 0), 0);
    const b = make("button", { type: "button", onclick() { view.month = id; view.day = ""; draw(); } }, `${+id.slice(5)}월`, make("small", { textContent: n ? `${n}개` : "없음" }));
    b.setAttribute("aria-pressed", view.month === id);
    b.setAttribute("aria-label", `${+id.slice(0, 4)}년 ${+id.slice(5)}월, 마감 ${n}개`);
    return b;
  }));
  const [year, month] = view.month.split("-").map(Number), days = new Date(year, month, 0).getDate();
  const cells = [..."일월화수목금토"].map((name) => make("span", { textContent: name }));
  for (let i = new Date(year, month - 1, 1).getDay(); i > 0; i--) cells.push(make("span"));
  for (let day = 1; day <= days; day++) {
    const key = `${view.month}-${pad(day)}`;
    const b = make("button", { type: "button", disabled: !due[key], className: (due[key] ? "due" : key < today ? "gone" : "") + (key === today ? " today" : "") }, String(day));
    if (due[key]) b.append(make("b", { textContent: due[key] + "개" }));
    b.setAttribute("aria-label", `${month}월 ${day}일 마감 ${due[key] || 0}개`);
    b.setAttribute("aria-pressed", view.day === key);
    b.onclick = () => { view.day = view.day === key ? "" : key; draw(); };
    cells.push(b);
  }
  $("cal").replaceChildren(...cells);
}

// 학교를 고르면 교내 장학금과 교내 공고가 있는지 알려 준다. 없으면 찾는 길을 보여 준다.
function drawSchool() {
  const student = me.status === "대학생" || me.status === "휴학생", name = String(me.school || "").trim();
  const show = student && name.length > 1 && view.tab === "home" && !view.q && (view.pick === "home" || view.cat === CAMPUS);
  $("school-box").hidden = !show;
  if (!show) return;
  const at = all.filter((x) => x.item.school), own = at.filter((x) => x.item.own).length, grants = at.filter((x) => x.item.cat === CAMPUS).length, checking = Boolean(campus && campus.checking);
  const what = [grants && `교내 장학금 ${grants}개`, at.length - grants && `교내 공고 ${at.length - grants}개`].filter(Boolean).join(", ");
  const text = at.length ? [`${campus ? campus.name : name}: ${what}를 함께 보여 줍니다.`,
    campus && campus.updated && at.length > own && `${dayName(campus.updated)}에 학교 누리집에서 확인했습니다${campus.base ? `(${campus.base})` : ""}.`,
    own && `그 가운데 ${own}개는 AI가 찾은 것이라 학교 공지에서 확인해야 합니다.`,
    checking && "지금 바뀐 것이 있는지 다시 확인하고 있습니다."]
    : checking ? [`${name}의 교내 장학금과 공고를 학교 누리집에서 찾고 있습니다. 1~2분쯤 걸립니다.`]
    : [`${name}의 교내 자료는 아직 없습니다.`, ai && "아래 버튼을 누르면 AI가 학교 누리집에서 교내 장학금과 공고를 찾아 옵니다."];
  $("school-text").textContent = text.filter(Boolean).join(" ");
  $("school-find").hidden = !ai || checking;
  $("school-find").className = at.length ? "" : "main";
  if (!$("school-find").disabled) $("school-find").textContent = at.length ? "AI로 더 찾기" : "교내 장학금·공고 찾기";
  $("school-link").href = campus && campus.url ? campus.url : `https://www.google.com/search?q=${encodeURIComponent(name + " 교내장학금")}`;
  $("school-link").textContent = campus && campus.url ? "학교 안내 보기" : "직접 검색하기";
}

// 오늘이나 내일 마감하는 즐겨찾기를 맨 위에 알린다.
function drawDue(kept) {
  const count = (day) => kept.filter((x) => x.item.e === day).length, now = count(today), next = count(nextDay(today, 1));
  $("due").hidden = !(now + next) || view.tab !== "home";
  $("due-text").textContent = `${[now && `오늘 마감하는 즐겨찾기 ${now}개`, next && `내일 마감하는 즐겨찾기 ${next}개`].filter(Boolean).join(", ")}가 있습니다.`;
}
$("due-show").onclick = () => go("fav");

// 배너. 누르면 그 공고만 모아 본다.
const isStudent = () => me.status === "대학생" || me.status === "휴학생";
const firstCat = () => (options.first[me.status] || [])[0];
const PICKS = {
  week: { name: () => "이번 주에 마감", art: "마감 달력", has: (x) => x.when.state === "open" && x.when.days <= 7 },
  ok: { name: () => "조건이 모두 맞음", art: "맞음", has: (x) => x.verdict === "ok" },
  home: { name: () => (isStudent() ? "우리 학교" : firstCat()), art: () => (isStudent() ? CAMPUS : firstCat()), has: (x) => (isStudent() ? Boolean(x.item.school) : x.item.cat === firstCat()) },
  like: { name: () => (isStudent() ? "전공·관심사와 맞음" : "직종·관심사와 맞음"), art: "", has: (x) => x.words.length > 0 },
};
const byEnd = (a, b) => (a.item.e || "9999").localeCompare(b.item.e || "9999"), byFit = (a, b) => b.score - a.score || byEnd(a, b);
function drawTiles(mine) {
  const used = new Set();                                    // 앞 배너에 이름이 나온 공고는 다음 배너에 또 적지 않는다
  $("tiles").replaceChildren(...Object.entries(PICKS).map(([id, pick]) => {
    const list = mine.filter(pick.has).sort(id === "week" ? byEnd : byFit), first = list.find((x) => !used.has(x.item.id)) || list[0];
    if (first) used.add(first.item.id);
    // 넣지 않은 조건 때문에 비어 있으면 그 칸으로 가는 단추가 된다
    const ask = list.length ? null : id === "home" && isStudent() && !me.school ? ["school", "학교 고르기", "교내 장학금이 나옵니다"] : id === "like" ? [...(isStudent() || me.job ? ["interests", "관심사 넣기"] : ["job", "직종 고르기"]), "맞는 공고를 모아 줍니다"] : null;
    return make("button", { type: "button", className: id, disabled: !list.length && !ask, onclick: () => (ask ? goTo(ask[0]) : go("home", { pick: id })) },
      make("span", { textContent: pick.name() }), make("b", { className: ask ? "ask" : "", textContent: ask ? `${ask[1]} →` : `${list.length}개` }), make("small", { textContent: ask ? ask[2] : first ? (id === "week" ? `${dayLabel(first)[0]} ${first.item.t}` : "") : id === "home" && isStudent() ? "아직 자료가 없습니다" : "지금은 없습니다" }),
      list.length ? make("span", { className: "fan" }, ...[...new Set([first, ...list])].slice(0, id === "week" ? 3 : 1).reverse().map((x) => posterOf(x.item))) : drawn("fig", icon(typeof pick.art === "string" ? pick.art : pick.art())));
  }));
}

// 종류. 홈에서는 아이콘으로, 목록에서는 위쪽 메뉴로 보여 준다.
const catsOf = () => { const first = options.first[me.status] || []; return [...first, ...options.cats.filter((c) => !first.includes(c))]; };
const SHORT = { "교육 지원": "교육" };
const LINE = { [ALL]: "넣은 조건에 잘 맞는 것부터 보여 드립니다.", "교내 장학금": "우리 학교 학생만 신청하는 장학금입니다.", 장학금: "재단과 정부, 지역에서 주는 장학금입니다.", 공모전: "아이디어와 작품을 내고 상금과 경력을 얻습니다.", 대외활동: "서포터즈, 기자단, 멘토단 모집입니다.", 자격증: "내 분야와 이어지는 시험의 접수 일정입니다.", "교육 지원": "무료로 배우거나 훈련비를 받는 과정입니다.", "채용·인턴": "공공기관과 기업의 신입, 인턴 모집입니다.", 지원금: "신청하면 받는 청년 지원금과 세금 혜택입니다.", [MISFIT]: "안 맞는 이유를 함께 보여 드립니다. 조건을 바꾸면 맞을 수 있습니다." };
function drawKinds(mine) {
  const count = (c) => mine.filter((x) => x.item.cat === c).length;
  $("bar").replaceChildren(...[...catsOf().map((c) => [SHORT[c] || c, c, count(c), () => go("home", { cat: c })]), ["마감 달력", "마감 달력", 0, () => go("cal")], [FAV, FAV, all.filter((x) => x.kept).length, () => go("fav")]].map(([name, art, n, onclick]) => {
    const b = make("button", { type: "button", onclick }, drawn("face", icon(art)), name);
    if (n) b.append(make("small", { textContent: n }));
    return b;
  }));
  const items = [["홈", view.tab === "home" && !view.cat && !view.pick && !view.q, () => go("home")], ...catsOf().map((c) => [SHORT[c] || c, view.tab === "home" && view.cat === c, () => go("home", { cat: c })]), ["마감 달력", view.tab === "cal", () => go("cal"), "wide"], [FAV, view.tab === "fav", () => go("fav"), "wide"], ["내 조건", view.tab === "me", () => go("me"), "wide"]];
  $("cats").firstElementChild.replaceChildren(...items.map(([textContent, on, onclick, className = ""]) => { const b = make("button", { type: "button", textContent, onclick, className }); if (on) b.setAttribute("aria-current", "page"); return b; }));
  const now = $("cats").querySelector("[aria-current]");
  if (now) $("cats").firstElementChild.scrollLeft = now.offsetLeft - 60;
}

// 홈의 줄. 종류마다 몇 개씩 옆으로 넘겨 본다.
function shelf(name, list, more) {
  const strip = make("div", { className: "strip" }, ...list.slice(0, 12).map(row)), turn = (sign) => strip.scrollBy({ left: sign * strip.clientWidth * 0.8, behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" });
  const arrow = (sign, label) => { const b = make("button", { type: "button", className: "arrow", textContent: sign < 0 ? "‹" : "›", onclick: () => turn(sign) }); b.setAttribute("aria-label", `${name} ${label}`); return b; };
  const all_ = make("button", { type: "button", className: "all", textContent: `전체 ${list.length}`, onclick: more }); all_.setAttribute("aria-label", `${name} 전체 ${list.length}개 보기`);
  return make("section", { className: "shelf" }, make("div", { className: "head" }, make("div", {}, make("h2", { textContent: name }), make("p", { className: "sub", textContent: LINE[name] || "" })), make("div", { className: "row" }, arrow(-1, "이전"), arrow(1, "다음"), all_)), strip);
}
function drawShelves(mine) {
  const best = [...mine].sort(byFit), shelves = [shelf(ALL, best, () => go("home", { cat: ALL }))];
  for (const c of catsOf()) { const list = best.filter((x) => x.item.cat === c); if (list.length) shelves.push(shelf(c, list, () => go("home", { cat: c }))); }
  $("rows").replaceChildren(...shelves);
}

// 목록이 비었을 때 할 일을 알려 준다
function emptyBox() {
  const student = isStudent(), [art, text, id, label] = view.tab === "fav" && !view.q ? [FAV, "마음에 드는 공고의 별을 누르면 여기에 모입니다. 마감 하루 전에 알려 드립니다."]
    : view.cat === CAMPUS && !view.q ? [CAMPUS, !student ? "교내 장학금은 대학생과 휴학생에게 보여 드립니다." : me.school ? "이 학교의 교내 자료는 아직 없습니다." : "학교를 고르면 교내 장학금과 교내 공고가 나옵니다.", !student ? "status" : "school", !student ? "신분 고치기" : "학교 고르기"]
    : view.cat === "자격증" && !view.q ? ["자격증", "학과나 관심사를 넣으면 이어지는 시험을 보여 드립니다.", student ? "major" : "interests", "조건 넣기"] : ["", "여기에 맞는 공고가 없습니다. 검색어를 지우거나 다른 종류를 눌러 보세요."];
  return make("div", { className: "empty" }, drawn("fig", icon(art)), make("p", { textContent: text }), ...(id ? [make("button", { type: "button", className: "main", textContent: label, onclick: () => goTo(id) })] : []));
}

// 목록 위의 거르개. 조건이 맞는 것이나 이번 주에 마감하는 것만 본다
let only = "";
function drawOnly(list) {
  $("only").hidden = view.tab !== "home" || Boolean(view.pick) || view.cat === MISFIT || !list.length;
  $("only").replaceChildren(...[["", "모두", list.length], ["ok", "조건 맞음", list.filter(PICKS.ok.has).length], ["week", "이번 주 마감", list.filter(PICKS.week.has).length]].map(([id, name, n]) => { const b = make("button", { type: "button", textContent: `${name} ${n}`, onclick() { only = id; draw(); } }); b.setAttribute("aria-pressed", only === id); return b; }));
}

function draw() {
  if (!all.length) return;
  const mine = all.filter((x) => x.mine), kept = all.filter((x) => x.kept), home = view.tab === "home", cal = view.tab === "cal", front = home && !view.cat && !view.pick && !view.q;
  $("main").classList.toggle("front", front); $("view-find").dataset.front = front;
  for (const id of ["bar", "tiles", "rows"]) $(id).hidden = !front;
  $(front ? "list" : "rows").replaceChildren();                // 보이지 않는 쪽의 카드는 지워 둔다
  drawKinds(mine); drawDue(kept);
  $("cal-box").hidden = !cal; $("work").classList.toggle("two", cal); $("feed").hidden = view.tab === "me" || front; $("ends").hidden = view.tab === "me"; $("foot").hidden = !(ai && front); $("search").hidden = !(ai && home); $("sort").hidden = !home;
  $("chips").hidden = !(front && folded); $("me-box").hidden = !(view.tab === "me" || (front && !folded));
  const rest = all.length - mine.length;
  $("rest").hidden = !(front && rest); $("rest").textContent = `조건이 안 맞는 공고 ${rest}개 보기`; $("rest").onclick = () => go("home", { cat: MISFIT });
  if (front) { only = ""; drawTiles(mine); drawShelves(mine); return; }
  const pool = view.tab === "fav" ? kept : cal ? mine.filter((x) => x.item.e >= today) : view.pick ? mine.filter(PICKS[view.pick].has) : view.cat === MISFIT ? all.filter((x) => !x.mine) : view.cat && view.cat !== ALL ? mine.filter((x) => x.item.cat === view.cat) : mine;
  const list = pool.filter((x) => !view.q || foundIn(x.item, view.q)), away = home && view.q && view.cat !== MISFIT ? all.filter((x) => !x.mine && foundIn(x.item, view.q)).length : 0;
  if (away) { $("rest").hidden = false; $("rest").textContent = `조건이 안 맞는 공고에서 ${away}개 더 찾았습니다`; $("rest").onclick = () => go("home", { cat: MISFIT, q: view.q }); }
  if (cal) drawCalendar(list);
  drawOnly(list);
  const shown = list.filter((x) => (cal ? (view.day ? x.item.e === view.day : x.item.e.startsWith(view.month)) : !home || !only || view.pick || view.cat === MISFIT || PICKS[only].has(x)));
  shown.sort(!home || view.sort === "end" ? byEnd : view.q ? (a, b) => foundIn(b.item, view.q) - foundIn(a.item, view.q) || byFit(a, b) : byFit);
  const title = cal ? `${view.day ? `${dayName(view.day)}에` : `${+view.month.slice(5)}월에`} 마감하는 공고` : view.tab === "fav" ? FAV : view.q ? `"${view.q}" 찾은 공고${view.cat === MISFIT ? "(조건이 안 맞음)" : ""}` : view.pick ? PICKS[view.pick].name() : view.cat === MISFIT ? "조건이 안 맞는 공고" : view.cat;
  $("count").replaceChildren(title, " ", make("b", { textContent: shown.length }));
  $("line").textContent = (home && !view.q && !view.pick && LINE[view.cat]) || ""; $("line").hidden = !$("line").textContent;
  drawSchool();
  $("list").replaceChildren(...(shown.length ? shown.map(row) : [emptyBox()]));
}
addEventListener("claude:export", (e) => e.detail.setRows("#list", all.map((x) => ({ 종류: x.item.cat, 이름: x.item.t, 기관: x.item.org, 마감: x.item.e || "", 판별: VERDICT[x.verdict],
  내용: x.item.d || "", 조건: x.checks.map((c) => c.why).join(" "), 주소: x.item.url || "", 즐겨찾기: x.kept ? "예" : "" }))));

// ---- AI에게 맡기기. 서버가 AI를 쓸 수 없으면 버튼이 나오지 않는다 ----
async function askAi(button, busy, kind, body) {
  const label = button.textContent;
  button.disabled = true; button.textContent = busy; say("");
  try {
    clearTimeout(timer);
    await load();                                    // 방금 고친 내 정보까지 저장한 뒤에 묻는다
    const { added } = await backend.ask(kind, body);
    open("home", { cat: kind === "school" && added.length ? CAMPUS : ALL });
    await load();
    if (view.cat === CAMPUS && !all.some((x) => x.mine && x.item.cat === CAMPUS)) { view.cat = ALL; draw(); }
    say(added.length ? `${added.length}개를 더했습니다: ${added.join(", ")}` : "새로 더할 공고를 찾지 못했습니다.");
    return true;
  } catch (e) { fail(e); } finally { button.disabled = false; button.textContent = label; drawSchool(); }
}
$("search").onclick = () => askAi($("search"), "찾는 중(1분쯤)", "search");
$("school-find").onclick = () => askAi($("school-find"), "찾는 중(1분쯤)", "school");
$("read").onclick = async () => {
  if ($("paste").value.trim().length < 20) say("공지 글을 붙여 넣어 주세요.", true);
  else if (await askAi($("read"), "읽는 중", "read", { text: $("paste").value.trim() })) { $("paste").value = ""; draft(""); $("add").open = false; }
  $("note").scrollIntoView({ block: "center" });
};
// 붙여 넣은 글은 새로 고쳐도 남게 이 탭에만 적어 둔다.
function draft(text) { try { if (text === undefined) return sessionStorage.getItem("paste") || ""; sessionStorage.setItem("paste", text); } catch { /* 저장하지 못해도 된다 */ } return ""; }
$("paste").value = draft(); $("add").open = Boolean($("paste").value);
$("paste").oninput = () => draft($("paste").value);

// ---- 로그인과 내 계정. 미리보기에서는 Claude 계정이 로그인을 대신한다 ----
const boxSay = (text) => { $("box-note").hidden = !text; $("box-note").textContent = text || ""; };
function drawAccount() {
  $("account").hidden = !user && !canLogin;
  $("account").textContent = user ? "내 계정" : "로그인";
}
function step(code) {
  $("mail-row").hidden = code; $("code-row").hidden = $("sign-back").hidden = !code;
  $("sign-go").textContent = code ? "로그인" : "숫자 받기";
  $("box-text").textContent = code ? `${$("mail").value.trim()}로 숫자를 보냈습니다. 10분 안에 넣어 주세요. 안 보이면 스팸함도 확인하세요.` : "이메일로 숫자 6자리를 보냅니다. 비밀번호는 만들지 않습니다. 로그인하면 즐겨찾기를 저장하고, 마감 하루 전에 메일로 알려 줍니다.";
  $(code ? "code" : "mail").focus();
}
function openBox() {
  boxSay(""); $("erase").textContent = "계정 지우기";
  $("sign").hidden = Boolean(user); $("mine").hidden = !user;
  $("box-title").textContent = user ? "내 계정" : "로그인";
  if (!$("box").open) $("box").showModal();
  if (!user) return step(false);
  $("box-text").textContent = user.about || `${user.email}로 로그인했습니다. 내 정보와 즐겨찾기를 이 계정에 저장합니다.`;
  $("alert-row").hidden = Boolean(user.noAlert);
  $("alert").checked = user.alert; $("alert-text").textContent = user.alertBy || "마감 하루 전에 메일로 알림 받기";
  $("leave").hidden = !user.email;
}
const boxDo = (button, work) => async (e) => { e?.preventDefault(); button.disabled = true; boxSay(""); try { await work(); } catch (error) { boxSay(error.message); } finally { button.disabled = false; } };
// 로그인하거나 로그아웃하면 그 사람의 정보로 화면을 다시 채운다.
async function restart() {
  const started = await backend.start();
  ({ options, me } = started); user = started.user;
  fillForm(); folded = began(); show("home"); drawAccount(); await load();
}
$("account").onclick = () => { wanted = null; openBox(); };
$("box-close").onclick = () => $("box").close();
$("sign-back").onclick = () => { boxSay(""); step(false); };
$("sign").onsubmit = boxDo($("sign-go"), async () => {
  const email = $("mail").value.trim();
  if ($("code-row").hidden) { if (!$("mail").checkValidity() || !email) throw new Error("이메일 주소를 확인해 주세요."); await backend.login(email); $("code").value = ""; return step(true); }
  clearTimeout(timer); await backend.match(me);                          // 방금 고친 내 정보까지 새 계정으로 가져간다
  await backend.check(email, $("code").value);
  if (wanted) await backend.keep(wanted, true).catch(() => {});
  wanted = null; $("box").close(); await restart();
  say("로그인했습니다. 즐겨찾기한 공고는 마감 하루 전에 메일로 알려 줍니다.");
});
$("alert").onchange = boxDo($("alert"), async () => { try { user = { ...user, ...(await backend.alert($("alert").checked)) }; draw(); } catch (e) { $("alert").checked = user.alert; throw e; } });
$("sign-out").onclick = boxDo($("sign-out"), async () => { await backend.logout(); $("box").close(); await restart(); });
$("erase").onclick = boxDo($("erase"), async () => {
  if ($("erase").textContent === "계정 지우기") { $("erase").textContent = "정말 지우기"; throw new Error("내 정보와 즐겨찾기, 더한 공고를 모두 지우고 되돌릴 수 없습니다. 지우려면 한 번 더 누르세요."); }
  await backend.erase(); $("box").close(); await restart();
});

$("stored").textContent = `${storeNote} 공고 포스터는 스펙나침반이 공고 내용으로 만든 것이고, 기관의 공식 포스터가 아닙니다.`;
try {
  const started = await backend.start();
  ({ options, me } = started); user = started.user || null; canLogin = Boolean(started.login);
  buildTabs(); buildForm(); folded = began(); show("home"); drawAccount();
  await load();
  // 미리보기에서는 계정에 저장한 것이 조금 늦게 온다
  started.account?.then(async (found) => { if (!found) return; user = found.user; if (found.me) { me = found.me; fillForm(); folded = began(); show(view.tab); } drawAccount(); await load(); });
  ai = await started.ai;                             // 쓸 수 있는지 늦게 알 때도 있어서 목록을 먼저 그린다
  draw();
} catch (e) { fail(e); }
