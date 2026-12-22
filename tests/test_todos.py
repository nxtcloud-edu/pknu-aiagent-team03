"""할 일 목록을 확인한다: 에이전트의 표시(todos.py), 앱 API(/api/todos), 엔진에 보내는 안내. 실제 엔진을 부르지 않는다.

가짜 엔진은 받은 질문을 "받음: "과 함께 그대로 되돌려 준다. 그래서 질문에 표시를 적으면 "에이전트가 표시를 적은 답"이 된다.

실행: python -m unittest discover tests
"""

import datetime
import json
import pathlib
import re
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from html.parser import HTMLParser

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
sys.path.insert(0, str(pathlib.Path(__file__).parent))

import custom_loader  # noqa: E402
import dashboard  # noqa: E402
import todos  # noqa: E402
from test_dashboard import fake_factory  # noqa: E402

SAMPLE = [
    {"id": 1, "title": "보고서 쓰기", "due": "2025-06-30", "status": "예정"},
    {"id": 2, "title": "장보기", "due": "", "status": "완료"},
]


class StoreTestCase(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        self.path = self.dir / "todos.json"
        self.store = todos.TodoStore(self.path)

    def put(self, data):
        self.path.write_text(data if isinstance(data, str) else json.dumps(data, ensure_ascii=False), encoding="utf-8")

    def titles(self):
        return [(i["title"], i["status"]) for i in self.store.read()]


class ParseMarksTest(unittest.TestCase):
    def test_finds_marks_in_order_with_trimmed_fields(self):
        text = "알겠습니다.\n[할일 등록 |  보고서 쓰기 | 2025-06-30 ]\n그리고\n[할일 완료|장보기]\n끝"
        self.assertEqual(todos.parse_marks(text), [("등록", ["보고서 쓰기", "2025-06-30"]), ("완료", ["장보기"])])

    def test_ignores_things_that_are_not_marks(self):
        for text in ["", None, "[할일 보기 | 가]", "[할일 등록]", "할일 등록 | 가", "[일정 등록 | 가]", "[할일 등록 | 가"]:
            self.assertEqual(todos.parse_marks(text), [], text)

    def test_mark_can_sit_inside_a_sentence(self):
        self.assertEqual(todos.parse_marks("등록했습니다 [할일 등록 | 빨래] 끝"), [("등록", ["빨래"])])


class ApplyMarksTest(StoreTestCase):
    def test_register_with_and_without_date(self):
        results = self.store.apply("[할일 등록 | 보고서 쓰기 | 2025-06-30]\n[할일 등록 | 장보기]")
        self.assertEqual([ok for _, ok in results], [True, True])
        self.assertEqual(self.store.read(), [
            {"id": 1, "title": "보고서 쓰기", "due": "2025-06-30", "status": "예정"},
            {"id": 2, "title": "장보기", "due": "", "status": "예정"}])

    def test_bad_date_is_dropped_but_item_is_registered(self):
        for bad in ("내일", "2025-13-01", "2025-6-3", "2025-02-30"):
            self.path.unlink(missing_ok=True)
            (text, ok), = self.store.apply(f"[할일 등록 | 가 | {bad}]")
            self.assertTrue(ok)
            self.assertIn("날짜가 아니라", text)
            self.assertEqual(self.store.read()[0]["due"], "", bad)

    def test_duplicate_planned_title_is_not_added_twice(self):
        self.store.apply("[할일 등록 | 빨래]")
        (text, ok), = self.store.apply("[할일 등록 | 빨래]")
        self.assertFalse(ok)
        self.assertIn("이미 있습니다", text)
        self.assertEqual(len(self.store.read()), 1)
        self.store.apply("[할일 완료 | 빨래]")
        self.assertTrue(self.store.apply("[할일 등록 | 빨래]")[0][1])   # 완료된 것과 같은 제목은 새로 등록한다
        self.assertEqual(self.titles(), [("빨래", "완료"), ("빨래", "예정")])

    def test_complete_revert_and_delete(self):
        self.put(SAMPLE)
        self.assertEqual(self.store.apply("[할일 완료 | 보고서 쓰기]")[0][1], True)
        self.assertEqual(self.titles(), [("보고서 쓰기", "완료"), ("장보기", "완료")])
        self.assertEqual(self.store.apply("[할일 예정 | 장보기]")[0][1], True)
        self.assertEqual(self.titles(), [("보고서 쓰기", "완료"), ("장보기", "예정")])
        self.assertEqual(self.store.apply("[할일 삭제 | 보고서 쓰기]")[0][1], True)
        self.assertEqual(self.titles(), [("장보기", "예정")])

    def test_title_matching_ignores_case_and_accepts_a_unique_part(self):
        self.put([{"id": 1, "title": "Report 쓰기", "due": "", "status": "예정"},
                  {"id": 2, "title": "장보기", "due": "", "status": "예정"}])
        self.store.apply("[할일 완료 | report 쓰기]\n[할일 완료 | 장보]")
        self.assertEqual(self.titles(), [("Report 쓰기", "완료"), ("장보기", "완료")])

    def test_unknown_ambiguous_and_already_in_that_state(self):
        self.put([{"id": 1, "title": "책 읽기", "due": "", "status": "예정"},
                  {"id": 2, "title": "책 반납", "due": "", "status": "예정"},
                  {"id": 3, "title": "빨래", "due": "", "status": "완료"}])
        (missing, a), (many, b), (again, c) = self.store.apply("[할일 완료 | 없는 일]\n[할일 삭제 | 책]\n[할일 완료 | 빨래]")
        self.assertEqual((a, b, c), (False, False, False))
        self.assertIn("찾지 못했습니다", missing)
        self.assertIn("여럿", many)
        self.assertIn("이미 완료", again)
        self.assertEqual(len(self.store.read()), 3)

    def test_same_title_picks_the_one_that_needs_the_change(self):
        self.put([{"id": 1, "title": "빨래", "due": "", "status": "완료"},
                  {"id": 2, "title": "빨래", "due": "", "status": "예정"}])
        self.store.apply("[할일 완료 | 빨래]")
        self.assertEqual([i["status"] for i in self.store.read()], ["완료", "완료"])

    def test_missing_title_is_refused(self):
        (text, ok), = self.store.apply("[할일 등록 | ]")
        self.assertFalse(ok)
        self.assertFalse(self.path.exists())

    def test_text_without_marks_does_not_touch_the_file(self):
        self.assertEqual(self.store.apply("그냥 답입니다."), [])
        self.assertFalse(self.path.exists())

    def test_nothing_is_written_when_every_mark_failed(self):
        self.put(SAMPLE)
        before = self.path.read_bytes()
        self.store.apply("[할일 완료 | 없는 일]")
        self.assertEqual(self.path.read_bytes(), before)

    def test_ids_are_not_reused_while_items_remain(self):
        self.store.apply("[할일 등록 | 가]\n[할일 등록 | 나]\n[할일 삭제 | 가]\n[할일 등록 | 다]")
        self.assertEqual([i["id"] for i in self.store.read()], [2, 3])

    def test_broken_file_raises_and_is_not_overwritten(self):
        self.put("[{\"id\": 1,")
        with self.assertRaises(todos.TodoError):
            self.store.apply("[할일 등록 | 가]")
        self.assertEqual(self.path.read_text(encoding="utf-8"), "[{\"id\": 1,")


class StoreTest(StoreTestCase):
    def test_missing_or_empty_file_is_empty_list(self):
        self.assertEqual(self.store.read(), [])
        self.put("  \n")
        self.assertEqual(self.store.read(), [])

    def test_hand_edited_file_is_tolerated(self):
        self.put([{"title": "가"}, {"id": 5, "title": "나", "due": 3, "status": "끝"}, {"id": 5, "title": "다"},
                  {"id": 6}, "글", {"id": 7, "title": " "}])
        items = self.store.read()
        self.assertEqual([i["title"] for i in items], ["가", "나", "다"])
        self.assertEqual(len({i["id"] for i in items}), 3)
        self.assertTrue(all(i["status"] == "예정" and i["due"] == "" for i in items))

    def test_not_a_list_raises(self):
        self.put({"items": []})
        with self.assertRaises(todos.TodoError):
            self.store.read()

    def test_set_status_and_delete(self):
        self.put(SAMPLE)
        self.assertEqual(self.store.set_status(1, "완료")["status"], "완료")
        self.assertEqual(self.store.set_status(2, "예정")["status"], "예정")
        self.assertIsNone(self.store.set_status(99, "완료"))
        with self.assertRaises(ValueError):
            self.store.set_status(1, "끝")
        self.assertTrue(self.store.delete(1))
        self.assertFalse(self.store.delete(1))
        self.assertEqual([i["id"] for i in self.store.read()], [2])
        self.assertFalse((self.dir / "todos.json.tmp").exists())

    def test_korean_is_kept_as_is(self):
        self.put(SAMPLE)
        self.store.set_status(1, "완료")
        self.assertIn("보고서 쓰기", self.path.read_text(encoding="utf-8"))


class TodoApiTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        (self.root / "workspace").mkdir()
        self.file = self.root / "todos.json"
        self.platform = dashboard.Platform(self.root, client_factory=fake_factory,
                                           status_checker=lambda name: True,
                                           install_checker=lambda engine: True)
        self.server = dashboard.serve(self.platform, port=0)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        if self.platform.client:
            self.platform.client.close()

    def put(self, data):
        self.file.write_text(data if isinstance(data, str) else json.dumps(data, ensure_ascii=False), encoding="utf-8")

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, method=method,
                                         headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            with error:
                return error.code, json.loads(error.read())

    def ask(self, text):
        """질문을 보내고, 그 차례가 끝날 때까지 기다린다. 그 차례의 사건을 돌려준다."""
        start = len(self.platform.log.events)
        self.assertEqual(self.call("POST", "/api/prompt", {"text": text})[0], 202)
        deadline = time.time() + 15
        while time.time() < deadline:
            events = self.platform.log.events[start:]
            if any(e["type"] == "done" for e in events):
                return events
            time.sleep(0.05)
        self.fail("차례가 끝나지 않았습니다.")

    # ---- 목록 읽기 ----

    def test_list_without_file(self):
        self.assertEqual(self.call("GET", "/api/todos"), (200, {"todos": [], "error": None}))

    def test_list_has_title_due_and_status(self):
        self.put(SAMPLE)
        self.assertEqual(self.call("GET", "/api/todos"), (200, {"todos": SAMPLE, "error": None}))

    def test_broken_file_gives_error_text(self):
        self.put("[[")
        status, body = self.call("GET", "/api/todos")
        self.assertEqual((status, body["todos"]), (200, []))
        self.assertIn("JSON", body["error"])

    # ---- 화면에서 바꾸기 ----

    def test_change_status_both_ways(self):
        self.put(SAMPLE)
        status, body = self.call("POST", "/api/todos/1", {"status": "완료"})
        self.assertEqual((status, body["id"], body["status"]), (200, 1, "완료"))
        self.assertEqual(self.call("POST", "/api/todos/1", {"status": "예정"})[1]["status"], "예정")

    def test_change_status_rejects_bad_input(self):
        self.put(SAMPLE)
        for body in ({"status": "끝"}, {"status": True}, {"done": True}, {}):
            self.assertEqual(self.call("POST", "/api/todos/1", body)[0], 400, body)
        self.assertEqual(self.call("POST", "/api/todos/99", {"status": "완료"})[0], 404)

    def test_delete(self):
        self.put(SAMPLE)
        self.assertEqual(self.call("DELETE", "/api/todos/1"), (200, {"ok": True}))
        self.assertEqual([t["id"] for t in self.call("GET", "/api/todos")[1]["todos"]], [2])
        self.assertEqual(self.call("DELETE", "/api/todos/1")[0], 404)

    def test_actions_on_broken_file_are_409_and_keep_file(self):
        self.put("[[")
        self.assertEqual(self.call("POST", "/api/todos/1", {"status": "완료"})[0], 409)
        self.assertEqual(self.call("DELETE", "/api/todos/1")[0], 409)
        self.assertEqual(self.file.read_text(encoding="utf-8"), "[[")

    # ---- 에이전트의 표시 ----

    def test_marks_in_the_answer_change_the_list(self):
        events = self.ask("[할일 등록 | 보고서 쓰기 | 2025-06-30]\n등록했습니다.")
        self.assertIn("todos", [e["type"] for e in events])
        self.assertEqual(self.call("GET", "/api/todos")[1]["todos"],
                         [{"id": 1, "title": "보고서 쓰기", "due": "2025-06-30", "status": "예정"}])
        self.ask("[할일 완료 | 보고서 쓰기]")
        self.assertEqual(self.call("GET", "/api/todos")[1]["todos"][0]["status"], "완료")
        self.ask("[할일 삭제 | 보고서 쓰기]")
        self.assertEqual(self.call("GET", "/api/todos")[1]["todos"], [])

    def test_agent_does_not_need_any_tool_or_file(self):
        events = self.ask("[할일 등록 | 빨래]")
        self.assertEqual([e for e in events if e["type"] in ("tool", "permission", "rule")], [])
        self.assertFalse((self.root / "workspace" / "할일.json").exists())

    def test_what_was_done_is_left_as_a_note_in_the_conversation(self):
        events = self.ask("[할일 등록 | 빨래 | 2025-07-01]")
        note = [e for e in events if e["type"] == "note"][0]
        self.assertIn("할 일 등록: 빨래", note["text"])
        self.assertIn("마감 2025-07-01", note["text"])
        self.assertFalse(note["error"])
        saved = [m for m in self.call("GET", "/api/conversation")[1]["messages"] if m["role"] == "note"]
        self.assertEqual(saved[-1]["text"], note["text"])

    def test_failed_mark_is_shown_as_an_error_note(self):
        events = self.ask("[할일 완료 | 없는 일]")
        note = [e for e in events if e["type"] == "note"][0]
        self.assertTrue(note["error"])
        self.assertIn("찾지 못했습니다", note["text"])
        self.assertEqual(self.call("GET", "/api/todos")[1]["todos"], [])

    def test_answer_without_marks_leaves_the_list_and_adds_no_note(self):
        self.put(SAMPLE)
        before = self.file.read_bytes()
        events = self.ask("안녕하세요")
        self.assertEqual([e for e in events if e["type"] in ("note", "todos")], [])
        self.assertEqual(self.file.read_bytes(), before)

    def test_broken_file_during_a_turn_is_reported_not_overwritten(self):
        self.put("[[")
        events = self.ask("[할일 등록 | 빨래]")
        note = [e for e in events if e["type"] == "note"][0]
        self.assertTrue(note["error"])
        self.assertIn("고치지 못했습니다", note["text"])
        self.assertEqual(self.file.read_text(encoding="utf-8"), "[[")

    # ---- 엔진에 보내는 안내 ----

    def test_session_opens_with_the_current_list_in_the_preamble(self):
        self.put(SAMPLE)
        self.ask("안녕하세요")
        sent = [m for m in self.call("GET", "/api/conversation")[1]["messages"] if m["role"] == "preamble"][0]["text"]
        self.assertIn("- 보고서 쓰기 (예정, 마감 2025-06-30)", sent)
        self.assertIn("- 장보기 (완료)", sent)


class Outline(HTMLParser):
    """index.html에서 id가 있는 칸마다 바깥 칸(id와 태그)의 목록을 모은다."""

    def __init__(self):
        super().__init__()
        self.stack, self.found, self.text = [], {}, {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag not in ("meta", "link", "input", "br"):
            self.stack.append((tag, attrs.get("id")))
        if attrs.get("id"):
            self.found[attrs["id"]] = {"tag": tag, "attrs": attrs, "parents": list(self.stack[:-1])}
            self.text[attrs["id"]] = ""

    def handle_endtag(self, tag):
        while self.stack and self.stack[-1][0] != tag:
            self.stack.pop()
        if self.stack:
            self.stack.pop()

    def handle_data(self, data):
        for _, ident in self.stack:
            if ident:
                self.text[ident] += data


class TodoScreenTest(unittest.TestCase):
    """화면의 짜임. 브라우저 없이 index.html과 app.js의 약속을 본다."""

    @classmethod
    def setUpClass(cls):
        static = pathlib.Path(__file__).parent.parent / "app" / "static"
        cls.js = (static / "app.js").read_text(encoding="utf-8")
        cls.outline = Outline()
        cls.outline.feed((static / "index.html").read_text(encoding="utf-8"))
        cls.found = cls.outline.found

    def inside(self, ident, container):
        return container in [p[1] for p in self.found[ident]["parents"]]

    def test_two_tabs_chat_and_todos_each_control_a_page(self):
        for tab, page, label in (("tab-chat", "page-chat", "대화"), ("tab-todos", "page-todos", "할 일")):
            self.assertEqual(self.found[tab]["attrs"]["role"], "tab")
            self.assertEqual(self.found[tab]["attrs"]["aria-controls"], page)
            self.assertIn(page, self.found)
            self.assertTrue(self.outline.text[tab].strip().startswith(label))
        self.assertEqual(self.found["tab-chat"]["attrs"]["aria-selected"], "true")   # 처음에는 대화 탭
        self.assertIn("hidden", self.found["page-todos"]["attrs"])

    def test_todo_lists_live_only_in_the_todos_tab(self):
        for ident in ("todo-open", "todo-done", "todo-error"):
            self.assertTrue(self.inside(ident, "page-todos"), ident)
            self.assertFalse(self.inside(ident, "page-chat"), ident)
        for ident in ("engine-list", "log", "composer", "new-chat"):
            self.assertTrue(self.inside(ident, "page-chat"), ident)
            self.assertFalse(self.inside(ident, "page-todos"), ident)

    def test_planned_and_done_are_two_separate_columns(self):
        self.assertTrue(self.inside("todo-open", "todo-col-open"))
        self.assertTrue(self.inside("todo-done", "todo-col-done"))
        self.assertFalse(self.inside("todo-open", "todo-col-done"))
        self.assertFalse(self.inside("todo-done", "todo-col-open"))
        self.assertEqual(self.found["todo-col-open"]["parents"], self.found["todo-col-done"]["parents"])   # 나란히 놓인 두 칸
        self.assertTrue(self.outline.text["todo-col-open"].strip().startswith("예정"))
        self.assertTrue(self.outline.text["todo-col-done"].strip().startswith("완료"))
    def test_every_id_the_script_uses_exists_in_the_page(self):
        used = set(re.findall(r'\$\("([^"]+)"\)', self.js))
        self.assertTrue({"todo-open", "todo-done", "todo-error", "todo-count"} <= used)
        self.assertEqual(sorted(used - set(self.found)), [])
        for tab in re.search(r'const TABS = \[(.*?)\]', self.js).group(1).replace('"', "").split(","):
            self.assertIn("tab-" + tab.strip(), self.found)
            self.assertIn("page-" + tab.strip(), self.found)

    def test_buttons_move_items_both_ways_and_the_agent_event_still_refreshes(self):
        self.assertIn('"완료로 옮기기"', self.js)
        self.assertIn('"예정으로 되돌리기"', self.js)
        self.assertIn('{ status: isDone ? "예정" : "완료" }', self.js)
        self.assertIn('case "todos": loadTodos()', self.js)      # 대화에서 에이전트가 바꾸면 목록이 따라 바뀐다


class PreambleTest(unittest.TestCase):
    def setUp(self):
        self.custom = pathlib.Path(tempfile.mkdtemp())

    def test_rules_explain_the_marks_and_forbid_files_and_commands(self):
        text = custom_loader.preamble(self.custom, today="2025-06-01")
        section = text[text.index("## 할 일 목록"):]
        for needle in ("[할일 등록 | 제목 | 마감 날짜]", "[할일 완료 | 제목]", "[할일 예정 | 제목]", "[할일 삭제 | 제목]",
                       "YYYY-MM-DD", "파일로 만들거나 고치지 않고", "오늘 날짜: 2025-06-01"):
            self.assertIn(needle, section)

    def test_today_defaults_to_the_real_date(self):
        self.assertIn(f"오늘 날짜: {datetime.date.today().isoformat()}", custom_loader.preamble(self.custom))

    def test_empty_list_is_said_so(self):
        self.assertIn("지금의 할 일: 없다.", custom_loader.preamble(self.custom))

    def test_long_list_is_cut(self):
        items = [{"id": n, "title": f"일{n}", "due": "", "status": "예정"} for n in range(1, custom_loader.TODO_LIST_MAX + 6)]
        text = custom_loader.preamble(self.custom, todos=items)
        self.assertIn(f"- 일{custom_loader.TODO_LIST_MAX} (예정)", text)
        self.assertNotIn(f"- 일{custom_loader.TODO_LIST_MAX + 1} ", text)
        self.assertIn("…외 5개", text)

    def test_rules_example_marks_are_valid_marks(self):
        examples = [r for r in custom_loader.TODO_RULES if "`[할일 등록" in r]
        self.assertEqual(len(examples), 1)
        self.assertEqual(todos.parse_marks("[할일 등록 | 제목 | 2025-06-30]"), [("등록", ["제목", "2025-06-30"])])


if __name__ == "__main__":
    unittest.main()
