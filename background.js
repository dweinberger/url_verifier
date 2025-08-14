// SPDX-License-Identifier: 0BSD
/* Real Domain — bright popup at cursor, click-to-dismiss, with toolbar test */

let exactRules = new Set();
let wildcardRules = new Set();
let exceptionRules = new Set();
const clickPos = new Map(); // key: `${tabId}:${frameId}` -> {x, y, ts}

const key = (tabId, frameId) => `${tabId}:${frameId}`;

async function loadPSL() {
  if (exactRules.size || wildcardRules.size || exceptionRules.size) return;
  try {
    const url = chrome.runtime.getURL("psl.dat");
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`PSL fetch failed: ${resp.status}`);
    const raw = await resp.text();
    parsePSL(raw);
    // console.log("[RD] PSL loaded");
  } catch (e) {
    console.error("[RD] PSL load error:", e);
  }
}

function parsePSL(raw) {
  exactRules.clear(); wildcardRules.clear(); exceptionRules.clear();
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim().toLowerCase();
    if (!s || s.startsWith("//")) continue;
    if (s.startsWith("!")) { exceptionRules.add(s.slice(1)); continue; }
    if (s.startsWith("*.")) { wildcardRules.add(s.slice(2)); continue; }
    exactRules.add(s);
  }
}

function matchingPublicSuffixLabels(host) {
  const h = host.split(":")[0].toLowerCase();
  const labels = h.split(".");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return 0;
  if (labels.some(p => p === "")) return 0;

  let bestLen = 0;
  for (let i = 0; i < labels.length; i++) {
    const cand = labels.slice(i).join(".");
    if (exactRules.has(cand)) bestLen = Math.max(bestLen, labels.length - i);
    if (i + 1 < labels.length) {
      const tail = labels.slice(i + 1).join(".");
      if (wildcardRules.has(tail)) bestLen = Math.max(bestLen, labels.length - i);
    }
    if (exceptionRules.has(cand)) bestLen = Math.max(bestLen, labels.length - i - 1);
  }
  return bestLen;
}

function computeETLDplusOne(host) {
  const h = host.split(":")[0].toLowerCase();
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return h;
  const labels = h.split(".");
  const psLen = matchingPublicSuffixLabels(h);
  if (psLen <= 0) return labels.length >= 2 ? labels.slice(-2).join(".") : h;
  if (labels.length <= psLen) return h;
  return labels.slice(-(psLen + 1)).join(".");
}

function unwrapRedirect(raw) {
  try {
    const u = new URL(raw);
    if (u.hostname.endsWith("google.com") && u.pathname === "/url") {
      return u.searchParams.get("q") || u.searchParams.get("url") || raw;
    }
    if (u.hostname.endsWith("safelinks.protection.outlook.com")) {
      return u.searchParams.get("url") || raw;
    }
    if (u.hostname.endsWith("urldefense.com")) {
      const up = u.searchParams.get("u");
      if (up) { try { return decodeURIComponent(up); } catch { return up; } }
    }
    if (u.hostname.includes(".mimecast.com")) {
      const up = u.searchParams.get("url");
      if (up) { try { return decodeURIComponent(up); } catch { return up; } }
    }
    return raw;
  } catch { return raw; }
}

function apexFromUrl(raw) {
  try {
    const real = unwrapRedirect(raw);
    const host = new URL(real).hostname;
    return { host, apex: computeETLDplusOne(host), real };
  } catch {
    return { host: "(invalid)", apex: "(invalid)", real: raw };
  }
}

// Fallback injection (bright, click/Esc to dismiss), clamped at coords
async function injectFallbackToast(tabId, frameId, text, coords) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: (msg, coords) => {
        function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
        let t = document.getElementById("__real_domain_toast");
        if (!t) {
          t = document.createElement("div");
          t.id = "__real_domain_toast";
          Object.assign(t.style, {
            position: "fixed",
            zIndex: "2147483647",
            background: "#fff36d",              // bright yellow
            color: "#000",
            border: "4px solid #c40000",        // thick red border
            boxShadow: "0 12px 28px rgba(0,0,0,0.45)",
            fontSize: "16px",
            fontWeight: "700",
            fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif",
            padding: "6px 10px",
            pointerEvents: "auto",
            cursor: "pointer",
            userSelect: "none",
            maxWidth: "80vw",
            left: "0px",
            top: "0px"
          });
          t.addEventListener("click", (e) => { e.stopPropagation(); t.remove(); }, { passive: true });
          if (!window.__RD_ESC_BOUND__) {
            window.__RD_ESC_BOUND__ = true;
            window.addEventListener("keydown", (e) => {
              if (e.key === "Escape") { const el = document.getElementById("__real_domain_toast"); if (el) el.remove(); }
            });
          }
          document.documentElement.appendChild(t);
        }
        t.textContent = msg;

        // Measure offscreen, then clamp above cursor
        t.style.left = "-10000px";
        t.style.top  = "-10000px";
        const rect = t.getBoundingClientRect();

        const vw = window.innerWidth, vh = window.innerHeight;
        const x = (coords && typeof coords.x === "number") ? coords.x : Math.round(vw / 2);
        const y = (coords && typeof coords.y === "number") ? coords.y : Math.round(vh / 2);

        const left = clamp(x, 6, vw - rect.width  - 6);
        const top  = clamp(y - rect.height - 10, 6, vh - rect.height - 6);

        t.style.left = left + "px";
        t.style.top  = top  + "px";
      },
      args: [text, coords || null]
    });
  } catch {
    // Can't inject into restricted pages
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await loadPSL();
  chrome.contextMenus.create({ id: "rd-show", title: "Show real domain", contexts: ["link"] });
  chrome.contextMenus.create({ id: "rd-about", title: "About / Credits…", contexts: ["action"] });
});

// Receive coords from content scripts
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "rd-ctx" && sender?.tab?.id != null && sender?.frameId != null) {
    clickPos.set(key(sender.tab.id, sender.frameId), { x: msg.x, y: msg.y, ts: msg.ts || Date.now() });
    sendResponse?.({ ok: true });
    return false;
  }
  return false;
});

// Right-click menu: compute & show near cursor (or fallback)
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "rd-about") {
    chrome.tabs.create({ url: chrome.runtime.getURL("about.html") });
    return;
  }
  if (!tab?.id || !info.linkUrl) return;

  await loadPSL();
  const { apex, real } = apexFromUrl(info.linkUrl);

  const coords = clickPos.get(key(tab.id, info.frameId)) || null;
  const payload = { type: "apexResult", apex, url: real, x: coords?.x, y: coords?.y, ts: coords?.ts };

  chrome.tabs.sendMessage(tab.id, payload, { frameId: info.frameId }, async () => {
    if (chrome.runtime.lastError) {
      await injectFallbackToast(tab.id, info.frameId, `real domain: ${apex}`, coords);
    }
  });
});

// Toolbar button: quick test — show real domain for current tab URL (centered)
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id || !tab.url) return;
  await loadPSL();
  const { apex } = apexFromUrl(tab.url);
  // Use center of viewport (no right-click coords)
  const payload = { type: "apexResult", apex, url: tab.url, x: Math.round(0.5 * 800), y: Math.round(0.5 * 600), ts: Date.now() };
  chrome.tabs.sendMessage(tab.id, payload, {}, async () => {
    if (chrome.runtime.lastError) {
      await injectFallbackToast(tab.id, 0, `real domain: ${apex}`, { x: Math.round(window.innerWidth/2)||400, y: Math.round(window.innerHeight/2)||300, ts: Date.now() });
    }
  });
});
