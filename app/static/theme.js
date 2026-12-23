// 화면 테마: 아침(밝은 테마)과 밤(차분한 밤하늘 테마). 색은 style.css의 토큰이 정하고, 여기서는 어느 쪽을 쓸지만 고른다.
//   자동  시각을 따른다. 오전 6시~오후 6시 59분은 아침, 오후 7시~오전 5시 59분은 밤.
//   밤, 아침  발표 시연 때 바로 보여 주려고 고정한다.
// 고른 값은 이 브라우저에 남는다(localStorage). 자동이면 1분마다 시각을 다시 본다.
// 주소 뒤에 ?theme=night 또는 ?theme=morning을 붙이면 그 화면에서만 테마를 고정한다(저장하지 않는다. 시연과 화면 확인용).
// 맨 위(head)에서 불러서, 화면이 그려지기 전에 테마가 정해진다.

(function () {
  const KEY = "daybridge-theme";
  const MODES = ["auto", "night", "morning"];

  function themeForHour(hour) {
    return hour >= 6 && hour < 19 ? "morning" : "night";
  }

  function mode() {
    const forced = typeof location !== "undefined" ? new URLSearchParams(location.search).get("theme") : null;
    if (MODES.includes(forced)) return forced;
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch (e) { /* 저장을 못 쓰는 브라우저는 자동으로 둔다 */ }
    return MODES.includes(saved) ? saved : "auto";
  }

  function apply() {
    const chosen = mode();
    const theme = chosen === "auto" ? themeForHour(new Date().getHours()) : chosen;
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.themeMode = chosen;
    // custom/brand.json의 강조색은 아침 테마에서만 쓴다. 밤 테마는 style.css의 밤 강조색을 쓴다.
    if (theme === "morning" && window.BRAND_ACCENT) root.style.setProperty("--accent", window.BRAND_ACCENT);
    else root.style.removeProperty("--accent");
    document.dispatchEvent(new CustomEvent("themechange", { detail: { mode: chosen, theme } }));
  }

  function set(next) {
    if (!MODES.includes(next)) return;
    try { localStorage.setItem(KEY, next); } catch (e) { /* 저장하지 못해도 이번 화면에는 적용한다 */ }
    apply();
  }

  window.DayTheme = { MODES, themeForHour, mode, apply, set };
  apply();
  setInterval(apply, 60000);
})();
