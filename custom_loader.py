"""custom/ 폴더를 읽어 플랫폼에 잇는다.

학생이 바꾸는 파일은 custom/에 모여 있다. 이 모듈은 그 파일을 부를 때마다 새로 읽는다.
그래서 custom/의 파일을 고치면 대시보드를 다시 켜지 않아도 다음 요청부터 반영된다.
  brand.json  이름, 한 줄 소개, 강조색
  업무.md      플랫폼 안내에 들어가는 업무
  rules.py    허락 규칙

이 파일은 "플랫폼 층"이다. 플랫폼 안내와 허락 규칙은 어느 엔진으로 돌려도 똑같이 작동해야 한다.
그래서 여기서는 엔진 이름을 쓰지 않는다.
"""

import datetime
import json
import os
import pathlib
import re
import types

ROOT = pathlib.Path(__file__).parent
CUSTOM = ROOT / "custom"

# 플랫폼 안내와 사람의 질문 사이에 넣는 줄. 에이전트는 이 줄 아래를 질문으로 읽는다.
PREAMBLE_END = "[여기까지 플랫폼 안내. 아래가 사용자의 요청이다]"

# 도구를 쓰는 방법. 엔진마다 버릇이 달라서(셸로 파일 쓰기, 시도 없이 거절됐다고 답하기) 모든 엔진에 같은 규칙을 보낸다.
TOOL_RULES = [
    "파일을 만들거나 고칠 때는 셸 명령(printf, echo, cat >) 대신 파일 쓰기 도구를 쓴다.",
    "쓰기, 명령, 인터넷이 필요하면 먼저 그 도구를 쓴다. 허락은 플랫폼이 사람이나 규칙에 묻는다. 시도하지 않고 거절되었다고 말하지 않는다.",
    "거절된 도구는 다시 요청하지 않는다. 그 도구 없이 할 수 있는 만큼 한 뒤, 하지 못한 것을 알린다.",
]

