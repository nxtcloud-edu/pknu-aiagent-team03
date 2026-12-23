"""데이브릿지 화면(app/static/)을 브라우저 없이 확인한다.

index.html의 짜임은 HTML 파서로, style.css의 약속은 글자로 본다. app.js와 theme.js의 함수는 Node가 있으면
가짜 DOM으로 실제로 돌려 본다(Node가 없으면 그 테스트만 건너뛴다). 실제 엔진을 부르지 않는다.

실행: python -m unittest discover tests
"""

import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent))

from test_todos import Outline  # noqa: E402

ROOT = pathlib.Path(__file__).parent.parent
STATIC = ROOT / "app" / "static"

# 화면의 함수를 Node에서 돌리려고 만든 가짜 DOM. 쓰는 만큼만 흉내 낸다.
STUBS = r"""
function node(tag, cls, text) {
  const n = { tag, cls: cls || "", text: text === undefined ? "" : String(text), children: [], style: {}, dataset: {}, attrs: {},
    hidden: false, value: "", checked: false,
    append(...items) { this.children.push(...items); }, prepend(...items) { this.children.unshift(...items); },
    replaceChildren(...items) { this.children = items; }, setAttribute(k, v) { this.attrs[k] = v; }, getAttribute(k) { return this.attrs[k]; },
    querySelector(sel) { return find(this, sel); },
    get textContent() { return flat(this); }, set textContent(v) { this.text = String(v); this.children = []; },
    get className() { return this.cls; }, set className(v) { this.cls = v; } };
  return n;
}
function find(root, sel) {
  const want = sel.replace(/^\./, "");
  for (const c of root.children) {
    if (typeof c === "string") continue;
    if (c.cls.split(" ").includes(want)) return c;
    const deeper = find(c, sel);
    if (deeper) return deeper;
  }
  return null;
}
const flat = (n) => (typeof n === "string" ? n : n.text + n.children.map(flat).join(""));
function el(tag, cls, text) { return node(tag, cls, text); }
function button(label, onclick, cls) { const b = node("button", cls || "", label); b.onclick = onclick; return b; }
const document = { createDocumentFragment: () => node("frag"), createElementNS: (ns, tag) => node(tag), querySelectorAll: () => [] };
const els = {};
const $ = (id) => els[id] || (els[id] = node("div"));
const localStorage = { data: {}, getItem(k) { return this.data[k] || null; }, setItem(k, v) { this.data[k] = v; } };
"""


class ScreenCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = (STATIC / "index.html").read_text(encoding="utf-8")
        cls.js = (STATIC / "app.js").read_text(encoding="utf-8")
        cls.css = (STATIC / "style.css").read_text(encoding="utf-8")
        cls.theme = (STATIC / "theme.js").read_text(encoding="utf-8")
        cls.outline = Outline()
        cls.outline.feed(cls.html)
        cls.found = cls.outline.found
        cls.brand = json.loads((ROOT / "custom" / "brand.json").read_text(encoding="utf-8"))

    def inside(self, ident, container):
        return container in [p[1] for p in self.found[ident]["parents"]]

    def text_of(self, ident):
        return re.sub(r"\s+", " ", self.outline.text[ident]).strip()

    def extract(self, *names):
        """app.js에서 이름이 같은 함수와 상수의 소스를 뽑는다."""
        parts = []
        for name in names:
            found = re.search(rf"^(?:async )?function {name}\(.*?\n\}}\n", self.js, re.S | re.M) \
                or re.search(rf"^const {name} = .*?;[^\n]*\n", self.js, re.S | re.M)
            self.assertTrue(found, name)
            parts.append(found.group(0))
        return "\n".join(parts)

    def run_node(self, source):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node가 없어 화면의 함수를 돌려 보지 않습니다.")
        with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as handle:
            handle.write(source)
        try:
            done = subprocess.run([node, handle.name], capture_output=True, text=True, encoding="utf-8", timeout=20)
        finally:
            os.unlink(handle.name)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def run_js(self, names, body):
        return self.run_node(STUBS + self.extract(*names) + "\n" + body)


# 오늘 플랜을 그리는 함수들이 함께 쓰는 것
PLAN_NAMES = ("pointText", "pointDate", "shortDate", "WEEKDAYS", "weekdayOf", "shiftDate", "minutesText", "hoursText",
              "scoreWord", "recordOf", "todayRecord", "bedKey", "bedLabel", "targetHours", "planLine", "svgUse",
              "milestones", "nextMilestone", "tile", "timeNode", "renderTiles", "latestAlarm", "renderBanner",
              "renderTimeline", "renderDinner", "renderCompare", "checkKey", "checkState", "renderChecklist")

# 2026-12-23 오늘, 어제 2점·4.5시간 수면, 오늘 점수 비어 있음, 내일 07:30 기상(넉넉한 취침 22:15)
PLAN_FIXTURE = r"""
const calc = { wake: { time: "07:30", date: "2026-12-24", day: 1 }, generous_bed: { time: "22:15", date: "2026-12-23", day: 0 },
  recommended_bed: { time: "23:45", date: "2026-12-23", day: 0 }, latest_bed: { time: "01:15", date: "2026-12-24", day: 1 },
  caffeine_cutoff: { time: "15:45", date: "2026-12-23", day: 0 }, dinner_deadline: { time: "20:45", date: "2026-12-23", day: 0 } };
const low = { mode: "넉넉", score: 2, score_source: "전날", score_date: "2026-12-22", bedtime: calc.generous_bed,
  caffeine_cutoff: { time: "14:15", date: "2026-12-23", day: 0 }, dinner_deadline: { time: "19:15", date: "2026-12-23", day: 0 } };
const basic = { mode: "기본", score: 3, score_source: "당일", score_date: "2026-12-23", bedtime: calc.recommended_bed,
  caffeine_cutoff: calc.caffeine_cutoff, dinner_deadline: calc.dinner_deadline };
const yesterday = { date: "2026-12-22", score: 2, sleep: { hours: 4.5, late: true } };
const today = { date: "2026-12-23", score: null, wake: "07:30", calc, plan: low,
  coaching: { kind: "추천", menu: "두부 야채죽", reason: "속이 편한 가벼운 저녁이 좋아요.", avoid: "매운 음식" } };
const DAY = { today: "2026-12-23", records: [today, yesterday], summary: { streak: 3 } };
const PLAN = { date: "2026-12-23", record: today };
"""


