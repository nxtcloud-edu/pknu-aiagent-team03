"""데이브릿지(수면·컨디션 코칭)의 백엔드를 확인한다: 시간 계산, 기록 저장·조회, 패턴 요약, 에이전트의 표시, API, 엔진에 보내는 안내.
실제 엔진을 부르지 않는다. 가짜 엔진은 받은 질문을 "받음: "과 함께 그대로 되돌려 준다. 질문에 표시를 적으면 "표시를 적은 답"이 된다.

실행: python -m unittest discover tests
"""

import datetime
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent))
sys.path.insert(0, str(pathlib.Path(__file__).parent))

import custom_loader  # noqa: E402
import daybridge  # noqa: E402
import dashboard  # noqa: E402
from daybridge import DayBridgeError, DayBridgeFileError, DayBridgeStore  # noqa: E402
from test_dashboard import fake_factory  # noqa: E402
from test_todos import Outline  # noqa: E402

TODAY = datetime.date(2025, 6, 3)
D2, D1, D0 = "2025-06-01", "2025-06-02", "2025-06-03"     # 예시 데이터의 날짜: 그제, 어제, 오늘


def times(points):
    """계산 결과를 {이름: (날짜, 시각, day)}로 줄인다."""
    return {key: (p["date"], p["time"], p["day"]) for key, p in points.items()}


class StoreCase(unittest.TestCase):
    def setUp(self):
        self.dir = pathlib.Path(tempfile.mkdtemp())
        self.path = self.dir / "daybridge.json"
        self.store = DayBridgeStore(self.path, lambda: TODAY)

    def empty(self):
        self.path.write_text('{"seeded": true, "records": []}', encoding="utf-8")

    def stored(self):
        return json.loads(self.path.read_text(encoding="utf-8"))


# ---- 시간 계산 ----

class CalcTest(unittest.TestCase):
    def test_basic_formula_for_a_morning_wake(self):
        # 내일 07:00 기상: 9:15, 7:45, 6:15 전, 권장 취침의 8시간 전과 3시간 전
        self.assertEqual(times(daybridge.calc("2025-06-03", "07:00")), {
            "wake": ("2025-06-04", "07:00", 1),
            "generous_bed": ("2025-06-03", "21:45", 0),
            "recommended_bed": ("2025-06-03", "23:15", 0),
            "latest_bed": ("2025-06-04", "00:45", 1),
            "caffeine_cutoff": ("2025-06-03", "15:15", 0),
            "dinner_deadline": ("2025-06-03", "20:15", 0)})

    def test_early_wake_stays_on_the_same_day(self):
        got = times(daybridge.calc("2025-06-03", "05:30"))
        self.assertEqual([got[k][:2] for k in ("generous_bed", "recommended_bed", "latest_bed")],
                         [("2025-06-03", "20:15"), ("2025-06-03", "21:45"), ("2025-06-03", "23:15")])
        self.assertEqual((got["caffeine_cutoff"][1], got["dinner_deadline"][1]), ("13:45", "18:45"))
        self.assertTrue(all(day == 0 for _, _, day in list(got.values())[1:]))

    def test_bedtime_after_midnight_moves_to_the_next_date(self):
        got = times(daybridge.calc("2025-06-03", "08:00"))
        self.assertEqual(got["generous_bed"], ("2025-06-03", "22:45", 0))
        self.assertEqual(got["recommended_bed"], ("2025-06-04", "00:15", 1))     # 자정을 넘는다
        self.assertEqual(got["latest_bed"], ("2025-06-04", "01:45", 1))
        self.assertEqual(got["caffeine_cutoff"], ("2025-06-03", "16:15", 0))     # 권장 취침 8시간 전은 다시 오늘
        self.assertEqual(got["dinner_deadline"], ("2025-06-03", "21:15", 0))

    def test_late_wake_pushes_everything_but_the_cutoff_and_dinner_past_midnight(self):
        got = times(daybridge.calc("2025-06-03", "10:00"))
        self.assertEqual([got[k] for k in ("generous_bed", "recommended_bed", "latest_bed")],
                         [("2025-06-04", "00:45", 1), ("2025-06-04", "02:15", 1), ("2025-06-04", "03:45", 1)])
        self.assertEqual(got["caffeine_cutoff"], ("2025-06-03", "18:15", 0))
        self.assertEqual(got["dinner_deadline"], ("2025-06-03", "23:15", 0))

    def test_earliest_wake_of_the_next_day(self):
        got = times(daybridge.calc("2025-06-03", "00:00"))                       # 내일 자정 정각에 일어난다
        self.assertEqual(got["generous_bed"], ("2025-06-03", "14:45", 0))
        self.assertEqual(got["caffeine_cutoff"], ("2025-06-03", "08:15", 0))

    def test_crossing_a_month_a_year_and_a_leap_day(self):
        self.assertEqual(times(daybridge.calc("2025-12-31", "07:00"))["latest_bed"], ("2026-01-01", "00:45", 1))
        self.assertEqual(times(daybridge.calc("2025-01-31", "09:00"))["recommended_bed"], ("2025-02-01", "01:15", 1))
        self.assertEqual(times(daybridge.calc("2024-02-28", "10:00"))["latest_bed"], ("2024-02-29", "03:45", 1))
        self.assertEqual(times(daybridge.calc("2025-02-28", "10:00"))["latest_bed"], ("2025-03-01", "03:45", 1))

    def test_minutes_are_exact(self):
        got = times(daybridge.calc("2025-06-03", "06:40"))
        self.assertEqual([got[k][1] for k in ("generous_bed", "recommended_bed", "latest_bed", "caffeine_cutoff",
                                              "dinner_deadline")], ["21:25", "22:55", "00:25", "14:55", "19:55"])

    def test_time_is_normalized_and_bad_input_is_refused(self):
        self.assertEqual(daybridge.parse_time("7:05"), "07:05")
        self.assertEqual(times(daybridge.calc("2025-06-03", "7:00"))["recommended_bed"][1], "23:15")
        for bad in ("24:00", "07:60", "7", "7시", "", None, 7, "07:00:00"):
            with self.assertRaises(DayBridgeError, msg=repr(bad)):
                daybridge.parse_time(bad)
        for bad in ("2025-02-30", "2025-6-3", "내일", "", None):
            with self.assertRaises(DayBridgeError, msg=repr(bad)):
                daybridge.parse_date(bad)

    def test_plan_follows_the_score(self):
        for score in (1, 2):                      # 넉넉한 취침을 기준으로, 컷오프와 저녁 마감도 앞당긴다
            got = daybridge.plan("2025-06-03", "07:00", score)
            self.assertEqual((got["mode"], got["bedtime"]["time"], got["caffeine_cutoff"]["time"],
                              got["dinner_deadline"]["time"]), ("넉넉", "21:45", "13:45", "18:45"))
        for score in (3, None, 4, 5):             # 기본 공식. 4~5점은 "유지"로 격려한다
            got = daybridge.plan("2025-06-03", "07:00", score)
            self.assertEqual((got["bedtime"]["time"], got["caffeine_cutoff"]["time"], got["dinner_deadline"]["time"]),
                             ("23:15", "15:15", "20:15"))
        self.assertEqual([daybridge.plan("2025-06-03", "07:00", s)["mode"] for s in (1, 2, 3, 4, 5, None)],
                         ["넉넉", "넉넉", "기본", "유지", "유지", "기본"])

    def test_extra_plan_cutoff_is_earlier_by_ninety_minutes(self):
        basic = daybridge.calc("2025-06-03", "07:00")["caffeine_cutoff"]["time"]
        low = daybridge.plan("2025-06-03", "07:00", 1)["caffeine_cutoff"]["time"]
        self.assertEqual((basic, low), ("15:15", "13:45"))


class SleepTest(StoreCase):
    def test_actual_bedtime_is_read_as_the_last_such_clock_time_before_waking(self):
        def sleep(wake, bed):
            self.empty()
            record, _ = self.store.update("2025-06-03", {"wake": wake, "actual_bed": bed})
            return record["sleep"]
        self.assertEqual(sleep("06:30", "02:00"), {"hours": 4.5, "late": True})        # 다음 날 새벽 2시
        self.assertEqual(sleep("06:30", "23:00"), {"hours": 7.5, "late": False})       # 오늘 밤 11시
        self.assertEqual(sleep("06:30", "00:15"), {"hours": 6.25, "late": False})      # 마지노선 정각은 늦지 않다
        self.assertEqual(sleep("06:30", "00:16"), {"hours": 6.23, "late": True})
        self.assertIsNone(self.store.update("2025-06-03", {"actual_bed": ""})[0]["sleep"])


# ---- 기록 저장·조회 ----