# 할 일을 바꾸는 방법. 에이전트는 파일을 고치지 않고, 답에 약속한 표시를 적는다. 앱이 표시를 읽어 목록을 바꾼다(todos.py).
TODO_RULES = [
    "할 일 목록은 이 플랫폼이 관리한다. 목록을 파일로 만들거나 고치지 않고, 명령도 실행하지 않는다.",
    "할 일을 바꿀 때는 답에 아래 표시를 한 줄에 하나씩 적는다. 플랫폼이 표시를 읽어 목록을 바꾸고, 화면에서는 표시를 숨긴다.",
    "`[할일 등록 | 제목 | 마감 날짜]` 새 할 일. 날짜는 YYYY-MM-DD로 쓴다. 마감이 없으면 `[할일 등록 | 제목]`처럼 날짜를 뺀다.",
    "`[할일 완료 | 제목]` 완료로 옮긴다. `[할일 예정 | 제목]` 예정으로 되돌린다. `[할일 삭제 | 제목]` 목록에서 뺀다.",
    "제목은 목록에 있는 제목 그대로 쓴다. 제목 안에 `|`와 `]`는 쓰지 않는다.",
    "표시는 실제로 바꿀 때만 쓴다. 표시를 설명하거나, 앞의 대화에 있는 표시를 다시 쓰지 않는다. 표시 밖에는 무엇을 바꿨는지 한 줄로 알린다.",
    "\"내일\", \"금요일\"처럼 말한 마감은 오늘 날짜를 기준으로 날짜로 바꿔 쓴다. 기준이 모호하면 먼저 묻는다.",
]
TODO_LIST_MAX = 40             # 안내에 넣는 할 일의 수 상한
# 데이브릿지(수면·컨디션 코칭)의 규칙. 에이전트는 파일을 고치지 않고 답에 표시를 적는다. 앱이 표시를 읽어 저장한다(daybridge.py).
# 시간 계산은 앱이 한다. 에이전트는 앱이 알려 준 계산 결과만 말한다.
DAYBRIDGE_RULES = [
    "너는 수면·컨디션 코치 '데이브릿지'다. 사용자에게는 친근한 코치 말투(해요체)로 답한다. 예: \"오늘은 조금 일찍 쉬어 봐요.\"",
    "기록과 코칭 결과는 이 플랫폼이 저장한다. 파일을 만들거나 고치지 않고, 명령도 실행하지 않는다. 대신 답에 아래 표시를 한 줄에 하나씩 적는다. 플랫폼이 표시를 읽어 저장한다.",
    "`[기록 | 날짜=2025-06-03 | 점심=비빔밥 | 저녁=샐러드 | 카페인=아메리카노 09:30 | 기상=07:00 | 낮잠=아니오 | 운동=예 | 점수=4 | 취침=23:30]` 사용자에게 들어서 알게 된 항목만 적는다. 날짜를 빼면 오늘이다. 적지 않은 항목은 그대로 남는다.",
    "기상은 '내일 기상 시각'이다. 시각은 24시간 HH:MM으로 쓴다. 카페인은 `카페인=종류 HH:MM`이고, 마신 만큼 여러 번 쓸 수 있으며 기존 기록에 더해진다. 마시지 않았으면 `카페인=없음`. 항목 값 안에 `|`와 `]`는 쓰지 않는다.",
    "상쾌함 점수는 `점수=1`(매우 피곤)부터 `점수=5`(아주 개운)까지다. 사용자가 말하지 않은 점수는 만들지 않고 묻는다. 취침은 사용자가 실제로 잔 시각이다.",
    "코칭을 마치면 `[코칭 | 날짜=2025-06-03 | 구분=추천 | 메뉴=연어 샐러드 | 이유=늦은 저녁엔 가벼운 단백질이 편해요]`로 남긴다. 구분은 `추천`(저녁 메뉴를 권할 때)이나 `피하기`(피할 음식)이고, 이유는 한 줄이다. 추천과 함께 피할 음식도 알릴 때는 `피할음식=`을 더한다.",
    "표시는 실제로 저장할 때만 쓴다. 표시를 설명하거나 예로 들거나, 앞의 대화에 있는 표시를 다시 쓰지 않는다.",
    "시간 계산(넉넉한 취침, 권장 취침, 취침 마지노선, 카페인 컷오프, 저녁 식사 마감)은 하지 않는다. 플랫폼이 정확히 계산해 아래에 '계산 결과'로 알려 준다. 그 값만 말한다. 기상 시각을 모르면 먼저 묻는다.",
    "이번 답에서 기상 시각이나 점수를 새로 기록하면 그 계산 결과는 아직 없다. 숫자를 지어내지 말고, 플랫폼이 계산한 시간이 알림으로 나온다고 알려 준다. 다음 질문부터는 계산 결과를 안내받는다.",
    "상쾌함 점수가 1~2점이면 넉넉한 취침(9시간 숙면)을 권하고, 카페인 컷오프를 앞당기고(아래 '점수 반영'의 값), 가벼운 저녁을 추천한다.",
    "코칭 기준 점수는 오늘 점수다. 오늘 점수가 비어 있으면 플랫폼이 어제 점수를 기준으로 삼는다. 아래 '점수 반영'에 적힌 기준과 시각을 그대로 따르고, 다른 기준으로 말하지 않는다. 사용자가 \"어제 2점이었어요\"처럼 날짜를 말하면 그 날짜(오늘 날짜 기준)를 기록 표시의 `날짜=`에 적고 `점수=2`처럼 쓴다.",
    "3점이면 기본 공식대로(권장 취침, 카페인 컷오프, 저녁 식사 마감) 코칭한다. 4~5점이면 어제 잘 맞았던 패턴(어제 기록)을 이어 가도록 격려한다. 점수가 없으면 기본 공식대로 코칭하고 오늘 컨디션을 물어본다.",
    "최근 패턴 요약에 차이가 있으면 한 가지만 골라 근거로 든다. 의학적 진단이나 처방은 하지 않는다. 잠 문제가 오래 이어지면 전문가 상담을 권한다.",
]
DEFAULT_BRAND = {"name": "내 에이전트 플랫폼", "tagline": "", "accent": "#087F87"}
DECISIONS = ("allow", "deny", "ask")
HISTORY_MESSAGES = 12          # 다시 연결할 때 보내는 앞의 대화: 최근 메시지 수
HISTORY_CHARS = 8000           # 그 대화의 전체 글자 수 상한(오래된 것부터 뺀다)
MESSAGE_CHARS = 1500           # 메시지 하나의 글자 수 상한


# ---- 이름과 색 ----

