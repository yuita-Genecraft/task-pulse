// マップタブ（map-tab.js）を、実際の index.html と本物の Chrome（headless・スマホの幅 390）で確かめる。写しは作り物（公開 repo に本物の中身を置かない）。
//   key    : 鍵なしは何も取らず 1 行だけ。鍵違いは中身なし。鍵は Authorization にだけ付き、URL・iframe に入らない
//   frame  : sandbox="" ・CSP。写しの中の style が外を読もうとしても出ない
//   refuse : リンク・base・script・外の画像・フォームなどが 1 つでも在る写しは枠に入れない。画面を実際に押しても、外へ何も出ない
//   time   : 30 分より古い・取り直しに失敗・時差の印が無い・文字でない・先の時刻、のどれでも新しく見せない
//   fetch  : 固まった取得は切る。遅れた返答は、後の取得・タブを離れた後・鍵が消えた後の画面を書き換えない
//   width  : 390 でページも写しも横にはみ出さない
//   tabs   : ほかのタブと行き来して、出る枠はいつも 1 つ
// 使い方: node --test tests/map-tab-chrome.cjs（Chrome が無ければ skip・CHROME=パス で指定可）
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const CHROME = [process.env.CHROME, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && fs.existsSync(p));
const KEY = "map-e2e-key-0123456789";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HTML = (process.env.MAP_HTML && fs.readFileSync(process.env.MAP_HTML, "utf8")) || "<style>body{margin:0;color:#fff}</style><h1>見本の写し</h1><details><summary>前の物 2 件</summary><p>中</p></details>";
const CSS = (port) => `<style>@import url(http://127.0.0.1:${port}/leak-import);body{background:url(http://127.0.0.1:${port}/leak-css)}</style><p style="background:url(http://127.0.0.1:${port}/leak-style)">x</p>`;
// どれも画面いっぱいに広げて、実際に押す
const FULL = 'style="position:fixed;inset:0;display:block;z-index:9;width:100%;height:100%"';
const BAD = (port) => {
  const o = `http://127.0.0.1:${port}`;
  return {
    link: `<a href="${o}/leak-link" ${FULL}>x</a>`,
    "link in upper case": `<A HREF=${o}/leak-upper ${FULL}>x</A>`,
    "link behind a quoted >": `<p title="a>b"><a title=">" href="${o}/leak-quoted" ${FULL}>x</a></p>`,
    "base and a relative link": `<base href="${o}/"><a href="leak-base" ${FULL}>x</a>`,
    area: `<img usemap="#m" ${FULL}><map name="m"><area shape="default" href="${o}/leak-area"></map>`,
    "svg link": `<svg ${FULL}><a href="${o}/leak-svg"><rect width="999" height="999"/></a></svg>`,
    form: `<form action="${o}/leak-form"><button ${FULL}>x</button></form>`,
    refresh: `<meta http-equiv="refresh" content="0;url=${o}/leak-refresh">`,
    script: `<script>parent.postMessage('ran','*')</script>`,
    handler: `<p onclick="parent.postMessage('ran','*')" ${FULL}>x</p>`,
    "handler on a second body": `<body onload="parent.postMessage('ran','*')">`,
    image: `<img src="${o}/leak-img">`,
    frame: `<iframe src="${o}/leak-frame"></iframe>`,
    "meta after a closed page": `</body></html><head><meta http-equiv="refresh" content="0;url=${o}/leak-late"></head>`,
    template: `<template><a href="${o}/leak-template">x</a></template>`,
  };
};

