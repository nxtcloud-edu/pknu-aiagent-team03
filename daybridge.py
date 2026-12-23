"""데이브릿지(DayBridge): 수면·컨디션 코칭의 데이터, 계산, 에이전트의 표시.

날마다 한 건의 기록을 `daybridge.json`에 둔다. 에이전트는 이 파일을 고치지 않는다. 답에 약속한 표시를 적으면 앱이 읽어 저장한다.
시간 계산은 모두 이 파일의 코드가 한다. 에이전트는 계산하지 않고, 앱이 알려 준 계산 결과를 말한다.

표시(에이전트에게 알리는 글은 custom_loader.DAYBRIDGE_RULES에 있다). `항목=값`을 `|`로 잇는다:
  [기록 | 날짜=2025-06-03 | 점심=비빔밥 | 저녁=샐러드 | 카페인=아메리카노 09:30 | 기상=07:00 | 낮잠=아니오 | 운동=예 | 점수=4 | 취침=23:30]
  [코칭 | 날짜=2025-06-03 | 구분=추천 | 메뉴=연어 샐러드 | 이유=늦은 저녁엔 가벼운 단백질이 편해요 | 피할음식=라면]   (피할음식은 선택)
  날짜를 빼면 오늘이다. 적은 항목만 바뀐다. 카페인은 여러 번 쓰면 기존 기록에 더해지고, `카페인=없음`은 비운다.

하루 기록(JSON):
  date, lunch, dinner, caffeine [{"kind", "time"}], wake(내일 기상 시각 HH:MM), nap, exercise,
  score(1~5 또는 null), actual_bed(실제 취침 시각 HH:MM, 없으면 ""), coaching({"kind": "추천"|"피하기", "menu", "reason", 선택 "avoid"(피할 음식)} 또는 null), sample(예시 데이터인가)
  기록을 읽어 줄 때는 계산 결과 calc, 점수 반영 plan, 잠 sleep, 카페인별 late가 더해진다. 저장하지 않고 읽을 때마다 새로 계산한다.

계산(기상 시각은 기록 날짜의 다음 날 시각이다. 자정을 넘으면 date가 다음 날, day가 1이 된다):
  넉넉한 취침   기상 9시간 15분 전(9시간 숙면 + 잠드는 시간 15분)
  권장 취침     기상 7시간 45분 전(7시간 30분 숙면 + 잠드는 시간 15분)
  취침 마지노선 기상 6시간 15분 전(최소 6시간 수면 + 잠드는 시간 15분)
  카페인 컷오프 권장 취침 8시간 전
  저녁 식사 마감 권장 취침 3시간 전
점수 반영(plan): 코칭 기준 점수는 그 날의 점수이고, 비어 있으면 바로 전날의 점수다(score_source: 당일, 전날, 없음).
  기준 점수가 1~2점이면 넉넉한 취침을 기준으로 삼아 카페인 컷오프와 저녁 식사 마감도 그만큼 앞당긴다.
  3점이거나 점수가 없으면 기본 공식, 4~5점이면 기본 공식에 "어제 패턴 유지"를 더한다.

이 파일은 "플랫폼 층"이라 엔진 이름을 쓰지 않는다.
"""

import datetime
import hashlib
import json
import os
import pathlib
import re
import threading

GENEROUS = datetime.timedelta(hours=9, minutes=15)
RECOMMENDED = datetime.timedelta(hours=7, minutes=45)
LATEST = datetime.timedelta(hours=6, minutes=15)
CAFFEINE_BEFORE_BED = datetime.timedelta(hours=8)
DINNER_BEFORE_BED = datetime.timedelta(hours=3)

TEXT_CHARS = 100
KIND_CHARS = 30
REASON_CHARS = 150
MAX_RECORDS = 1000
COACHING_KINDS = ("추천", "피하기")
MODES = ("넉넉", "기본", "유지")
SUMMARY_DAYS = 7
INSIGHT_GAP = 1.0            # 있던 날과 없던 날의 평균 점수 차이가 이 값 이상이면 말해 준다

MARK = re.compile(r"\[(기록|코칭)((?:\s*\|[^|\]\n]*)+)\]")
DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
TIME = re.compile(r"(\d{1,2}):(\d{2})")
CAFFEINE = re.compile(r"(.*\S)\s+(\d{1,2}:\d{2})")
YES, NO = ("예", "있음", "함"), ("아니오", "없음", "안함", "안 함")
FIELD_NAMES = {"점심": "lunch", "저녁": "dinner", "카페인": "caffeine", "기상": "wake", "낮잠": "nap",
               "운동": "exercise", "점수": "score", "취침": "actual_bed"}
