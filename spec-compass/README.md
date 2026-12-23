# 스펙나침반

나이, 지역, 신분, 학교를 넣으면 지원할 수 있는 장학금, 공모전, 대외활동, 자격증, 채용·인턴, 지원금을 골라 주는 3티어 웹 서비스입니다. 로그인하면 즐겨찾기를 저장하고, 마감 하루 전에 메일로 알려 줍니다.

## 세 계층

```
브라우저
  │  80
1. 화면      Nginx            web/            정적 파일을 주고 /api만 서버로 넘긴다
  │  3000 (안쪽)
2. 서버      Node.js, Express server/         내 정보를 받아 공고를 판별한다. AI도 여기서만 부른다
  │  3306 (안쪽)
3. DB        MySQL (RDS)      server/sql/     공고, 내 정보, 계정, 즐겨찾기, 보낸 알림
```

화면은 DB와 AI를 직접 부르지 않습니다. 그래서 DB 비밀번호와 AI 키가 브라우저로 나가지 않습니다.

| 파일 | 하는 일 |
|---|---|
| `web/finder.js`, `web/backend.js` | 화면 그리기, 서버에 묻기 |
| `web/search.js` | 검색. 제목, 종류, 기관, 키워드, 지역, 설명에서 찾고 제목에 있는 것부터 보여 줍니다 |
| `web/poster.js` | 공고 포스터. 공고의 이름, 기관, 기간, 혜택으로 14가지 디자인 가운데 하나를 만듭니다. 기관의 공식 포스터가 아닙니다. 금액과 인원은 공고 설명에서 자동으로 뽑고, 확실하지 않으면 비워 둡니다 |
| `web/official/` | 기관에서 사용을 허락받은 실제 포스터를 넣는 곳. `web/official/파일.jpg`를 넣고 `server/data/postings.js`의 공고에 `img: "official/파일.jpg"`를 적으면 그 포스터가 나옵니다. 파일 이름은 영문, 숫자, `. _ -`만 씁니다 |
| `web/photo/` | 포스터에 쓰는 사진. 출처와 사용 조건은 `web/photo/CREDITS.md`에 있습니다 |
| `web/icons.js` | 메뉴 아이콘. Phosphor Icons(MIT) |
| `web/nginx.conf` | 정적 파일, `/api` 넘기기, 보안 헤더 |
| `server/src/app.js` | API |
| `server/src/judge.js` | 조건 판별. DB와 화면을 모르는 함수. 공고의 `ask`를 자격 조건과 참고할 말로 나눠, 조건만 배지의 "확인할 것"으로 셉니다 |
| `server/src/db.js`, `server/sql/schema.sql` | SQL은 여기에만 있습니다 |
| `server/src/ai.js`, `ask.js` | Claude API 부르기, 보내는 글과 답 다듬기 |
| `server/src/account.js`, `mail.js` | 이메일 로그인, 메일 보내기 |
| `server/src/alerts.js` | 마감 하루 전 알림 |
| `server/src/refresh.js` | 자료를 스스로 다시 확인하기 |
| `server/data/postings.js`, `campus.js`, `status.js` | 공고와 시험, 학교별 교내 장학금, 확인한 날과 기사 응시 자격 |

## 내 컴퓨터에서 켜기

Docker Desktop이 필요합니다.

```sh
cp .env.example .env          # DB_PASSWORD와 MYSQL_ROOT_PASSWORD를 채웁니다
docker compose up --build     # 서비스 http://localhost:8080, 메일함 http://localhost:8025
```

로그인 숫자와 알림 메일은 진짜로 나가지 않고 연습용 메일함에 쌓입니다.

## AWS에 한 번에 올리기

AWS 콘솔에서 CloudShell을 열고, 작업(Actions) 메뉴의 파일 업로드로 `spec-compass-3tier.zip`을 올린 뒤 실행합니다.

```sh
unzip -qo spec-compass-3tier.zip && bash spec-compass/aws/deploy.sh
```

보안 그룹 두 개(`web-sg`, `db-sg`), RDS MySQL(인터넷에서 접속 불가), EC2 한 대(Nginx와 Node.js)를 만들고, 끝나면 주소를 보여 줍니다. 비밀번호는 저절로 만들어 CloudShell의 내 폴더와 EC2에만 둡니다. EC2는 Amazon Linux 2023이고 22번 포트는 열지 않습니다. 들어가야 하면 EC2 콘솔을 씁니다.

- **메일:** 진짜로 나가지 않고 `http://주소/mailbox/`의 연습 메일함(비밀번호 필요)에 쌓입니다. 그래서 이 주소는 시연용입니다. 실제로 쓰려면 아래의 SES 값으로 `/opt/spec-compass/.env`를 고칩니다.
- **알림:** 시연할 때 바로 보이게 1분마다 살핍니다(`ALERT_MINUTES=1`).
- **지우기:** 발표가 끝나면 `bash spec-compass/aws/delete.sh`를 실행합니다. 지우지 않으면 요금이 계속 붙을 수 있습니다.

