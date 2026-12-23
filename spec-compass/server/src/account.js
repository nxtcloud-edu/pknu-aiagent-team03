// 로그인. 비밀번호 없이, 이메일로 보낸 6자리 숫자를 맞추면 들어온다. 그래서 알림 메일도 주소의 주인에게만 간다.
import crypto from "node:crypto";
import * as db from "./db.js";
import { mailReady, sendMail } from "./mail.js";

const DAYS = 90;
const bad = (status, message) => Object.assign(new Error(message), { status });
const print = (text) => crypto.createHash("sha256").update(text).digest("hex");
const newId = () => crypto.randomBytes(16).toString("hex");
const cookie = { httpOnly: true, sameSite: "lax", secure: process.env.COOKIE_SECURE === "1", path: "/" };
const read = (req, name) => new RegExp(`(?:^|;\\s*)${name}=([0-9a-f]+)(?:;|$)`).exec(req.headers.cookie || "")?.[1] || "";

export function emailFrom(value) {
  const email = String(value || "").trim().toLowerCase();
  if (email.length > 190 || !/^[^\s@<>(),;:"\\[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) throw bad(400, "이메일 주소를 확인해 주세요.");
  return email;
}

// 누구인지 알아낸다. 로그인했으면 계정의 번호를, 아니면 쿠키의 무작위 번호를 쓴다. 화면의 스크립트는 쿠키를 읽지 못한다.
export async function visitor(req, res, next) {
  const token = read(req, "login");
  req.user = token.length === 64 ? await db.sessionUser(print(token)) : null;
  if (req.user) { req.visitor = req.user.visitor; return next(); }
  const found = read(req, "sid");
  req.visitor = found.length === 32 ? found : newId();
  if (found.length !== 32) res.cookie("sid", req.visitor, { ...cookie, maxAge: 180 * 864e5 });
  next();
}

export const shown = (user) => (user ? { email: user.email, alert: user.alert } : null);
export function mustLogin(req) { if (!req.user) throw bad(401, "로그인하면 즐겨찾기할 수 있습니다."); }

export async function sendCode(value) {
  if (!mailReady()) throw bad(503, "메일 설정이 없어 로그인을 쓸 수 없습니다.");
  const email = emailFrom(value), code = String(crypto.randomInt(1_000_000)).padStart(6, "0");
  if (!(await db.saveCode(email, print(email + code)))) throw bad(429, "방금 보냈습니다. 1분 뒤에 다시 받아 주세요.");
  try {
    await sendMail(email, `스펙나침반 로그인 숫자 ${code}`, `로그인 숫자는 ${code}입니다. 10분 안에 넣어 주세요.\n\n부탁한 적이 없으면 이 메일을 지우면 됩니다. 이 숫자를 다른 사람에게 알려 주지 마세요.`);
  } catch (error) {
    console.error(`로그인 메일을 보내지 못함: ${error.message}`);
    await db.dropCode(email);
    throw bad(502, "메일을 보내지 못했습니다. 잠시 뒤에 다시 해 주세요.");
  }
}

export async function login(req, res, fallback) {
  const email = emailFrom(req.body?.email), code = String(req.body?.code || "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(code) || !(await db.useCode(email, print(email + code)))) throw bad(400, "숫자가 맞지 않거나 시간이 지났습니다. 5번 틀리면 새로 받아야 합니다.");
  const user = await db.userFor(email, req.user ? "" : req.visitor, newId(), fallback), token = crypto.randomBytes(32).toString("hex");
  await db.openSession(user, print(token), DAYS);
  res.cookie("login", token, { ...cookie, maxAge: DAYS * 864e5 });
  res.cookie("sid", newId(), { ...cookie, maxAge: 180 * 864e5 });       // 로그아웃한 뒤에는 새 방문자로 시작한다
  return shown(user);
}

export async function logout(req, res) {
  const token = read(req, "login");
  if (token) await db.closeSession(print(token));
  res.clearCookie("login", cookie);
}
