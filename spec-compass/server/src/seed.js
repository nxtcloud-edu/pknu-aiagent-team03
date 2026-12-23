// 표를 만들고 기본 자료를 넣는다. 자료 파일이 그대로면 아무것도 바꾸지 않는다. 그래서 다시 켜도 스스로 고친 내용이 남는다.
import crypto from "node:crypto";
import { CAMPUS_ITEMS } from "../data/campus.js";
import { ITEMS } from "../data/postings.js";
import { CERT, CHECKED } from "../data/status.js";
import * as db from "./db.js";

const items = [...ITEMS, ...CAMPUS_ITEMS], hash = crypto.createHash("sha256").update(JSON.stringify([items, CERT, CHECKED])).digest("hex");
await db.createTables();
if ((await db.setting("seed"))?.hash === hash) console.log("자료 파일이 그대로여서 DB를 바꾸지 않았습니다.");
else {
  await db.savePostings("", items);
  const gone = await db.dropMissing(items);
  await db.saveSetting("cert", CERT);
  await db.clearChecks();
  await db.saveSetting("seed", { hash });
  console.log(`공고 ${items.length}개를 넣었습니다. 목록에서 빠진 ${gone}개를 지웠습니다.`);
}
await db.close();