LABELS = {"lunch": "점심", "dinner": "저녁", "caffeine": "카페인", "wake": "기상", "nap": "낮잠", "exercise": "운동",
          "score": "점수", "actual_bed": "취침", "coaching": "코칭"}
POINT_LABELS = (("generous_bed", "넉넉한 취침"), ("recommended_bed", "권장 취침"), ("latest_bed", "취침 마지노선"),
                ("caffeine_cutoff", "카페인 컷오프"), ("dinner_deadline", "저녁 식사 마감"))
PATTERNS = (("late_caffeine", "늦은 카페인"), ("nap", "낮잠"), ("exercise", "운동"),
            ("late_bed", "마지노선을 넘긴 취침"), ("light_dinner", "가벼운 저녁"))
LIGHT_DINNER_WORDS = ("죽", "샐러드", "수프", "스프", "두부", "야채", "채소", "닭가슴살", "과일", "요거트", "요구르트", "나물", "연어", "생선")


class DayBridgeError(Exception):
    """잘못된 입력. API에서는 400이다."""


class DayBridgeFileError(Exception):
    """기록 파일을 읽거나 쓰지 못했다. API에서는 409이다. 글은 화면에 그대로 보인다."""


# ---- 날짜와 시각 ----

def parse_date(text):
    """YYYY-MM-DD이고 실제로 있는 날짜인지 보고 date로 돌려준다."""
    if not isinstance(text, str) or not DATE.fullmatch(text.strip()):
        raise DayBridgeError(f"날짜는 YYYY-MM-DD로 씁니다: {text!r}")
    try:
        return datetime.date.fromisoformat(text.strip())
    except ValueError:
        raise DayBridgeError(f"없는 날짜입니다: {text!r}")


def parse_time(text):
    """H:MM이나 HH:MM(24시간)을 HH:MM으로 맞춘다."""
    found = TIME.fullmatch(text.strip()) if isinstance(text, str) else None
    if not found or int(found.group(1)) > 23 or int(found.group(2)) > 59:
        raise DayBridgeError(f"시각은 24시간 HH:MM으로 씁니다: {text!r}")
    return f"{int(found.group(1)):02d}:{found.group(2)}"


def _at(day, clock):
    hour, minute = map(int, clock.split(":"))
    return datetime.datetime.combine(day, datetime.time(hour, minute))


# ---- 계산 ----

def _points(day, wake):
    """기록 날짜(date)와 내일 기상 시각(HH:MM)으로 다섯 시각을 datetime으로 구한다."""
    wake_at = _at(day + datetime.timedelta(days=1), wake)
    recommended = wake_at - RECOMMENDED
    return {"wake": wake_at, "generous_bed": wake_at - GENEROUS, "recommended_bed": recommended,
            "latest_bed": wake_at - LATEST, "caffeine_cutoff": recommended - CAFFEINE_BEFORE_BED,
            "dinner_deadline": recommended - DINNER_BEFORE_BED}


def _point(moment, day):
    return {"time": moment.strftime("%H:%M"), "date": moment.date().isoformat(), "day": (moment.date() - day).days}


def calc(day, wake):
    """계산 결과. day는 date나 YYYY-MM-DD, wake는 HH:MM. 키마다 {"time", "date", "day"}를 돌려준다."""
    day = day if isinstance(day, datetime.date) else parse_date(day)
    return {key: _point(moment, day) for key, moment in _points(day, parse_time(wake)).items()}


def plan(day, wake, score, source=None, score_date=None):
    """점수를 반영한 코칭 기준. 점수 1~2점이면 넉넉한 취침을 기준으로 컷오프와 저녁 마감도 앞당긴다.

    score는 코칭 기준 점수다. source는 그 점수가 어디서 왔는지("당일", "전날", "없음"), score_date는 그 점수가 적힌 날이다.
    """
    day = day if isinstance(day, datetime.date) else parse_date(day)
    points = _points(day, parse_time(wake))
    mode = "넉넉" if score in (1, 2) else "유지" if score in (4, 5) else "기본"
    bed = points["generous_bed"] if mode == "넉넉" else points["recommended_bed"]
    source = source or ("당일" if score is not None else "없음")
    return {"mode": mode, "score": score, "score_source": source, "score_date": score_date, "bedtime": _point(bed, day),
            "caffeine_cutoff": _point(bed - CAFFEINE_BEFORE_BED, day),
            "dinner_deadline": _point(bed - DINNER_BEFORE_BED, day)}