class SeedTest(StoreCase):
    def test_first_read_seeds_exactly_the_last_three_days_including_today(self):
        records = self.store.records()
        self.assertEqual([r["date"] for r in records], [D2, D1, D0])
        self.assertTrue(all(r["sample"] for r in records))
        self.assertEqual([r["score"] for r in records], [2, 5, 2])
        self.assertTrue(self.path.exists())

    def test_seeds_follow_the_three_stories(self):
        r2, r1, r0 = self.store.records()
        self.assertEqual([c["late"] for c in r2["caffeine"]], [True, True])            # 늦은 카페인 + 무거운 저녁
        self.assertIn("삼겹살", r2["dinner"])
        self.assertEqual([c["late"] for c in r1["caffeine"]], [False])                 # 일찍 카페인 컷 + 가벼운 저녁
        self.assertIn("죽", r1["dinner"])
        self.assertTrue(r0["nap"])                                                     # 긴 낮잠 + 늦은 취침
        self.assertEqual((r0["sleep"]["late"], r1["sleep"]["late"], r2["sleep"]["late"]), (True, False, False))
        self.assertTrue(all(r["calc"] and r["plan"] for r in (r0, r1, r2)))

    def test_seeds_are_made_once_not_on_every_read(self):
        self.store.records()
        self.store.records()
        DayBridgeStore(self.path, lambda: TODAY).records()
        self.assertEqual(len(self.stored()["records"]), 3)

    def test_seeds_follow_today(self):
        later = DayBridgeStore(self.dir / "other.json", lambda: datetime.date(2026, 1, 1))
        self.assertEqual([r["date"] for r in later.records()], ["2025-12-30", "2025-12-31", "2026-01-01"])

    def test_seed_twice_does_not_duplicate(self):
        self.store.records()
        self.assertEqual(self.store.seed(), ([], [D2, D1, D0]))
        self.assertEqual(len(self.store.records()), 3)

    def test_seed_fills_only_missing_days_and_keeps_the_users_own_record(self):
        self.store.records()
        self.store.delete(D1)
        self.store.update(D2, {"dinner": "내가 고친 저녁"})
        self.assertEqual(self.store.seed(), ([D1], [D2, D0]))
        records = {r["date"]: r for r in self.store.records()}
        self.assertEqual(records[D2]["dinner"], "내가 고친 저녁")
        self.assertFalse(records[D2]["sample"])
        self.assertTrue(records[D1]["sample"])

    def test_deleting_everything_does_not_bring_the_seeds_back(self):
        for record in self.store.records():
            self.store.delete(record["date"])
        self.assertEqual(DayBridgeStore(self.path, lambda: TODAY).records(), [])

    def test_reset_returns_to_the_three_examples(self):
        self.store.update("2025-05-01", {"lunch": "내 기록"})
        self.store.update(D0, {"score": 5})
        self.store.reset()
        records = self.store.records()
        self.assertEqual([(r["date"], r["score"], r["sample"]) for r in records],
                         [(D2, 2, True), (D1, 5, True), (D0, 2, True)])
        self.store.reset()
        self.assertEqual(len(self.store.records()), 3)


class RecordTest(StoreCase):
    def setUp(self):
        super().setUp()
        self.empty()

    def test_create_then_partial_update_keeps_the_other_fields(self):
        record, created = self.store.update("2025-06-10", {"lunch": "비빔밥", "wake": "07:00", "nap": True})
        self.assertTrue(created)
        self.assertEqual((record["lunch"], record["wake"], record["nap"], record["score"], record["sample"]),
                         ("비빔밥", "07:00", True, None, False))
        record, created = self.store.update("2025-06-10", {"score": 4})
        self.assertFalse(created)
        self.assertEqual((record["lunch"], record["wake"], record["nap"], record["score"]), ("비빔밥", "07:00", True, 4))

    def test_every_data_item_is_stored_and_returned(self):
        record, _ = self.store.update("2025-06-10", {
            "lunch": "국수", "dinner": "샐러드", "caffeine": [{"kind": "녹차", "time": "14:00"}], "wake": "06:45",
            "nap": False, "exercise": True, "score": 5, "actual_bed": "23:10",
            "coaching": {"kind": "추천", "menu": "연어 샐러드", "reason": "가벼워서 소화가 편해요"}})
        again = self.store.get("2025-06-10")
        for key in ("lunch", "dinner", "wake", "nap", "exercise", "score", "actual_bed", "coaching"):
            self.assertEqual(again[key], record[key], key)
        self.assertEqual(again["caffeine"], [{"kind": "녹차", "time": "14:00", "late": False}])
        self.assertEqual(again["coaching"]["kind"], "추천")
        self.assertEqual(set(again["calc"]), {"wake", "generous_bed", "recommended_bed", "latest_bed", "caffeine_cutoff",
                                              "dinner_deadline"})

    def test_calc_is_computed_on_read_and_follows_a_changed_wake_time(self):
        self.store.update("2025-06-10", {"wake": "07:00"})
        self.assertEqual(self.store.get("2025-06-10")["calc"]["recommended_bed"]["time"], "23:15")
        self.store.update("2025-06-10", {"wake": "08:00"})
        self.assertEqual(self.store.get("2025-06-10")["calc"]["recommended_bed"]["time"], "00:15")
        self.assertNotIn("calc", self.stored()["records"][0])                         # 계산 결과는 저장하지 않는다
        self.store.update("2025-06-10", {"wake": ""})
        self.assertIsNone(self.store.get("2025-06-10")["calc"])

    def test_caffeine_replace_sorts_and_drops_duplicates(self):
        record, _ = self.store.update("2025-06-10", {"caffeine": [{"kind": "라떼", "time": "15:00"},
                                                                  {"kind": "커피", "time": "9:00"},
                                                                  {"kind": "라떼", "time": "15:00"}]})
        self.assertEqual([(c["kind"], c["time"]) for c in record["caffeine"]], [("커피", "09:00"), ("라떼", "15:00")])
        record, _ = self.store.update("2025-06-10", {"caffeine": []})
        self.assertEqual(record["caffeine"], [])

    def test_caffeine_can_be_added_to_the_existing_list(self):
        self.store.update("2025-06-10", {"caffeine": [{"kind": "커피", "time": "09:00"}]})
        record, _ = self.store.update("2025-06-10", {"caffeine": [{"kind": "콜라", "time": "16:00"}]}, add_caffeine=True)
        self.assertEqual([c["kind"] for c in record["caffeine"]], ["커피", "콜라"])

    def test_late_caffeine_is_marked_against_the_cutoff(self):
        record, _ = self.store.update("2025-06-10", {"wake": "07:00", "caffeine": [
            {"kind": "아침", "time": "09:00"}, {"kind": "컷오프 정각", "time": "15:15"}, {"kind": "컷오프 1분 뒤", "time": "15:16"}]})
        self.assertEqual([c["late"] for c in record["caffeine"]], [False, False, True])
        record, _ = self.store.update("2025-06-10", {"wake": ""})
        self.assertEqual([c["late"] for c in record["caffeine"]], [None, None, None])

    def test_get_missing_and_delete(self):
        self.assertIsNone(self.store.get("2025-06-10"))
        self.store.update("2025-06-10", {"lunch": "가"})
        self.assertTrue(self.store.delete("2025-06-10"))
        self.assertFalse(self.store.delete("2025-06-10"))
        self.assertEqual(self.store.records(), [])

    def test_records_are_sorted_by_date_and_can_be_limited_to_recent_days(self):
        for day in ("2025-06-03", "2025-05-20", "2025-06-01", "2025-06-04"):
            self.store.update(day, {"lunch": day})
        self.assertEqual([r["date"] for r in self.store.records()], ["2025-05-20", "2025-06-01", "2025-06-03", "2025-06-04"])
        self.assertEqual([r["date"] for r in self.store.records(days=3)], ["2025-06-01", "2025-06-03"])    # 오늘까지만
        self.assertEqual([r["date"] for r in self.store.records(days=1)], ["2025-06-03"])

    def test_bad_input_is_refused_and_nothing_is_saved(self):
        bad = [("2025-02-30", {"lunch": "가"}), ("내일", {"lunch": "가"}),
               ("2025-06-10", {"wake": "25:00"}), ("2025-06-10", {"actual_bed": "abc"}),
               ("2025-06-10", {"score": 0}), ("2025-06-10", {"score": 6}), ("2025-06-10", {"score": "3"}),
               ("2025-06-10", {"score": True}), ("2025-06-10", {"score": 3.5}),
               ("2025-06-10", {"nap": "yes"}), ("2025-06-10", {"exercise": 1}),
               ("2025-06-10", {"lunch": 3}), ("2025-06-10", {"lunch": "가\n나"}), ("2025-06-10", {"lunch": "가" * 101}),
               ("2025-06-10", {"mood": "좋음"}), ("2025-06-10", {"date": "2025-06-11"}), ("2025-06-10", {"calc": {}}),
               ("2025-06-10", {"caffeine": "커피"}), ("2025-06-10", {"caffeine": [{"time": "09:00"}]}),
               ("2025-06-10", {"caffeine": [{"kind": "커피", "time": "9시"}]}), ("2025-06-10", {"caffeine": ["커피"]}),
               ("2025-06-10", {"coaching": {"kind": "추천", "menu": "죽"}}),
               ("2025-06-10", {"coaching": {"kind": "먹기", "menu": "죽", "reason": "좋아요"}}),
               ("2025-06-10", {"coaching": "죽"}), ("2025-06-10", ["lunch"])]
        for day, changes in bad:
            with self.assertRaises(DayBridgeError, msg=f"{day} {changes}"):
                self.store.update(day, changes)
        self.assertEqual(self.store.records(), [])

    def test_a_bad_item_in_the_same_update_saves_nothing(self):
        self.store.update("2025-06-10", {"lunch": "원래"})
        with self.assertRaises(DayBridgeError):
            self.store.update("2025-06-10", {"lunch": "바뀜", "score": 9})
        self.assertEqual(self.store.get("2025-06-10")["lunch"], "원래")

    def test_score_can_be_cleared_with_null(self):
        self.store.update("2025-06-10", {"score": 4})
        self.assertIsNone(self.store.update("2025-06-10", {"score": None})[0]["score"])

    def test_editing_a_sample_makes_it_the_users_own(self):
        self.store.reset()
        record, _ = self.store.update(D0, {"lunch": "내 점심"})
        self.assertFalse(record["sample"])
        self.assertTrue(self.store.get(D1)["sample"])

    def test_record_count_is_capped(self):
        base = datetime.date(2000, 1, 1)
        data = {"seeded": True, "records": [{"date": (base + datetime.timedelta(days=n)).isoformat()}
                                            for n in range(daybridge.MAX_RECORDS)]}
        self.path.write_text(json.dumps(data), encoding="utf-8")
        with self.assertRaises(DayBridgeError):
            self.store.update("2025-06-10", {"lunch": "가"})
        self.store.update("2000-01-01", {"lunch": "이미 있는 날은 고칠 수 있다"})

    def test_hand_edited_file_is_tolerated(self):
        self.path.write_text(json.dumps({"records": [
            {"date": "2025-06-10", "lunch": 3, "score": 9, "wake": "07:00", "nap": "yes", "mood": "x"},
            {"date": "2025-06-10", "lunch": "같은 날 두 번째"}, {"date": "나쁜 날짜"}, "글", {"lunch": "날짜 없음"}]}),
            encoding="utf-8")
        records = self.store.records()
        self.assertEqual(len(records), 1)
        self.assertEqual((records[0]["lunch"], records[0]["score"], records[0]["wake"], records[0]["nap"]),
                         ("같은 날 두 번째", None, "", False))

    def test_broken_file_raises_and_is_not_overwritten(self):
        for text in ("[[", '{"records": 3}', "[]"):
            self.path.write_text(text, encoding="utf-8")
            for call in (self.store.records, lambda: self.store.update("2025-06-10", {"lunch": "가"}), self.store.summary,
                         self.store.context_text, lambda: self.store.apply("[기록 | 점심=가]")):
                with self.assertRaises(DayBridgeFileError):
                    call()
            self.assertEqual(self.path.read_text(encoding="utf-8"), text)

    def test_korean_is_kept_as_is_in_the_file(self):
        self.store.update("2025-06-10", {"lunch": "비빔밥"})
        self.assertIn("비빔밥", self.path.read_text(encoding="utf-8"))
        self.assertFalse((self.dir / "daybridge.json.tmp").exists())


