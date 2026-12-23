"""피드백 저장(feedback.py)과 앱 API(/api/feedback), 파비콘 응답을 확인한다. 실제 엔진을 부르지 않는다.

실행: python -m unittest discover tests
"""

import datetime
import json
import pathlib
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))

import dashboard  # noqa: E402
import feedback  # noqa: E402
from feedback import FeedbackError, FeedbackFileError, FeedbackStore  # noqa: E402

NOW = datetime.datetime(2026, 12, 23, 10, 30, 15, 123456)
GOOD = {"kind": "기능 제안", "rating": 4, "message": "카페인 마감 알림이 있으면 좋겠어요", "contact": "me@example.com"}


class FeedbackStoreTest(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        self.path = self.dir / "feedback.json"
        self.store = FeedbackStore(self.path, lambda: NOW)

    def test_add_saves_with_id_and_time_and_list_is_newest_first(self):
        first = self.store.add(GOOD)
        self.assertEqual(first, {"id": 1, **GOOD, "created": "2026-12-23T10:30:15"})
        second = self.store.add({"kind": "불편·버그", "message": "버튼이 겹쳐요"})
        self.assertEqual((second["id"], second["rating"], second["contact"]), (2, None, ""))
        self.assertEqual([i["id"] for i in self.store.list()], [2, 1])
        self.assertEqual(json.loads(self.path.read_text(encoding="utf-8"))[0]["message"], GOOD["message"])

    def test_text_is_trimmed_and_korean_is_kept(self):
        saved = self.store.add({"kind": "디자인·기타", "message": "  색이 예뻐요  ", "contact": "  010-0000-0000  "})
        self.assertEqual((saved["message"], saved["contact"]), ("색이 예뻐요", "010-0000-0000"))
        self.assertIn("색이 예뻐요", self.path.read_text(encoding="utf-8"))
        self.assertFalse((self.dir / "feedback.json.tmp").exists())

    def test_every_kind_and_rating_is_accepted(self):
        for kind in feedback.KINDS:
            for rating in (None, 1, 2, 3, 4, 5):
                self.store.add({"kind": kind, "rating": rating, "message": "좋아요"})
        self.assertEqual(len(self.store.list()), len(feedback.KINDS) * 6)

    def test_bad_input_is_refused_and_nothing_is_saved(self):
        bad = [
            {"kind": "기능 제안", "message": ""}, {"kind": "기능 제안", "message": "   \n "}, {"kind": "기능 제안"},
            {"kind": "기능 제안", "message": 3}, {"kind": "칭찬", "message": "좋아요"}, {"message": "좋아요"},
            {"kind": "기능 제안", "message": "좋아요", "rating": 0}, {"kind": "기능 제안", "message": "좋아요", "rating": 6},
            {"kind": "기능 제안", "message": "좋아요", "rating": "5"}, {"kind": "기능 제안", "message": "좋아요", "rating": True},
            {"kind": "기능 제안", "message": "좋아요", "rating": 4.5}, {"kind": "기능 제안", "message": "가" * 2001},
            {"kind": "기능 제안", "message": "좋아요", "contact": 1}, {"kind": "기능 제안", "message": "좋아요", "contact": "가\n나"},
            {"kind": "기능 제안", "message": "좋아요", "contact": "가" * 121}, {"kind": "기능 제안", "message": "좋아요", "id": 9},
            ["기능 제안"], "좋아요",
        ]
        for body in bad:
            with self.assertRaises(FeedbackError, msg=repr(body)):
                self.store.add(body)
        self.assertFalse(self.path.exists())

    def test_empty_message_gets_a_friendly_reason(self):
        with self.assertRaisesRegex(FeedbackError, "피드백 내용을 적어 주세요"):
            self.store.add({"kind": "기능 제안", "message": " "})

    def test_null_contact_is_empty(self):
        self.assertEqual(self.store.add({"kind": "기능 제안", "message": "좋아요", "contact": None})["contact"], "")

    def test_message_at_the_limit_is_fine(self):
        self.assertEqual(len(self.store.add({"kind": "기능 제안", "message": "가" * 2000})["message"]), 2000)

    def test_ids_keep_growing_after_a_hand_edit(self):
        self.path.write_text(json.dumps([{"id": 7, "kind": "기능 제안", "message": "예전 것"}, "글"]), encoding="utf-8")
        self.assertEqual(self.store.add(GOOD)["id"], 8)
        self.assertEqual(len(self.store.list()), 2)                                   # 틀린 항목("글")은 버린다

    def test_broken_file_raises_and_is_not_overwritten(self):
        for text in ("[[", '{"items": []}'):
            self.path.write_text(text, encoding="utf-8")
            with self.assertRaises(FeedbackFileError):
                self.store.add(GOOD)
            with self.assertRaises(FeedbackFileError):
                self.store.list()
            self.assertEqual(self.path.read_text(encoding="utf-8"), text)

    def test_count_is_capped(self):
        self.path.write_text(json.dumps([{"id": n} for n in range(feedback.MAX_ITEMS)]), encoding="utf-8")
        with self.assertRaises(FeedbackError):
            self.store.add(GOOD)

    def test_concurrent_adds_get_unique_ids(self):
        threads = [threading.Thread(target=self.store.add, args=(GOOD,)) for _ in range(20)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        ids = [i["id"] for i in self.store.list()]
        self.assertEqual(sorted(ids), list(range(1, 21)))


class FeedbackApiTest(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        (self.root / "workspace").mkdir()
        self.platform = dashboard.Platform(self.root, status_checker=lambda name: True, install_checker=lambda engine: True)
        self.server = dashboard.serve(self.platform, port=0)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def call(self, method, path, body=None, raw=None):
        data = raw if raw is not None else json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=data, method=method,
                                         headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                return response.status, response.headers, response.read()
        except urllib.error.HTTPError as error:
            with error:
                return error.code, error.headers, error.read()

    def json_call(self, method, path, body=None, raw=None):
        status, _, data = self.call(method, path, body, raw)
        return status, json.loads(data)

    def test_empty_list_then_post_then_list(self):
        self.assertEqual(self.json_call("GET", "/api/feedback"), (200, {"count": 0, "items": []}))
        status, saved = self.json_call("POST", "/api/feedback", GOOD)
        self.assertEqual((status, saved["id"], saved["kind"], saved["rating"]), (201, 1, "기능 제안", 4))
        self.assertTrue(saved["created"].startswith(str(datetime.date.today().year)))
        status, body = self.json_call("GET", "/api/feedback")
        self.assertEqual((status, body["count"], body["items"][0]["message"]), (200, 1, GOOD["message"]))
        self.assertTrue((self.root / "feedback.json").exists())

    def test_bad_posts_are_400_with_a_reason(self):
        for body in ({"kind": "기능 제안", "message": ""}, {"kind": "칭찬", "message": "좋아요"},
                     {"kind": "기능 제안", "message": "좋아요", "rating": 9}, {"kind": "기능 제안", "message": "좋아요", "extra": 1}):
            status, answer = self.json_call("POST", "/api/feedback", body)
            self.assertEqual(status, 400, body)
            self.assertTrue(answer["error"])
        self.assertEqual(self.json_call("POST", "/api/feedback", raw=b"not json")[0], 400)
        self.assertEqual(self.json_call("POST", "/api/feedback", raw=b"[1]")[0], 400)
        self.assertEqual(self.json_call("GET", "/api/feedback")[1]["count"], 0)

    def test_empty_message_reason_is_shown_to_the_user(self):
        status, answer = self.json_call("POST", "/api/feedback", {"kind": "불편·버그", "message": "  "})
        self.assertEqual((status, answer["error"]), (400, "피드백 내용을 적어 주세요."))

    def test_broken_file_is_409_and_kept(self):
        (self.root / "feedback.json").write_text("[[", encoding="utf-8")
        self.assertEqual(self.json_call("POST", "/api/feedback", GOOD)[0], 409)
        self.assertEqual(self.json_call("GET", "/api/feedback")[0], 409)
        self.assertEqual((self.root / "feedback.json").read_text(encoding="utf-8"), "[[")

    def test_feedback_does_not_touch_sleep_records_or_the_engine(self):
        self.json_call("POST", "/api/feedback", GOOD)
        self.assertFalse((self.root / "daybridge.json").exists())
        self.assertIsNone(self.platform.client)
        self.assertEqual(list((self.root / "workspace").iterdir()), [])

    def test_favicons_are_served_as_png_with_200(self):
        for name, size in (("favicon-16.png", 16), ("favicon-32.png", 32), ("apple-touch-icon.png", 180), ("favicon.png", 512)):
            status, headers, data = self.call("GET", f"/static/{name}")
            self.assertEqual(status, 200, name)
            self.assertEqual(headers["Content-Type"], "image/png", name)                  # 그림에는 charset을 붙이지 않는다
            self.assertEqual(int(headers["Content-Length"]), len(data))
            self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
            self.assertEqual((int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")), (size, size))

    def test_text_files_still_say_utf8(self):
        for name, kind in (("app.js", "text/javascript"), ("style.css", "text/css"), ("theme.js", "text/javascript")):
            self.assertEqual(self.call("GET", f"/static/{name}")[1]["Content-Type"], f"{kind}; charset=utf-8")
        self.assertEqual(self.call("GET", "/")[1]["Content-Type"], "text/html; charset=utf-8")

    def test_missing_static_file_is_404(self):
        self.assertEqual(self.call("GET", "/static/nothing.png")[0], 404)
        self.assertEqual(self.call("GET", "/static/..%2Fdashboard.py")[0], 404)


if __name__ == "__main__":
    unittest.main()
