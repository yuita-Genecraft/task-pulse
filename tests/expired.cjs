const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const PostStock = require("../poststock.js");

const NOW = 1796800000;
const SHA = "a".repeat(64);
function it(n, state, expiresAt, body, extra) {
  return Object.assign({
    id: n.toString(16).padStart(24, "0"), frame: "あ", state, body, bodySha256: SHA, expiresAt,
    imageUrl: "https://drive.google.com/file/d/abc/view", psId: "ps" + (n + 70)
  }, extra || {});
}
function render(items) {
  const dom = new JSDOM("<!doctype html><body></body>");
  return PostStock.renderSection({ status: "ready", data: { version: 1, syncedAt: NOW, items } }, { document: dom.window.document, now: NOW });
}

describe("期限切れの未投稿稿の参照表示", () => {
  test("1. 期限切れは別の節に出る・本数と予約済みに混ざらない", () => {
    const sec = render([
      it(1, "qualified", NOW + 3600, "選べる稿\n本文"),
      it(2, "reserved", NOW + 3600, "予約の稿\n本文"),
      it(3, "reserved", NOW - 3600, "期限切れの題A\n本文A", { expired: true }),
      it(4, "qualified", NOW - 7200, "期限切れの題B\n本文B")
    ]);
    assert.match(sec.querySelector(".poststock-header").textContent, /選べる完成稿 1本／目標3本/);
    assert.equal(sec.querySelectorAll(".poststock-card").length, 2, "選べる1＋予約1だけがカード");
    const labels = Array.from(sec.querySelectorAll(".seclabel")).map(l => l.textContent);
    assert.ok(labels.some(t => /予約済み/.test(t) && /1/.test(t)));
    const ref = sec.querySelector(".poststock-ref-label");
    assert.ok(ref && /期限切れ・参照用/.test(ref.textContent) && /2/.test(ref.textContent));
    assert.equal(sec.querySelectorAll(".poststock-ref").length, 2);
  });

  test("2. 参照の稿は題で開いて本文が読める・投稿に使う操作（コピー）が無い", () => {
    const sec = render([it(3, "reserved", NOW - 3600, "期限切れの題A\n本文A", { expired: true })]);
    const card = sec.querySelector(".poststock-ref");
    assert.equal(card.querySelector("summary .poststock-ref-title").textContent.trim(), "期限切れの題A");
    assert.equal(card.querySelector(".poststock-body").textContent, "期限切れの題A\n本文A");
    assert.equal(card.querySelector("button"), null);
    assert.equal(sec.querySelector(".poststock-copy-btn"), null);
    assert.match(sec.querySelector(".poststock-ref-note").textContent, /投稿には使えません/);
  });

  test("3. 各稿は1回だけ（id 単位）・期限の新しい順", () => {
    const sec = render([it(5, "reserved", NOW - 100, "新しい期限切れ"), it(6, "reserved", NOW - 9000, "古い期限切れ")]);
    const ids = Array.from(sec.querySelectorAll(".poststock-ref")).map(e => e.dataset.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(ids, [(5).toString(16).padStart(24, "0"), (6).toString(16).padStart(24, "0")]);
  });

  test("3b. 同じ id が重なっても1回だけ（期限の新しい方）・期限内に同じ id があっても期限切れの節に出さない", () => {
    const dup = it(5, "reserved", NOW - 100, "同じ稿・新しい期限");
    const sec = render([it(5, "reserved", NOW - 9000, "同じ稿・古い期限"), dup, Object.assign({}, dup)]);
    const refs = sec.querySelectorAll(".poststock-ref");
    assert.equal(refs.length, 1);
    assert.equal(refs[0].querySelector(".poststock-body").textContent, "同じ稿・新しい期限");
    assert.match(sec.querySelector(".poststock-ref-label").textContent, /1/);
  });

  test("3c. 題は本文の最初の空でない行（先頭が空行でも題になる）", () => {
    const sec = render([it(6, "reserved", NOW - 5, "\n\n  \n実際の1行目\n2行目")]);
    assert.equal(sec.querySelector(".poststock-ref-title").textContent.trim(), "実際の1行目");
    assert.equal(sec.querySelector(".poststock-ref .poststock-body").textContent, "\n\n  \n実際の1行目\n2行目");
  });

  test("4. 期限切れが無ければ参照の節は出ない・0本でも空の表示は変わらない", () => {
    const sec = render([it(1, "qualified", NOW + 100, "選べる稿")]);
    assert.equal(sec.querySelector(".poststock-ref-label"), null);
    const empty = render([it(7, "reserved", NOW - 5, "期限切れだけ")]);
    assert.match(empty.querySelector(".poststock-header").textContent, /0本／目標3本/);
    assert.match(empty.querySelector(".poststock-empty").textContent, /利用可能な完成稿はありません/);
    assert.equal(empty.querySelectorAll(".poststock-ref").length, 1);
  });

  test("5. 本文は文字として出す（タグは解釈されない）・長い1行目は切る", () => {
    const sec = render([it(8, "reserved", NOW - 5, "<img src=x onerror=alert(1)>" + "あ".repeat(100))]);
    assert.equal(sec.querySelector(".poststock-ref img"), null);
    assert.ok(sec.querySelector(".poststock-ref-title").textContent.length <= 63);
  });

  test("6. parse は expired の印を持ち越し、信じない（時刻が決める）", () => {
    const text = ["<!--TOKA_QUALIFIED_STOCK_V1_BEGIN-->", JSON.stringify({ version: 1, syncedAt: NOW, items: [it(9, "reserved", NOW + 500, "まだ期限内", { expired: true })] }), "<!--TOKA_QUALIFIED_STOCK_V1_END-->"].join("\n");
    const d = PostStock.parse(text);
    assert.equal(d.items[0].expired, true);
    const dom = new JSDOM("<!doctype html><body></body>");
    const sec = PostStock.renderSection({ status: "ready", data: d }, { document: dom.window.document, now: NOW });
    assert.equal(sec.querySelectorAll(".poststock-ref").length, 0, "印があっても期限内なら参照には出さない");
  });
});