# ---- 패턴 요약 ----

class SummaryTest(StoreCase):
    def pattern(self, summary, key):
        return [p for p in summary["patterns"] if p["key"] == key][0]

    def test_summary_of_the_three_examples(self):
        summary = self.store.summary()
        self.assertEqual((summary["records"], summary["scored"], summary["average_score"]), (3, 3, 3.0))
        self.assertEqual((summary["best"], summary["worst"]), ({"date": D1, "score": 5}, {"date": D2, "score": 2}))
        late = self.pattern(summary, "late_caffeine")
        self.assertEqual((late["with"], late["without"], late["gap"]),
                         ({"days": 1, "average": 2.0}, {"days": 2, "average": 3.5}, -1.5))
        exercise = self.pattern(summary, "exercise")
        self.assertEqual((exercise["with"]["average"], exercise["without"]["average"], exercise["gap"]), (5.0, 2.0, 3.0))
        self.assertEqual(self.pattern(summary, "nap")["with"], {"days": 1, "average": 2.0})
        self.assertEqual(self.pattern(summary, "late_bed")["with"], {"days": 1, "average": 2.0})

    def test_insights_are_natural_korean_in_the_coach_tone(self):
        insights = self.store.summary()["insights"]
        self.assertEqual(insights, [
            "늦은 카페인이 있던 날은 평균 2.0점(1일)으로, 없던 날의 평균 3.5점(2일)보다 1.5점 낮았어요.",
            "낮잠이 있던 날은 평균 2.0점(1일)으로, 없던 날의 평균 3.5점(2일)보다 1.5점 낮았어요.",
            "운동이 있던 날은 평균 5.0점(1일)으로, 없던 날의 평균 2.0점(2일)보다 3.0점 높았어요.",
            "마지노선을 넘긴 취침이 있던 날은 평균 2.0점(1일)으로, 없던 날의 평균 3.5점(2일)보다 1.5점 낮았어요.",
            "가벼운 저녁이 있던 날은 평균 5.0점(1일)으로, 없던 날의 평균 2.0점(2일)보다 3.0점 높았어요."])
        for line in insights:
            self.assertNotIn("(가)", line)
            self.assertNotIn("이었다", line)
            self.assertTrue(line.endswith("어요."), line)

    def test_particles_follow_the_last_syllable(self):
        self.assertEqual([daybridge.particle(w, "이", "가") for w in ("카페인", "낮잠", "운동", "취침", "커피", "하나", "값")],
                         ["카페인이", "낮잠이", "운동이", "취침이", "커피가", "하나가", "값이"])
        self.assertEqual([daybridge.particle(w, "은", "는") for w in ("낮잠", "커피", "운동")], ["낮잠은", "커피는", "운동은"])
        self.assertEqual(daybridge.particle("abc", "이", "가"), "abc가")             # 한글이 아니면 받침이 없는 것으로 본다
        self.assertEqual(daybridge.particle("", "이", "가"), "가")

    def test_agent_summary_does_not_say_seven_days_when_there_are_fewer_records(self):
        few = daybridge.summary_text(self.store.summary())[0]
        self.assertEqual(few, "최근 기록 요약(최근 7일 중 3일 기록): 점수 3일, 평균 3.0점")
        for back in range(3, 7):                                                   # 7일을 모두 채운다
            self.store.update((TODAY - datetime.timedelta(days=back)).isoformat(), {"score": 4})
        full = daybridge.summary_text(self.store.summary())[0]
        self.assertEqual(full, "최근 7일 요약: 기록 7일, 점수 7일, 평균 3.6점")   # (2+5+2+4*4)/7 = 3.57
    def test_window_counts_only_recent_days_up_to_today(self):
        self.store.records()
        self.store.update("2025-05-20", {"score": 1})        # 14일 전: 7일 창 밖
        self.store.update("2025-06-04", {"score": 1})        # 내일: 아직 오지 않았다
        self.assertEqual(self.store.summary()["records"], 3)
        self.assertEqual(self.store.summary(days=30)["records"], 4)
        today_only = self.store.summary(days=1)
        self.assertEqual((today_only["records"], today_only["average_score"]), (1, 2.0))
        self.assertEqual(self.store.summary(days=2)["average_score"], 3.5)

    def test_days_without_a_score_are_left_out_of_the_average(self):
        self.store.reset()
        self.store.update(D1, {"score": None})
        summary = self.store.summary()
        self.assertEqual((summary["records"], summary["scored"], summary["average_score"]), (3, 2, 2.0))

    def test_empty_summary_has_no_numbers(self):
        self.path.write_text('{"seeded": true, "records": []}', encoding="utf-8")
        summary = self.store.summary()
        self.assertEqual((summary["records"], summary["average_score"], summary["best"], summary["worst"],
                          summary["insights"]), (0, None, None, None, []))
        self.assertTrue(all(p["gap"] is None for p in summary["patterns"]))

    def test_small_differences_are_not_called_insights(self):
        self.path.write_text('{"seeded": true, "records": []}', encoding="utf-8")
        self.store.update(D2, {"score": 3, "nap": True})
        self.store.update(D1, {"score": 4, "nap": False})
        summary = self.store.summary()
        self.assertEqual(self.pattern(summary, "nap")["gap"], -1.0)
        self.assertEqual(len(summary["insights"]), 1)
        self.store.update(D0, {"score": 3, "nap": False})                            # 없던 날 평균 3.5, 있던 날 3.0
        self.assertEqual(self.store.summary()["insights"], [])

    def test_unknown_facts_are_not_counted_either_way(self):
        self.path.write_text('{"seeded": true, "records": []}', encoding="utf-8")
        self.store.update(D1, {"score": 2, "caffeine": [{"kind": "커피", "time": "20:00"}]})     # 기상 시각이 없어 늦었는지 모른다
        self.store.update(D0, {"score": 5, "caffeine": []})
        late = self.pattern(self.store.summary(), "late_caffeine")
        self.assertEqual((late["with"]["days"], late["without"]["days"]), (0, 1))
        self.assertIsNone(late["gap"])
        self.assertIsNone(self.pattern(self.store.summary(), "late_bed")["gap"])


