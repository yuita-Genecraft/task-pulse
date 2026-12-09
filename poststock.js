(function (root, factory) {
  if (typeof exports === "object" && typeof module !== "undefined") {
    module.exports = factory();
  } else if (typeof define === "function" && define.amd) {
    define([], factory);
  } else {
    root.PostStock = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this, function () {
  "use strict";

  const BEGIN_MARKER = "<!--TOKA_QUALIFIED_STOCK_V1_BEGIN-->";
  const END_MARKER = "<!--TOKA_QUALIFIED_STOCK_V1_END-->";
  const PICK_BEGIN_MARKER = "<!--TOKA_PICK_V1_BEGIN-->";
  const PICK_END_MARKER = "<!--TOKA_PICK_V1_END-->";
  const PICK_DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
  const PICK_URL_RE = /^https:\/\/[^\s]+$/;
  const VERIFIED_LABEL = "【検証済】";
  const ID_RE = /^[0-9a-f]{24}$/;
  const PS_ID_RE = /^ps[0-9]{2,}$/;
  const SHA_RE = /^[0-9a-f]{64}$/;
  const IMAGE_URL_RE = /^https:\/\/drive\.google\.com\/file\/d\/[a-zA-Z0-9_-]+\/view$/;

  function parse(text) {
    if (typeof text !== "string") return null;

    const lines = text.split(/\r?\n/);
    const beginIndices = [];
    const endIndices = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line === BEGIN_MARKER) beginIndices.push(i);
      if (line === END_MARKER) endIndices.push(i);
    }

    if (beginIndices.length === 0 && endIndices.length === 0) {
      return null;
    }

    if (beginIndices.length !== 1 || endIndices.length !== 1 || beginIndices[0] >= endIndices[0]) {
      throw new Error("Malformed managed block markers: begin=" + beginIndices.length + ", end=" + endIndices.length);
    }

    const blockLines = lines.slice(beginIndices[0] + 1, endIndices[0]);
    const contentLines = blockLines.filter(l => l.trim().length > 0);
    if (contentLines.length !== 1) {
      throw new Error("Malformed managed block: singleline JSON payload required");
    }

    let payload;
    try {
      payload = JSON.parse(contentLines[0].trim());
    } catch (e) {
      throw new Error("Malformed JSON in managed block: " + e.message);
    }

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Malformed managed block: payload must be an object");
    }

    if (payload.version !== 1) {
      throw new Error("Unsupported managed block version: " + payload.version);
    }

    if (typeof payload.syncedAt !== "number" || !Number.isFinite(payload.syncedAt)) {
      throw new Error("Invalid or missing syncedAt in managed block");
    }

    if (!Array.isArray(payload.items)) {
      throw new Error("Malformed managed block: items must be an array");
    }

    const validItems = [];
    for (const item of payload.items) {
      if (
        !item ||
        typeof item !== "object" ||
        Array.isArray(item) ||
        typeof item.id !== "string" ||
        !ID_RE.test(item.id) ||
        (item.psId !== undefined && (typeof item.psId !== "string" || !PS_ID_RE.test(item.psId))) ||
        (item.state !== "qualified" && item.state !== "reserved") ||
        typeof item.frame !== "string" ||
        typeof item.body !== "string" ||
        typeof item.bodySha256 !== "string" ||
        !SHA_RE.test(item.bodySha256) ||
        typeof item.expiresAt !== "number" ||
        !Number.isFinite(item.expiresAt) ||
        item.expiresAt <= 0 ||
        typeof item.imageUrl !== "string" ||
        !IMAGE_URL_RE.test(item.imageUrl)
      ) {
        throw new Error("Invalid item in managed block");
      }

      const validItem = {
        id: item.id,
        frame: item.frame,
        state: item.state,
        body: item.body,
        bodySha256: item.bodySha256,
        expiresAt: item.expiresAt,
        imageUrl: item.imageUrl
      };
      if (item.psId !== undefined) {
        validItem.psId = item.psId;
      }
      if (item.verified === true && item.verifiedLabel === VERIFIED_LABEL) {
        validItem.verified = true;
      }
      if (item.expired === true) {
        validItem.expired = true;   // 送り側（toka_display）の印。表示は expiresAt と今の時刻で決める
      }

      validItems.push(validItem);
    }

    return {
      version: payload.version,
      syncedAt: payload.syncedAt,
      items: validItems
    };
  }

  function parsePick(text) {
    if (typeof text !== "string") return null;
    const lines = text.split(/\r?\n/);
    const begins = [];
    const ends = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line === PICK_BEGIN_MARKER) begins.push(i);
      if (line === PICK_END_MARKER) ends.push(i);
    }
    if (begins.length === 0 && ends.length === 0) return null;
    if (begins.length !== 1 || ends.length !== 1 || begins[0] >= ends[0]) {
      throw new Error("Malformed pick block markers: begin=" + begins.length + ", end=" + ends.length);
    }
    const content = lines.slice(begins[0] + 1, ends[0]).filter(l => l.trim().length > 0);
    if (content.length !== 1) {
      throw new Error("Malformed pick block: singleline JSON payload required");
    }
    let payload;
    try {
      payload = JSON.parse(content[0].trim());
    } catch (e) {
      throw new Error("Malformed JSON in pick block: " + e.message);
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Malformed pick block: payload must be an object");
    }
    if (payload.version !== 1) {
      throw new Error("Unsupported pick block version: " + payload.version);
    }
    if (typeof payload.syncedAt !== "number" || !Number.isFinite(payload.syncedAt)) {
      throw new Error("Invalid or missing syncedAt in pick block");
    }
    if (typeof payload.date !== "string" || !PICK_DATE_RE.test(payload.date)) {
      throw new Error("Invalid or missing date in pick block");
    }
    if (!Array.isArray(payload.items)) {
      throw new Error("Malformed pick block: items must be an array");
    }
    const items = [];
    for (const it of payload.items) {
      if (
        !it || typeof it !== "object" || Array.isArray(it) ||
        typeof it.id !== "string" || it.id.length === 0 ||
        typeof it.title !== "string" || it.title.length === 0 ||
        typeof it.claim !== "string" ||
        typeof it.src !== "string" ||
        typeof it.url !== "string" || (it.url !== "" && !PICK_URL_RE.test(it.url)) ||
        !Array.isArray(it.reasons) || !it.reasons.every(r => typeof r === "string") ||
        !(it.score === null || (typeof it.score === "number" && Number.isFinite(it.score)))
      ) {
        throw new Error("Invalid item in pick block");
      }
      items.push({ id: it.id, src: it.src, title: it.title, claim: it.claim, url: it.url, reasons: it.reasons.slice(), score: it.score });
    }
    return { version: 1, syncedAt: payload.syncedAt, date: payload.date, items: items };
  }

  function todayTokyo(nowSec) {
    const d = new Date((nowSec + 9 * 3600) * 1000);
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
  }

  function renderPickSection(state, options) {
    const doc = (options && options.document) || (typeof document !== "undefined" ? document : null);
    if (!doc) return null;
    const now = (options && typeof options.now === "number") ? options.now : Math.floor(Date.now() / 1000);

    const section = doc.createElement("div");
    section.className = "pick-section";
    const header = doc.createElement("div");
    header.className = "seclabel pick-header";
    const label = doc.createElement("span");
    header.appendChild(label);
    const ln = doc.createElement("span");
    ln.className = "ln";
    header.appendChild(ln);
    section.appendChild(header);

    if (!state || state.status === "absent") {
      label.textContent = "今日の候補";
      const msg = doc.createElement("div");
      msg.className = "pick-status-box";
      msg.textContent = "候補の表示は準備中";
      section.appendChild(msg);
      return section;
    }
    if (state.status === "error") {
      label.textContent = "今日の候補";
      const err = doc.createElement("div");
      err.className = "pick-error-box";
      err.textContent = "候補の読み込みエラー: " + (state.error || "データ取得に失敗しました");
      section.appendChild(err);
      return section;
    }

    const data = state.data || { items: [], date: "" };
    const items = Array.isArray(data.items) ? data.items : [];
    const stale = data.date !== todayTokyo(now);
    label.textContent = "今日の候補 " + data.date + "（" + items.length + "件）";
    if (stale) {
      const badge = doc.createElement("span");
      badge.className = "pick-stale";
      badge.textContent = "古い候補（今日の分ではありません）";
      header.insertBefore(badge, ln);
    }
    if (items.length === 0) {
      const empty = doc.createElement("div");
      empty.className = "pick-empty";
      empty.textContent = "今日の候補はありません（0件）";
      section.appendChild(empty);
      return section;
    }
    items.forEach((it, idx) => {
      const card = doc.createElement("div");
      card.className = "pick-card";
      card.dataset.id = it.id;
      const top = doc.createElement("div");
      top.className = "pick-top";
      const rank = doc.createElement("span");
      rank.className = "pick-rank";
      rank.textContent = (idx + 1) + "位";
      top.appendChild(rank);
      const src = doc.createElement("span");
      src.className = "pick-src";
      src.textContent = it.src + (it.score === null ? "" : "・" + it.score + "点");
      top.appendChild(src);
      card.appendChild(top);
      const title = doc.createElement("div");
      title.className = "pick-title";
      title.textContent = it.title;
      card.appendChild(title);
      if (it.claim) {
        const claim = doc.createElement("div");
        claim.className = "pick-claim";
        claim.textContent = it.claim;
        card.appendChild(claim);
      }
      const why = doc.createElement("div");
      why.className = "pick-reasons";
      why.textContent = "選定理由：" + (it.reasons.length ? it.reasons.join("／") : "（記録なし）");
      card.appendChild(why);
      if (it.url) {
        const actions = doc.createElement("div");
        actions.className = "pick-actions";
        const a = doc.createElement("a");
        a.className = "btn pick-link";
        a.href = it.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = "出どころを開く";
        actions.appendChild(a);
        card.appendChild(actions);
      }
      section.appendChild(card);
    });
    return section;
  }

  function formatDateTokyo(epochSec) {
    if (!epochSec || !Number.isFinite(epochSec)) return "";
    try {
      const d = new Date(epochSec * 1000);
      return new Intl.DateTimeFormat("ja-JP", {
        timeZone: "Asia/Tokyo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(d);
    } catch (e) {
      const d = new Date((epochSec + 9 * 3600) * 1000);
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, "0");
      const day = String(d.getUTCDate()).padStart(2, "0");
      const h = String(d.getUTCHours()).padStart(2, "0");
      const min = String(d.getUTCMinutes()).padStart(2, "0");
      return y + "/" + m + "/" + day + " " + h + ":" + min;
    }
  }

  function copyToClipboard(text, doc) {
    if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, () => false);
    }
    try {
      const d = doc || (typeof document !== "undefined" ? document : null);
      if (!d) return Promise.resolve(false);
      const ta = d.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      d.body.appendChild(ta);
      ta.select();
      const ok = d.execCommand ? d.execCommand("copy") : false;
      d.body.removeChild(ta);
      return Promise.resolve(ok);
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function renderCard(item, doc) {
    const card = doc.createElement("div");
    card.className = "poststock-card" + (item.state === "reserved" ? " reserved" : "");
    card.dataset.id = item.id;

    const top = doc.createElement("div");
    top.className = "poststock-top";

    if (item.verified === true) {
      const verified = doc.createElement("span");
      verified.className = "poststock-verified";
      verified.textContent = VERIFIED_LABEL;
      top.appendChild(verified);
    }

    const ps = doc.createElement("span");
    ps.className = "poststock-ps";
    ps.textContent = item.psId ? item.psId.toUpperCase() : "採番待ち";
    top.appendChild(ps);

    const frame = doc.createElement("span");
    frame.className = "poststock-frame";
    frame.textContent = item.frame;
    top.appendChild(frame);

    const exp = doc.createElement("span");
    exp.className = "poststock-exp";
    exp.textContent = "期限 " + formatDateTokyo(item.expiresAt);
    top.appendChild(exp);

    card.appendChild(top);

    const body = doc.createElement("div");
    body.className = "poststock-body";
    body.textContent = item.body;
    card.appendChild(body);

    const actions = doc.createElement("div");
    actions.className = "poststock-actions";

    const copyBtn = doc.createElement("button");
    copyBtn.className = "btn poststock-copy-btn";
    copyBtn.type = "button";
    copyBtn.textContent = "本文をコピー";
    copyBtn.addEventListener("click", () => {
      copyToClipboard(item.body, doc).then(ok => {
        copyBtn.textContent = ok ? "コピー完了" : "コピー失敗";
        if (typeof setTimeout === "function") {
          setTimeout(() => {
            copyBtn.textContent = "本文をコピー";
          }, 2000);
        }
      });
    });
    actions.appendChild(copyBtn);

    const driveLink = doc.createElement("a");
    driveLink.className = "btn poststock-img-link";
    driveLink.href = item.imageUrl;
    driveLink.target = "_blank";
    driveLink.rel = "noopener noreferrer";
    driveLink.textContent = "画像を開く（Drive）";
    actions.appendChild(driveLink);

    card.appendChild(actions);
    return card;
  }

  // 期限切れの未投稿稿の参照表示（設計 §4）：件数・選べる完成稿・予約済みには入れない。投稿に使う操作（本文をコピー）は付けず、題（本文の1行目）を開くと本文が読める。
  function renderReferenceCard(item, doc) {
    const card = doc.createElement("div");
    card.className = "poststock-ref";
    card.dataset.id = item.id;

    const details = doc.createElement("details");
    const summary = doc.createElement("summary");
    const ps = doc.createElement("span");
    ps.className = "poststock-ps";
    ps.textContent = item.psId ? item.psId.toUpperCase() : "採番待ち";
    summary.appendChild(ps);
    const first = String(item.body).split(/\r?\n/).find(l => l.trim() !== "") || "";
    const title = doc.createElement("span");
    title.className = "poststock-ref-title";
    title.textContent = " " + (first.length > 60 ? first.slice(0, 60) + "…" : first);
    summary.appendChild(title);
    const exp = doc.createElement("span");
    exp.className = "poststock-exp";
    exp.textContent = " 期限切れ " + formatDateTokyo(item.expiresAt);
    summary.appendChild(exp);
    details.appendChild(summary);

    const body = doc.createElement("div");
    body.className = "poststock-body";
    body.textContent = item.body;
    details.appendChild(body);
    card.appendChild(details);
    return card;
  }

  function renderSection(state, options) {
    const doc = (options && options.document) || (typeof document !== "undefined" ? document : null);
    if (!doc) return null;

    const now = (options && typeof options.now === "number") ? options.now : Math.floor(Date.now() / 1000);
    const onReload = options && typeof options.onReload === "function" ? options.onReload : null;

    const section = doc.createElement("div");
    section.className = "poststock-section";

    if (!state || state.status === "absent") {
      const header = doc.createElement("div");
      header.className = "seclabel poststock-header";
      header.innerHTML = '<span>選べる完成稿</span><span class="ln"></span>';
      if (onReload) {
        const reloadBtn = doc.createElement("button");
        reloadBtn.className = "btn";
        reloadBtn.textContent = "再読込";
        reloadBtn.addEventListener("click", onReload);
        header.appendChild(reloadBtn);
      }
      section.appendChild(header);

      const msg = doc.createElement("div");
      msg.className = "poststock-status-box";
      msg.textContent = "完成稿の表示は準備中";
      section.appendChild(msg);
      return section;
    }

    if (state.status === "error") {
      const header = doc.createElement("div");
      header.className = "seclabel poststock-header";
      header.innerHTML = '<span>選べる完成稿</span><span class="ln"></span>';
      if (onReload) {
        const reloadBtn = doc.createElement("button");
        reloadBtn.className = "btn";
        reloadBtn.textContent = "再読込";
        reloadBtn.addEventListener("click", onReload);
        header.appendChild(reloadBtn);
      }
      section.appendChild(header);

      const err = doc.createElement("div");
      err.className = "poststock-error-box";
      err.textContent = "完成稿の読み込みエラー: " + (state.error || "データ取得に失敗しました");
      section.appendChild(err);
      return section;
    }

    const items = (state.data && Array.isArray(state.data.items)) ? state.data.items : [];
    const activeItems = items.filter(it => it.expiresAt > now);
    const availableItems = activeItems.filter(it => it.state === "qualified");
    const reservedItems = activeItems.filter(it => it.state === "reserved");

    const header = doc.createElement("div");
    header.className = "seclabel poststock-header";
    header.innerHTML = '<span>選べる完成稿 ' + availableItems.length + '本／目標3本</span><span class="ln"></span>';
    if (onReload) {
      const reloadBtn = doc.createElement("button");
      reloadBtn.className = "btn";
      reloadBtn.textContent = "再読込";
      reloadBtn.addEventListener("click", onReload);
      header.appendChild(reloadBtn);
    }
    section.appendChild(header);

    if (availableItems.length === 0) {
      const empty = doc.createElement("div");
      empty.className = "poststock-empty";
      empty.textContent = "現在利用可能な完成稿はありません（0本）";
      section.appendChild(empty);
    } else {
      for (const item of availableItems) {
        section.appendChild(renderCard(item, doc));
      }
    }

    if (reservedItems.length > 0) {
      const resLabel = doc.createElement("div");
      resLabel.className = "seclabel";
      resLabel.innerHTML = '<span>予約済み</span><span class="cnt">' + reservedItems.length + '</span><span class="ln"></span>';
      section.appendChild(resLabel);

      for (const item of reservedItems) {
        section.appendChild(renderCard(item, doc));
      }
    }

    // 同じ id は1回にまとめる（重なった時は期限の新しい方）
    const expiredById = new Map();
    for (const it of items) {
      if (it.expiresAt > now) continue;
      const prev = expiredById.get(it.id);
      if (!prev || it.expiresAt > prev.expiresAt) expiredById.set(it.id, it);
    }
    const expiredItems = Array.from(expiredById.values())
      .sort((x, y) => (y.expiresAt - x.expiresAt) || (x.id < y.id ? -1 : 1));
    if (expiredItems.length > 0) {
      const refLabel = doc.createElement("div");
      refLabel.className = "seclabel poststock-ref-label";
      refLabel.innerHTML = '<span>期限切れ・参照用</span><span class="cnt">' + expiredItems.length + '</span><span class="ln"></span>';
      section.appendChild(refLabel);
      const note = doc.createElement("div");
      note.className = "poststock-ref-note";
      note.textContent = "投稿には使えません（選べる完成稿の本数・予約には入りません）。読むだけです。";
      section.appendChild(note);
      for (const item of expiredItems) {
        section.appendChild(renderReferenceCard(item, doc));
      }
    }

    return section;
  }

  return {
    BEGIN_MARKER,
    END_MARKER,
    VERIFIED_LABEL,
    ID_RE,
    PS_ID_RE,
    SHA_RE,
    IMAGE_URL_RE,
    parse,
    parsePick,
    renderPickSection,
    PICK_BEGIN_MARKER,
    PICK_END_MARKER,
    formatDateTokyo,
    copyToClipboard,
    renderCard,
    renderReferenceCard,
    renderSection
  };
});