def _resolve_bed(day, wake, clock):
    """실제 취침 시각(HH:MM)을 기상 직전의 그 시각으로 푼다. 기상이 06:30이면 00:30은 다음 날 새벽이다."""
    wake_at = _at(day + datetime.timedelta(days=1), wake)
    moment = _at(wake_at.date(), clock)
    return moment - datetime.timedelta(days=1) if moment > wake_at else moment


# ---- 항목 검사 ----

def _text(value, limit, name):
    if not isinstance(value, str):
        raise DayBridgeError(f"{particle(name, '은', '는')} 글이어야 합니다.")
    value = value.strip()
    if "\n" in value or len(value) > limit:
        raise DayBridgeError(f"{particle(name, '은', '는')} 한 줄 {limit}자까지입니다.")
    return value


def _flag(value, name):
    if isinstance(value, bool):
        return value
    raise DayBridgeError(f"{particle(name, '은', '는')} true나 false입니다.")


def _score(value):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 5:
        raise DayBridgeError("점수(score)는 1(매우 피곤)부터 5(아주 개운)까지의 정수이거나 null입니다.")
    return value


def _clock(value, name):
    return "" if value in ("", None) else parse_time(value)


def _caffeine(value):
    if not isinstance(value, list):
        raise DayBridgeError("caffeine은 [{\"kind\", \"time\"}] 목록입니다.")
    items = []
    for entry in value:
        if not isinstance(entry, dict):
            raise DayBridgeError("caffeine의 항목은 {\"kind\", \"time\"}입니다.")
        kind = _text(entry.get("kind"), KIND_CHARS, "카페인 종류")
        if not kind:
            raise DayBridgeError("카페인 종류가 비었습니다.")
        item = {"kind": kind, "time": parse_time(entry.get("time"))}
        if not any(i["kind"].casefold() == kind.casefold() and i["time"] == item["time"] for i in items):
            items.append(item)
    return sorted(items, key=lambda i: i["time"])


def _coaching(value):
    if value is None:
        return None
    if not isinstance(value, dict):
        raise DayBridgeError("coaching은 {\"kind\", \"menu\", \"reason\"}이거나 null입니다.")
    kind = value.get("kind")
    if kind not in COACHING_KINDS:
        raise DayBridgeError(f"coaching의 kind는 {' 또는 '.join(COACHING_KINDS)}입니다.")
    menu = _text(value.get("menu"), TEXT_CHARS, "코칭 메뉴")
    reason = _text(value.get("reason"), REASON_CHARS, "코칭 이유")
    avoid = _text(value.get("avoid", ""), TEXT_CHARS, "피할 음식")
    if not menu or not reason:
        raise DayBridgeError("coaching에는 menu와 reason이 모두 있어야 합니다.")
    return {"kind": kind, "menu": menu, "reason": reason, **({"avoid": avoid} if avoid else {})}


CHECKS = {"lunch": lambda v: _text(v, TEXT_CHARS, "점심"), "dinner": lambda v: _text(v, TEXT_CHARS, "저녁"),
          "caffeine": _caffeine, "wake": lambda v: _clock(v, "기상"), "nap": lambda v: _flag(v, "낮잠"),
          "exercise": lambda v: _flag(v, "운동"), "score": _score, "actual_bed": lambda v: _clock(v, "취침"),
          "coaching": _coaching}


def check_changes(changes):
    """바꿀 항목들을 검사해 정리한다. 모르는 항목이나 틀린 값이 있으면 DayBridgeError."""
    if not isinstance(changes, dict):
        raise DayBridgeError("기록은 JSON 객체로 보냅니다.")
    unknown = [key for key in changes if key not in CHECKS]
    if unknown:
        raise DayBridgeError(f"알 수 없는 항목입니다: {', '.join(map(str, unknown))}")
    return {key: CHECKS[key](value) for key, value in changes.items()}


def _blank(day):
    return {"date": day, "lunch": "", "dinner": "", "caffeine": [], "wake": "", "nap": False, "exercise": False,
            "score": None, "actual_bed": "", "coaching": None, "sample": False}


