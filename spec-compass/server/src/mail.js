// 메일 보내기. 로그인 숫자와 마감 알림에 쓴다. 내 컴퓨터에서는 도커의 Mailpit이, AWS에서는 SES가 받는다.
import nodemailer from "nodemailer";

const env = process.env;
export const mailReady = () => Boolean(env.MAIL_HOST && env.MAIL_FROM);
let transport;

export async function sendMail(to, subject, text) {
  transport ||= nodemailer.createTransport({
    host: env.MAIL_HOST, port: Number(env.MAIL_PORT || 587), secure: env.MAIL_PORT === "465",
    // 아이디와 비밀번호를 쓰는 서버에는 암호화한 연결로만 보낸다
    ...(env.MAIL_USER ? { auth: { user: env.MAIL_USER, pass: env.MAIL_PASSWORD || "" }, requireTLS: true } : {}),
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
  await transport.sendMail({ from: { name: "스펙나침반", address: env.MAIL_FROM }, to, subject, text });
}
