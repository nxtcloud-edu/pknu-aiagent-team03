// 마감 하루 전 알림. 한 시간마다 살펴서, 내일 마감하는 즐겨찾기를 한 사람에게 메일 한 통으로 보낸다.
import { dateKey } from "./ask.js";
import * as db from "./db.js";
import { mailReady, sendMail } from "./mail.js";

const site = () => (process.env.SITE_URL || "").replace(/\/$/, "");
const line = (text) => String(text || "").replace(/\s+/g, " ").trim();

export function alertMail(items) {
  const day = items[0].e, when = `${+day.slice(5, 7)}월 ${+day.slice(8)}일`, first = line(items[0].t);
  const subject = `내일 마감: ${first.length > 40 ? first.slice(0, 40) + "…" : first}${items.length > 1 ? ` 외 ${items.length - 1}개` : ""}`;
  const text = [`즐겨찾기한 공고 ${items.length}개가 내일(${when}) 마감합니다. 닫히는 시각은 공고에서 확인하세요.`,
    ...items.map((x) => [`■ ${line(x.t)}`, `${x.cat} · ${line(x.org)}`, line(x.d), x.url].filter(Boolean).join("\n")),
    `${site() ? `${site()}\n` : ""}알림은 스펙나침반에 로그인한 뒤 "내 계정"에서 끌 수 있습니다.`].join("\n\n");
  return { subject, text };
}

export async function sendAlerts(now = new Date()) {
  const tomorrow = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)), by = new Map();
  for (const x of await db.dueAlerts(tomorrow)) by.set(x.user, [...(by.get(x.user) || []), x]);
  let sent = 0;
  for (const [user, list] of by) {
    const mine = [];
    for (const x of list) if (await db.markAlert(user, x.item)) mine.push(x.item);      // 먼저 표시해서 두 번 보내지 않는다
    if (!mine.length) continue;
    try {
      const { subject, text } = alertMail(mine);
      await sendMail(list[0].email, subject, text); sent++;
    } catch (error) {
      console.error(`마감 알림을 보내지 못함: ${error.message}`);
      for (const item of mine) await db.unmarkAlert(user, item);                         // 다음 시간에 다시 보낸다
    }
  }
  return sent;
}

// 살피는 간격은 ALERT_MINUTES(기본 60분). 아침 8시부터 밤 10시까지만 보낸다. 늦게 즐겨찾기한 것도 그날 안에 알린다.
export function startAlerts() {
  if (!mailReady()) return;
  const go = () => { const h = new Date().getHours(); if (h >= 8 && h < 22) sendAlerts().then((n) => n && console.log(`마감 알림 ${n}통을 보냄`)).catch((e) => console.error(`마감 알림 오류: ${e.message}`)); };
  setTimeout(go, 15_000).unref();
  setInterval(go, Math.max(1, Number(process.env.ALERT_MINUTES) || 60) * 60_000).unref();
}