def _tolerant(raw):
    """파일의 기록 하나를 정리한다. 날짜가 틀리면 버리고(None), 틀린 항목은 기본값으로 둔다."""
    if not isinstance(raw, dict):
        return None
    try:
        record = _blank(parse_date(raw.get("date")).isoformat())
    except DayBridgeError:
        return None
    for key, check in CHECKS.items():
        if key in raw:
            try:
                record[key] = check(raw[key])
            except DayBridgeError:
                pass
    record["sample"] = raw.get("sample") is True
    return record


# ---- 말투 ----

def particle(word, with_final, without_final):
    """단어 끝 글자에 받침이 있으면 with_final을, 없으면 without_final을 붙인다. 예: 카페인+이/가 → 카페인이, 하나+이/가 → 하나가."""
    last = word.strip()[-1:]
    has_final = "가" <= last <= "힣" and (ord(last) - ord("가")) % 28 != 0
    return word + (with_final if has_final else without_final)


# ---- 읽어 줄 때 더하는 것 ----

def features(record):
    """패턴 요약에 쓰는 사실. 알 수 없으면 None이다."""
    day = parse_date(record["date"])
    wake = record["wake"]
    cutoff = _points(day, wake)["caffeine_cutoff"] if wake else None
    if not record["caffeine"]:
        late_caffeine = False
    elif cutoff is None:
        late_caffeine = None
    else:
        late_caffeine = any(_at(day, c["time"]) > cutoff for c in record["caffeine"])
    late_bed = None
    if wake and record["actual_bed"]:
        late_bed = _resolve_bed(day, wake, record["actual_bed"]) > _points(day, wake)["latest_bed"]
    dinner = record["dinner"]
    light_dinner = any(word in dinner for word in LIGHT_DINNER_WORDS) if dinner else None     # 저녁 메뉴의 낱말로 본다
    return {"late_caffeine": late_caffeine, "nap": record["nap"], "exercise": record["exercise"], "late_bed": late_bed,
            "light_dinner": light_dinner}


def basis(record, previous=None):
    """코칭 기준 점수. 그 날의 점수가 있으면 그것을, 비어 있으면 바로 전날의 점수를 쓴다. (점수, 출처, 점수가 적힌 날).

    "어제 2점이었어요"라고 말했는데 오늘 점수는 아직 없을 때, 오늘의 플랜과 안내가 어제 점수로 일관되게 나오게 한다.
    """
    if record["score"] is not None:
        return record["score"], "당일", record["date"]
    if previous and previous["score"] is not None:
        return previous["score"], "전날", previous["date"]
    return None, "없음", None


def view(record, previous=None):
    """기록에 계산 결과(calc), 점수 반영(plan), 잠(sleep), 카페인별 late를 더해 돌려준다. previous는 바로 전날의 기록이다."""
    out = json.loads(json.dumps(record))
    out.update(calc=None, plan=None, sleep=None)
    day = parse_date(record["date"])
    wake = record["wake"]
    if wake:
        out["calc"], out["plan"] = calc(day, wake), plan(day, wake, *basis(record, previous))
        cutoff = _points(day, wake)["caffeine_cutoff"]
        for entry in out["caffeine"]:
            entry["late"] = _at(day, entry["time"]) > cutoff
        if record["actual_bed"]:
            wake_at = _points(day, wake)["wake"]
            bed = _resolve_bed(day, wake, record["actual_bed"])
            out["sleep"] = {"hours": round((wake_at - bed).total_seconds() / 3600, 2),
                            "late": bed > _points(day, wake)["latest_bed"]}
    else:
        for entry in out["caffeine"]:
            entry["late"] = None
    return out


def viewer(records):
    """기록 목록으로 view를 만든다. 기록마다 바로 전날의 기록을 찾아 점수 기준에 쓴다."""
    by_date = {r["date"]: r for r in records}

    def one(record):
        before = (parse_date(record["date"]) - datetime.timedelta(days=1)).isoformat()
        return view(record, by_date.get(before))
    return one


def has_data(record):
    """무언가 적힌 기록인가. 빈 기록(날짜만 있는 것)은 연속 기록으로 세지 않는다."""
    return bool(record["lunch"] or record["dinner"] or record["caffeine"] or record["wake"] or record["actual_bed"]
                or record["score"] is not None or record["nap"] or record["exercise"])


