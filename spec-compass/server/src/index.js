process.env.TZ ||= "Asia/Seoul";                 // 마감일은 한국 날짜로 센다. EC2의 기본 시간은 UTC다
const { createApp } = await import("./app.js");
const { startAlerts } = await import("./alerts.js");
const { startRefresh } = await import("./refresh.js");
const { sweep } = await import("./db.js");
const port = Number(process.env.PORT || 3000);
createApp().listen(port, process.env.HOST || "0.0.0.0", () => console.log(`스펙나침반 서버: ${port}번 포트`));
startRefresh();
startAlerts();
// 오래 쓰이지 않은 방문자 정보를 하루에 한 번 지운다
const tidy = () => sweep().then((n) => n && console.log(`오래된 방문자 정보 ${n}개를 지움`)).catch((e) => console.error(`방문자 정보를 지우지 못함: ${e.message}`));
setTimeout(tidy, 60_000).unref();
setInterval(tidy, 864e5).unref();