class LayoutTest(ScreenCase):
    def test_the_app_is_named_daybridge_with_a_teal_accent_and_a_clear_tab_title(self):
        self.assertEqual(self.brand["name"], "데이브릿지")
        self.assertIn("<title>데이브릿지 — 수면·기상 코치</title>", self.html)
        self.assertEqual(self.brand["accent"].upper(), "#2F7F8C")
        self.assertIn("DayBridge", self.text_of("brand"))
        self.assertIn('document.title = `${brand.name} — 수면·기상 코치`;', self.js)        # 이름을 바꿔도 탭 제목의 꼴은 같다

    def test_brand_sits_alone_in_the_center_of_the_first_row(self):
        row = re.search(r'<header class="topbar">.*?</header>', self.html, re.S).group(0)
        order = re.findall(r'class="(top-spacer|brand|top-actions)"', row)
        self.assertEqual(order, ["top-spacer", "brand", "top-actions"])               # 빈 칸, 브랜드, 상태·설정
        self.assertNotIn('role="tab"', row)                                            # 탭은 이 줄에 없다
        self.assertRegex(self.css, r"\.topbar-inner \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\);")
        self.assertRegex(self.css, r"\.brand \{[^}]*justify-self: center;")
        self.assertRegex(self.css, r"\.top-actions \{[^}]*justify-self: end;")
        for opener in ("status", "settings-open"):
            self.assertTrue(self.inside(opener, None) or "header" in [p[0] for p in self.found[opener]["parents"]])

    def test_tabs_get_their_own_smaller_sticky_row_below_the_brand(self):
        self.assertLess(self.html.index("</header>"), self.html.index('<nav class="tabbar"'))
        for tab, page, label in (("tab-chat", "page-chat", "대화"), ("tab-plan", "page-plan", "오늘 플랜"), ("tab-log", "page-log", "기록·패턴")):
            self.assertEqual(self.found[tab]["attrs"]["role"], "tab")
            self.assertEqual(self.found[tab]["attrs"]["aria-controls"], page)
            self.assertEqual(self.text_of(tab), label)
            self.assertEqual(self.found[tab]["parents"][-1], ("div", None))
            self.assertIn("nav", [p[0] for p in self.found[tab]["parents"]])
        self.assertEqual(re.search(r"const TABS = (\[.*?\]);", self.js).group(1), '["chat", "plan", "log"]')
        self.assertRegex(self.css, r"\.tabbar \{ position: sticky; top: 0;")
        brand = float(re.search(r"\.brand-text b \{ font-size: (\d+)px", self.css).group(1))
        tab = float(re.search(r"\.tab \{[^}]*font-size: (\d+)px", self.css).group(1))
        self.assertGreaterEqual(brand / tab, 2.4)                                       # 제목이 탭보다 확실히 크다
        self.assertRegex(self.css, r"\.logo \{ width: (7\d|8\d)px")
        self.assertIn('bar.classList.toggle("stuck"', self.js)
        self.assertRegex(self.css, r"\.tabbar\.stuck::before \{ opacity:")

    def test_no_engine_sidebar_no_corner_toggle_and_no_todo_tab(self):
        self.assertTrue(self.inside("engine-list", "settings"))
        self.assertFalse(self.inside("engine-list", "page-chat"))
        self.assertTrue(self.inside("theme-toggle", "settings"))
        fixed = re.findall(r"([^{}\n]+)\{[^}]*position: fixed", self.css)
        self.assertEqual([selector.strip() for selector in fixed], [".sky"])             # 고정 위치는 배경 층 하나뿐
        for gone in ("tab-todos", "page-todos", "todo-open", "todo-done"):
            self.assertNotIn(gone, self.found)
            self.assertNotIn(gone, self.js)
        self.assertNotIn("loadTodos", self.js)

    def test_every_id_the_script_uses_exists_in_the_page(self):
        used = set(re.findall(r'\$\("([^"]+)"\)', self.js))
        self.assertEqual(sorted(used - set(self.found)), [])

    def test_wider_body_shared_by_all_tabs_and_the_footer(self):
        self.assertIn("--page-width: 1260px;", self.css)
        for selector in (r"\.page", r"\.topbar-inner", r"\.footer-inner"):
            self.assertRegex(self.css, selector + r" \{[^}]*max-width: var\(--page-width\);[^}]*margin: 0 auto;")
        for page in ("page-chat", "page-plan", "page-log"):
            self.assertIn("page", self.found[page]["attrs"]["class"].split(), page)

    def test_main_area_is_flexible_and_the_slim_panel_is_fixed_width(self):
        width = int(re.search(r"--side-width: (\d+)px;", self.css).group(1))
        self.assertTrue(250 <= width <= 275, width)
        for selector in (r"\.chat-page", r"\.two-col"):
            self.assertRegex(self.css, selector + r" \{[^}]*grid-template-columns: minmax\(0, 1fr\) var\(--side-width\);")
        narrow = re.search(r"@media \(max-width: 1020px\) \{(.*?)\n\}", self.css, re.S).group(1)
        self.assertIn(".chat-page, .two-col, .two-col.even { grid-template-columns: minmax(0, 1fr); }", narrow)
        self.assertIn("align-content: start;", re.search(r"\.chat-page \{[^}]*\}", self.css).group(0))   # 한 칸일 때 빈 줄이 늘어나지 않게

    def test_slim_panel_is_compact_and_keeps_chips_even(self):
        self.assertRegex(self.css, r"\.col-side \.card, \.side \.card \{ padding: 13px 14px; \}")
        self.assertRegex(self.css, r"\.check-chips \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);")
        self.assertRegex(self.css, r"\.mini-title \{[^}]*white-space: nowrap;")
        self.assertRegex(self.css, r"\.btn-row \{ display: grid; grid-template-columns: 1fr;")

    def test_korean_words_are_not_split_mid_word(self):
        self.assertRegex(self.css, r"body \{[^}]*word-break: keep-all;")

    def test_time_cards_are_three_on_top_and_two_below(self):
        self.assertRegex(self.css, r"\.tiles5 \{ display: grid; grid-template-columns: repeat\(6, minmax\(0, 1fr\)\);")
        self.assertIn(".tiles5 > .tcard { grid-column: span 2; }", self.css)
        self.assertIn(".tiles5 > .tcard:nth-child(n + 4) { grid-column: span 3; }", self.css)
        tiles = re.search(r"function renderTiles\(r\) \{.*?\n\}", self.js, re.S).group(0)
        order = [tiles.index(label) for label in ("넉넉한 취침", "권장 취침", "취침 마지노선", "카페인 마감", "저녁 마감")]
        self.assertEqual(order, sorted(order))                                         # 이 차례로 그려서 3장 + 2장이 된다

    def test_numbers_use_tabular_figures(self):
        self.assertRegex(self.css, r"body \{[^}]*font-variant-numeric: tabular-nums;")

    def test_no_cycle_jargon_anywhere_on_screen(self):
        for text in (self.html, self.js):
            self.assertNotIn("사이클", text)

    def test_no_browser_window_chrome_is_drawn(self):
        for word in ("traffic", "window-dots", "browser-bar", "titlebar"):
            self.assertNotIn(word, self.html + self.css)


