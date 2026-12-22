"""할 일 목록. 앱이 `todos.json` 한 파일로 직접 관리한다.

에이전트는 목록 파일을 고치지 않는다. 답에 약속한 표시를 한 줄씩 적으면, 앱이 그 표시를 읽어 목록을 바꾼다.
표시의 꼴(에이전트에게 알리는 글은 custom_loader.TODO_RULES에 있다):
  [할일 등록 | 제목 | 마감 날짜]   마감 날짜는 YYYY-MM-DD이고, 없으면 `[할일 등록 | 제목]`
  [할일 완료 | 제목]               상태를 완료로
  [할일 예정 | 제목]               상태를 예정으로 되돌림
  [할일 삭제 | 제목]               목록에서 뺌

항목: {"id": 1, "title": "보고서 쓰기", "due": "2025-06-30", "status": "예정"}
  due는 없으면 빈 글(""), status는 "예정"이나 "완료"다.

이 파일은 "플랫폼 층"이라 엔진 이름을 쓰지 않는다.
"""

import datetime
import json
import os
import pathlib
import re
import threading

PLANNED, DONE = "예정", "완료"
STATUSES = (PLANNED, DONE)
TITLE_CHARS = 200
VERBS = {"등록": None, "완료": DONE, "예정": PLANNED, "삭제": None}

MARK = re.compile(r"\[할일\s+(등록|완료|예정|삭제)\s*((?:\|[^|\]\n]*)+)\]")
DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


class TodoError(Exception):
    """목록을 읽거나 고치지 못했다. 글은 화면에 그대로 보인다."""


def valid_date(text):
    """YYYY-MM-DD이고 실제로 있는 날짜인지 본다."""
    if not DATE.fullmatch(text):
        return False
    try:
        datetime.date.fromisoformat(text)
    except ValueError:
        return False
    return True


def parse_marks(text):
    """답에서 표시를 찾아 (동작, [칸, ...]) 목록으로 돌려준다. 나온 순서대로."""
    marks = []
    for found in MARK.finditer(text or ""):
        fields = [part.strip() for part in found.group(2).split("|")[1:]]
        marks.append((found.group(1), fields))
    return marks


def _clean(raw):
    """파일의 항목 하나를 정리한다. 제목이 없으면 버린다(None)."""
    if not isinstance(raw, dict):
        return None
    title = raw.get("title")
    if not isinstance(title, str) or not title.strip():
        return None
    due = raw.get("due")
    number = raw.get("id")
    return {"id": number if isinstance(number, int) and not isinstance(number, bool) else None,
            "title": title.strip(), "due": due.strip() if isinstance(due, str) else "",
            "status": raw.get("status") if raw.get("status") in STATUSES else PLANNED}


def _number(items):
    """번호(id)가 없거나 겹치는 항목에 새 번호를 준다."""
    next_id = max((i["id"] for i in items if i["id"] is not None), default=0) + 1
    seen = set()
    for item in items:
        if item["id"] is None or item["id"] in seen:
            item["id"], next_id = next_id, next_id + 1
        seen.add(item["id"])
    return items


def _find(items, name, target=None):
    """이름에 맞는 항목들. 제목이 같은 것을 먼저, 없으면 이름이 들어 있는 것.

    target(바꿀 상태)이 있으면 아직 그 상태가 아닌 항목을 먼저 고른다.
    """
    wanted = name.casefold()
    pool = [i for i in items if i["title"].casefold() == wanted] \
        or [i for i in items if wanted and wanted in i["title"].casefold()]
    if target:
        pool = [i for i in pool if i["status"] != target] or pool
    return pool


