// 서버(애플리케이션 계층)에 묻는 길. 화면은 DB도 AI도 직접 부르지 않는다.
async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) });
  } catch { throw new Error("서버에 연결하지 못했습니다. 잠시 뒤에 다시 해 주세요."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "서버에 문제가 있습니다. 잠시 뒤에 다시 해 주세요.");
  return data;
}

export const storeNote = "로그인하지 않으면 내 정보를 이름 없이 무작위 번호로 저장합니다. 로그인하면 이메일 주소와 함께 저장하고, 계정을 지우면 모두 지웁니다. 로그인하지 않고 넣은 정보는 180일 동안 쓰지 않으면 지웁니다. 공고는 AI가 공식 누리집을 읽고 모았습니다. AI로 찾을 때는 나이와 평점을 보내지 않습니다.";
export const backend = {
  start: () => call("GET", "/start"),                                          // { options, me, ai, user, login }
  match: (me) => call("POST", "/match", me),                                   // { today, items, updated, auto, campus }
  keep: (id, on) => call(on ? "PUT" : "DELETE", `/keeps/${id}`),
  login: (email) => call("POST", "/login", { email }),                         // 숫자를 메일로 받는다
  check: (email, code) => call("POST", "/login/check", { email, code }),
  logout: () => call("POST", "/logout"),
  alert: async (on) => (await call("PUT", "/alert", { on })).user,
  erase: () => call("DELETE", "/account"),
  remove: (id) => call("DELETE", `/postings/${id}`),
  ask: (kind, body) => call("POST", `/ask/${kind}`, body || {}),               // { added: [이름] }
};