class FaviconTest(ScreenCase):
    def test_head_links_the_png_icons_and_the_apple_touch_icon(self):
        head = self.html[:self.html.index("</head>")]
        for size, name in (("32x32", "favicon-32.png"), ("16x16", "favicon-16.png"), ("512x512", "favicon.png")):
            self.assertIn(f'<link rel="icon" type="image/png" sizes="{size}" href="/static/{name}">', head)
        self.assertIn('<link rel="apple-touch-icon" sizes="180x180" href="/static/apple-touch-icon.png">', head)

    def test_icon_files_are_real_pngs_of_the_right_size(self):
        for name, size in (("favicon-16.png", 16), ("favicon-32.png", 32), ("apple-touch-icon.png", 180), ("favicon.png", 512)):
            data = (STATIC / name).read_bytes()
            self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n", name)
            width, height = int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
            self.assertEqual((width, height), (size, size), name)
        self.assertLess((STATIC / "favicon-32.png").stat().st_size, 10_000)


class SkyTest(ScreenCase):
    def test_background_layer_sits_behind_everything_and_ignores_the_pointer(self):
        self.assertLess(self.html.index('<div class="sky" aria-hidden="true">'), self.html.index('<header class="topbar">'))
        sky = re.search(r"\.sky \{[^}]*\}", self.css).group(0)
        for rule in ("position: fixed;", "inset: 0;", "z-index: 0;", "pointer-events: none;"):
            self.assertIn(rule, sky)
        self.assertIn(".page, .site-footer { position: relative; z-index: 1; }", self.css)
        self.assertRegex(self.css, r"\.topbar \{ position: relative; z-index: 30; \}")

    def test_morning_glows_drift_at_different_speeds_and_motes_float(self):
        speeds = re.findall(r"\.glow\.g\d \{[^}]*animation: drift-\w (\d+)s", self.css)
        self.assertEqual(len(speeds), 3)
        self.assertEqual(len(set(speeds)), 3)                                          # 서로 다른 속도
        self.assertTrue(all(int(s) >= 40 for s in speeds))                             # 아주 천천히
        self.assertRegex(self.css, r"\.motes \{[^}]*animation: rise \d+s linear infinite;")
        self.assertIn(':root[data-theme="night"] .motes { display: none; }', self.css)

    def test_night_has_twinkling_star_layers_aurora_and_a_rare_meteor(self):
        twinkles = re.findall(r"\.stars\.s\d \{[^}]*animation: twinkle ([\d.]+)s", self.css)
        self.assertEqual(len(set(twinkles)), 3)
        self.assertEqual(len(re.findall(r"\.aurora\.a\d \{[^}]*animation: sway", self.css)), 2)
        self.assertRegex(self.css, r':root\[data-theme="night"\] \.meteor \{ animation: meteor (\d+)s')
        self.assertGreaterEqual(int(re.search(r"animation: meteor (\d+)s", self.css).group(1)), 15)      # 드물게
        self.assertIn(':root:not([data-theme="night"]) .stars, :root:not([data-theme="night"]) .aurora, :root:not([data-theme="night"]) .meteor { display: none; }', self.css)
        self.assertEqual(self.html.count('class="stars s'), 3)

    def test_grain_texture_is_a_faint_svg_noise(self):
        self.assertIn('<feTurbulence type="fractalNoise"', self.html)
        self.assertRegex(self.css, r"\.grain \{[^}]*opacity: var\(--grain\);")
        for value in re.findall(r"--grain: ([\d.]+);", self.css):
            self.assertLessEqual(float(value), 0.1)

    def test_reduced_motion_freezes_the_background(self):
        block = re.search(r"@media \(prefers-reduced-motion: reduce\) \{(.*?)\n\}", self.css, re.S).group(1)
        self.assertIn(".sky *", block)
        self.assertIn("animation: none !important;", block)
        self.assertIn(".meteor { display: none; }", block)

    def test_cards_stay_readable_above_the_moving_background(self):
        self.assertRegex(self.css, r"--surface: rgba\(255, 252, 245, 0\.8\d\);")              # 아침 카드는 거의 불투명
        self.assertRegex(self.css, r"--surface: rgba\(22, 31, 72, 0\.6\d\);")
        self.assertRegex(self.css, r"\.tabbar::before \{[^}]*backdrop-filter: blur")


