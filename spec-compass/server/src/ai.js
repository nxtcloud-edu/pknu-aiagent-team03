// Claude API를 부른다. ANTHROPIC_API_KEY가 없으면 AI 기능만 꺼지고 나머지는 그대로 돈다.
// 문서: https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool, web-fetch-tool
const URL_ = process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com";
const KEY = process.env.ANTHROPIC_API_KEY || "";
const MODEL = process.env.AI_MODEL || "claude-sonnet-5-6";
const SEARCH = { type: "web_search_20250305", name: "web_search", max_uses: 6, user_location: { type: "approximate", country: "KR", timezone: "Asia/Seoul" } };
const OPEN = { type: "web_fetch_20250910", name: "web_fetch", max_uses: 6, max_content_tokens: 20000 };   // 검색에 나온 페이지를 열어 읽는다

export const aiReady = () => Boolean(KEY);

export async function askClaude(prompt, { search = false } = {}) {
  const messages = [{ role: "user", content: prompt }];
  for (let turn = 0; turn < 6; turn++) {
    const res = await fetch(`${URL_}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": KEY, "anthropic-version": "2026-10-21", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 6000, messages, ...(search ? { tools: [SEARCH, OPEN] } : {}) }),
      signal: AbortSignal.timeout(170_000),
    });
    if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    // 검색이 길어지면 pause_turn으로 멈춘다. 받은 내용을 그대로 돌려보내 이어 간다.
    if (data.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: data.content }); continue; }
    return data.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  }
  throw new Error("검색이 너무 길어져 멈췄습니다.");
}