def streak(records, today):
    """연속 기록 일수. 오늘 기록이 있으면 오늘부터, 아직 없으면 어제부터 거꾸로 이어진 날을 센다."""
    days = {r["date"] for r in records if has_data(r)}
    day = today if today.isoformat() in days else today - datetime.timedelta(days=1)
    count = 0
    while day.isoformat() in days:
        count += 1
        day -= datetime.timedelta(days=1)
    return count


def summarize(records, today, days=SUMMARY_DAYS):
    """오늘까지 최근 days일의 패턴. 점수가 있는 날만 평균에 넣는다."""
    first = today - datetime.timedelta(days=days - 1)
    window = [r for r in records if first <= parse_date(r["date"]) <= today]
    scored = [r for r in window if r["score"] is not None]
    average = round(sum(r["score"] for r in scored) / len(scored), 1) if scored else None
    ranked = sorted(scored, key=lambda r: (r["score"], r["date"]))
    mark = lambda r: {"date": r["date"], "score": r["score"]} if r else None  # noqa: E731
    patterns, insights = [], []
    for key, label in PATTERNS:
        groups = {True: [], False: []}
        for record in scored:
            fact = features(record)[key]
            if fact is not None:
                groups[fact].append(record["score"])
        side = lambda scores: {"days": len(scores), "average": round(sum(scores) / len(scores), 1) if scores else None}  # noqa: E731
        with_, without = side(groups[True]), side(groups[False])
        gap = round(with_["average"] - without["average"], 1) if with_["days"] and without["days"] else None
        sentence = None
        if gap is not None and abs(gap) >= INSIGHT_GAP:
            sentence = (f"{particle(label, '이', '가')} 있던 날은 평균 {with_['average']}점({with_['days']}일)으로, "
                        f"없던 날의 평균 {without['average']}점({without['days']}일)보다 {abs(gap)}점 "
                        f"{'높았어요' if gap > 0 else '낮았어요'}.")
            insights.append(sentence)
        patterns.append({"key": key, "label": label, "with": with_, "without": without, "gap": gap, "sentence": sentence})
    return {"days": days, "from": first.isoformat(), "to": today.isoformat(), "records": len(window),
            "scored": len(scored), "average_score": average, "best": mark(ranked[-1] if ranked else None),
            "worst": mark(ranked[0] if ranked else None), "patterns": patterns, "insights": insights,
            "streak": streak(records, today)}


# ---- 에이전트에게 알리는 글 ----

def point_text(point):
    return point["time"] if point["day"] == 0 else f"{'다음날' if point['day'] > 0 else '전날'} {point['time']}"


def calc_text(record):
    if not record["calc"]:
        return None
    return "계산 결과(서버 계산): " + " · ".join(f"{label} {point_text(record['calc'][key])}" for key, label in POINT_LABELS)


def plan_text(record):
    chosen = record["plan"]
    if not chosen:
        return None
    score = chosen["score"]
    lead = (f"오늘 점수가 비어 있어 전날({chosen['score_date']}) 점수 {score}점" if chosen["score_source"] == "전날"
            else f"{score}점")
    if chosen["mode"] == "넉넉":
        return (f"점수 반영: {lead} → 넉넉한 취침(9시간 숙면) {point_text(chosen['bedtime'])} 기준으로 코칭한다. "
                f"카페인 컷오프 {point_text(chosen['caffeine_cutoff'])}, 저녁 식사 마감 {point_text(chosen['dinner_deadline'])}, "
                "가벼운 저녁을 추천한다.")
    if chosen["mode"] == "유지":
        return f"점수 반영: {lead} → 기본 공식으로 코칭하고, 어제 잘 맞았던 패턴을 이어 가도록 격려한다."
    return "점수 반영: " + (f"{lead} → 기본 공식으로 코칭한다." if score else "점수가 없다 → 기본 공식으로 코칭하고 오늘 컨디션을 물어본다.")