class FooterTest(ScreenCase):
    def test_footer_comes_last_and_holds_the_feedback_form(self):
        self.assertLess(self.html.index('id="page-log"'), self.html.index('<footer class="site-footer">'))
        self.assertEqual(self.found["feedback"]["tag"], "details")                     # 누르면 펼쳐진다
        self.assertNotIn("open", self.found["feedback"]["attrs"])
        self.assertIn("피드백 보내기", self.text_of("feedback-toggle"))
        for ident in ("feedback-form", "fb-message", "fb-contact", "fb-send", "fb-msg", "fb-done", "fb-again"):
            self.assertTrue(self.inside(ident, "feedback"), ident)

    def test_form_fields_kind_rating_message_and_contact(self):
        kinds = re.findall(r'name="fb-kind" value="([^"]+)"', self.html)
        self.assertEqual(kinds, ["불편·버그", "기능 제안", "디자인·기타"])
        self.assertEqual(re.findall(r'name="fb-rating" value="(\d)"', self.html), ["1", "2", "3", "4", "5"])
        self.assertIn("required", self.found["fb-message"]["attrs"])
        self.assertNotIn("required", self.found["fb-contact"]["attrs"])
        self.assertIn("소중한 의견 감사해요!", self.text_of("fb-done"))
        self.assertIn("hidden", self.found["fb-done"]["attrs"])

    def test_read_feedback_checks_the_message_and_shapes_the_body(self):
        got = self.run_js(("readFeedback",), r"""
const pick = (map) => ({ querySelector: (sel) => { const name = sel.match(/name="([\w-]+)"/)[1]; return map[name] ? { value: map[name] } : null; } });
$("fb-message").value = "  카페인 마감이 헷갈려요  "; $("fb-contact").value = " me@example.com ";
const full = readFeedback(pick({ "fb-kind": "기능 제안", "fb-rating": "4" }));
$("fb-contact").value = "";
const plain = readFeedback(pick({ "fb-kind": "불편·버그" }));
$("fb-message").value = "   ";
let error = null; try { readFeedback(pick({})); } catch (e) { error = e.message; }
console.log(JSON.stringify([full, plain, error]));""")
        self.assertEqual(got[0], {"kind": "기능 제안", "rating": 4, "message": "카페인 마감이 헷갈려요", "contact": "me@example.com"})
        self.assertEqual(got[1], {"kind": "불편·버그", "rating": None, "message": "카페인 마감이 헷갈려요", "contact": ""})
        self.assertEqual(got[2], "피드백 내용을 적어 주세요.")

    def test_sending_blocks_double_clicks_and_shows_thanks(self):
        self.assertIn("if (feedbackSending) return;", self.js)
        self.assertIn('$("fb-send").disabled = true;', self.js)
        self.assertIn('await api("POST", "/api/feedback", body);', self.js)
        self.assertRegex(self.js, r'\$\("feedback-form"\)\.hidden = true;\s*\$\("fb-done"\)\.hidden = false;')
        self.assertRegex(self.js, r'finally \{\s*feedbackSending = false;\s*\$\("fb-send"\)\.disabled = false;')
        self.assertIn('$("fb-message").setAttribute("aria-invalid", "true");', self.js)


class SettingsTest(ScreenCase):
    def test_status_badge_and_settings_button_open_the_same_popover(self):
        self.assertEqual(self.found["settings"]["attrs"]["role"], "dialog")
        self.assertIn("hidden", self.found["settings"]["attrs"])
        for opener in ("status", "settings-open"):
            self.assertEqual(self.found[opener]["tag"], "button")
            self.assertEqual(self.found[opener]["attrs"]["aria-controls"], "settings")
        self.assertIn('for (const id of ["status", "settings-open"]) $(id).onclick = (event) => openSettings($("settings").hidden, event.currentTarget);', self.js)

    def test_popover_has_theme_on_top_and_engines_below(self):
        sections = re.findall(r"<h3>([^<]+)</h3>", re.search(r'<div id="settings".*?</div>\s*</header>', self.html, re.S).group(0))
        self.assertEqual(sections, ["화면 테마", "엔진 연결"])
        buttons = re.findall(r'<button[^>]*data-theme-mode="(\w+)"[^>]*aria-pressed="(\w+)"[^>]*>([^<]+)</button>', self.html)
        self.assertEqual([(b[0], b[2]) for b in buttons], [("auto", "자동"), ("night", "밤"), ("morning", "아침")])
        self.assertIn("06:00~18:59에 아침, 19:00~05:59에 밤", self.text_of("settings"))

    def test_popover_closes_with_x_outside_click_and_escape(self):
        self.assertIn('$("settings-close").onclick = () => openSettings(false);', self.js)
        self.assertIn('event.key === "Escape" && !$("settings").hidden', self.js)
        self.assertRegex(self.js, r'document\.addEventListener\("click", \(event\) => \{\s*//[^\n]*\n\s*if \(\$\("settings"\)\.hidden \|\| event\.composedPath\(\)\.includes\(\$\("settings"\)\)')
        self.assertEqual(self.found["settings-close"]["attrs"]["aria-label"], "설정 닫기")

    def test_engine_connect_logic_is_kept(self):
        for needed in ('api("POST", "/api/connect", { engine: e.name })', 'api("POST", `/api/login/${e.name}`)',
                       'api("POST", `/api/logout/${e.name}`)', 'loginBox(e.name, S.login[e.name])', 'await start(); continue;'):
            self.assertIn(needed, self.js)
        self.assertIn('const [text, tone] = connected ? ["준비됨", "ok"] : loginBadge(e);', self.js)