# ---- 에이전트의 표시 ----

class MarkTest(StoreCase):
    def setUp(self):
        super().setUp()
        self.empty()

    def apply(self, text):
        return self.store.apply(text)

    def test_record_mark_creates_todays_record_when_the_date_is_left_out(self):
        (text, ok), = self.apply("[기록 | 점심=비빔밥 | 저녁=샐러드 | 카페인=아메리카노 09:30 | 기상=07:00 | 낮잠=아니오 | 운동=예 | 점수=4 | 취침=23:30]")
        self.assertTrue(ok)
        self.assertTrue(text.startswith(f"기록 저장: {D0} (점심, 저녁, 카페인, 기상, 낮잠, 운동, 점수, 취침)"))
        record = self.store.get(D0)
        self.assertEqual((record["lunch"], record["dinner"], record["wake"], record["nap"], record["exercise"],
                          record["score"], record["actual_bed"]), ("비빔밥", "샐러드", "07:00", False, True, 4, "23:30"))
        self.assertEqual(record["caffeine"], [{"kind": "아메리카노", "time": "09:30", "late": False}])

    def test_the_result_text_carries_the_servers_exact_calc(self):
        (text, _), = self.apply("[기록 | 날짜=2025-06-10 | 기상=07:00 | 점수=2]")
        self.assertIn("계산 결과(서버 계산): 넉넉한 취침 21:45 · 권장 취침 23:15 · 취침 마지노선 다음날 00:45 · "
                      "카페인 컷오프 15:15 · 저녁 식사 마감 20:15", text)
        self.assertIn("점수 반영: 2점 → 넉넉한 취침(9시간 숙면) 21:45 기준으로 코칭한다. 카페인 컷오프 13:45, "
                      "저녁 식사 마감 18:45, 가벼운 저녁을 추천한다.", text)

    def test_no_calc_is_shown_when_neither_wake_nor_score_changed(self):
        self.apply("[기록 | 날짜=2025-06-10 | 기상=07:00]")
        (text, _), = self.apply("[기록 | 날짜=2025-06-10 | 점심=국수]")
        self.assertTrue(text.startswith("기록 수정: 2025-06-10 (점심)"))
        self.assertNotIn("계산 결과", text)

    def test_only_the_given_items_change(self):
        self.apply("[기록 | 날짜=2025-06-10 | 점심=국수 | 저녁=죽 | 기상=07:00]")
        self.apply("[기록 | 날짜=2025-06-10 | 저녁=샐러드]")
        record = self.store.get("2025-06-10")
        self.assertEqual((record["lunch"], record["dinner"], record["wake"]), ("국수", "샐러드", "07:00"))

    def test_a_text_item_can_be_cleared_with_an_empty_value(self):
        self.apply("[기록 | 날짜=2025-06-10 | 점심=국수]")
        self.apply("[기록 | 날짜=2025-06-10 | 점심=]")
        self.assertEqual(self.store.get("2025-06-10")["lunch"], "")

    def test_caffeine_is_added_not_replaced_and_deduplicated(self):
        self.apply("[기록 | 날짜=2025-06-10 | 카페인=커피 09:00]")
        self.apply("[기록 | 날짜=2025-06-10 | 카페인=콜라 16:00 | 카페인=커피 9:00]")
        got = [(c["kind"], c["time"]) for c in self.store.get("2025-06-10")["caffeine"]]
        self.assertEqual(got, [("커피", "09:00"), ("콜라", "16:00")])
        self.apply("[기록 | 날짜=2025-06-10 | 카페인=에너지 드링크 21:30]")
        self.assertEqual(len(self.store.get("2025-06-10")["caffeine"]), 3)

    def test_caffeine_none_clears_and_a_later_value_starts_over(self):
        self.apply("[기록 | 날짜=2025-06-10 | 카페인=커피 09:00 | 카페인=콜라 16:00]")
        self.apply("[기록 | 날짜=2025-06-10 | 카페인=없음]")
        self.assertEqual(self.store.get("2025-06-10")["caffeine"], [])
        self.apply("[기록 | 날짜=2025-06-10 | 카페인=커피 09:00]")
        self.apply("[기록 | 날짜=2025-06-10 | 카페인=없음 | 카페인=라떼 08:00]")
        self.assertEqual([c["kind"] for c in self.store.get("2025-06-10")["caffeine"]], ["라떼"])

    def test_yes_no_words_and_score_with_a_unit(self):
        self.apply("[기록 | 날짜=2025-06-10 | 낮잠=있음 | 운동=안 함 | 점수=3점]")
        record = self.store.get("2025-06-10")
        self.assertEqual((record["nap"], record["exercise"], record["score"]), (True, False, 3))
        self.apply("[기록 | 날짜=2025-06-10 | 낮잠=아니오 | 운동=함]")
        record = self.store.get("2025-06-10")
        self.assertEqual((record["nap"], record["exercise"]), (False, True))

    def test_a_bad_mark_changes_nothing_and_says_why(self):
        self.apply("[기록 | 날짜=2025-06-10 | 점심=국수]")
        before = self.path.read_bytes()
        cases = {"[기록 | 날짜=2025-06-10 | 점심=튀김 | 점수=7]": "점수", "[기록 | 날짜=2025-06-10 | 점수=아주좋음]": "score",
                 "[기록 | 날짜=2025-06-10 | 기상=25:00]": "시각", "[기록 | 날짜=2025-13-10 | 점심=가]": "날짜",
                 "[기록 | 날짜=내일 | 점심=가]": "날짜", "[기록 | 기분=좋음]": "알 수 없는 항목",
                 "[기록 | 점심 국수]": "항목=값", "[기록 | 낮잠=글쎄]": "예나 아니오",
                 "[기록 | 카페인=커피]": "종류 HH:MM", "[기록 | 카페인=커피 25:00]": "시각",
                 "[기록 | 날짜=2025-06-10]": "바꿀 항목이 없습니다", "[기록 | 점심=" + "가" * 101 + "]": "100자"}
        for text, why in cases.items():
            (message, ok), = self.apply(text)
            self.assertFalse(ok, text)
            self.assertIn(why, message, text)
            self.assertEqual(self.path.read_bytes(), before, text)

    def test_marks_are_applied_in_order_and_a_failure_does_not_stop_the_others(self):
        results = self.apply("먼저 기록해요.\n[기록 | 날짜=2025-06-10 | 점심=국수]\n"
                             "[기록 | 날짜=2025-06-10 | 점수=9]\n[기록 | 날짜=2025-06-10 | 저녁=죽]\n끝")
        self.assertEqual([ok for _, ok in results], [True, False, True])
        record = self.store.get("2025-06-10")
        self.assertEqual((record["lunch"], record["dinner"], record["score"]), ("국수", "죽", None))

    def test_coaching_mark_saves_the_menu_and_the_one_line_reason(self):
        (text, ok), = self.apply("[코칭 | 날짜=2025-06-10 | 구분=추천 | 메뉴=연어 샐러드 | 이유=늦은 저녁엔 가벼운 단백질이 편해요]")
        self.assertTrue(ok)
        self.assertEqual(text, "코칭 저장: 2025-06-10 · 추천 · 연어 샐러드 · 늦은 저녁엔 가벼운 단백질이 편해요")
        self.assertEqual(self.store.get("2025-06-10")["coaching"],
                         {"kind": "추천", "menu": "연어 샐러드", "reason": "늦은 저녁엔 가벼운 단백질이 편해요"})
        self.apply("[코칭 | 날짜=2025-06-10 | 구분=피하기 | 메뉴=라면 | 이유=짜고 무거워서 잠을 방해해요]")
        self.assertEqual(self.store.get("2025-06-10")["coaching"]["kind"], "피하기")          # 다시 쓰면 바뀐다

    def test_coaching_without_a_date_goes_to_today_and_keeps_the_record_items(self):
        self.apply("[기록 | 점심=국수]")
        self.apply("[코칭 | 구분=추천 | 메뉴=죽 | 이유=속이 편해요]")
        record = self.store.get(D0)
        self.assertEqual((record["lunch"], record["coaching"]["menu"]), ("국수", "죽"))

    def test_bad_coaching_marks_are_refused(self):
        for text in ("[코칭 | 구분=추천 | 메뉴=죽]", "[코칭 | 구분=먹기 | 메뉴=죽 | 이유=좋아요]", "[코칭 | 메뉴=죽 | 이유=좋아요]",
                     "[코칭 | 구분=추천 | 메뉴=죽 | 이유=좋아요 | 점수=3]"):
            (message, ok), = self.apply(text)
            self.assertFalse(ok, text)
            self.assertEqual(self.store.records(), [], text)

    def test_text_without_marks_does_nothing(self):
        for text in ("", None, "그냥 답이에요.", "[기록해요]", "[할일 등록 | 빨래]", "기록 | 점심=국수", "[메모 | 점심=국수]"):
            self.assertEqual(self.apply(text), [], text)
        self.assertEqual(self.store.records(), [])

    def test_the_agents_own_mention_of_a_mark_in_prose_is_still_read_so_the_rules_forbid_it(self):
        # 표시는 어디에 있든 읽는다. 그래서 안내(DAYBRIDGE_RULES)가 "설명하려고 표시를 쓰지 않는다"고 못박아야 한다.
        self.assertEqual(len(self.apply("이렇게 적어요: [기록 | 날짜=2025-06-10 | 점심=국수]")), 1)