## AWS에 직접 올리기

1. **보안 그룹 두 개.** `web-sg`는 80번을 모두에게, 22번을 내 IP에만 엽니다. `db-sg`는 3306번을 `web-sg`에만 엽니다.
2. **RDS.** MySQL 8.4, 퍼블릭 액세스 "아니요", 보안 그룹 `db-sg`, 초기 데이터베이스 이름 `compass`로 만듭니다.
3. **EC2.** Ubuntu 24.04, 보안 그룹 `web-sg`, RDS와 같은 VPC로 만들고 접속합니다.

   ```sh
   sudo apt update && sudo apt install -y docker.io docker-compose-v2 unzip
   unzip spec-compass-3tier.zip && cd spec-compass
   curl -o global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
   cp .env.example .env && nano .env
   ```

   `.env`에는 `DB_HOST`(RDS 엔드포인트), `DB_USER`, `DB_PASSWORD`를 RDS에서 정한 값으로 넣습니다.

4. **메일.** SES에서 보내는 주소를 인증하고 "SMTP 자격 증명"을 만들어 `.env`에 넣습니다. 처음에는 샌드박스라서 인증한 주소로만 보낼 수 있고, 아무에게나 보내려면 SES에 프로덕션 액세스를 신청해야 합니다.

   ```sh
   MAIL_HOST=email-smtp.ap-northeast-2.amazonaws.com
   MAIL_PORT=587
   MAIL_USER=SMTP_사용자이름
   MAIL_PASSWORD=SMTP_비밀번호
   MAIL_FROM=인증한_주소
   SITE_URL=http://EC2_퍼블릭_IP
   ```

5. **켜기.** `sudo docker compose -f docker-compose.aws.yml up -d --build`를 실행하고 EC2의 퍼블릭 IP를 엽니다. 표와 공고는 서버가 켜질 때 저절로 들어갑니다.

막히면 `sudo docker compose -f docker-compose.aws.yml logs api`를 봅니다. `/api/health`가 `{"ok":true}`이면 서버와 DB가 이어진 것입니다. 실습이 끝나면 요금이 나오지 않게 EC2와 RDS를 지웁니다.

## 로그인과 마감 알림

- **로그인:** 비밀번호를 만들지 않습니다. 이메일로 받은 숫자 6자리를 넣으면 90일 동안 이어집니다. 숫자는 10분 안에, 5번까지만 맞춰 볼 수 있습니다. 숫자를 받는 횟수는 이메일마다 셉니다(1분에 한 번, 한 시간에 `LOGIN_LIMIT`번). 학교 와이파이처럼 여럿이 IP 하나를 함께 써도 서로 막히지 않게, IP로는 `LOGIN_IP_LIMIT`번까지 넉넉하게 둡니다. DB에는 숫자와 쿠키의 원래 값을 남기지 않습니다.
- **즐겨찾기:** 로그인해야 합니다. 로그인하기 전에 넣은 내 정보는 새 계정으로 옮깁니다.
- **알림:** 서버가 아침 8시부터 밤 10시까지 한 시간마다 살펴서, 내일 마감하는 즐겨찾기를 한 사람에게 메일 한 통으로 보냅니다. 같은 마감일로는 한 번만 보내고, 마감이 바뀌면 새 날짜로 다시 보냅니다. 마감일이 없는 공고는 날짜가 나올 때까지 알리지 않습니다. "내 계정"에서 끌 수 있습니다.
- **계정 지우기:** "내 계정"에서 지우면 이메일, 내 정보, 즐겨찾기, 더한 공고가 모두 지워집니다. 로그인하지 않고 넣은 내 정보는 180일 동안 쓰지 않으면 저절로 지웁니다.

## AI 기능

`.env`의 `ANTHROPIC_API_KEY`를 채우면 새 공고 찾기, 교내 장학금 찾기, 공고 직접 추가가 켜집니다. 비워 두면 버튼만 숨습니다. 토큰 요금과 웹 검색 요금이 듭니다. 한 시간에 쓸 수 있는 횟수는 `AI_LIMIT`으로 정합니다. 로그인하면 계정마다, 로그인하지 않으면 IP마다 셉니다. 검색에는 나이와 평점을 보내지 않습니다.

## 자료를 스스로 다시 확인하기

AI 키가 있으면 서버가 시험 일정과 기사·산업기사 응시 자격, 새 공고, 교내 장학금과 교내 공고를 웹에서 다시 확인해 DB를 고칩니다. 키가 없으면 돌지 않고, 있던 자료를 그대로 보여 줍니다.