class ChatTabTest(ScreenCase):
    def test_chat_header_mascot_title_streak_and_new_chat(self):
        for ident in ("log", "composer", "text", "send", "new-chat", "quick-chips", "check-chips", "countdown", "legacy-note"):
            self.assertTrue(self.inside(ident, "page-chat"), ident)
        page = self.text_of("page-chat")
        for words in ("수면 코치와 대화", "나에게 맞춘 다정한 수면 코칭", "새 대화", "오늘 기록 체크", "다음 마감 카운트다운"):
            self.assertIn(words, page)
        self.assertNotIn("현재 목표 취침", page)
        self.assertIn('href="#m-sun"', self.html)
        self.assertIn('href="#m-moon"', self.html)
        self.assertRegex(self.html, r'<span class="badge streak" data-streak hidden>')

    def test_composer_placeholder_send_icon_and_quick_chips(self):
        self.assertEqual(self.found["text"]["attrs"]["placeholder"], "점심, 카페인, 내일 기상 시각 등을 편하게 말해 주세요.")
        self.assertRegex(re.search(r'<button type="submit" id="send".*?</button>', self.html, re.S).group(0), r'href="#i-send"')
        self.assertEqual(re.findall(r'data-quick="([^"]+)"', self.html), ["오늘 저녁 뭐 먹을까?", "카페인 마감 확인", "내 패턴 요약해 줘"])
        self.assertIn('$("text").value = chip.dataset.quick;', self.js)

    def test_check_chips_mark_entered_items(self):
        got = self.run_js(("recordOf", "todayRecord", "renderCheckChips"), r"""
const DAY = { today: "2026-12-23", records: [] };
const look = () => $("check-chips").children.map((c) => [c.text, c.cls]);
const out = [look.call(null, renderCheckChips())];
DAY.records = [{ date: "2026-12-23", lunch: "비빔밥", caffeine: [{ kind: "커피", time: "14:00" }], wake: "07:30", dinner: "", score: null }];
renderCheckChips(); out.push(look());
DAY.records[0].score = 0; DAY.records[0].score = 2; DAY.records[0].dinner = "죽"; renderCheckChips(); out.push(look());
console.log(JSON.stringify(out));""")
        nothing, partly, everything = got
        self.assertEqual([t for t, _ in nothing], ["점심 ·", "카페인 ·", "기상 ·", "저녁 ·", "점수 ·"])
        self.assertTrue(all(c == "chip off" for _, c in nothing))
        self.assertEqual(partly, [["점심 ✓", "chip on"], ["카페인 ✓", "chip on"], ["기상 ✓", "chip on"], ["저녁 ·", "chip off"], ["점수 ·", "chip off"]])
        self.assertTrue(all(c == "chip on" for _, c in everything))
        self.assertRegex(self.css, r"\.check-chips \.chip\.on \{[^}]*background: var\(--accent\)")

    def test_countdown_picks_the_next_deadline_in_order_with_time_left_and_progress(self):
        got = self.run_js(PLAN_NAMES, PLAN_FIXTURE + r"""
const at = (s) => new Date(s);
const pick = (s) => { const n = nextMilestone(today, at(s)); return n ? [n.label, n.point.time, minutesText(n.minutesLeft), Math.round(n.progress * 100)] : null; };
console.log(JSON.stringify([pick("2026-12-23T09:59:00"), pick("2026-12-23T14:15:00"), pick("2026-12-23T19:00:00"),
  pick("2026-12-23T23:00:00"), pick("2026-12-24T07:30:00")]));""")
        self.assertEqual(got[0], ["카페인 마감", "14:15", "4시간 16분", 48])     # 06:00부터 14:15까지 중 10시 근처
        self.assertEqual(got[1][0], "저녁 마감")                                  # 마감 시각 정각이면 다음 마감으로
        self.assertEqual(got[2], ["저녁 마감", "19:15", "15분", 95])           # 14:15부터 19:15까지 300분 중 285분
        self.assertEqual(got[3][:3], ["내일 기상", "07:30", "8시간 30분"])         # 목표 취침이 지나면 기상
        self.assertIsNone(got[4])

    def test_reflect_card_after_a_saved_answer(self):
        got = self.run_js(PLAN_NAMES + ("chipCard",), PLAN_FIXTURE + r"""
const showTab = (name) => { shown = name; }; let shown = null;
const card = chipCard();
const chips = card.children[0].children.map(flat);
const foot = card.children[1];
foot.children[1].onclick();
console.log(JSON.stringify({ chips, foot: flat(foot.children[0]), go: flat(foot.children[1]), shown }));""")
        self.assertEqual(got["chips"], ["🌙 넉넉한 취침 22:15", "☕ 카페인 마감 14:15", "🍽️ 저녁 마감 19:15", "🍲 추천 저녁: 두부 야채죽"])
        self.assertEqual(got["foot"], "✓ 오늘 플랜에 반영됨")
        self.assertEqual(got["go"], "오늘 플랜 보기 →")
        self.assertEqual(got["shown"], "plan")
        self.assertIn("if (hasSaveMark(m.text)) addChipSlot(bubble);", self.js)
        self.assertIn("if (lastBubble && hasSaveMark(turnRaw)) addChipSlot(lastBubble);", self.js)

    def test_marks_are_hidden_and_save_marks_are_detected(self):
        got = self.run_js(("MARK_LINE", "MARK_INLINE", "MARK_OPEN", "SAVE_MARK", "visible", "hasSaveMark"), r"""
console.log(JSON.stringify([
  visible("좋아요.\n[기록 | 날짜=2026-12-23 | 점심=비빔밥]\n[코칭 | 구분=추천 | 메뉴=죽 | 이유=편해요]\n푹 쉬어요."),
  visible("쓰는 중 [코칭 | 구분=추"), visible("[할일 등록 | 빨래]\n그리고 [참고] 입니다"),
  hasSaveMark("[기록 | 점수=2]"), hasSaveMark("[코칭 | 구분=추천]"), hasSaveMark("[할일 등록 | 빨래]"), hasSaveMark("그냥 답")]))""")
        self.assertEqual(got, ["좋아요.\n푹 쉬어요.", "쓰는 중 ", "그리고 [참고] 입니다", True, True, False, False])


