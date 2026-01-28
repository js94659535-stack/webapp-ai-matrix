/* =========================================================
   USER ID SAFE (Global)
   - app.js가 호출하는 getUserIdSafe() 제공
   - 없으면 생성 후 localStorage에 영구 저장
   - 있으면 그대로 반환
   ========================================================= */
(function () {
  if (window.getUserIdSafe) return;

  const KEY = 'ms_user_id';

  function genId() {
    try {
      if (crypto && crypto.randomUUID) return 'u_' + crypto.randomUUID();
    } catch (e) {}
    return 'u_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
  }

  window.getUserIdSafe = function getUserIdSafe() {
    try {
      // 1) 세션 패치/앱 전역에 이미 있으면 최우선 사용
      const fromSession =
        window.MS_session?.userId ||
        window.msSession?.userId ||
        window.currentUserId ||
        null;

      if (typeof fromSession === 'string' && fromSession.trim()) {
        return fromSession.trim();
      }

      // 2) localStorage
      const saved = localStorage.getItem(KEY);
      if (saved && saved.trim()) return saved.trim();

      // 3) 생성 후 저장
      const created = genId();
      localStorage.setItem(KEY, created);
      return created;
    } catch (err) {
      // localStorage 막힌 환경 대비
      return genId();
    }
  };

  console.log('[UserIdSafe] getUserIdSafe() ready');
})();