def record_text(record):
    caffeine = ", ".join(f"{c['kind']} {c['time']}" + (" (컷오프 이후)" if c["late"] else "") for c in record["caffeine"])
    parts = [f"점심 {record['lunch'] or '미입력'}", f"저녁 {record['dinner'] or '미입력'}",
             f"카페인 {caffeine or '없음'}", f"내일 기상 {record['wake'] or '미입력'}",
             f"낮잠 {'있음' if record['nap'] else '없음'}", f"운동 {'있음' if record['exercise'] else '없음'}",
             f"상쾌함 점수 {record['score']}점" if record["score"] else "상쾌함 점수 미입력"]
    if record["actual_bed"]:
        parts.append(f"실제 취침 {record['actual_bed']}")
    if record["coaching"]:
        c = record["coaching"]
        parts.append(f"코칭 {c['kind']} {c['menu']}({c['reason']})" + (f", 피할 음식 {c['avoid']}" if c.get("avoid") else ""))
    return " · ".join(parts)


def summary_text(summary):
    average = f", 평균 {summary['average_score']}점" if summary["average_score"] is not None else ""
    if summary["records"] < summary["days"]:     # 기록이 적으면 "최근 7일"이라고 하지 않는다
        lines = [f"최근 기록 요약(최근 {summary['days']}일 중 {summary['records']}일 기록): 점수 {summary['scored']}일{average}"]
    else:
        lines = [f"최근 {summary['days']}일 요약: 기록 {summary['records']}일, 점수 {summary['scored']}일{average}"]
    return lines + [f"- {line}" for line in summary["insights"]]


def context_text(today, today_record, yesterday_record, summary):
    """에이전트에게 알리는 지금의 기록과 계산 결과."""
    lines = [f"오늘: {today.isoformat()}"]
    if today_record:
        lines += [f"오늘 기록: {record_text(today_record)}"]
        lines += [text for text in (calc_text(today_record), plan_text(today_record)) if text]
        if not today_record["calc"]:
            lines.append("계산 결과: 내일 기상 시각을 몰라 계산하지 못했다. 기상 시각을 먼저 물어본다.")
    else:
        lines.append("오늘 기록: 아직 없다. 내일 기상 시각, 오늘 먹은 것, 카페인, 컨디션을 물어본다.")
    no_plan = not (today_record and today_record["plan"])      # 계산 결과가 있으면 점수 반영 줄이 이미 기준을 말한다
    if no_plan and (not today_record or today_record["score"] is None) and yesterday_record and yesterday_record["score"] is not None:
        lines.append(f"코칭 기준 점수: 오늘 점수가 비어 있어 어제({yesterday_record['date']}) 점수 {yesterday_record['score']}점을 쓴다. "
                     "1~2점이면 넉넉한 취침(9시간 숙면) 기준으로 코칭한다.")
    if yesterday_record:
        lines.append(f"어제 기록({yesterday_record['date']}): {record_text(yesterday_record)}")
    return "\n".join(lines + summary_text(summary))


def digest(text):
    return hashlib.sha1(text.encode("utf-8")).hexdigest()


# ---- 예시 데이터 ----

def sample_records(today):
    """오늘을 포함한 최근 3일치. 늦은 카페인+무거운 저녁(2점), 일찍 카페인 컷+가벼운 저녁(5점), 긴 낮잠+늦은 취침(2점)."""
    day = lambda back: (today - datetime.timedelta(days=back)).isoformat()  # noqa: E731
    base = lambda back, **fields: {**_blank(day(back)), "sample": True, **fields}  # noqa: E731
    return [
        base(2, lunch="제육볶음 정식", dinner="삼겹살과 라면", wake="07:00", score=2, actual_bed="00:30",
             caffeine=[{"kind": "아메리카노", "time": "18:30"}, {"kind": "에너지 드링크", "time": "21:00"}]),
        base(1, lunch="닭가슴살 샐러드", dinner="두부 야채죽", wake="07:00", score=5, actual_bed="23:00", exercise=True,
             caffeine=[{"kind": "아메리카노", "time": "09:30"}]),
        base(0, lunch="비빔밥", dinner="김치찌개와 밥", wake="06:30", score=2, actual_bed="02:00", nap=True,
             caffeine=[{"kind": "카페라테", "time": "13:00"}]),
    ]


# ---- 저장소 ----