# ---- 에이전트에게 알리는 글 ----

class ContextTest(StoreCase):
    def test_context_has_todays_exact_calc_and_the_plan_for_the_score(self):
        text = self.store.context_text()
        self.assertIn(f"오늘: {D0}", text)
        self.assertIn("계산 결과(서버 계산): 넉넉한 취침 21:15 · 권장 취침 22:45 · 취침 마지노선 다음날 00:15 · "
                      "카페인 컷오프 14:45 · 저녁 식사 마감 19:45", text)
        self.assertIn("점수 반영: 2점 → 넉넉한 취침(9시간 숙면) 21:15 기준으로 코칭한다. 카페인 컷오프 13:15, "
                      "저녁 식사 마감 18:15, 가벼운 저녁을 추천한다.", text)
        self.assertIn("낮잠 있음", text)
        self.assertIn(f"어제 기록({D1})", text)
        self.assertIn("최근 기록 요약(최근 7일 중 3일 기록): 점수 3일, 평균 3.0점", text)

    def test_score_modes_in_the_context(self):
        for score, expected in ((3, "기본 공식으로 코칭한다."), (4, "어제 잘 맞았던 패턴을 이어 가도록 격려한다."),
                                (5, "어제 잘 맞았던 패턴을 이어 가도록 격려한다."), (1, "넉넉한 취침(9시간 숙면)")):
            self.store.update(D0, {"score": score})
            self.assertIn(expected, self.store.context_text(), score)

    def test_without_any_score_the_agent_is_told_to_ask_about_the_condition(self):
        self.store.update(D0, {"score": None})
        self.store.update(D1, {"score": None})
        self.assertIn("점수가 없다 → 기본 공식으로 코칭하고 오늘 컨디션을 물어본다.", self.store.context_text())

    def test_an_empty_score_today_follows_yesterdays_score_in_the_context(self):
        self.store.update(D0, {"score": None})                                   # 어제(D1)는 5점
        self.assertIn(f"점수 반영: 오늘 점수가 비어 있어 전날({D1}) 점수 5점 → 기본 공식으로 코칭하고, 어제 잘 맞았던 패턴을 이어 가도록 격려한다.",
                      self.store.context_text())
    def test_context_without_a_record_or_a_wake_time_tells_the_agent_to_ask(self):
        self.path.write_text('{"seeded": true, "records": []}', encoding="utf-8")
        self.assertIn("오늘 기록: 아직 없다", self.store.context_text())
        self.store.update(D0, {"lunch": "국수"})
        text = self.store.context_text()
        self.assertIn("기상 시각을 몰라 계산하지 못했다", text)
        self.assertNotIn("계산 결과(서버 계산)", text)

    def test_context_changes_when_the_record_changes_and_not_otherwise(self):
        first = daybridge.digest(self.store.context_text())
        self.assertEqual(first, daybridge.digest(self.store.context_text()))
        self.store.update(D0, {"wake": "07:00"})
        self.assertNotEqual(first, daybridge.digest(self.store.context_text()))

    def test_point_text_names_the_next_day(self):
        self.assertEqual(daybridge.point_text({"time": "23:15", "date": "x", "day": 0}), "23:15")
        self.assertEqual(daybridge.point_text({"time": "00:45", "date": "x", "day": 1}), "다음날 00:45")


class RulesTest(unittest.TestCase):
    def setUp(self):
        self.text = custom_loader.preamble(pathlib.Path(tempfile.mkdtemp()), today="2025-06-03",
                                           coach=["오늘: 2025-06-03", "계산 결과(서버 계산): 권장 취침 23:15"])
        self.section = self.text[self.text.index("## 데이브릿지 코칭"):]

    def test_tone_and_no_files_or_commands(self):
        for needle in ("해요체", "파일을 만들거나 고치지 않고, 명령도 실행하지 않는다", "수면·컨디션 코치"):
            self.assertIn(needle, self.section)

    def test_the_marks_and_their_items_are_explained(self):
        for needle in ("[기록 | 날짜=", "점심=", "저녁=", "카페인=아메리카노 09:30", "기상=07:00", "낮잠=", "운동=", "점수=4", "취침=",
                       "[코칭 | 날짜=", "구분=추천", "메뉴=", "이유=", "카페인=없음", "피하기", "내일 기상 시각"):
            self.assertIn(needle, self.section)

    def test_the_agent_is_told_not_to_calculate_and_to_use_the_servers_numbers(self):
        for needle in ("시간 계산(넉넉한 취침, 권장 취침, 취침 마지노선, 카페인 컷오프, 저녁 식사 마감)은 하지 않는다",
                       "플랫폼이 정확히 계산해", "그 값만 말한다", "숫자를 지어내지 말고", "기상 시각을 모르면 먼저 묻는다"):
            self.assertIn(needle, self.section)

    def test_the_agent_is_told_to_write_a_mark_only_when_it_really_saves(self):
        self.assertIn("표시를 설명하거나 예로 들거나, 앞의 대화에 있는 표시를 다시 쓰지 않는다", self.section)
    def test_score_rules(self):
        rules = " ".join(custom_loader.DAYBRIDGE_RULES)
        self.assertIn("1~2점이면 넉넉한 취침(9시간 숙면)을 권하고, 카페인 컷오프를 앞당기고", rules)
        self.assertIn("가벼운 저녁을 추천한다", rules)
        self.assertIn("3점이면 기본 공식대로", rules)
        self.assertIn("4~5점이면 어제 잘 맞았던 패턴(어제 기록)을 이어 가도록 격려한다", rules)
        self.assertIn("1`(매우 피곤)", rules)
        self.assertIn("5`(아주 개운)", rules)


    def test_the_rules_say_which_score_is_the_basis(self):
        rules = " ".join(custom_loader.DAYBRIDGE_RULES)
        self.assertIn("오늘 점수가 비어 있으면 플랫폼이 어제 점수를 기준으로 삼는다", rules)
        self.assertIn("그대로 따르고, 다른 기준으로 말하지 않는다", rules)
        self.assertIn("어제 2점이었어요", rules)
    def test_current_records_come_after_the_rules(self):
        self.assertLess(self.text.index("## 데이브릿지 코칭"), self.text.index("지금의 기록과 계산 결과:"))
        self.assertLess(self.text.index("지금의 기록과 계산 결과:"), self.text.index(custom_loader.PREAMBLE_END))
        self.assertIn("계산 결과(서버 계산): 권장 취침 23:15", self.text)
    def test_example_marks_in_the_rules_are_valid_marks(self):
        found = [m for rule in custom_loader.DAYBRIDGE_RULES for m in daybridge.MARK.finditer(rule.replace("`", ""))]
        self.assertEqual([m.group(1) for m in found], ["기록", "코칭"])
        store = DayBridgeStore(pathlib.Path(tempfile.mkdtemp()) / "d.json", lambda: TODAY)
        for match in found:                                 # 안내의 예시가 그대로 저장되어야 한다
            results = store.apply(match.group(0))
            self.assertEqual([ok for _, ok in results], [True], match.group(0))


# ---- API와 에이전트 연동 ----

class ApiCase(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp())
        (self.root / "workspace").mkdir()
        self.file = self.root / "daybridge.json"
        self.platform = dashboard.Platform(self.root, client_factory=fake_factory, status_checker=lambda name: True,
                                           install_checker=lambda engine: True, today=lambda: TODAY)
        self.server = dashboard.serve(self.platform, port=0)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        if self.platform.client:
            self.platform.client.close()

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{urllib.parse.quote(path, safe=chr(47) + chr(63) + chr(38) + chr(61) + chr(58))}", data=data, method=method,
                                         headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            with error:
                return error.code, json.loads(error.read())

    def empty(self):
        self.file.write_text('{"seeded": true, "records": []}', encoding="utf-8")

    def ask(self, text):
        """질문을 보내고 그 차례가 끝날 때까지 기다려 그 차례의 사건을 돌려준다."""
        start = len(self.platform.log.events)
        self.assertEqual(self.call("POST", "/api/prompt", {"text": text})[0], 202)
        deadline = time.time() + 15
        while time.time() < deadline:
            events = self.platform.log.events[start:]
            if any(e["type"] == "done" for e in events):
                return events
            time.sleep(0.05)
        self.fail("차례가 끝나지 않았습니다.")


