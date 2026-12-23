#!/bin/bash
# AWS CloudShell에서 실행하면 세 계층을 한 번에 올린다.
#   1. 화면 Nginx, 2. 서버 Node.js → EC2   3. DB MySQL → RDS(인터넷에서 접속 불가)
# 쓰는 법: bash spec-compass/aws/deploy.sh      지우기: bash spec-compass/aws/delete.sh
set -euo pipefail
export AWS_PAGER=""
HERE="$(cd "$(dirname "$0")/.." && pwd)"; NAME=spec-compass; STATE="$HOME/.$NAME"; WAIT="${WAIT:-10}"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n\033[31m멈춤: %s\033[0m\n' "$*" >&2; exit 1; }
none() { [ -z "$1" ] || [ "$1" = None ]; }
umask 077; mkdir -p "$STATE"

REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region || true)}}"; [ -n "$REGION" ] || stop "지역을 알 수 없습니다. AWS_REGION을 정하고 다시 실행하세요."
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
ACCOUNT=$(aws sts get-caller-identity --query Account --output text) || stop "AWS에 로그인되어 있지 않습니다. AWS 콘솔의 CloudShell에서 실행하세요."
say "지역 $REGION 에 올립니다. EC2 한 대(t3.micro)와 RDS 한 대(db.t3.micro)를 만들고, 지울 때까지 요금이 붙을 수 있습니다."
# 비밀번호는 여기서 만들어 CloudShell의 내 폴더에만 둔다. 다시 실행해도 같은 값을 쓴다
[ -s "$STATE/db" ] || openssl rand -hex 16 > "$STATE/db"
[ -s "$STATE/mailbox" ] || openssl rand -hex 4 > "$STATE/mailbox"
BUCKET="$NAME-$ACCOUNT-$REGION"

say "1/5 네트워크와 보안 그룹"
VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
if none "$VPC"; then VPC=$(aws ec2 create-default-vpc --query Vpc.VpcId --output text); fi
group() {   # 이름, 설명
  local id; id=$(aws ec2 describe-security-groups --filters "Name=group-name,Values=$1" "Name=vpc-id,Values=$VPC" --query 'SecurityGroups[0].GroupId' --output text)
  if none "$id"; then id=$(aws ec2 create-security-group --group-name "$1" --description "$2" --vpc-id "$VPC" --query GroupId --output text); fi
  echo "$id"
}
open_port() { local out; out=$(aws ec2 authorize-security-group-ingress "$@" 2>&1) || case "$out" in *Duplicate*) ;; *) stop "$out";; esac; }
WEB=$(group "$NAME-web-sg" "HTTP from anywhere"); DB=$(group "$NAME-db-sg" "MySQL from web-sg only")
open_port --group-id "$WEB" --protocol tcp --port 80 --cidr 0.0.0.0/0
open_port --group-id "$DB" --protocol tcp --port 3306 --source-group "$WEB"
echo "web-sg $WEB: 80번을 모두에게   db-sg $DB: 3306번을 web-sg에만"

say "2/5 DB 만들기 (RDS, 인터넷에서 접속 불가)"
if ! aws rds describe-db-instances --db-instance-identifier "$NAME" >/dev/null 2>&1; then
  VERSION=$(aws rds describe-db-engine-versions --engine mysql --query "DBEngineVersions[?starts_with(EngineVersion,'8.4')].EngineVersion" --output text | tr '\t' '\n' | sort -V | tail -1)
  aws rds create-db-instance --db-instance-identifier "$NAME" --engine mysql ${VERSION:+--engine-version "$VERSION"} --db-instance-class db.t3.micro \
    --allocated-storage 20 --storage-type gp2 --db-name compass --master-username compass --master-user-password "$(cat "$STATE/db")" \
    --vpc-security-group-ids "$DB" --no-publicly-accessible --no-multi-az --backup-retention-period 0 --tags Key=Name,Value=$NAME >/dev/null
  echo "만드는 중입니다. 보통 몇 분 걸립니다. 그동안 서버를 준비합니다."
else echo "이미 있어서 그대로 씁니다."; fi

say "3/5 코드를 비공개 S3에 잠깐 올리기"
if ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  if [ "$REGION" = us-east-1 ]; then aws s3api create-bucket --bucket "$BUCKET" >/dev/null
  else aws s3api create-bucket --bucket "$BUCKET" --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null; fi
fi
aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3 rm "s3://$BUCKET/settings.env" >/dev/null 2>&1 || true
tar czf "$STATE/app.tgz" -C "$HERE/.." --exclude node_modules --exclude .env "$(basename "$HERE")"
aws s3 cp "$STATE/app.tgz" "s3://$BUCKET/app.tgz" --only-show-errors
link() { aws s3 presign "s3://$BUCKET/$1" --expires-in 3600 --endpoint-url "${S3_ENDPOINT:-https://s3.$REGION.amazonaws.com}"; }

