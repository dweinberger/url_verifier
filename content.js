// SPDX-License-Identifier: 0BSD
/* Real Domain — bright popup at cursor, click/Esc to dismiss */

let toast;
let lastCtx = { x: null, y: null, ts: 0 };

// Record right-click coords and tell background
document.addEventListener("contextmenu", (e) => {
  const a = e.target && (e.target.closest ? e.target.closest("a[href]") : null);
  if (!a) return;
  lastCtx = { x: e.clientX, y: e.clientY, ts: Date.now() };
  try { chrome.runtime.sendMessage({ type: "rd-ctx", x: lastCtx.x, y: lastCtx.y, ts: lastCtx.ts }); } catch {}
}, true);

function ensureToast() {
  if (toast) return;
  toast = document.createElement("div");
  Object.assign(toast.style, {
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
    pointerEvents: "auto",              // allow click
    cursor: "pointer",
    userSelect: "none",
    maxWidth: "80vw",
    left: "0px",
    top: "0px"
  });
  toast.addEventListener("click", (e) => { e.stopPropagation(); toast.remove(); toast = null; }, { passive: true });
  if (!window.__RD_ESC_BOUND__) {
    window.__RD_ESC_BOUND__ = true;
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (toast) { toast.remove(); toast = null; }
        const fb = document.getElementById("__real_domain_toast");
        if (fb) fb.remove();
      }
    });
  }
  document.documentElement.appendChild(toast);
}

function showAtClamped(text, x, y) {
  ensureToast();
  toast.textContent = text;

  // Measure offscreen to get accurate size
  toast.style.left = "-10000px";
  toast.style.top  = "-10000px";
  const rect = toast.getBoundingClientRect();

  const vw = window.innerWidth, vh = window.innerHeight;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  // Position above cursor; clamp within viewport
  const left = clamp(x, 6, vw - rect.width  - 6);
  const top  = clamp(y - rect.height - 10, 6, vh - rect.height - 6);

  toast.style.left = left + "px";
  toast.style.top  = top  + "px";
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== "apexResult") return;

  const hasMsgPos = (typeof msg.x === "number" && typeof msg.y === "number");
  const freshMsg  = hasMsgPos && (Date.now() - (msg.ts || 0) < 5000);
  const freshCtx  = (Date.now() - lastCtx.ts) < 5000 && lastCtx.x != null && lastCtx.y != null;

  const text = `real domain: ${msg.apex}`;
  if (freshMsg) {
    showAtClamped(text, msg.x, msg.y);
  } else if (freshCtx) {
    showAtClamped(text, lastCtx.x, lastCtx.y);
  } else {
    showAtClamped(text, Math.round(window.innerWidth/2), Math.round(window.innerHeight/2));
  }
});