def brand(custom=CUSTOM):
    """custom/brand.json을 읽는다. 파일이 없거나 틀리면 기본값을 쓴다."""
    data = dict(DEFAULT_BRAND)
    try:
        loaded = json.loads((pathlib.Path(custom) / "brand.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return data
    if isinstance(loaded, dict):
        data.update({k: v for k, v in loaded.items() if not k.startswith("_")})
    return data


# ---- 플랫폼 안내 ----

def _without_comments(text):
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def business(custom=CUSTOM):
    """custom/업무.md에서 주석(<!-- -->)을 뺀 내용을 돌려준다."""
    try:
        return _without_comments((pathlib.Path(custom) / "업무.md").read_text(encoding="utf-8"))
    except OSError:
        return ""


def history_lines(history):
    """대화 기록(conversations.py의 메시지)에서 사람과 에이전트가 나눈 말만 골라 안내에 넣을 줄로 만든다.

    플랫폼의 알림과 앞서 보낸 플랫폼 안내는 넣지 않는다. 길면 오래된 것부터 뺀다.
    """
    names = {"user": "사용자", "agent": "에이전트"}
    talk = [m for m in (history or []) if m.get("role") in names and (m.get("text") or "").strip()]
    lines = []
    for message in talk[-HISTORY_MESSAGES:]:
        text = message["text"].strip()
        if len(text) > MESSAGE_CHARS:
            text = text[:MESSAGE_CHARS] + " …(줄임)"
        lines.append(f"[{names[message['role']]}] {text}")
    while lines and sum(len(line) for line in lines) > HISTORY_CHARS:
        lines.pop(0)
    return lines


def todo_lines(todos):
    """안내에 넣을 지금의 할 일 줄. 많으면 앞에서 TODO_LIST_MAX개만 넣는다."""
    lines = []
    for item in (todos or [])[:TODO_LIST_MAX]:
        due = f", 마감 {item['due']}" if item.get("due") else ""
        lines.append(f"- {item['title']} ({item['status']}{due})")
    if todos and len(todos) > TODO_LIST_MAX:
        lines.append(f"- …외 {len(todos) - TODO_LIST_MAX}개")
    return lines


def preamble(custom=CUSTOM, history=None, todos=None, today=None, coach=None):
    """엔진 세션을 열 때 에이전트에게 보내는 플랫폼 안내를 만든다. 업무, 도구 규칙, 할 일, 앞의 대화가 들어간다.

    ACP에는 시스템 프롬프트 칸이 없다. 그래서 플랫폼은 이 글을 첫 질문 앞에 붙인다.
    안내에는 엔진 이름이 들어가지 않는다. 어느 엔진으로 연결해도 같은 안내를 받는다.
    history가 있으면 앞의 대화를 넣는다. 대화 기억이 엔진이 아니라 플랫폼에 있으므로 엔진을 바꿔도 이어진다.
    todos는 지금의 할 일 목록(todos.py의 항목)이다. 에이전트가 제목을 그대로 쓰도록 알린다.
    coach는 데이브릿지의 지금 기록과 계산 결과를 줄로 나눈 목록(daybridge.context_text)이다.
    """
    lines = ["[플랫폼 안내] 이 플랫폼이 대화를 시작할 때 보내는 글이다.", ""]
    lines += ["## 업무", "", business(custom) or "아직 정하지 않았다. 사용자의 요청에 따른다.", ""]
    lines += ["## 도구를 쓸 때", ""] + [f"- {rule}" for rule in TOOL_RULES] + [""]
    lines += ["## 할 일 목록", ""] + [f"- {rule}" for rule in TODO_RULES]
    lines += [f"- 오늘 날짜: {today or datetime.date.today().isoformat()}", ""]
    current = todo_lines(todos)
    lines += ["지금의 할 일:", ""] + current + [""] if current else ["지금의 할 일: 없다.", ""]
    lines += ["## 데이브릿지 코칭", ""] + [f"- {rule}" for rule in DAYBRIDGE_RULES] + [""]
    if coach:
        lines += ["지금의 기록과 계산 결과:", ""] + list(coach) + [""]
    past = "\n\n".join(history_lines(history))
    if past:
        lines += ["## 지금까지의 대화", "",
                  "아래는 사용자와 앞서 나눈 대화다. 다른 엔진에서 나눈 것일 수 있다. 이 대화에 이어서 답한다.", "",
                  past, ""]
    lines.append(PREAMBLE_END)
    return "\n".join(lines)


# ---- 허락 규칙 (custom/rules.py) ----

def _load(name, custom=CUSTOM):
    """custom/<name>.py를 새로 읽는다. 파일이 없으면 None.

    import를 쓰지 않고 매번 소스를 실행한다. 그래서 고친 내용이 바로 반영되고, 캐시 파일도 남지 않는다.
    """
    path = pathlib.Path(custom) / f"{name}.py"
    if not path.is_file():
        return None
    module = types.ModuleType(f"custom_{name}")
    module.__file__ = str(path)
    exec(compile(path.read_text(encoding="utf-8"), str(path), "exec"), module.__dict__)
    return module


def decide(request, custom=CUSTOM):
    """custom/rules.py의 decide(request)를 부른다. request는 engines.ToolRequest다.

    돌려주는 값: (결정, 오류 글 또는 None).
    """
    try:
        module = _load("rules", custom)
        if module is None:
            return "ask", None
        result = module.decide(request)
    except Exception as error:  # 학생 코드의 어떤 오류도 플랫폼을 멈추지 않게 한다
        return "ask", f"rules.py 오류: {error!r}"
    if result not in DECISIONS:
        return "ask", f"rules.py가 {result!r}를 돌려주었습니다. allow, deny, ask 가운데 하나여야 합니다."
    return result, None


def load_env(path=ROOT / ".env"):
    """.env의 KEY=VALUE 줄을 환경변수로 읽는다. 이미 있는 환경변수는 덮어쓰지 않는다."""
    try:
        lines = pathlib.Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))