class DayBridgeStore:
    def __init__(self, path, today=datetime.date.today):
        self.path = pathlib.Path(path)
        self.today = today
        self.lock = threading.RLock()

    # 파일. 처음 읽을 때 파일이 없으면 예시 3일치를 넣고 저장한다(한 번만).

    def _load(self):
        try:
            text = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            data = {"seeded": True, "records": sample_records(self.today())}
            self._save(data)
            return data
        except OSError as error:
            raise DayBridgeFileError(f"{self.path.name}을 읽지 못했습니다: {error}")
        if not text.strip():
            return {"seeded": True, "records": []}
        try:
            data = json.loads(text)
        except json.JSONDecodeError as error:
            raise DayBridgeFileError(f"{self.path.name}이 JSON이 아닙니다({error.msg}, {error.lineno}번째 줄). "
                                     "고치거나 지우면 다시 쓸 수 있습니다.")
        if not isinstance(data, dict) or not isinstance(data.get("records"), list):
            raise DayBridgeFileError(f"{self.path.name}의 꼴이 맞지 않습니다. 고치거나 지우면 다시 쓸 수 있습니다.")
        records = {}
        for raw in data["records"]:
            record = _tolerant(raw)
            if record:
                records[record["date"]] = record
        return {"seeded": data.get("seeded") is True, "records": [records[d] for d in sorted(records)]}

    def _save(self, data):
        """임시 파일에 쓰고 바꿔 넣는다. 쓰는 도중에 끊겨도 원래 파일이 남는다."""
        data["records"] = sorted(data["records"], key=lambda r: r["date"])
        temp = self.path.with_name(self.path.name + ".tmp")
        try:
            temp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            os.replace(temp, self.path)
        except OSError as error:
            raise DayBridgeFileError(f"{self.path.name}을 쓰지 못했습니다: {error}")

    # 읽기

    def records(self, days=None):
        """기록을 날짜 순(오래된 것부터)으로. days가 있으면 오늘까지 최근 days일만."""
        with self.lock:
            records = self._load()["records"]
        one = viewer(records)
        if days is not None:
            first = self.today() - datetime.timedelta(days=days - 1)
            records = [r for r in records if first <= parse_date(r["date"]) <= self.today()]
        return [one(r) for r in records]

    def get(self, day):
        day = parse_date(day).isoformat()
        with self.lock:
            records = self._load()["records"]
        found = [r for r in records if r["date"] == day]
        return viewer(records)(found[0]) if found else None

    def summary(self, days=SUMMARY_DAYS):
        with self.lock:
            return summarize(self._load()["records"], self.today(), days)

    def context_text(self):
        """에이전트에게 알리는 글: 오늘과 어제의 기록, 계산 결과, 최근 패턴."""
        today = self.today()
        yesterday = (today - datetime.timedelta(days=1)).isoformat()
        with self.lock:
            records = self._load()["records"]
        by_day = {r["date"]: r for r in records}
        one = viewer(records)
        pick = lambda key: one(by_day[key]) if key in by_day else None  # noqa: E731
        return context_text(today, pick(today.isoformat()), pick(yesterday), summarize(records, today))

    # 쓰기

    def update(self, day, changes, add_caffeine=False):
        """그 날의 기록을 만들거나 바꾼다. (기록, 새로 만들었는가). add_caffeine이면 카페인을 기존 것에 더한다."""
        day = parse_date(day).isoformat()
        clean = check_changes(changes)
        with self.lock:
            data = self._load()
            found = [r for r in data["records"] if r["date"] == day]
            created = not found
            if created and len(data["records"]) >= MAX_RECORDS:
                raise DayBridgeError(f"기록은 {MAX_RECORDS}일까지 둡니다.")
            record = found[0] if found else _blank(day)
            if created:
                data["records"].append(record)
            if add_caffeine and "caffeine" in clean:
                clean["caffeine"] = _caffeine(record["caffeine"] + clean["caffeine"])
            record.update(clean)
            record["sample"] = False
            self._save(data)
            return viewer(data["records"])(record), created

    def delete(self, day):
        day = parse_date(day).isoformat()
        with self.lock:
            data = self._load()
            kept = [r for r in data["records"] if r["date"] != day]
            if len(kept) == len(data["records"]):
                return False
            data["records"] = kept
            self._save(data)
            return True

    def seed(self):
        """예시 3일치를 넣는다. 이미 기록이 있는 날은 건드리지 않아서 몇 번을 눌러도 겹치지 않는다. (넣은 날, 건너뛴 날)"""
        with self.lock:
            data = self._load()
            have = {r["date"] for r in data["records"]}
            added = [r for r in sample_records(self.today()) if r["date"] not in have]
            data["records"] += added
            data["seeded"] = True
            if added:
                self._save(data)
            return [r["date"] for r in added], sorted(have & {r["date"] for r in sample_records(self.today())})

    def reset(self):
        """모든 기록을 지우고 예시 3일치로 되돌린다."""
        with self.lock:
            self._save({"seeded": True, "records": sample_records(self.today())})

    # 에이전트의 표시

    def apply(self, text):
        """답(text)의 표시를 차례로 적용한다. 표시마다 (결과 글, 성공인가)를 돌려준다. 표시가 없으면 []."""
        results = []
        for found in MARK.finditer(text or ""):
            fields = [part.strip() for part in found.group(2).split("|")[1:]]
            try:
                results.append((self._apply_one(found.group(1), fields), True))
            except DayBridgeError as error:
                results.append((f"{found.group(1)} 표시를 처리하지 못했습니다: {error}", False))
        return results

    def _apply_one(self, verb, fields):
        pairs = []
        for field in fields:
            name, equals, value = field.partition("=")
            if not equals or not name.strip():
                raise DayBridgeError(f"'항목=값' 꼴이 아닙니다: {field!r}")
            pairs.append((name.strip(), value.strip()))
        day = next((value for name, value in reversed(pairs) if name == "날짜"), None)
        day = parse_date(day).isoformat() if day else self.today().isoformat()
        pairs = [(name, value) for name, value in pairs if name != "날짜"]
        if verb == "코칭":
            return self._apply_coaching(day, pairs)
        return self._apply_record(day, pairs)

    def _apply_record(self, day, pairs):
        changes, entries, clear = {}, [], False
        for name, value in pairs:
            key = FIELD_NAMES.get(name)
            if not key:
                raise DayBridgeError(f"알 수 없는 항목입니다: {name}")
            if key == "caffeine":
                changes.setdefault("caffeine", [])     # 항목 이름은 적은 차례대로 알린다
                if value == "없음":
                    entries, clear = [], True
                else:
                    found = CAFFEINE.fullmatch(value)
                    if not found:
                        raise DayBridgeError(f"카페인은 '종류 HH:MM' 꼴입니다: {value!r}")
                    entries.append({"kind": found.group(1), "time": found.group(2)})
            elif key in ("nap", "exercise"):
                if value not in YES + NO:
                    raise DayBridgeError(f"{particle(name, '은', '는')} 예나 아니오로 씁니다: {value!r}")
                changes[key] = value in YES
            elif key == "score":
                changes[key] = int(value.rstrip("점").strip()) if re.fullmatch(r"\d\s*점?", value) else value
            else:
                changes[key] = value
        if "caffeine" in changes:
            changes["caffeine"] = entries
        if not changes:
            raise DayBridgeError("바꿀 항목이 없습니다.")
        record, created = self.update(day, changes, add_caffeine=not clear)
        names = [LABELS[key] for key in changes]
        lines = [f"기록 {'저장' if created else '수정'}: {day} ({', '.join(names)})"]
        if record["calc"] and ({"wake", "score"} & set(changes)):
            lines += [calc_text(record), plan_text(record)]
        lines += self._follow_up(day, changes)
        return "\n".join(lines)

    def _follow_up(self, day, changes):
        """어제 점수를 적었는데 오늘 점수가 비어 있으면, 오늘의 코칭 기준이 어제 점수로 정해졌다는 것을 같이 알린다.

        대화 알림, 오늘 플랜 카드, 에이전트 안내가 같은 기준을 말하게 하려는 것이다.
        """
        today = self.today()
        if "score" not in changes or day != (today - datetime.timedelta(days=1)).isoformat():
            return []
        todays = self.get(today.isoformat())
        if not todays or not todays["plan"] or todays["plan"]["score_source"] != "전날":
            return []
        return [f"오늘 플랜({today.isoformat()}): {calc_text(todays)}", plan_text(todays)]

    def _apply_coaching(self, day, pairs):
        values = {}
        for name, value in pairs:
            if name not in ("구분", "메뉴", "이유", "피할음식"):
                raise DayBridgeError(f"알 수 없는 항목입니다: {name}")
            values[name] = value
        coaching = {"kind": values.get("구분"), "menu": values.get("메뉴"), "reason": values.get("이유")}
        if values.get("피할음식"):
            coaching["avoid"] = values["피할음식"]
        record, _ = self.update(day, {"coaching": coaching})
        saved = f"코칭 저장: {day} · {coaching['kind']} · {coaching['menu']} · {coaching['reason']}"
        return saved + (f" · 피할 음식 {coaching['avoid']}" if coaching.get("avoid") else "")