- **언제:** 확인한 지 `REFRESH_HOURS`(24시간)가 지난 것을 한 시간마다 살핍니다. 로그인한 사람이 학교를 고르면 그 학교를 바로 확인하고, 자료가 없던 학교도 이때 채웁니다. 1~2분 걸리고 화면이 저절로 바뀝니다. 로그인하지 않은 사람의 학교는 한 시간마다 살필 때 확인합니다.
- **요금:** AI를 하루에 `REFRESH_LIMIT`(10번)까지만 부릅니다. 그 가운데 2번은 시험 일정과 새 공고 몫이라, 학교 확인에는 8번까지 씁니다. 횟수는 DB(`ai_days`)에 적어서 서버를 다시 켜거나 여러 대로 늘려도 넘지 않습니다. 한 번에 웹 검색과 열기를 여러 번 하므로 토큰 요금과 검색 요금이 듭니다. 실습할 때는 낮은 값으로 시작하세요. `0`이면 끕니다.
- **잘못 읽었을 때:** 학교 누리집(`ac.kr`, `edu`) 주소가 있는 것만 받습니다. 시험 일정은 이미 있는 시험의 날짜만 고칩니다. AI가 비워 둔 조건과 아직 지나지 않은 마감일은 있던 값을 둡니다.
- **답에 빠졌을 때:** 바로 지우지 않습니다. 두 번 잇달아 빠지면 카드에 "요즘 다시 확인했을 때 찾지 못했다"고 적습니다. 지우는 것은 AI가 찾은 공고뿐이고, 자료 파일의 공고와 누가 즐겨찾기한 공고는 남깁니다. 목록의 절반 넘게 빠진 답은 잘못 읽은 것으로 보고 세지 않습니다.
- **표시:** AI가 저절로 넣거나 고친 공고에는 그 날짜와 "원문에서 확인하세요"가 카드에 나옵니다.

## API

| 요청 | 하는 일 |
|---|---|
| `GET /api/health` | 서버와 DB가 살아 있는지 |
| `GET /api/start` | 입력칸의 선택지, 저장한 내 정보, AI를 쓸 수 있는지 |
| `POST /api/match` | 내 정보를 저장하고 판별한 목록 받기 |
| `POST /api/login`, `/api/login/check` | 이메일로 숫자 받기, 숫자를 맞춰 로그인하기 |
| `POST /api/logout`, `DELETE /api/account` | 로그아웃, 계정 지우기 |
| `PUT /api/alert` | 마감 알림 켜고 끄기 |
| `PUT`, `DELETE /api/keeps/{번호}` | 즐겨찾기, 풀기. 로그인해야 합니다 |
| `POST /api/ask/search`, `school`, `read` | AI로 새 공고, 교내 장학금, 붙여 넣은 글을 더하기 |
| `DELETE /api/postings/{번호}` | 내가 더한 공고 지우기 |

## 자료 고치기

`server/data/`의 파일을 고치고 서버를 다시 켭니다. 파일이 바뀌었을 때만 DB에 새로 넣으므로, 스스로 고친 내용은 다시 켜도 남습니다. 파일을 고치면 스스로 고친 내용 대신 파일의 내용이 들어갑니다. AI가 새로 찾은 공고는 그대로 남습니다.

처음 자료는 2026년 12월 22~23일에 AI(Claude)가 공식 누리집을 읽고 모은 것이고, 사람이 하나하나 확인하지는 않았습니다. 교내 장학금은 학교 306곳이 들어 있고, 학교마다 근거를 `campus.js`의 `base`에 적었습니다. 지난 학기 공지로 적은 것은 조건에 그 학기를 밝혔습니다.

## 테스트

```sh
cd server && npm install && npm test                                  # 판별과 자료
TEST_DB_NAME=compass_test DB_USER=… DB_PASSWORD=… DB_LOCAL=1 npm test   # 서버와 DB까지
```

DB 테스트는 표의 내용을 지우고 다시 넣습니다. 그래서 이름에 `test`가 든 DB에서만 돕니다.

## 아직 없는 것

- **https가 없습니다.** 로그인 숫자와 90일짜리 로그인 쿠키가 암호화되지 않고 오갑니다. 같은 와이파이에 있는 사람이 쿠키를 가로채면 그 계정으로 들어갈 수 있으니, 다른 사람에게 공개하기 전에 꼭 붙입니다.
  1. 도메인을 준비하고 ACM에서 인증서를 받습니다.
  2. ALB를 만들어 443번에 인증서를 붙이고 EC2의 80번으로 넘깁니다. 80번으로 온 요청은 443번으로 돌립니다.
  3. `web-sg`의 80번을 ALB의 보안 그룹에만 엽니다.
  4. `.env`에서 `COOKIE_SECURE=1`, `PROXY_HOPS=2`, `SITE_URL=https://내_도메인`으로 바꾸고 다시 켭니다. `PROXY_HOPS`를 바꾸지 않으면 모두가 같은 IP로 보여서 횟수 제한에 함께 걸립니다.
- 첨부파일(HWP, PDF)을 읽지 않습니다. 공지 글을 붙여 넣어야 합니다.
- 판별 근거가 된 원문 문장을 보여 주지 않습니다. 원문 주소만 있습니다.