class RecordsApiTest(ApiCase):
    def test_first_call_seeds_three_days_newest_first_with_calc(self):
        status, body = self.call("GET", "/api/daybridge/records")
        self.assertEqual((status, body["today"]), (200, D0))
        self.assertEqual([r["date"] for r in body["records"]], [D0, D1, D2])
        self.assertEqual(body["records"][0]["calc"]["recommended_bed"]["time"], "22:45")
        self.assertEqual(json.loads(self.file.read_text(encoding="utf-8"))["seeded"], True)

    def test_seeding_does_not_repeat(self):
        for _ in range(3):
            self.call("GET", "/api/daybridge/records")
        self.assertEqual(len(self.call("GET", "/api/daybridge/records")[1]["records"]), 3)

    def test_days_filter(self):
        self.assertEqual([r["date"] for r in self.call("GET", "/api/daybridge/records?days=2")[1]["records"]], [D0, D1])
        for bad in ("0", "-1", "abc", "367"):
            self.assertEqual(self.call("GET", f"/api/daybridge/records?days={bad}")[0], 400, bad)

    def test_get_one_record(self):
        self.assertEqual(self.call("GET", f"/api/daybridge/records/{D1}")[1]["score"], 5)
        self.assertEqual(self.call("GET", "/api/daybridge/records/2025-01-01")[0], 404)
        self.assertEqual(self.call("GET", "/api/daybridge/records/2025-02-30")[0], 400)
        self.assertEqual(self.call("GET", "/api/daybridge/records/내일")[0], 400)

    def test_post_creates_with_201_then_updates_with_200(self):
        self.empty()
        status, record = self.call("POST", "/api/daybridge/records/2025-06-10",
                                   {"lunch": "국수", "wake": "07:00", "caffeine": [{"kind": "커피", "time": "09:00"}]})
        self.assertEqual((status, record["lunch"], record["calc"]["caffeine_cutoff"]["time"]), (201, "국수", "15:15"))
        status, record = self.call("POST", "/api/daybridge/records/2025-06-10", {"score": 4, "nap": True})
        self.assertEqual((status, record["lunch"], record["score"], record["nap"]), (200, "국수", 4, True))
        self.assertEqual(record["plan"]["mode"], "유지")

    def test_post_with_nothing_creates_an_empty_record(self):
        self.empty()
        status, record = self.call("POST", "/api/daybridge/records/2025-06-10", {})
        self.assertEqual((status, record["calc"], record["score"], record["caffeine"]), (201, None, None, []))

    def test_post_rejects_bad_input_with_400_and_a_reason(self):
        self.empty()
        for body in ({"score": 6}, {"wake": "7시"}, {"mood": 1}, {"nap": "예"}, {"caffeine": [{"kind": "커피"}]},
                     {"coaching": {"kind": "추천"}}):
            status, answer = self.call("POST", "/api/daybridge/records/2025-06-10", body)
            self.assertEqual(status, 400, body)
            self.assertTrue(answer["error"])
        self.assertEqual(self.call("POST", "/api/daybridge/records/2025-02-30", {})[0], 400)
        self.assertEqual(self.call("GET", "/api/daybridge/records")[1]["records"], [])

    def test_delete(self):
        self.assertEqual(self.call("DELETE", f"/api/daybridge/records/{D2}"), (200, {"ok": True}))
        self.assertEqual([r["date"] for r in self.call("GET", "/api/daybridge/records")[1]["records"]], [D0, D1])
        self.assertEqual(self.call("DELETE", f"/api/daybridge/records/{D2}")[0], 404)
        self.assertEqual(self.call("DELETE", "/api/daybridge/records/나쁜날")[0], 400)

    def test_broken_file_is_409_and_kept(self):
        self.file.write_text("[[", encoding="utf-8")
        for method, path, body in (("GET", "/api/daybridge/records", None), ("GET", f"/api/daybridge/records/{D0}", None),
                                   ("POST", f"/api/daybridge/records/{D0}", {"lunch": "가"}),
                                   ("DELETE", f"/api/daybridge/records/{D0}", None), ("GET", "/api/daybridge/summary", None),
                                   ("GET", "/api/daybridge/context", None), ("POST", "/api/daybridge/seed", {})):
            status, answer = self.call(method, path, body)
            self.assertEqual(status, 409, path)
            self.assertIn("JSON", answer["error"])
        self.assertEqual(self.file.read_text(encoding="utf-8"), "[[")

    def test_unknown_address_is_404(self):
        self.assertEqual(self.call("GET", "/api/daybridge/nothing")[0], 404)
        self.assertEqual(self.call("GET", "/api/daybridge")[0], 404)
        self.assertEqual(self.call("POST", "/api/daybridge/records", {})[0], 404)


class CalcApiTest(ApiCase):
    def test_calc_returns_the_five_times_and_the_plan(self):
        status, body = self.call("GET", "/api/daybridge/calc?wake=07:00&date=2025-06-03")
        self.assertEqual(status, 200)
        self.assertEqual(times(body["calc"])["latest_bed"], ("2025-06-04", "00:45", 1))
        self.assertEqual(body["plan"]["mode"], "기본")

    def test_calc_date_defaults_to_today_and_score_changes_the_plan(self):
        body = self.call("GET", "/api/daybridge/calc?wake=7:00&score=2")[1]
        self.assertEqual((body["date"], body["wake"], body["plan"]["mode"], body["plan"]["bedtime"]["time"]),
                         (D0, "07:00", "넉넉", "21:45"))

    def test_calc_across_midnight(self):
        body = self.call("GET", "/api/daybridge/calc?wake=10:00&date=2025-12-31")[1]
        self.assertEqual(times(body["calc"])["recommended_bed"], ("2026-01-01", "02:15", 1))

    def test_calc_does_not_save(self):
        self.call("GET", "/api/daybridge/calc?wake=07:00")
        self.assertFalse(self.file.exists())

    def test_calc_bad_input(self):
        for query in ("", "wake=", "wake=25:00", "wake=abc", "wake=07:00&date=2025-02-30", "wake=07:00&score=0",
                      "wake=07:00&score=6", "wake=07:00&score=x"):
            self.assertEqual(self.call("GET", "/api/daybridge/calc?" + query)[0], 400, query)


class SummaryApiTest(ApiCase):
    def test_summary_and_context(self):
        body = self.call("GET", "/api/daybridge/summary")[1]
        self.assertEqual((body["days"], body["records"], body["average_score"]), (7, 3, 3.0))
        self.assertEqual(self.call("GET", "/api/daybridge/summary?days=1")[1]["records"], 1)
        self.assertEqual(self.call("GET", "/api/daybridge/summary?days=0")[0], 400)
        context = self.call("GET", "/api/daybridge/context")[1]
        self.assertEqual(context["today"], D0)
        self.assertIn("계산 결과(서버 계산)", context["text"])


class SeedApiTest(ApiCase):
    def test_seed_is_idempotent_and_fills_only_gaps(self):
        self.assertEqual(self.call("POST", "/api/daybridge/seed", {}), (200, {"added": [], "skipped": [D2, D1, D0]}))
        self.call("DELETE", f"/api/daybridge/records/{D1}")
        self.assertEqual(self.call("POST", "/api/daybridge/seed", {})[1], {"added": [D1], "skipped": [D2, D0]})
        self.assertEqual(self.call("POST", "/api/daybridge/seed", {})[1]["added"], [])
        self.assertEqual(len(self.call("GET", "/api/daybridge/records")[1]["records"]), 3)

    def test_reset_needs_confirmation_and_restores_the_examples(self):
        self.call("POST", "/api/daybridge/records/2025-05-01", {"lunch": "내 기록"})
        self.call("POST", f"/api/daybridge/records/{D0}", {"score": 5})
        for body in ({}, {"confirm": False}, {"confirm": "true"}, {"confirm": 1}):
            self.assertEqual(self.call("POST", "/api/daybridge/reset", body)[0], 400, body)
        self.assertEqual(len(self.call("GET", "/api/daybridge/records")[1]["records"]), 4)       # 확인 없이는 지우지 않는다
        self.assertEqual(self.call("POST", "/api/daybridge/reset", {"confirm": True}), (200, {"ok": True}))
        records = self.call("GET", "/api/daybridge/records")[1]["records"]
        self.assertEqual([(r["date"], r["score"], r["sample"]) for r in records], [(D0, 2, True), (D1, 5, True), (D2, 2, True)])