class TodoStore:
    def __init__(self, path):
        self.path = pathlib.Path(path)
        self.lock = threading.Lock()

    # ---- 읽고 쓰기 ----

    def read(self):
        """목록을 돌려준다. 파일이 없으면 빈 목록이다. 읽을 수 없으면 TodoError."""
        try:
            text = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return []
        except OSError as error:
            raise TodoError(f"{self.path.name}을 읽지 못했습니다: {error}")
        if not text.strip():
            return []
        try:
            data = json.loads(text)
        except json.JSONDecodeError as error:
            raise TodoError(f"{self.path.name}이 JSON이 아닙니다({error.msg}, {error.lineno}번째 줄). "
                            "고치거나 지우면 다시 쓸 수 있습니다.")
        if not isinstance(data, list):
            raise TodoError(f"{self.path.name}의 맨 바깥은 목록([ ])이어야 합니다. 고치거나 지우면 다시 쓸 수 있습니다.")
        return _number([item for item in map(_clean, data) if item])

    def _write(self, items):
        """임시 파일에 쓰고 바꿔 넣는다. 쓰는 도중에 끊겨도 원래 파일이 남는다."""
        temp = self.path.with_name(self.path.name + ".tmp")
        try:
            temp.write_text(json.dumps(items, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            os.replace(temp, self.path)
        except OSError as error:
            raise TodoError(f"{self.path.name}을 쓰지 못했습니다: {error}")

    # ---- 화면이 부르는 것 ----

    def set_status(self, number, status):
        """항목의 상태를 바꾸고 그 항목을 돌려준다. 없는 번호면 None."""
        if status not in STATUSES:
            raise ValueError(status)
        with self.lock:
            items = self.read()
            for item in items:
                if item["id"] == number:
                    item["status"] = status
                    self._write(items)
                    return item
        return None

    def delete(self, number):
        with self.lock:
            items = self.read()
            kept = [item for item in items if item["id"] != number]
            if len(kept) == len(items):
                return False
            self._write(kept)
            return True

    # ---- 에이전트의 표시 ----

    def apply(self, text):
        """답(text)의 표시를 차례로 적용한다. 표시마다 결과 한 줄을 (글, 성공인가)로 모아 돌려준다.

        표시가 없으면 파일을 건드리지 않는다. 파일을 읽을 수 없으면 TodoError.
        """
        marks = parse_marks(text)
        if not marks:
            return []
        with self.lock:
            items = self.read()
            results = [self._apply_one(items, verb, fields) for verb, fields in marks]
            if any(ok for _, ok in results):
                self._write(items)
        return results

    def _apply_one(self, items, verb, fields):
        name = (fields[0] if fields else "")[:TITLE_CHARS]
        if not name:
            return f"할 일 {verb}: 제목이 없어 처리하지 못했습니다.", False
        if verb == "등록":
            return self._add(items, name, fields[1] if len(fields) > 1 else "")
        found = _find(items, name, VERBS[verb])
        if not found:
            return f"할 일 {verb}: '{name}'을(를) 목록에서 찾지 못했습니다.", False
        if len(found) > 1:
            return f"할 일 {verb}: '{name}'에 맞는 항목이 여럿이라 처리하지 못했습니다. 제목을 정확히 써 주세요.", False
        item = found[0]
        if verb == "삭제":
            items.remove(item)
            return f"할 일 삭제: {item['title']}", True
        if item["status"] == VERBS[verb]:
            return f"할 일 {verb}: '{item['title']}'은(는) 이미 {item['status']}입니다.", False
        item["status"] = VERBS[verb]
        return f"할 일 {verb}: {item['title']}", True

    def _add(self, items, title, due):
        if any(i["title"].casefold() == title.casefold() and i["status"] == PLANNED for i in items):
            return f"할 일 등록: '{title}'은(는) 이미 있습니다.", False
        note = ""
        if due and not valid_date(due):
            note, due = f" (마감 '{due}'은(는) YYYY-MM-DD 날짜가 아니라 비웠습니다)", ""
        next_id = max((i["id"] for i in items), default=0) + 1
        items.append({"id": next_id, "title": title, "due": due, "status": PLANNED})
        return f"할 일 등록: {title}" + (f" · 마감 {due}" if due else "") + note, True
