import sys, json
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8793"
ROUTES = ["command", "pipeline", "research", "universe", "trials", "account", "desk", "ops"]

JS = r"""
() => {
  const parse = (c) => {
    const m = c.match(/[\d.]+/g);
    if (!m) return {r:0,g:0,b:0,a:0};
    return {r:+m[0], g:+m[1], b:+m[2], a:m[3] === undefined ? 1 : +m[3]};
  };
  const lum = ({r,g,b}) => {
    const f = (v) => { v /= 255; return v <= .03928 ? v/12.92 : Math.pow((v+.055)/1.055, 2.4); };
    return .2126*f(r) + .7152*f(g) + .0722*f(b);
  };
  const blend = (fg, bg) => ({
    r: fg.r*fg.a + bg.r*(1-fg.a),
    g: fg.g*fg.a + bg.g*(1-fg.a),
    b: fg.b*fg.a + bg.b*(1-fg.a), a: 1});
  const bgOf = (el) => {
    let acc = null;
    for (let p = el; p; p = p.parentElement) {
      const c = parse(getComputedStyle(p).backgroundColor);
      if (c.a > 0.001) { acc = acc ? blend(acc, c) : c; if (acc.a > .99) return blend(acc, {r:255,g:255,b:255,a:1}); }
    }
    return acc ? blend(acc, {r:255,g:255,b:255,a:1}) : {r:255,g:255,b:255,a:1};
  };
  const ratio = (fg, bg) => {
    const a = lum(fg)+.05, b = lum(bg)+.05;
    return +(Math.max(a,b)/Math.min(a,b)).toFixed(2);
  };
  const sels = [
    ".navlist a[aria-current=page]", ".navlist a:not([aria-current=page])", ".navgroup",
    ".side-meta span", ".conn", ".conn[data-s=live]", ".ubtn", ".searchbtn",
    ".crumbs b", ".crumbs", ".sechead h1", ".sechead p", ".card>header h2",
    ".card>header .note", ".badge", ".badge.pass", ".badge.warn", ".badge.bad",
    ".badge.unknown", "td", "th", ".foot", ".pill", ".pill.down", ".hint",
    ".btn.primary", ".btn", ".chip", ".tag", ".say", ".note", ".log", ".kbd"
  ];
  const out = [];
  for (const sel of sels) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none" || !el.getClientRects().length) continue;
    const fg = parse(cs.color), bg = bgOf(el);
    const px = parseFloat(cs.fontSize), w = +cs.fontWeight;
    const large = px >= 24 || (px >= 18.66 && w >= 700);
    const done = {sel, px, w, ratio: ratio(blend(fg, bg), bg), need: large ? 3 : 4.5,
                  text: el.textContent.trim().slice(0, 32)};
    done.pass = done.ratio >= done.need;
    out.push(done);
  }
  return {theme: document.documentElement.dataset.theme, rows: out};
}
"""

with sync_playwright() as p:
    br = p.chromium.launch()
    pg = br.new_page(viewport={"width": 1440, "height": 900})
    pg.goto(BASE + "/#/command"); pg.wait_for_timeout(1200)
    for theme in ("dark", "light"):
        if theme == "light":
            pg.click("button[aria-label='switch to light theme']")
            pg.wait_for_timeout(500)
        merged = {}
        for r in ROUTES:
            pg.goto(BASE + "/#/" + r); pg.wait_for_timeout(900)
            d = pg.evaluate(JS)
            for row in d["rows"]:
                key = row["sel"]
                if key not in merged or row["ratio"] < merged[key]["ratio"]:
                    merged[key] = row
        rows = sorted(merged.values(), key=lambda x: x["ratio"])
        fails = [x for x in rows if not x["pass"]]
        print("THEME", theme, "selectors", len(rows), "fails", len(fails))
        for x in fails:
            print("  FAIL %-32s %5.2f (need %.1f) %4.1fpx %s  %r" %
                  (x["sel"], x["ratio"], x["need"], x["px"], x["w"], x["text"]))
        low = [x for x in rows if x["ratio"] < 6][:6]
        print("  lowest:", ", ".join("%s=%.2f" % (x["sel"], x["ratio"]) for x in low))
    br.close()