class StreakAndDinnerTest(StoreCase):
    """연속 기록 일수, 가벼운 저녁 패턴, 피할 음식."""

    def setUp(self):
        super().setUp()
        self.empty()

    def test_streak_counts_back_from_today(self):
        for day in (D2, D1, D0):
            self.store.update(day, {"lunch": "국수"})
        self.assertEqual(self.store.summary()["streak"], 3)

    def test_streak_starts_from_yesterday_when_today_is_not_written_yet(self):
        self.store.update(D2, {"score": 3})
        self.store.update(D1, {"score": 2})
        self.assertEqual(self.store.summary()["streak"], 2)

    def test_a_gap_breaks_the_streak(self):
        self.store.update("2025-05-31", {"score": 3})
        self.store.update(D1, {"score": 2})
        self.store.update(D0, {"score": 4})
        self.assertEqual(self.store.summary()["streak"], 2)

    def test_an_empty_record_does_not_count(self):
        self.store.update(D1, {"score": 2})
        self.store.update(D0, {})                                     # 날짜만 있는 빈 기록
        self.assertEqual(self.store.summary()["streak"], 1)
        self.assertEqual(DayBridgeStore(self.dir / "none.json", lambda: TODAY).summary()["streak"], 3)   # 예시 3일치

    def test_no_records_means_zero(self):
        self.assertEqual(self.store.summary()["streak"], 0)

    def test_light_dinner_is_read_from_the_dinner_menu(self):
        facts = lambda dinner: daybridge.features({**daybridge._blank(D0), "dinner": dinner})["light_dinner"]  # noqa: E731
        self.assertEqual([facts("두부 야채죽"), facts("연어 샐러드"), facts("삼겹살과 라면"), facts("")], [True, True, False, None])

    def test_every_pattern_carries_its_own_sentence_or_none(self):
        self.store.reset()
        patterns = {p["key"]: p for p in self.store.summary()["patterns"]}
        self.assertEqual(set(patterns), {"late_caffeine", "nap", "exercise", "late_bed", "light_dinner"})
        self.assertTrue(patterns["light_dinner"]["sentence"].startswith("가벼운 저녁이 있던 날은"))
        self.assertTrue(all(p["sentence"] is None or p["sentence"].endswith("어요.") for p in patterns.values()))

    def test_coaching_can_carry_foods_to_avoid(self):
        (text, ok), = self.store.apply("[코칭 | 구분=추천 | 메뉴=두부 야채죽 | 이유=속이 편해요 | 피할음식=매운 음식]")
        self.assertTrue(ok)
        self.assertTrue(text.endswith("· 피할 음식 매운 음식"))
        self.assertEqual(self.store.get(D0)["coaching"], {"kind": "추천", "menu": "두부 야채죽", "reason": "속이 편해요", "avoid": "매운 음식"})
        self.store.update(D0, {"coaching": {"kind": "추천", "menu": "죽", "reason": "편해요"}})
        self.assertNotIn("avoid", self.store.get(D0)["coaching"])
        with self.assertRaises(DayBridgeError):
            self.store.update(D0, {"coaching": {"kind": "추천", "menu": "죽", "reason": "편해요", "avoid": 3}})

    def test_no_cycle_jargon_in_what_the_agent_or_the_user_reads(self):
        self.store.reset()
        self.store.update(D0, {"score": 1})
        for text in (self.store.context_text(), " ".join(custom_loader.DAYBRIDGE_RULES),
                     self.store.apply("[기록 | 기상=07:00 | 점수=2]")[0][0]):
            self.assertNotIn("사이클", text)
        self.assertIn("넉넉한 취침(9시간 숙면)", self.store.context_text())

class YesterdayScoreTest(StoreCase):
    """어제 점수는 있고 오늘 점수는 비어 있을 때, 플랜 카드와 대화 알림과 에이전트 안내가 같은 기준을 말한다."""

    def setUp(self):
        super().setUp()
        self.empty()
        self.store.update(D1, {"score": 2})
        self.store.update(D0, {"wake": "07:00"})

    def plan(self):
        return self.store.get(D0)["plan"]

    def test_an_empty_score_today_uses_yesterdays_score(self):
        plan = self.plan()
        self.assertEqual((plan["mode"], plan["score"], plan["score_source"], plan["score_date"]), ("넉넉", 2, "전날", D1))
        self.assertEqual((plan["bedtime"]["time"], plan["caffeine_cutoff"]["time"], plan["dinner_deadline"]["time"]),
                         ("21:45", "13:45", "18:45"))
        self.assertEqual(self.store.get(D0)["calc"]["recommended_bed"]["time"], "23:15")        # 기본 다섯 값은 그대로다
        self.assertIsNone(self.store.get(D0)["score"])                                           # 오늘 점수를 지어 넣지 않는다

    def test_todays_own_score_wins_over_yesterdays(self):
        self.store.update(D0, {"score": 4})
        plan = self.plan()
        self.assertEqual((plan["mode"], plan["score"], plan["score_source"], plan["score_date"]), ("유지", 4, "당일", D0))
        self.assertEqual(plan["bedtime"]["time"], "23:15")

    def test_a_low_score_today_after_a_high_one_yesterday_is_still_generous(self):
        self.store.update(D1, {"score": 5})
        self.store.update(D0, {"score": 1})
        self.assertEqual((self.plan()["mode"], self.plan()["score_source"]), ("넉넉", "당일"))

    def test_without_any_score_it_is_the_basic_formula(self):
        self.store.update(D1, {"score": None})
        plan = self.plan()
        self.assertEqual((plan["mode"], plan["score"], plan["score_source"], plan["score_date"]), ("기본", None, "없음", None))

    def test_only_the_day_right_before_counts(self):
        self.store.delete(D1)
        self.store.update(D2, {"score": 1})                                                      # 그제 1점은 기준이 아니다
        self.assertEqual((self.plan()["mode"], self.plan()["score_source"]), ("기본", "없음"))

    def test_the_basis_is_found_for_past_days_too(self):
        self.store.update(D2, {"score": 1, "wake": "07:00"})
        self.store.update(D1, {"score": None, "wake": "07:00"})
        past = self.store.get(D1)["plan"]
        self.assertEqual((past["mode"], past["score_source"], past["score_date"]), ("넉넉", "전날", D2))

    def test_the_records_list_the_card_and_the_agent_context_agree(self):
        listed = [r for r in self.store.records() if r["date"] == D0][0]
        self.assertEqual(listed["plan"], self.plan())
        text = self.store.context_text()
        self.assertIn(f"점수 반영: 오늘 점수가 비어 있어 전날({D1}) 점수 2점 → 넉넉한 취침(9시간 숙면) 21:45 기준으로 코칭한다. "
                      "카페인 컷오프 13:45, 저녁 식사 마감 18:45, 가벼운 저녁을 추천한다.", text)
        self.assertNotIn("점수가 없다", text)
        self.assertNotIn("상쾌함 점수 2점 · ", text)

    def test_the_context_names_the_basis_even_before_todays_record_exists(self):
        self.store.delete(D0)
        text = self.store.context_text()
        self.assertIn(f"코칭 기준 점수: 오늘 점수가 비어 있어 어제({D1}) 점수 2점을 쓴다. 1~2점이면 넉넉한 취침(9시간 숙면) 기준으로 코칭한다.", text)
        self.assertEqual(text.count("코칭 기준 점수"), 1)

    def test_the_context_does_not_repeat_the_basis_line_when_the_plan_already_says_it(self):
        self.assertNotIn("코칭 기준 점수:", self.store.context_text())

    def test_recording_yesterdays_score_tells_how_todays_plan_changed(self):
        self.store.update(D1, {"score": None})
        (text, ok), = self.store.apply(f"[기록 | 날짜={D1} | 점수=2]")
        self.assertTrue(ok)
        self.assertIn(f"기록 수정: {D1} (점수)", text)
        self.assertIn(f"오늘 플랜({D0}): 계산 결과(서버 계산): 넉넉한 취침 21:45 · 권장 취침 23:15", text)
        self.assertIn(f"점수 반영: 오늘 점수가 비어 있어 전날({D1}) 점수 2점 → 넉넉한 취침(9시간 숙면) 21:45 기준으로 코칭한다. "
                      "카페인 컷오프 13:45, 저녁 식사 마감 18:45, 가벼운 저녁을 추천한다.", text)

    def test_no_follow_up_when_it_changes_nothing_for_today(self):
        self.store.update(D0, {"score": 4})                                                      # 오늘 점수가 있으면 어제 점수는 기준이 아니다
        (text, _), = self.store.apply(f"[기록 | 날짜={D1} | 점수=1]")
        self.assertNotIn("오늘 플랜", text)
        self.store.update(D0, {"score": None})
        (text, _), = self.store.apply(f"[기록 | 날짜={D2} | 점수=1]")                              # 어제가 아닌 날
        self.assertNotIn("오늘 플랜", text)
        (text, _), = self.store.apply(f"[기록 | 날짜={D1} | 점심=국수]")                           # 점수를 건드리지 않았다
        self.assertNotIn("오늘 플랜", text)

    def test_no_follow_up_when_today_has_no_wake_time_yet(self):
        self.store.update(D0, {"wake": ""})
        (text, _), = self.store.apply(f"[기록 | 날짜={D1} | 점수=1]")
        self.assertNotIn("오늘 플랜", text)


