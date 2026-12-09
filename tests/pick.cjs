const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");
const PostStock = require("../poststock.js");

const NOW = 1796800000; // 2026-12-09 JST
const DAY = "2026-12-09";

function block(payload) {
  return ["<!--TOKA_PICK_V1_BEGIN-->", JSON.stringify(payload), "<!--TOKA_PICK_V1_END-->"].join("\n");
}
function item(i, extra) {
  return Object.assign({
    id: "radar-0" + i, src: "radar", title: "題" + i + " <b>x</b>", claim: "要旨" + i,
    url: "https://example.com/" + i, reasons: ["広さ0.65×鮮度0.2", "状況で書ける+15"], score: 28 - i
  }, extra || {});
}
function payload(items, extra) {
  return Object.assign({ version: 1, syncedAt: NOW, date: DAY, items }, extra || {});
}

describe("TOKA_PICK_V1 parse and render", () => {
  test("1. no block = null; valid block parsed with exact fields", () => {
    assert.equal(PostStock.parsePick("# 手で積んだ\n- x"), null);
    assert.equal(PostStock.parsePick(undefined), null);
    const p = PostStock.parsePick("# h\n\n" + block(payload([item(1), item(2, { url: "", score: null })])) + "\n");
    assert.equal(p.date, DAY);
    assert.equal(p.items.length, 2);
    assert.equal(p.items[0].title, "題1 <b>x</b>");
    assert.deepEqual(p.items[0].reasons, ["広さ0.65×鮮度0.2", "状況で書ける+15"]);
    assert.equal(p.items[1].score, null);
    assert.equal(p.items[1].url, "");
  });

  test("2. malformed blocks are errors, not 0 items", () => {
    const bad = [
      "<!--TOKA_PICK_V1_BEGIN-->\n{}\n",
      "<!--TOKA_PICK_V1_END-->\n",
      block(payload([])) + "\n" + block(payload([])),
      "<!--TOKA_PICK_V1_END-->\n{}\n<!--TOKA_PICK_V1_BEGIN-->",
      "<!--TOKA_PICK_V1_BEGIN-->\n{bad\n<!--TOKA_PICK_V1_END-->",
      "<!--TOKA_PICK_V1_BEGIN-->\n{}\n{}\n<!--TOKA_PICK_V1_END-->",
      block(payload([], { version: 2 })),
      block(payload([], { date: "12/09" })),
      block(payload([], { syncedAt: "x" })),
      block(payload("nope")),
      block(payload([item(1, { url: "javascript:alert(1)" })])),
      block(payload([item(1, { url: "http://insecure.example" })])),
      block(payload([item(1, { title: "" })])),
      block(payload([item(1, { reasons: "x" })])),
      block(payload([item(1, { score: "28" })])),
      block(payload([null]))
    ];
    for (const t of bad) assert.throws(() => PostStock.parsePick(t), /pick block|Invalid item|Unsupported/, t.slice(0, 60));
  });

  test("3. render: cards with rank, reasons, https link only, textContent (no HTML)", () => {
    const dom = new JSDOM("<!doctype html><body></body>");
    const doc = dom.window.document;
    const state = { status: "ready", data: PostStock.parsePick(block(payload([item(1), item(2, { url: "" })]))), error: null };
    const sec = PostStock.renderPickSection(state, { document: doc, now: NOW });
    doc.body.appendChild(sec);
    const cards = sec.querySelectorAll(".pick-card");
    assert.equal(cards.length, 2);
    assert.match(sec.querySelector(".pick-header").textContent, /今日の候補 2026-12-09（2件）/);
    assert.equal(sec.querySelector(".pick-stale"), null);
    assert.equal(cards[0].querySelector(".pick-rank").textContent, "1位");
    assert.equal(cards[0].querySelector(".pick-title").textContent, "題1 <b>x</b>");
    assert.equal(cards[0].querySelector(".pick-title b"), null);
    assert.equal(cards[0].querySelector(".pick-reasons").textContent, "選定理由：広さ0.65×鮮度0.2／状況で書ける+15");
    const a = cards[0].querySelector("a.pick-link");
    assert.equal(a.getAttribute("href"), "https://example.com/1");
    assert.equal(a.getAttribute("rel"), "noopener noreferrer");
    assert.equal(cards[1].querySelector("a"), null);
    dom.window.close();
  });

  test("4. absent / error / empty / stale states are shown, never read as a silent 0", () => {
    const dom = new JSDOM("<!doctype html><body></body>");
    const doc = dom.window.document;
    const r = (st, now) => PostStock.renderPickSection(st, { document: doc, now: now === undefined ? NOW : now });
    assert.match(r({ status: "absent", data: null, error: null }).textContent, /候補の表示は準備中/);
    assert.match(r({ status: "error", data: null, error: "boom" }).textContent, /候補の読み込みエラー: boom/);
    const empty = r({ status: "ready", data: PostStock.parsePick(block(payload([]))), error: null });
    assert.match(empty.textContent, /今日の候補はありません（0件）/);
    const old = r({ status: "ready", data: PostStock.parsePick(block(payload([item(1)]))), error: null }, NOW + 86400);
    assert.ok(old.querySelector(".pick-stale"));
    assert.match(old.querySelector(".pick-stale").textContent, /古い候補/);
    dom.window.close();
  });

  test("5. integration: index.html shows the pick section next to the stock section; a broken pick block does not hide the stock", async () => {
    const htmlPath = path.join(__dirname, "..", "index.html");
    let html = fs.readFileSync(htmlPath, "utf8");
    html = html.replace(/<script\s+src="([^"]+)"(?:\s+defer)?\s*><\/script>/g, (_, src) => {
      try { return `<script>${fs.readFileSync(path.join(__dirname, "..", src), "utf8").replace(/<\/script/g, "<\\/script")}</script>`; } catch { return ""; }
    });
    const stock = [
      "<!--TOKA_QUALIFIED_STOCK_V1_BEGIN-->",
      JSON.stringify({ version: 1, syncedAt: NOW, items: [{ id: "1234567890abcdef12345678", psId: "ps50", frame: "技", state: "qualified", body: "完成稿の本文", bodySha256: "0".repeat(64), expiresAt: Math.floor(Date.now() / 1000) + 86400, imageUrl: "https://drive.google.com/file/d/X/view" }] }),
      "<!--TOKA_QUALIFIED_STOCK_V1_END-->"
    ].join("\n");
    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    async function run(text) {
      const dom = new JSDOM(html, {
        runScripts: "dangerously", url: "https://example.com/index.html",
        beforeParse(window) {
        if (!window.indexedDB) {
          window.indexedDB = {
            open: () => {
              const req = {
                result: {
                  createObjectStore: () => ({ createIndex: () => {} }),
                  transaction: () => ({
                    objectStore: () => ({
                      get: () => ({ onsuccess: null }),
                      put: () => ({ onsuccess: null }),
                      getAll: () => ({ onsuccess: null })
                    })
                  })
                },
                onsuccess: null, onerror: null, onupgradeneeded: null,
                addEventListener: () => {}, removeEventListener: () => {}
              };
              setTimeout(() => { if (req.onsuccess) req.onsuccess({ target: req }); }, 0);
              return req;
            }
          };
        }
          window.fetch = (url) => String(url).includes("pub/poststock")
            ? Promise.resolve({ ok: true, status: 200, text: async () => text })
            : Promise.resolve({ ok: false, status: 404, text: async () => "" });
        }
      });
      const doc = dom.window.document;
      Array.from(doc.querySelectorAll(".tab")).find(t => t.dataset.view === "standby").click();
      const start = Date.now();
      while (Date.now() - start < 2000) {
        if (doc.querySelector(".pick-section .pick-card, .pick-section .pick-error-box")) break;
        await new Promise(r => setTimeout(r, 20));
      }
      return { dom, doc };
    }
    const ok = await run("# h\n\n" + stock + "\n\n" + block(payload([item(1)], { date: today })));
    try {
      const stream = ok.doc.getElementById("stream");
      assert.ok(stream.querySelector(".poststock-card"), "stock card still shown");
      assert.equal(stream.querySelectorAll(".pick-card").length, 1);
      assert.equal(stream.querySelector(".pick-stale"), null);
      assert.equal(stream.querySelector(".pick-reasons").textContent.startsWith("選定理由："), true);
    } finally { ok.dom.window.close(); }
    const broken = await run("# h\n\n" + stock + "\n\n<!--TOKA_PICK_V1_BEGIN-->\n{bad\n<!--TOKA_PICK_V1_END-->\n");
    try {
      const stream = broken.doc.getElementById("stream");
      assert.ok(stream.querySelector(".poststock-card"), "stock card still shown when pick is malformed");
      assert.match(stream.querySelector(".pick-error-box").textContent, /候補の読み込みエラー/);
    } finally { broken.dom.window.close(); }
  });
});
