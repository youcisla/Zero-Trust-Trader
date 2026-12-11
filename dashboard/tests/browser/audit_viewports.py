"""After-pass audit: all routes, seven widths, scroll-aware overflow checks."""
import json, os, sys
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8791"
OUT = sys.argv[2] if len(sys.argv) > 2 else r"C:\Users\Y.CHEHBOUB\PERSONAL__DO_NOT_TOUCH\Zero-Trust-Trader\docs\ui-review\after"
SHOTS = os.path.join(OUT, "shots")
os.makedirs(SHOTS, exist_ok=True)

ROUTES = ["command", "pipeline", "research", "universe", "trials", "account", "desk", "ops"]
VIEWPORTS = [
    ("w320", 320, 640), ("w390", 390, 844), ("w768", 768, 1024),
    ("w1024", 1024, 768), ("w1440", 1440, 900), ("w1920", 1920, 1080), ("w2560", 2560, 1440),
]

PROBE = r"""
() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const out = {viewport:{w:vw,h:vh},
    doc:{sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth,
         sh:document.documentElement.scrollHeight},
    body:getComputedStyle(document.body).fontSize, h1:null, sidebar:null, topbar:null,
    overflow:[], clipped:[], smallTargets:[], smallText:[], scrollers:[], cards:0, tables:0};

  const box = (el) => el.getBoundingClientRect();
  const name = (el) => {
    const id = el.id ? "#"+el.id : "";
    const cls = typeof el.className === "string" && el.className.trim()
      ? "."+el.className.trim().split(/\s+/).slice(0,2).join(".") : "";
    return el.tagName.toLowerCase()+id+cls;
  };
  const scrollAncestor = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1) return p;
    }
    return null;
  };

  const h1 = document.querySelector("h1");
  if (h1) { const r = box(h1); out.h1 = {text:h1.textContent.trim(), size:getComputedStyle(h1).fontSize,
    top:Math.round(r.top), visible:r.width>0 && r.height>0}; }
  const side = document.querySelector(".sidebar");
  if (side) { const r = box(side); out.sidebar = {w:Math.round(r.width), x:Math.round(r.x),
    visible:r.right > 0 && getComputedStyle(side).visibility !== "hidden"}; }
  const tb = document.querySelector(".topbar");
  if (tb) out.topbar = Math.round(box(tb).height);
  out.cards = document.querySelectorAll(".card").length;
  out.tables = document.querySelectorAll("table").length;

  for (const el of document.querySelectorAll("body *")) {
    const r = box(el);
    if (!r || r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    if (r.right < 0 || r.left > vw) continue;             // off-canvas by design
    const inScroller = scrollAncestor(el);
    if (r.right > vw + 1 && cs.position !== "fixed" && !inScroller) {
      out.overflow.push({el:name(el), left:Math.round(r.left), right:Math.round(r.right)});
    }
    if ((cs.overflowX === "hidden" || cs.overflowX === "clip") &&
        el.scrollWidth > el.clientWidth + 2 && !inScroller) {
      out.clipped.push({el:name(el), sw:el.scrollWidth, cw:el.clientWidth});
    }
    const fs = parseFloat(cs.fontSize);
    if (el.children.length === 0 && el.textContent.trim() && fs < 11) {
      out.smallText.push({el:name(el), px:fs, text:el.textContent.trim().slice(0,30)});
    }
  }
  for (const el of document.querySelectorAll("button, a[href], input, select, [role=button], [role=tab]")) {
    const r = box(el);
    if (!r || r.width === 0 || r.height === 0) continue;
    if (r.right < 0 || r.left > vw) continue;             // hidden skip link
    if (cs_hidden(el)) continue;
    if ((r.width < 24 || r.height < 24) && !el.closest("table")) {
      out.smallTargets.push({el:name(el), w:Math.round(r.width), h:Math.round(r.height),
        text:(el.innerText || el.getAttribute("aria-label") || "").trim().slice(0,25)});
    }
  }
  function cs_hidden(el) { return getComputedStyle(el).visibility === "hidden"; }
  for (const el of document.querySelectorAll("table")) {
    if (el.scrollWidth > el.clientWidth + 2) {
      out.scrollers.push({el:name(el), sw:el.scrollWidth, cw:el.clientWidth,
        tabIndex:el.tabIndex});
    }
  }
  const uniq = (a, k) => { const s = new Set(); return a.filter(x => { const v = k(x); if (s.has(v)) return false; s.add(v); return true; }); };
  out.overflow = uniq(out.overflow, x => x.el).slice(0, 20);
  out.clipped = uniq(out.clipped, x => x.el).slice(0, 20);
  out.smallText = uniq(out.smallText, x => x.el + x.px).slice(0, 20);
  out.smallTargets = uniq(out.smallTargets, x => x.el + x.text).slice(0, 30);
  return out;
}
"""

results = []
with sync_playwright() as p:
    browser = p.chromium.launch()
    for vp_name, w, h in VIEWPORTS:
        ctx = browser.new_context(viewport={"width": w, "height": h})
        page = ctx.new_page()
        console, errors, failed = [], [], []
        page.on("console", lambda m: console.append({"type": m.type, "text": m.text[:300]})
                if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: errors.append(str(e)[:500]))
        page.on("requestfailed", lambda r: failed.append({"url": r.url[:160], "err": r.failure}))
        for route in ROUTES:
            console.clear(); errors.clear(); failed.clear()
            page.goto(f"{BASE}/#/{route}", wait_until="load")
            page.wait_for_timeout(1400)
            probe = page.evaluate(PROBE)
            shot = os.path.join(SHOTS, f"{vp_name}-{route}.png")
            page.screenshot(path=shot)
            results.append({"route": route, "viewport": vp_name, "w": w, "h": h,
                            "probe": probe, "console": list(console),
                            "pageerrors": list(errors), "failedRequests": list(failed), "shot": shot})
        ctx.close()
    browser.close()

with open(os.path.join(OUT, "audit.json"), "w", encoding="utf-8") as f:
    json.dump(results, f, indent=1)

bad = 0
for r in results:
    q = r["probe"]
    hs = q["doc"]["sw"] - q["doc"]["cw"]
    side = q.get("sidebar") or {}
    h1size = (q.get("h1") or {}).get("size", "-")
    flags = len(q["overflow"]) + len(q["clipped"]) + len(q["smallTargets"]) + len(q["smallText"]) + len(r["pageerrors"]) + len(r["console"])
    bad += 1 if (hs or flags) else 0
    print(f'{r["viewport"]:6} {r["route"]:9} hs={hs:3} side={side.get("w",0) if side.get("visible") else 0:4} '
          f'h1={h1size} top={q["topbar"]} cards={q["cards"]:2} tbl={q["tables"]} '
          f'ovf={len(q["overflow"]):2} clip={len(q["clipped"]):2} tgt={len(q["smallTargets"]):2} '
          f'txt={len(q["smallText"]):2} scr={len(q["scrollers"])} err={len(r["pageerrors"])} con={len(r["console"])}')
print("rows with findings:", bad, "/", len(results))