class AgentFlowTest(ApiCase):
    """에이전트가 답에 표시를 적으면 앱이 저장한다. 엔진은 도구도 허락도 쓰지 않는다."""

    def notes(self, events):
        return [e for e in events if e["type"] == "note"]

    def test_marks_in_the_answer_are_saved_through_the_api_layer(self):
        self.empty()
        events = self.ask("[기록 | 날짜=2025-06-10 | 점심=비빔밥 | 기상=07:00 | 점수=2]\n[코칭 | 날짜=2025-06-10 | 구분=추천 | 메뉴=두부죽 | 이유=속이 편해요]")
        record = self.call("GET", "/api/daybridge/records/2025-06-10")[1]
        self.assertEqual((record["lunch"], record["wake"], record["score"], record["coaching"]["menu"]),
                         ("비빔밥", "07:00", 2, "두부죽"))
        self.assertIn("daybridge", [e["type"] for e in events])

    def test_engine_needs_no_tool_no_permission_and_no_file(self):
        self.empty()
        events = self.ask("[기록 | 날짜=2025-06-10 | 점심=비빔밥]")
        self.assertEqual([e for e in events if e["type"] in ("tool", "permission", "rule")], [])
        self.assertEqual(list((self.root / "workspace").iterdir()), [])

    def test_the_user_sees_the_servers_calc_in_a_note_right_away(self):
        self.empty()
        events = self.ask("[기록 | 날짜=2025-06-10 | 기상=07:00]")
        note, = self.notes(events)
        self.assertFalse(note["error"])
        self.assertIn("기록 저장: 2025-06-10 (기상)", note["text"])
        self.assertIn("권장 취침 23:15", note["text"])
        saved = [m for m in self.call("GET", "/api/conversation")[1]["messages"] if m["role"] == "note"]
        self.assertEqual(saved[-1]["text"], note["text"])

    def test_a_failed_mark_is_an_error_note_and_saves_nothing(self):
        self.empty()
        events = self.ask("[기록 | 날짜=2025-06-10 | 점수=9]")
        note, = self.notes(events)
        self.assertTrue(note["error"])
        self.assertIn("점수", note["text"])
        self.assertEqual(self.call("GET", "/api/daybridge/records")[1]["records"], [])

    def test_answer_without_marks_adds_no_note_and_does_not_touch_the_file(self):
        self.call("GET", "/api/daybridge/records")
        before = self.file.read_bytes()
        events = self.ask("안녕하세요")
        self.assertEqual([e for e in events if e["type"] in ("note", "daybridge", "todos")], [])
        self.assertEqual(self.file.read_bytes(), before)

    def test_broken_file_during_a_turn_is_reported_and_not_overwritten(self):
        self.file.write_text("[[", encoding="utf-8")
        events = self.ask("[기록 | 날짜=2025-06-10 | 점심=가]")
        note, = self.notes(events)
        self.assertTrue(note["error"])
        self.assertIn("고치지 못했습니다", note["text"])
        self.assertEqual(self.file.read_text(encoding="utf-8"), "[[")

    def test_todo_marks_and_daybridge_marks_in_one_answer_both_work(self):
        self.empty()
        events = self.ask("[할일 등록 | 빨래]\n[기록 | 날짜=2025-06-10 | 점심=국수]")
        self.assertEqual(len(self.call("GET", "/api/todos")[1]["todos"]), 1)
        self.assertEqual(self.call("GET", "/api/daybridge/records/2025-06-10")[1]["lunch"], "국수")
        note, = self.notes(events)
        self.assertIn("할 일 등록: 빨래", note["text"])
        self.assertIn("기록 저장: 2025-06-10", note["text"])
        self.assertTrue({"todos", "daybridge"} <= {e["type"] for e in events})

    def test_session_opens_with_the_rules_and_the_current_records(self):
        self.ask("안녕하세요")
        sent = [m for m in self.call("GET", "/api/conversation")[1]["messages"] if m["role"] == "preamble"][0]["text"]
        self.assertIn("## 데이브릿지 코칭", sent)
        self.assertIn("해요체", sent)
        self.assertIn(f"오늘: {D0}", sent)
        self.assertIn("카페인 컷오프 14:45", sent)
        self.assertIn("점수 반영: 2점", sent)
        self.assertIn(f"어제 기록({D1})", sent)
        self.assertIn(f"오늘 날짜: {D0}", sent)

    def test_new_records_reach_the_engine_on_the_next_question_only_once(self):
        self.empty()
        self.ask("안녕하세요")                                    # 세션을 열고, 그때의 기록을 알린다
        sent = []
        original = self.platform.client.send

        def spy(text, files=()):
            sent.append(text)
            return original(text, files)
        self.platform.client.send = spy
        self.ask("[기록 | 날짜=2025-06-03 | 기상=07:00 | 점수=1]")      # 이 차례에는 아직 새 계산 결과가 없다
        self.ask("오늘 취침은 언제가 좋아요?")
        self.ask("고마워요")
        self.assertEqual(sent[0], "[기록 | 날짜=2025-06-03 | 기상=07:00 | 점수=1]")
        self.assertTrue(sent[1].startswith("[플랫폼 상태 갱신]"))
        self.assertIn("카페인 컷오프 15:15", sent[1])
        self.assertIn("넉넉한 취침(9시간 숙면) 21:45", sent[1])
        self.assertTrue(sent[1].endswith(f"{custom_loader.PREAMBLE_END}\n오늘 취침은 언제가 좋아요?"))
        self.assertEqual(sent[2], "고마워요")                         # 바뀌지 않았으면 붙이지 않는다


    def test_telling_yesterdays_score_changes_todays_plan_and_every_surface_agrees(self):
        self.empty()
        self.call("POST", f"/api/daybridge/records/{D0}", {"wake": "07:00"})
        self.ask("안녕하세요")                                                     # 세션을 열고 그때의 기록을 알린다
        sent = []
        original = self.platform.client.send
        self.platform.client.send = lambda text, files=(): (sent.append(text), original(text, files))[1]
        events = self.ask(f"[기록 | 날짜={D1} | 점수=2]")                          # 사용자가 "어제 2점"이라고 말한 뒤 에이전트가 적은 표시
        note, = self.notes(events)
        plan = self.call("GET", f"/api/daybridge/records/{D0}")[1]["plan"]
        self.assertEqual((plan["mode"], plan["score_source"], plan["bedtime"]["time"]), ("넉넉", "전날", "21:45"))
        self.assertIn(f"오늘 플랜({D0})", note["text"])                             # 대화 알림
        self.assertIn("넉넉한 취침(9시간 숙면) 21:45", note["text"])
        self.ask("오늘 취침은 언제가 좋아요?")
        self.assertTrue(sent[1].startswith("[플랫폼 상태 갱신]"))                  # 다음 질문에 붙는 에이전트 안내
        self.assertIn(f"전날({D1}) 점수 2점 → 넉넉한 취침(9시간 숙면) 21:45", sent[1])
        self.assertIn("카페인 컷오프 13:45", sent[1])
        self.assertIn("가벼운 저녁을 추천한다", sent[1])
        self.assertNotIn("점수가 없다", sent[1])
    def test_records_changed_from_the_api_also_reach_the_engine(self):
        self.ask("안녕하세요")
        sent = []
        original = self.platform.client.send
        self.platform.client.send = lambda text, files=(): (sent.append(text), original(text, files))[1]
        self.call("POST", f"/api/daybridge/records/{D0}", {"wake": "09:00"})
        self.ask("질문이에요")
        self.assertIn("내일 기상 09:00", sent[0])
        self.assertIn("권장 취침 다음날 01:15", sent[0])

    def test_the_recorded_user_message_is_only_what_the_user_wrote(self):
        self.empty()
        self.ask("안녕하세요")
        self.ask("[기록 | 날짜=2025-06-03 | 기상=07:00]")
        self.ask("두 번째 질문")
        users = [m["text"] for m in self.call("GET", "/api/conversation")[1]["messages"] if m["role"] == "user"]
        self.assertEqual(users, ["안녕하세요", "[기록 | 날짜=2025-06-03 | 기상=07:00]", "두 번째 질문"])


# 화면(app/static/)의 테스트는 tests/test_screen.py에 있다.


if __name__ == "__main__":
    unittest.main()
