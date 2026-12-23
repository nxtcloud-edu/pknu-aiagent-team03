#!/bin/bash
# deploy.sh가 만든 것을 모두 지운다. DB 안의 내용도 되돌릴 수 없게 지운다
set -euo pipefail
export AWS_PAGER=""; NAME=spec-compass; STATE="$HOME/.$NAME"; WAIT="${WAIT:-10}"
none() { [ -z "$1" ] || [ "$1" = None ]; }
REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region || true)}}"; export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
read -r -p "$REGION 의 $NAME EC2와 RDS를 지웁니다. DB 내용도 사라집니다. 지우려면 yes: " OK
[ "$OK" = yes ] || { echo "지우지 않았습니다."; exit 0; }
IDS=$(aws ec2 describe-instances --filters "Name=tag:Name,Values=$NAME" Name=instance-state-name,Values=pending,running,stopping,stopped --query 'Reservations[].Instances[].InstanceId' --output text)
if ! none "$IDS"; then aws ec2 terminate-instances --instance-ids $IDS >/dev/null; echo "EC2 $IDS 지우는 중"; fi
if aws rds describe-db-instances --db-instance-identifier "$NAME" >/dev/null 2>&1; then
  aws rds delete-db-instance --db-instance-identifier "$NAME" --skip-final-snapshot >/dev/null 2>&1 || true
  echo "RDS 지우는 중 (몇 분 걸립니다)"
  while aws rds describe-db-instances --db-instance-identifier "$NAME" >/dev/null 2>&1; do printf '.'; sleep "$WAIT"; done; echo
fi
if ! none "$IDS"; then aws ec2 wait instance-terminated --instance-ids $IDS; fi
for G in "$NAME-db-sg" "$NAME-web-sg"; do
  ID=$(aws ec2 describe-security-groups --filters "Name=group-name,Values=$G" --query 'SecurityGroups[0].GroupId' --output text)
  none "$ID" || aws ec2 delete-security-group --group-id "$ID" >/dev/null
done
BUCKET="$NAME-$(aws sts get-caller-identity --query Account --output text)-$REGION"
if aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then aws s3 rm "s3://$BUCKET" --recursive --only-show-errors; aws s3api delete-bucket --bucket "$BUCKET"; fi
rm -rf "$STATE"; echo "모두 지웠습니다."