class PlanTabTest(ScreenCase):
    def test_plan_tab_parts_in_order(self):
        for ident in ("plan-headline", "plan-badges", "plan-help", "plan-tip", "plan-timeline", "plan-tiles", "plan-dinner",
                      "plan-form-card", "plan-checklist", "plan-compare", "plan-wake", "plan-wake-edit", "plan-wake-chat"):
            self.assertTrue(self.inside(ident, "page-plan"), ident)
        order = re.findall(r'id="(plan-headline|plan-timeline|plan-tiles|plan-dinner|plan-form-card|plan-checklist|plan-compare|plan-wake)"', self.html)
        self.assertEqual(order, ["plan-headline", "plan-timeline", "plan-tiles", "plan-dinner", "plan-form-card", "plan-checklist", "plan-compare", "plan-wake"])
        self.assertEqual(self.found["plan-form-card"]["tag"], "details")
        self.assertNotIn("open", self.found["plan-form-card"]["attrs"])           # 입력 폼은 처음에 접혀 있다

    def test_timeline_tip_text_and_help_toggle(self):
        self.assertEqual(self.text_of("plan-tip"), "💡 사람은 보통 90분 단위로 깊은 잠과 얕은 잠을 오가요. 주기가 딱 끝날 때 깨야 개운해서, 잠드는 시간 15분을 더해 역산했어요.")
        self.assertEqual(self.found["plan-help"]["attrs"]["aria-controls"], "plan-tip")
        self.assertIn('$("plan-tip").hidden = !open;', self.js)

    def test_yesterday_two_points_and_empty_today_put_the_generous_bedtime_first_everywhere(self):
        got = self.run_js(PLAN_NAMES, PLAN_FIXTURE + r"""
renderBanner(today); renderTimeline(today); renderTiles(today);
const tiles = $("plan-tiles").children.map((t) => [t.cls, flat(t)]);
console.log(JSON.stringify({ headline: $("plan-headline").text, badges: $("plan-badges").children.map(flat), line: $("plan-line").text,
  timeline: $("plan-timeline").children.map((li) => [li.cls.trim(), flat(li)]), tiles }));""")
        self.assertEqual(got["headline"], "어제보다 가벼운 아침을 준비해요!")
        self.assertEqual(got["badges"][1:], ["코칭 기준 · 넉넉한 취침 22:15", "어제 상쾌함 2점 (낮음)"])
        self.assertTrue(got["line"].startswith("오늘 점수가 비어 있어서 전날(12/22) 점수 2점을 따라요. 넉넉한 취침(9시간 숙면) 22:15 기준"))
        self.assertEqual([t[1] for t in got["timeline"]], ["☕카페인 마감14:15", "🍽️저녁 마감19:15", "🌙넉넉한 취침22:15 (코칭 기준)", "⏰내일 기상07:30"])
        self.assertTrue(got["timeline"][2][0].startswith("coach"))
        generous, recommended, latest, caffeine, dinner = got["tiles"]
        self.assertEqual(generous[0], "tcard basis")                             # 강조는 넉넉한 취침
        self.assertTrue(generous[1].startswith("코칭 기준🌙 넉넉한 취침22:159시간 숙면잠드는 시간 15분 포함 · 어제 피곤해서 추천"))
        self.assertEqual(recommended[0], "tcard")
        self.assertEqual(recommended[1], "🛏️ 권장 취침23:457시간 30분 숙면잠드는 시간 15분 포함 · 평소 적정량")
        self.assertIn("14:15취침 8시간 전점수 반영으로 앞당겼어요 (기본 15:45)", caffeine[1])
        self.assertIn("19:15취침 3시간 전점수 반영으로 앞당겼어요 (기본 20:45)", dinner[1])
        self.assertEqual(latest[0], "tcard latest")

    def test_basic_score_highlights_the_recommended_bedtime(self):
        got = self.run_js(PLAN_NAMES, PLAN_FIXTURE + r"""
today.plan = basic; renderTiles(today); renderBanner(today);
console.log(JSON.stringify({ classes: $("plan-tiles").children.map((t) => t.cls), badges: $("plan-badges").children.map(flat),
  caffeine: flat($("plan-tiles").children[3]) }));""")
        self.assertEqual(got["classes"], ["tcard", "tcard basis", "tcard latest", "tcard", "tcard"])
        self.assertEqual(got["badges"][1], "코칭 기준 · 권장 취침 23:45")
        self.assertNotIn("앞당겼어요", got["caffeine"])

    def test_latest_bedtime_card_warns_and_switches_after_the_deadline(self):
        got = self.run_js(PLAN_NAMES, PLAN_FIXTURE + r"""
renderTiles(today);
const card = $("plan-tiles").children[2];
console.log(JSON.stringify({ text: flat(card), icon: card.children[0].children[0].attrs.class,
  before: latestAlarm(today, new Date("2026-12-23T20:00:00")), after: latestAlarm(today, new Date("2026-12-24T01:40:00")),
  morning: latestAlarm(today, new Date("2026-12-24T08:00:00")) }));""")
        self.assertIn("취침 마지노선", got["text"])
        self.assertIn("01:15", got["text"])
        self.assertIn("다음날", got["text"])
        self.assertIn("⚠️ 좀비 모드 주의보", got["text"])
        self.assertEqual(got["icon"], "battery")
        self.assertEqual(got["before"], "최소 6시간 수면 · 이때도 못 자면 내일 아침 지장 있어요!")
        self.assertEqual(got["after"], "🚨 지금이라도 눈 감는 게 이득이에요!")
        self.assertEqual(got["morning"], got["before"])                          # 기상 뒤에는 다시 평소 문구
        self.assertRegex(self.css, r"\.tcard\.latest \{[^}]*border: 1\.5px solid var\(--coral\)")
        self.assertIn('<symbol id="i-battery"', self.html)

    def test_dinner_card_shows_menu_reason_light_tag_and_avoid_tag(self):
        got = self.run_js(PLAN_NAMES, PLAN_FIXTURE + r"""
renderDinner(today); const full = flat($("plan-dinner"));
today.coaching = null; renderDinner(today); const none = flat($("plan-dinner"));
console.log(JSON.stringify([full, none]));""")
        self.assertIn("추천 저녁 메뉴: 두부 야채죽", got[0])
        self.assertIn("속이 편한 가벼운 저녁이 좋아요.", got[0])
        self.assertIn("가벼운 저녁 권장", got[0])
        self.assertIn("피할 음식: 매운 음식", got[0])
        self.assertIn("아직 저녁 추천이 없어요", got[1])
        self.assertIn('<symbol id="i-bowl"', self.html)

    def test_checklist_uses_the_dinner_deadline_and_saves_checks(self):
        got = self.run_js(PLAN_NAMES, PLAN_FIXTURE + r"""
renderChecklist(today);
const items = $("plan-checklist").children.map((li) => flat(li));
const box = $("plan-checklist").children[1].children[0].children[0];
box.checked = true; box.onchange();
renderChecklist(today);
const again = $("plan-checklist").children.map((li) => li.children[0].children[0].checked);
console.log(JSON.stringify({ items, saved: localStorage.data, again }));""")
        self.assertEqual(got["items"], ["카페인 마감 지키기", "19:15 전 가벼운 저녁", "취침 30분 전 폰 멀리하기"])
        self.assertEqual(got["saved"], {"daybridge-check-2026-12-23": '{"dinner":true}'})
        self.assertEqual(got["again"], [False, True, False])

    def test_compare_with_yesterday(self):
        got = self.run_js(PLAN_NAMES, PLAN_FIXTURE + r"""
const out = [];
renderCompare(today); out.push(flat($("plan-compare")));
today.plan = basic; renderCompare(today); out.push(flat($("plan-compare")));
yesterday.sleep = null; renderCompare(today); out.push(flat($("plan-compare")));
DAY.records = [today]; renderCompare(today); out.push(flat($("plan-compare")));
console.log(JSON.stringify(out));""")
        self.assertEqual(got[0], "어제2점 · 4시간 30분 수면→오늘 목표9시간+4시간 30분 더 확보")
        self.assertEqual(got[1], "어제2점 · 4시간 30분 수면→오늘 목표7시간 30분+3시간 더 확보")
        self.assertIn("어제 실제 수면 시간(기상·취침 시각)이 없어 비교하지 못했어요.", got[2])
        self.assertEqual(got[3], "어제 기록이 없어요. 기록이 쌓이면 어제와 비교해 드려요.")

    def test_wake_goal_buttons(self):
        self.assertIn("직접 수정하기", self.text_of("plan-wake-edit"))
        self.assertIn("대화에서 수정하기", self.text_of("plan-wake-chat"))
        self.assertIn('$("plan-form-card").open = true;', self.js)
        self.assertIn('input.value = "내일 기상 시각 바꿀래: ";', self.js)
        self.assertRegex(self.js, r'\$\("plan-wake-chat"\)\.onclick = \(\) => \{\s*showTab\("chat"\);')

    def test_the_form_saves_every_item_through_the_records_api(self):
        self.assertIn("api(\"POST\", `/api/daybridge/records/${PLAN.date}`, readForm())", self.js)
        for key in ("lunch", "dinner", "caffeine", "wake", "actual_bed", "nap", "exercise", "score", "coaching", "avoid"):
            self.assertRegex(self.js, rf"\b{key}\b")