test("map tab in real Chrome at phone width", { skip: !CHROME && "no Chrome", timeout: 180000 }, async () => {
  const seen = [];
  let port = 0;
  let answer = () => ({ status: 404, body: "Not found" });
  const copy = (minutesAgo, html = HTML, received = minutesAgo) => ({
    status: 200,
    body: JSON.stringify({ received_at: new Date(Date.now() - received * 60000).toISOString(), map: { kind: "taskmap-screen", generated_at: new Date(Date.now() - minutesAgo * 60000).toISOString(), html } }),
  });
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    seen.push({ url: req.url, auth: req.headers.authorization || "" });
    if (u.pathname === "/factory/map") {
      const a = req.headers.authorization === "Bearer " + KEY ? answer() : { status: 404, body: "Not found" };
      if (a.hold) return void a.hold.push((b) => res.writeHead(b.status, { "content-type": "application/json" }).end(b.body));
      return void res.writeHead(a.status, { "content-type": "application/json" }).end(a.body);
    }
    if (u.pathname !== "/") return void res.writeHead(404).end("nf");
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8").replace(/<script src="([^"]+)"(?: defer)?><\/script>/g, (_, f) => {
      const code = fs.readFileSync(path.join(ROOT, f), "utf8").replaceAll("https://handoff-mcp.gooooerer.workers.dev/", `http://127.0.0.1:${port}/`);
      return `<script>${code.replace(/<\/script/g, "<\\/script")}</script>`;
    });
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mp-chrome-"));
  const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
  let ws;
  try {
    let list;
    for (let i = 0; i < 80 && !list; i++) {
      try {
        const dport = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
        list = await (await fetch(`http://127.0.0.1:${dport}/json/list`)).json();
      } catch {
        await sleep(250);
      }
    }
    assert.ok(list, "Chrome started");
    ws = new WebSocket(list.find((t) => t.type === "page").webSocketDebuggerUrl);
    await new Promise((r) => (ws.onopen = r));
    let id = 0;
    const pend = new Map();
    const frames = new Set(); // sandbox の枠は別の相手なので、押す時はその枠へ直に送る（親へ送っても届かない）
    ws.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.method === "Target.attachedToTarget" && d.params.targetInfo.type === "iframe") frames.add(d.params.sessionId);
      if (d.method === "Target.detachedFromTarget") frames.delete(d.params.sessionId);
      if (d.id && pend.has(d.id)) (pend.get(d.id)(d), pend.delete(d.id));
    };
    const send = (method, params = {}, sessionId) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
    const ev = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
    const until = async (expression, what) => {
      for (let i = 0; i < 60; i++) {
        if (await ev(expression)) return;
        await sleep(100);
      }
      assert.fail(what + "：" + (await ev("document.querySelector('.mp-panel').innerText")));
    };
    await send("Page.enable");
    await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const open = async (hash) => {
      await send("Page.navigate", { url: "about:blank" });
      await send("Page.navigate", { url: `http://127.0.0.1:${port}/${hash}` });
      await sleep(300);
      await until("!!document.querySelector('.tab[data-view=map]')", "the tab is there");
      await ev("window.__msg=[];addEventListener('message',e=>__msg.push(e.data))");
    };
    const tap = (view) => ev(`document.querySelector('.tab[data-view=${view}]').click()`);
    const at = () => ev("(()=>{const e=document.querySelector('.mp-at');return e.hidden?'':(e.classList.contains('old')?'OLD ':'')+e.textContent})()");
    const msg = () => ev("(()=>{const e=document.querySelector('.mp-msg');return e.hidden?'':e.textContent})()");
    const maps = () => seen.filter((s) => s.url.startsWith("/factory/map"));
    const HAS = "!!document.querySelector('.mp-frame')";

    await open("");
    await tap("map");
    assert.equal(await msg(), "鍵つきのブックマークで開くと出ます。");
    assert.equal(maps().length, 0, "nothing is fetched without a key");
    assert.equal(await ev(HAS), false);

    answer = () => copy(3);
    await open("#graph=wrong-key-0123456789");
    await tap("map");
    await until("document.querySelector('.mp-msg').textContent.includes('鍵が違います')", "a wrong key says so");
    assert.equal(await ev(HAS), false);

    await open("#graph=" + KEY);
    const n = maps().length;
    await sleep(300);
    assert.equal(maps().length, n, "nothing before the tab is opened");
    await tap("map");
    await until(HAS, "the copy is shown");
    assert.match(await at(), /^\d+\/\d+ \d\d:\d\d の写し（3 分前）$/);
    const attrs = JSON.parse(await ev("(()=>{const f=document.querySelector('.mp-frame');return JSON.stringify([f.getAttribute('sandbox'),f.getAttribute('src'),f.getAttribute('srcdoc')])})()"));
    assert.equal(attrs[0], "", "nothing is allowed");
    assert.equal(attrs[1], null);
    assert.ok(!attrs[2].includes(KEY) && attrs[2].includes("default-src 'none'; style-src 'unsafe-inline'") && attrs[2].indexOf("Content-Security-Policy") < attrs[2].indexOf(HTML.slice(0, 20)));
    assert.equal(await ev("document.documentElement.scrollWidth<=390&&Math.round(document.querySelector('.mp-frame').getBoundingClientRect().width)"), 390, "no sideways scroll");
    assert.ok((await ev("document.querySelector('.mp-frame').getBoundingClientRect().height")) > 500, "the copy has most of the screen");
    if (process.env.MAP_SHOT) {
      await sleep(500);
      fs.writeFileSync(process.env.MAP_SHOT, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).result.data, "base64"));
    }

    const back = () => ev("document.dispatchEvent(new Event('visibilitychange'))");
    answer = () => ({ status: 500, body: "{}" });
    await back();
    await until("document.querySelector('.mp-at').textContent.includes('取り直せませんでした')", "a failure is told and the old copy stays");
    assert.equal(await ev(HAS), true);
    for (const [name, a] of [["old", copy(31)], ["received long ago", copy(-3, HTML, 95)], ["made long ago", copy(95, HTML, 0)]]) {
      answer = () => a;
      await back();
      await until("document.querySelector('.mp-at').classList.contains('old')", name + " is told as old");
      assert.match(await at(), /^OLD 古い写し：.*（(31 分前|1 時間 35 分前)）。Mac が止まっているか/);
      answer = () => copy(0);
      await back();
      await until("!document.querySelector('.mp-at').classList.contains('old')", "a new copy is not");
    }
    // 出したまま時間だけがたつ
    await ev("window.__now=Date.now;Date.now=()=>__now()+31*60000");
    answer = () => ({ status: 500, body: "{}" });
    await back();
    assert.match(await at(), /^OLD 古い写し/, "time alone makes it old");
    await ev("Date.now=__now");

    // 写しの style が外を読もうとしても、CSP で出ない
    answer = () => copy(0, HTML + CSS(port));
    await back();
    await until("document.querySelector('.mp-frame').srcdoc.includes('leak-css')", "the copy with outside styles is in");
    await sleep(1000);
    assert.deepEqual(seen.filter((s) => s.url.startsWith("/leak")), [], "no style loaded anything outside");

    // 見せられない物が在る写しは、枠に入れない。画面の真ん中を実際に押しても、何も出ない
    const press = async () => {
      for (const to of [undefined, ...frames]) for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: 90, y: 200, button: "left", clickCount: 1 }, to);
    };
    for (const [name, html] of Object.entries(BAD(port))) {
      answer = () => copy(0, HTML + html);
      await open("#graph=" + KEY);
      await tap("map");
      await until("!document.querySelector('.mp-msg').hidden&&!document.querySelector('.mp-msg').textContent.includes('取っています')||" + HAS, name + ": an answer");
      await sleep(400);
      await press();
      await sleep(400);
      assert.deepEqual(seen.filter((s) => s.url.startsWith("/leak")), [], name + ": nothing goes outside when it is pressed");
      assert.deepEqual(await ev("__msg"), [], name + ": nothing ran");
      assert.equal(await ev(HAS), false, name + ": the copy is not shown");
      assert.match(await msg(), /見せられない物/, name);
    }

    // 時刻：形が違う物は出さない。先の時刻は、新しいと言わない
    const iso = (min) => new Date(Date.now() + min * 60000).toISOString();
    const timed = (received_at, generated_at) => ({ status: 200, body: JSON.stringify({ received_at, map: { kind: "taskmap-screen", generated_at, html: HTML } }) });
    const local = iso(9 * 60 - 1).slice(0, 19);
    for (const [name, v] of [["no zone", local], ["a number", Date.now()], ["a year", 2027], ["a list", [iso(-1)]], ["null", null], ["another zone form", local + "+09:00"], ["a day only", iso(0).slice(0, 10)], ["a day that is not", "2026-02-31T00:00:00.000Z"], ["empty", ""]]) {
      for (const a of [timed(v, iso(0)), timed(iso(0), v)]) {
        answer = () => a;
        await open("#graph=" + KEY);
        await tap("map");
        await until("document.querySelector('.mp-msg').textContent.includes('取れませんでした')", "time as " + name + " is refused");
        assert.equal(await ev(HAS), false, name);
      }
    }
    await open("#graph=" + KEY);
    for (const [ahead, old] of [[1, false], [3, true], [600, true]]) {
      answer = () => timed(iso(ahead), iso(ahead));
      await tap("map");
      await until(`document.querySelector('.mp-at').textContent.includes('${old ? "時刻が合いません" : "1 分以内"}')`, ahead + " min ahead");
      assert.equal(await ev("document.querySelector('.mp-at').classList.contains('old')"), old, ahead + " min ahead");
      assert.equal(/分以内|分前/.test(await at()), !old, await at());
    }

    // 遅い返答：後の取得が勝つ。離れた後・鍵が消えた後は、何も書き換えない
    const hold = [];
    const text = () => ev("(()=>{const f=document.querySelector('.mp-frame');return f?f.srcdoc:''})()");
    const held = async (n, what) => { for (let i = 0; i < 40 && hold.length < n; i++) await sleep(50); assert.equal(hold.length, n, what); };
    answer = () => ({ hold });
    await open("#graph=" + KEY);
    await tap("map");
    await held(1, "the first is waiting");
    answer = () => copy(1, "<p>後の写し</p>");
    await back();
    await until("(document.querySelector('.mp-frame')||{srcdoc:''}).srcdoc.includes('後の写し')", "a newer request is not thrown away while one waits");
    hold[0](copy(0, "<p>遅れた写し</p>"));
    await sleep(300);
    assert.ok((await text()).includes("後の写し") && !(await at()).includes("替える"), "the late answer changes nothing");

    answer = () => ({ hold });
    await back();
    await held(2, "one is waiting again");
    await tap("tasks");
    hold[1](copy(0, "<p>離れた後の写し</p>"));
    await sleep(300);
    assert.ok(!(await text()).includes("離れた後"), "an answer after leaving changes nothing");

    answer = () => copy(1, "<p>後の写し</p>");
    await tap("map");
    await until(HAS, "shown again");
    answer = () => ({ hold });
    await back();
    await held(3, "one is waiting");
    const before = maps().length;
    await ev("location.hash=''");
    await until("!" + HAS + "&&document.querySelector('.mp-msg').textContent.includes('鍵つき')", "without the key the copy is gone at once");
    hold[2](copy(0, "<p>鍵が消えた後の写し</p>"));
    await sleep(300);
    assert.equal(await ev(HAS), false, "and an answer after that does not bring it back");
    assert.equal(maps().length, before, "nothing is fetched without a key");
    answer = () => copy(1);
    await ev(`location.hash='graph=${KEY}'`);
    await until(HAS, "the key back brings it back");
    await tap("tasks");
    await ev("location.hash=''");
    await sleep(100);
    assert.equal(await ev(HAS), false, "also while another tab is open");

    // 固まった取得は、時間で切れて「もう一度」が出る（20 秒の時計だけを早める）
    answer = () => ({ hold });
    await open("#graph=" + KEY);
    await ev("window.__st=setTimeout;window.setTimeout=(f,ms,...a)=>__st(f,ms===20000?300:ms,...a)");
    await tap("map");
    await until("document.querySelector('.mp-msg').textContent.includes('取れませんでした')", "a stuck request ends by itself");
    answer = () => copy(1);
    await ev("document.querySelector('.mp-msg .mp-b').click()");
    await until(HAS, "and もう一度 works");

    const visible = "JSON.stringify([...document.querySelectorAll('#stream,.tg-panel,.ch-panel,.cg-panel,.au-panel,.fx-panel,.mp-panel')].filter(e=>e.offsetParent!==null||e.getClientRects().length).map(e=>e.id==='stream'?'stream':e.className.split(' ')[0]))";
    for (const v of JSON.parse(await ev("JSON.stringify([...document.querySelectorAll('.tab')].map(t=>t.dataset.view))"))) {
      if (v === "map") continue;
      await tap(v);
      await sleep(80);
      const there = JSON.parse(await ev(visible));
      assert.ok(there.length === 1 && there[0] !== "mp-panel", v + ": " + there);
      await tap("map");
      await sleep(80);
      assert.deepEqual(JSON.parse(await ev(visible)), ["mp-panel"], v + " → map");
    }
    await ev("window.load('- [ ] x')");
    await sleep(80);
    assert.deepEqual(JSON.parse(await ev(visible)), ["stream"], "a screen changed without a tab puts the map away");

    assert.ok(maps().every((s) => s.url === "/factory/map" && /^Bearer /.test(s.auth)), "the key only in Authorization");
    assert.ok(!seen.some((s) => s.url.includes(KEY)), "the key is in no URL");
  } finally {
    try { ws && ws.close(); } catch {}
    const exited = new Promise((r) => chrome.once("exit", r));
    chrome.kill();
    await Promise.race([exited, sleep(5000)]);
    server.close();
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
});

test("map-tab.js holds no copy, no key, and none of the things it must not use", () => {
  const src = fs.readFileSync(path.join(ROOT, "map-tab.js"), "utf8");
  const code = src.replace(/^\s*\/\/.*$/gm, "");
  assert.ok(!/localStorage|sessionStorage|console\.|innerHTML|allow-|postMessage|document\.cookie/.test(code));
  assert.deepEqual(code.match(/https?:\/\/[^"'\s]+/g), ["https://handoff-mcp.gooooerer.workers.dev/factory/map"]);
});