say "4/5 서버 만들기 (EC2)"
OLD=$(aws ec2 describe-instances --filters "Name=tag:Name,Values=$NAME" Name=instance-state-name,Values=pending,running,stopping,stopped --query 'Reservations[].Instances[].InstanceId' --output text)
if ! none "$OLD"; then echo "앞에 만든 서버($OLD)를 지우고 새로 만듭니다."; aws ec2 terminate-instances --instance-ids $OLD >/dev/null; fi
cat > "$STATE/boot.sh" <<BOOT
#!/bin/bash
exec > >(tee /var/log/$NAME.log | logger -t $NAME -s 2>/dev/console) 2>&1
set -eu
mkdir -p /opt && cd /opt
curl -fsS --retry 5 -o app.tgz '$(link app.tgz)'
tar xzf app.tgz && rm app.tgz
bash /opt/$(basename "$HERE")/aws/setup.sh '$(link settings.env)'
BOOT
EC2=$(aws ec2 run-instances --image-id "${AMI:-resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64}" --instance-type t3.micro \
  --security-group-ids "$WEB" --associate-public-ip-address --metadata-options HttpTokens=required --user-data "file://$STATE/boot.sh" \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$NAME}]" --query 'Instances[0].InstanceId' --output text)
rm -f "$STATE/boot.sh" "$STATE/app.tgz"
aws ec2 wait instance-running --instance-ids "$EC2"
IP=$(aws ec2 describe-instances --instance-ids "$EC2" --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)
none "$IP" && stop "서버에 공인 IP가 없습니다. EC2 콘솔에서 $EC2 를 확인하세요."
echo "$EC2  http://$IP"

say "5/5 DB가 준비되기를 기다리는 중 (이 창을 닫지 마세요)"
while :; do
  read -r STATUS HOST < <(aws rds describe-db-instances --db-instance-identifier "$NAME" --query 'DBInstances[0].[DBInstanceStatus,Endpoint.Address]' --output text)
  printf '\r%s  DB 상태: %-28s' "$(TZ=Asia/Seoul date +%H:%M:%S)" "$STATUS"
  case "$STATUS" in available) break;; failed|incompatible*|storage-full) stop "DB를 만들지 못했습니다($STATUS). RDS 콘솔에서 이유를 확인하세요.";; esac
  sleep "$WAIT"
done
# 서버는 이 설정이 올라오기를 기다리고 있다. 비밀번호는 EC2의 사용자 데이터에 남기지 않는다
cat > "$STATE/settings.env" <<ENV
DB_HOST=$HOST
DB_NAME=compass
DB_USER=compass
DB_PASSWORD=$(cat "$STATE/db")
DB_SSL_CA=/opt/$(basename "$HERE")/global-bundle.pem
PROXY_HOPS=1
HOST=127.0.0.1
NODE_ENV=production
TZ=Asia/Seoul
MAIL_HOST=127.0.0.1
MAIL_PORT=1025
MAIL_FROM=compass@example.com
SITE_URL=http://$IP
ALERT_MINUTES=1
REFRESH_HOURS=0
MAILBOX_PASSWORD=$(cat "$STATE/mailbox")
ENV
aws s3 cp "$STATE/settings.env" "s3://$BUCKET/settings.env" --only-show-errors; rm -f "$STATE/settings.env"

echo; echo "서버가 DB에 표와 공고를 넣는 중입니다."
for _ in $(seq 1 "${TRIES:-60}"); do
  if [ "$(curl -s -m 5 "http://$IP/api/health" || true)" = '{"ok":true}' ]; then
    aws s3 rm "s3://$BUCKET" --recursive --only-show-errors; aws s3api delete-bucket --bucket "$BUCKET"
    say "다 올라갔습니다."
    printf '  서비스      http://%s\n  연습 메일함  http://%s/mailbox/   아이디 compass   비밀번호 %s\n  지우기      bash %s/aws/delete.sh\n\n' "$IP" "$IP" "$(cat "$STATE/mailbox")" "$HERE"
    exit 0
  fi
  printf '.'; sleep "$WAIT"
done
echo; aws ec2 get-console-output --instance-id "$EC2" --latest --query Output --output text 2>/dev/null | grep "$NAME" | tail -40 || true
stop "서버가 대답하지 않습니다. 위에 나온 글을 복사해 두세요. 이 명령을 다시 실행하면 서버만 새로 만듭니다."
