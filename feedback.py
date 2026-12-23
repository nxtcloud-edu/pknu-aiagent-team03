"""데이브릿지 사용자의 피드백. `feedback.json` 한 파일에 쌓는다(커밋하지 않는다).

화면 아래의 "피드백 보내기" 폼이 POST /api/feedback으로 보내고, GET /api/feedback으로 모아 본다.
엔진은 이 파일을 쓰지 않는다. 사람이 화면에서 보낸 것만 저장한다.

피드백 하나:
  {"id": 1, "kind": "불편·버그" | "기능 제안" | "디자인·기타", "rating": 1~5 또는 null, "message": "...",
   "contact": "" 또는 연락처, "created": "2026-12-23T10:30:00"}

이 파일은 "플랫폼 층"이라 엔진 이름을 쓰지 않는다.
"""

import datetime
import json
import os
import pathlib
import threading

KINDS = ("불편·버그", "기능 제안", "디자인·기타")
MESSAGE_CHARS = 2000
CONTACT_CHARS = 120
MAX_ITEMS = 5000


class FeedbackError(Exception):
    """잘못된 입력. API에서는 400이다."""


class FeedbackFileError(Exception):
    """피드백 파일을 읽거나 쓰지 못했다. API에서는 409이다."""


def check(body):
    """보낸 피드백을 검사해 저장할 꼴로 정리한다. 틀리면 FeedbackError."""
    if not isinstance(body, dict):
        raise FeedbackError("피드백은 JSON 객체로 보냅니다.")
    unknown = sorted(set(body) - {"kind", "rating", "message", "contact"})
    if unknown:
        raise FeedbackError(f"알 수 없는 항목입니다: {', '.join(unknown)}")
    kind = body.get("kind")
    if kind not in KINDS:
        raise FeedbackError(f"유형은 {', '.join(KINDS)} 가운데 하나입니다.")
    rating = body.get("rating")
    if rating is not None and (isinstance(rating, bool) or not isinstance(rating, int) or not 1 <= rating <= 5):
        raise FeedbackError("만족도는 1부터 5까지의 정수이거나 비워 둡니다.")
    message = body.get("message")
    if not isinstance(message, str) or not message.strip():
        raise FeedbackError("피드백 내용을 적어 주세요.")
    message = message.strip()
    if len(message) > MESSAGE_CHARS:
        raise FeedbackError(f"피드백 내용은 {MESSAGE_CHARS}자까지입니다.")
    contact = body.get("contact", "")
    if contact is None:
        contact = ""
    if not isinstance(contact, str):
        raise FeedbackError("연락처는 글로 적습니다.")
    contact = contact.strip()
    if "\n" in contact or len(contact) > CONTACT_CHARS:
        raise FeedbackError(f"연락처는 한 줄 {CONTACT_CHARS}자까지입니다.")
    return {"kind": kind, "rating": rating, "message": message, "contact": contact}


class FeedbackStore:
    def __init__(self, path, now=datetime.datetime.now):
        self.path = pathlib.Path(path)
        self.now = now
        self.lock = threading.Lock()

    def _load(self):
        try:
            text = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return []
        except OSError as error:
            raise FeedbackFileError(f"{self.path.name}을 읽지 못했습니다: {error}")
        if not text.strip():
            return []
        try:
            data = json.loads(text)
        except json.JSONDecodeError as error:
            raise FeedbackFileError(f"{self.path.name}이 JSON이 아닙니다({error.msg}, {error.lineno}번째 줄).")
        if not isinstance(data, list):
            raise FeedbackFileError(f"{self.path.name}의 맨 바깥은 목록([ ])이어야 합니다.")
        return [item for item in data if isinstance(item, dict)]

    def _save(self, items):
        """임시 파일에 쓰고 바꿔 넣는다. 쓰는 도중에 끊겨도 원래 파일이 남는다."""
        temp = self.path.with_name(self.path.name + ".tmp")
        try:
            temp.write_text(json.dumps(items, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            os.replace(temp, self.path)
        except OSError as error:
            raise FeedbackFileError(f"{self.path.name}을 쓰지 못했습니다: {error}")

    def list(self):
        """모은 피드백. 새것이 먼저."""
        with self.lock:
            return list(reversed(self._load()))

    def add(self, body):
        """피드백 하나를 검사해 저장하고 저장한 것을 돌려준다."""
        item = check(body)
        with self.lock:
            items = self._load()
            if len(items) >= MAX_ITEMS:
                raise FeedbackError(f"피드백은 {MAX_ITEMS}개까지 모읍니다.")
            numbers = [i.get("id") for i in items if isinstance(i.get("id"), int)]
            saved = {"id": max(numbers, default=0) + 1, **item, "created": self.now().replace(microsecond=0).isoformat()}
            items.append(saved)
            self._save(items)
            return saved