class LogTabTest(ScreenCase):
    def test_log_tab_title_badges_graph_records_and_patterns(self):
        page = self.text_of("page-log")
        for words in ("기록 · 패턴 분석", "나의 수면과 일상 리듬을 돌아봐요", "최근 7일 상쾌함 점수 추이", "최근 기록 (최근 3일)",
                      "내 수면 패턴 요약", "예시 3일치로 되돌리기"):
            self.assertIn(words, page)
        for ident in ("log-avg", "trend", "trend-legend", "day-records", "day-reset", "pattern-grid"):
            self.assertTrue(self.inside(ident, "page-log"), ident)
        legend = re.findall(r'<span class="swatch (\w+)"></span>([^<]+)</li>', self.html)
        self.assertEqual(legend, [("high", "상쾌함 높음"), ("mid", "보통"), ("low", "낮음")])
        self.assertRegex(self.js, r'confirm\([^)]*\)\) return;\s*api\("POST", "/api/daybridge/reset", \{ confirm: true \}\)')

    def test_graph_has_seven_bars_with_stars_scores_and_heights(self):
        got = self.run_js(("shortDate", "WEEKDAYS", "weekdayOf", "dateLabel", "shiftDate", "GRAPH_DAYS", "renderTrend"), r"""
const DAY = { today: "2026-12-23", records: [{ date: "2026-12-23", score: 2 }, { date: "2026-12-22", score: 5 }, { date: "2026-12-20", score: 3 }, { date: "2026-12-21", score: null }] };
renderTrend();
const cols = $("trend").children;
console.log(JSON.stringify(cols.map((c) => [c.cls, flat(c.children[0]), flat(c.children[1]), c.children[2].children[0].style.height, flat(c.children[3])])));""")
        self.assertEqual(len(got), 7)
        self.assertEqual(got[0], ["bar-col empty", "", "-", "0%", "12/17(목)"])
        self.assertEqual(got[3], ["bar-col s3", "★★★", "3점", "60%", "12/20(일)"])
        self.assertEqual(got[4], ["bar-col empty", "", "-", "0%", "12/21(월)"])
        self.assertEqual(got[5], ["bar-col s5", "★★★★★", "5점", "100%", "12/22(화)"])
        self.assertEqual(got[6], ["bar-col s2", "★★", "2점", "40%", "12/23(수)"])

    def test_recent_three_days_newest_first(self):
        got = self.run_js(("shortDate", "WEEKDAYS", "weekdayOf", "recordItem"), r"""
const openPlan = () => {};
const r = { date: "2026-12-22", score: 2, lunch: "비빔밥", dinner: "김치찌개", caffeine: [{ kind: "라떼", time: "13:00" }], wake: "06:30", actual_bed: "02:00" };
console.log(JSON.stringify(flat(recordItem(r))));""")
        self.assertEqual(got, "12/22 (화)상쾌함 2점→점심: 비빔밥 · 저녁: 김치찌개 · 카페인: 13:00 · 기상: 06:30 · 실제 취침: 02:00수정")
        self.assertIn("const recent = DAY.records.slice(0, 3);", self.js)

    def test_pattern_grid_has_four_cards_with_server_sentences(self):
        got = self.run_js(("nowrapped", "PATTERN_CARDS", "patternSentence", "renderPatterns"), r"""
const summary = { patterns: [
  { key: "late_caffeine", sentence: "늦은 카페인이 있던 날은 평균 2.0점(1일)으로, 없던 날의 평균 3.5점(2일)보다 1.5점 낮았어요." },
  { key: "late_bed", sentence: null }, { key: "exercise", sentence: null },
  { key: "nap", sentence: "낮잠이 있던 날은 평균 2.0점(1일)으로, 없던 날의 평균 3.5점(2일)보다 1.5점 낮았어요." },
  { key: "light_dinner", sentence: "가벼운 저녁이 있던 날은 평균 5.0점(1일)으로, 없던 날의 평균 2.0점(2일)보다 3.0점 높았어요." }] };
renderPatterns(summary);
console.log(JSON.stringify($("pattern-grid").children.map((c) => [flat(c.children[0]), flat(c.children[1]), flat(c.children[2])])));""")
        self.assertEqual([g[:2] for g in got], [["☕", "카페인 컷오프"], ["🌙", "취침 타이밍"], ["👟", "운동 & 활동"], ["🍲", "저녁 식사"]])
        self.assertTrue(got[0][2].startswith("늦은 카페인이 있던 날은"))
        self.assertEqual(got[1][2], "기록이 더 쌓이면 알려 드릴게요.")
        self.assertTrue(got[2][2].startswith("낮잠이 있던 날은"))                 # 운동 문장이 없으면 낮잠 문장
        self.assertTrue(got[3][2].startswith("가벼운 저녁이 있던 날은"))
        self.assertRegex(self.css, r"\.pattern-grid \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)")

    def test_average_badge_wording_and_numbers_kept_on_one_line(self):
        got = self.run_js(("nowrapped", "averageText"), r"""
const parts = nowrapped("늦은 카페인이 있던 날은 평균 2.0점(1일)으로, 없던 날의 평균 3.5점(2일)보다 1.5점 낮았어요.").children;
console.log(JSON.stringify([averageText({ days: 7, records: 3, scored: 3, average_score: 3 }), averageText({ days: 7, records: 7, scored: 6, average_score: 3.04 }),
  averageText({ days: 7, records: 2, scored: 0, average_score: null }), parts.filter((c) => typeof c !== "string").map((c) => c.text)]))""")
        self.assertEqual(got[:3], ["최근 기록 평균 3.0점", "최근 7일 평균 3.0점", "아직 점수가 없어요"])
        self.assertEqual(got[3], ["평균 2.0점(1일)", "평균 3.5점(2일)", "1.5점"])
        self.assertRegex(self.css, r"\.nw \{ white-space: nowrap; \}")

    def test_streak_badges_follow_the_server_count(self):
        self.assertEqual(len(re.findall(r"data-streak", self.html)), 2)            # 대화 탭과 기록·패턴 탭(오늘 플랜은 그릴 때 만든다)
        self.assertIn("badge.textContent = days ? `🔥 연속 기록 ${days}일째` : \"\";", self.js)


