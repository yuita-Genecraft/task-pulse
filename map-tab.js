// map — Task Pulse の「マップ」タブ。Mac のタスクマップ（運用全体マップ）の最初の画面の「写し」を 1 枚見せる。見るだけ。
//
// この repo は公開なので、マップの中身も、写しの HTML も、鍵も、ここには置かない。写しは Mac の cc-jobs が handoff へ送り、
// このページは handoff の GET /factory/map（読む鍵の Bearer が無ければ 404）から、タブを開いた時に取る。
//
// 守っていること
// - 鍵は、読むだけの鍵（# の後ろの #graph=…・工場タブと同じ）を、固定の送り先への Authorization ヘッダーにだけ使う。
//   iframe に渡さない。localStorage などに書かない。console に出さない。
// - 写しは sandbox=""（何も許さない）の iframe に入れる：script もフォームもリンクの移動も動かず、親の URL にも触れない。
//   さらに CSP で、外の読み込みを全部断る（使えるのは、写しの中の style だけ）。
// - いつの写しかは、このページが時刻から出す（写しの中の文字に頼らない）。30 分より古ければ「古い写し」の帯を出す。
// - 見ている間に新しい写しが来ても、読んでいる所が動かないよう、勝手に入れ替えない。
(() => {
  "use strict";
  const URL_MAP = "https://handoff-mcp.gooooerer.workers.dev/factory/map";
  const VIEW = "map";
  const MAX = 300 * 1024;
  const STALE_MS = 30 * 60 * 1000;
  const POLL_MS = 2 * 60 * 1000;
  const HEAD = '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"></head><body>';

  const tabs = document.getElementById("tabs");
  const stream = document.getElementById("stream");
  if (!tabs || !stream) return;

  const css = document.createElement("style");
  css.textContent = `
  .wrap.v-map{max-width:none}
  .wrap.v-map .pbar, .wrap.v-map .prow2{display:none}
  .mp-panel{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;background:var(--bg)}
  .mp-panel[hidden]{display:none}
  .mp-at{flex:none;margin:0;padding:7px 14px;font-size:13px;line-height:1.5;color:var(--muted);border-bottom:1px solid var(--line-soft)}
  .mp-at.old{color:#ffe2b0;background:#5a2b12;border-color:#a8551f;font-weight:600}
  .mp-frame{flex:1 1 auto;width:100%;min-height:0;border:0;background:#080d1a}
  .mp-msg{margin:14px;font-size:14px;color:var(--text);background:var(--surface);border:1px solid var(--line-soft);border-radius:12px;padding:12px 14px;line-height:1.7}
  .mp-b{margin-left:8px;font:inherit;font-size:13px;font-weight:600;color:#dbe8ff;background:#243042;border:1px solid #33455e;border-radius:8px;padding:4px 12px;cursor:pointer}
  `;
  document.head.appendChild(css);

  const btn = document.createElement("button");
  btn.className = "tab";
  btn.dataset.view = VIEW;
  btn.textContent = "マップ";
  tabs.insertBefore(btn, tabs.children[1] || null);

  const panel = document.createElement("div");
  panel.className = "mp-panel";
  panel.hidden = true;
  const at = document.createElement("p");
  at.className = "mp-at";
  at.hidden = true;
  const msg = document.createElement("div");
  msg.className = "mp-msg";
  msg.hidden = true;
  panel.append(at, msg);
  stream.insertAdjacentElement("afterend", panel);

  let frame = null;
  let shown = null; // 出している写し {html, t}
  let next = null; // 見ている間に届いた、まだ出していない写し
  let failed = false;
  let busy = false;
  let timer = 0;

  function readKey() {
    const h = location.hash.replace(/^#/, "");
    return h ? (new URLSearchParams(h).get("graph") || "").trim() : "";
  }
  function button(text, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mp-b";
    b.textContent = text;
    b.addEventListener("click", onClick);
    return b;
  }
  function say(text, retry) {
    msg.textContent = text;
    if (retry) msg.append(button("もう一度", () => void load(true)));
    msg.hidden = false;
  }
  function ago(ms) {
    const m = Math.max(0, Math.floor(ms / 60000));
    return m < 1 ? "1 分以内" : m < 60 ? m + " 分前" : m < 48 * 60 ? Math.floor(m / 60) + " 時間 " + (m % 60) + " 分前" : Math.floor(m / 1440) + " 日前";
  }
  // いつの写しか。新しい写しが来なくても、時間がたてば「古い写し」に変わる
  function drawAt() {
    if (!shown) return void (at.hidden = true);
    const age = Date.now() - shown.t;
    const old = age > STALE_MS;
    const when = new Date(shown.t).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    at.classList.toggle("old", old);
    at.textContent = (old ? "古い写し：" + when + "（" + ago(age) + "）。Mac が止まっているか、送れていません。今の様子ではありません。" : when + " の写し（" + ago(age) + "）") + (failed ? "　取り直せませんでした。" : "");
    if (next) at.append(button("新しい写しに替える", () => show(next)));
    at.hidden = false;
  }
  function show(copy) {
    const f = document.createElement("iframe");
    f.className = "mp-frame";
    f.title = "タスクマップの写し";
    f.setAttribute("sandbox", "");
    f.setAttribute("referrerpolicy", "no-referrer");
    f.srcdoc = HEAD + copy.html + "</body></html>";
    if (frame) frame.replaceWith(f);
    else panel.append(f);
    frame = f;
    shown = copy;
    next = null;
    msg.hidden = true;
    drawAt();
  }
  function clear() {
    if (frame) frame.remove();
    frame = shown = next = null;
    failed = false;
    drawAt();
  }
  // swap：新しい写しをすぐ出す（タブを開いた時・ページに戻った時・押した時）。違えば、替えるかを人に任せる
  async function load(swap) {
    if (busy) return;
    const key = readKey();
    if (!key) {
      clear();
      say("鍵つきのブックマークで開くと出ます。");
      return;
    }
    busy = true;
    if (!shown) say("写しを取っています…");
    try {
      const res = await fetch(URL_MAP, { method: "GET", headers: { authorization: "Bearer " + key }, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
      if (res.status === 404) {
        clear();
        say("まだ写しが無いか、鍵が違います。", true);
        return;
      }
      if (!res.ok) throw new Error("http");
      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX) throw new Error("size");
      const got = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buf));
      const m = got && got.map;
      // 作った時刻と受け取った時刻の、古い方で数える（どちらかの時計が進んでいても、新しく見せない）
      const t = Math.min(Date.parse(got && got.received_at), Date.parse(m && m.generated_at));
      if (!m || m.kind !== "taskmap-screen" || typeof m.html !== "string" || !m.html || !Number.isFinite(t)) throw new Error("shape");
      failed = false;
      const copy = { html: m.html, t };
      if (!shown || (swap && t !== shown.t)) show(copy);
      else next = t > shown.t ? copy : null;
    } catch {
      failed = true;
      if (!shown) say("写しを取れませんでした。", true);
    } finally {
      busy = false;
      drawAt();
    }
  }

  function leave() {
    if (panel.hidden) return;
    panel.hidden = true;
    clearInterval(timer);
    const wrap = document.querySelector(".wrap");
    wrap && wrap.classList.remove("v-map");
    // 行き先が自分の枠を持つ画面なら、タスクの流れは戻さない
    if (!document.querySelector(OTHER_PANELS)) stream.style.display = "";
  }
  const OTHER_PANELS = ".tg-panel:not([hidden]),.ch-panel:not([hidden]),.cg-panel:not([hidden]),.au-panel:not([hidden]),.fx-panel:not([hidden])";
  // タブを押さずに画面が変わる道（サンプル・貼り付け・ファイル読込）でも、選択がマップから離れたら枠をしまう
  new MutationObserver(() => {
    if (!panel.hidden && !btn.classList.contains("on")) leave();
  }).observe(tabs, { attributes: true, attributeFilter: ["class"], subtree: true });

  tabs.addEventListener("click", (e) => {
    const b = e.target.closest(".tab");
    if (!b) return;
    if (b !== btn) return leave();
    const wrap = document.querySelector(".wrap");
    stream.style.display = "none";
    panel.hidden = false;
    wrap && wrap.classList.add("v-map");
    tabs.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t === btn));
    void load(true);
    clearInterval(timer);
    let n = 0;
    timer = setInterval(() => {
      if (document.hidden) return;
      drawAt();
      if (++n % (POLL_MS / 30000) === 0) void load(false);
    }, 30000);
    // 既存の処理がタスクの見出しを書いた後に、この画面の見出しに置き換える
    setTimeout(() => {
      const pn = document.getElementById("pname");
      if (pn && !panel.hidden) pn.textContent = "マップ";
    }, 0);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || panel.hidden) return;
    drawAt();
    void load(true);
  });
})();
