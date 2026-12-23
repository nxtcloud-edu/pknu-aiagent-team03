-- 공고. owner_id가 빈 글이면 모두가 보는 공고, 아니면 그 방문자가 더한 공고다.
CREATE TABLE IF NOT EXISTS opportunities (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  owner_id   CHAR(32)     NOT NULL DEFAULT '',
  category   VARCHAR(20)  NOT NULL,
  school     VARCHAR(60)  NULL,
  title      VARCHAR(200) NOT NULL,
  org        VARCHAR(100) NOT NULL,
  url        VARCHAR(500) NOT NULL,
  starts_on  DATE         NULL,
  ends_on    DATE         NULL,
  summary    TEXT         NOT NULL,
  rules      JSON         NOT NULL,
  origin     VARCHAR(4)   NOT NULL DEFAULT 'seed',   -- 처음 넣은 곳. seed 자료 파일, ai AI가 찾은 것
  ai_on      DATE         NULL,                      -- 지금 내용을 AI가 저절로 고쳤으면 그날
  misses     TINYINT      NOT NULL DEFAULT 0,        -- 다시 확인할 때 잇달아 찾지 못한 횟수
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY one_posting (owner_id, category, org, title),
  KEY by_deadline (owner_id, ends_on)
) DEFAULT CHARSET = utf8mb4;

-- 방문자. 로그인하지 않으면 번호는 브라우저 쿠키에 있는 무작위 값이다. 로그인하면 계정(users)에 적힌 번호를 쓴다.
CREATE TABLE IF NOT EXISTS visitors (
  id         CHAR(32)  NOT NULL PRIMARY KEY,
  profile    JSON      NOT NULL,
  seen_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) DEFAULT CHARSET = utf8mb4;

-- 스스로 다시 확인한 기록. topic: certs 시험, postings 새 공고, school:학교이름 교내 장학금
CREATE TABLE IF NOT EXISTS checks (
  topic      VARCHAR(80) NOT NULL PRIMARY KEY,
  tried_at   DATETIME    NULL,
  checked_at DATETIME    NULL
) DEFAULT CHARSET = utf8mb4;

-- 저절로 확인하느라 하루에 AI를 부른 횟수. 서버를 다시 켜거나 여러 대로 늘려도 하루 상한을 지킨다
CREATE TABLE IF NOT EXISTS ai_days (
  day  DATE         NOT NULL PRIMARY KEY,
  used INT UNSIGNED NOT NULL DEFAULT 0
) DEFAULT CHARSET = utf8mb4;

-- 자료와 함께 바뀌는 값. seed 넣은 자료의 지문, cert 기사·산업기사 응시 자격
CREATE TABLE IF NOT EXISTS settings (
  name  VARCHAR(40) NOT NULL PRIMARY KEY,
  value JSON        NOT NULL
) DEFAULT CHARSET = utf8mb4;

-- 즐겨찾기. 로그인한 사람만 한다
CREATE TABLE IF NOT EXISTS keeps (
  visitor_id     CHAR(32)     NOT NULL,
  opportunity_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (visitor_id, opportunity_id),
  FOREIGN KEY (visitor_id) REFERENCES visitors (id) ON DELETE CASCADE,
  FOREIGN KEY (opportunity_id) REFERENCES opportunities (id) ON DELETE CASCADE
) DEFAULT CHARSET = utf8mb4;

-- 계정. 비밀번호는 만들지 않고, 이메일로 보낸 숫자로 로그인한다
CREATE TABLE IF NOT EXISTS users (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email      VARCHAR(190) NOT NULL UNIQUE,
  visitor_id CHAR(32)     NOT NULL UNIQUE,
  alert      TINYINT      NOT NULL DEFAULT 1,
  created_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (visitor_id) REFERENCES visitors (id) ON DELETE CASCADE
) DEFAULT CHARSET = utf8mb4;

-- 이메일로 보낸 숫자. 원래 숫자는 남기지 않는다. 10분 안에 5번까지만 맞춰 볼 수 있다
CREATE TABLE IF NOT EXISTS login_codes (
  email      VARCHAR(190) NOT NULL PRIMARY KEY,
  code_hash  CHAR(64)     NOT NULL,
  tries      TINYINT      NOT NULL DEFAULT 0,
  sent_at    DATETIME     NOT NULL
) DEFAULT CHARSET = utf8mb4;

-- 로그인한 브라우저. 쿠키의 값은 남기지 않고 지문만 둔다
CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64)     NOT NULL PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  expires_at DATETIME     NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) DEFAULT CHARSET = utf8mb4;

-- 보낸 마감 알림. 같은 마감일로는 한 번만 보낸다
CREATE TABLE IF NOT EXISTS alerts (
  user_id        INT UNSIGNED NOT NULL,
  opportunity_id INT UNSIGNED NOT NULL,
  ends_on        DATE         NOT NULL,
  sent_at        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, opportunity_id, ends_on),
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  FOREIGN KEY (opportunity_id) REFERENCES opportunities (id) ON DELETE CASCADE
) DEFAULT CHARSET = utf8mb4;