class ThemeTest(ScreenCase):
    def theme_harness(self, body, search=""):
        harness = r"""
const window = { BRAND_ACCENT: "#2F7F8C" };
const root = { dataset: {}, style: { props: {}, setProperty(k, v) { this.props[k] = v; }, removeProperty(k) { delete this.props[k]; } } };
const document = { documentElement: root, dispatchEvent() {} };
let saved = null;
const localStorage = { getItem: () => saved, setItem: (k, v) => { saved = v; } };
const location = { search: "%s" };
class CustomEvent {}
const setInterval = () => {};
const RealDate = Date;
const at = (hour) => { global.Date = class extends RealDate { getHours() { return hour; } }; };
""" % search
        return self.run_node(harness + self.theme + "\n" + body)

    def test_auto_theme_boundaries(self):
        got = self.theme_harness("console.log(JSON.stringify(Array.from({ length: 24 }, (_, h) => window.DayTheme.themeForHour(h))))")
        self.assertEqual(got[:6], ["night"] * 6)
        self.assertEqual(got[6:19], ["morning"] * 13)
        self.assertEqual(got[19:], ["night"] * 5)

    def test_manual_modes_and_the_url_override(self):
        body = r"""
const out = [];
const snap = () => out.push([root.dataset.theme, root.dataset.themeMode, root.style.props["--accent"] || null]);
at(23); window.DayTheme.set("auto"); snap();
at(10); window.DayTheme.apply(); snap();
window.DayTheme.set("night"); snap();
at(23); window.DayTheme.set("morning"); snap();
saved = "broken"; window.DayTheme.apply(); snap();
console.log(JSON.stringify(out));"""
        self.assertEqual(self.theme_harness(body), [["night", "auto", None], ["morning", "auto", "#2F7F8C"], ["night", "night", None],
                                                    ["morning", "morning", "#2F7F8C"], ["night", "auto", None]])
        forced = self.theme_harness('at(10); window.DayTheme.apply(); console.log(JSON.stringify([root.dataset.theme, saved]));', "?theme=night")
        self.assertEqual(forced, ["night", None])                                  # 주소로 고정해도 저장하지 않는다

    def test_both_themes_define_every_color_token(self):
        root = re.search(r"^:root \{(.*?)\n\}", self.css, re.S | re.M).group(1)
        night = re.search(r':root\[data-theme="night"\] \{(.*?)\n\}', self.css, re.S).group(1)
        for token in ("--bg", "--bg-image", "--surface", "--surface-solid", "--sunken", "--text", "--muted", "--line", "--shadow",
                      "--accent", "--on-accent", "--ok", "--warn", "--error", "--coral", "--bar-high", "--bar-mid", "--bar-low"):
            self.assertRegex(root, rf"{token}:", token)
            self.assertRegex(night, rf"{token}:", token)
        self.assertIn("color-scheme: dark;", night)
        self.assertNotIn("prefers-color-scheme", self.css)

    def test_no_hard_coded_colors_outside_the_theme_blocks(self):
        rest = re.sub(r"^:root \{.*?\n\}", "", self.css, flags=re.S | re.M)
        rest = re.sub(r':root\[data-theme="night"\] \{.*?\n\}', "", rest, flags=re.S)
        self.assertEqual(re.findall(r"#[0-9A-Fa-f]{3,8}\b", rest), [])

    def test_mascots_swap_with_the_theme(self):
        self.assertIn(':root:not([data-theme="night"]) .only-night { display: none; }', self.css)
        self.assertIn(':root[data-theme="night"] .only-morning { display: none; }', self.css)
        self.assertEqual(len(re.findall(r'class="[^"]*\bonly-morning\b', self.html)), 3)      # 로고, 대화 머리, 오늘 플랜 인사
        self.assertEqual(len(re.findall(r'class="[^"]*\bonly-night\b', self.html)), 3)

    def test_theme_script_loads_before_the_page_draws(self):
        self.assertLess(self.html.index('/static/theme.js'), self.html.index('<body>'))

    def contrast(self, foreground, background):
        def luminance(hex_color):
            rgb = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
            lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
            return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
        a, b = sorted((luminance(foreground), luminance(background)), reverse=True)
        return (a + 0.05) / (b + 0.05)

    def test_text_contrast_is_readable_in_both_themes(self):
        root = dict(re.findall(r"(--[\w-]+): (#[0-9A-Fa-f]{6});", re.search(r"^:root \{(.*?)\n\}", self.css, re.S | re.M).group(1)))
        night = dict(re.findall(r"(--[\w-]+): (#[0-9A-Fa-f]{6});", re.search(r':root\[data-theme="night"\] \{(.*?)\n\}', self.css, re.S).group(1)))
        for name, tokens in (("아침", root), ("밤", night)):
            surface = tokens["--surface-solid"]
            self.assertGreaterEqual(self.contrast(tokens["--text"], surface), 7, name)          # 본문
            self.assertGreaterEqual(self.contrast(tokens["--muted"], surface), 4.5, name)       # 덜 중요한 글
            self.assertGreaterEqual(self.contrast(tokens["--on-accent"], tokens["--accent"]), 4.5, name)   # 틸 버튼과 선택된 탭
            for token in ("--ok", "--warn", "--error"):                                          # 배지와 마지노선 경고 글
                self.assertGreaterEqual(self.contrast(tokens[token], surface), 4.5, f"{name} {token}")
        self.assertGreaterEqual(self.contrast("#FFFFFF", self.brand["accent"]), 4.5)              # 아침 강조색 위의 흰 글자


if __name__ == "__main__":
    unittest.main()
