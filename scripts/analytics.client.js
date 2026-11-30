/* JobOps analytics client. Renders the data object embedded in the page; no libraries, no network.
   Design rule: pictures and tables first, words only where a number needs a label. */
(() => {
  const D = JSON.parse(document.getElementById("data").textContent), K = D.kpi, G = D.gauges;
  const NS = "http://www.w3.org/2000/svg";
  const GC = { A: "var(--a)", B: "var(--b)", C: "var(--c)", D: "var(--d)" };
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const short = (d) => { const p = d.split("-"); return MONTHS[+p[1] - 1] + " " + +p[2]; };
  const pct = (x) => Math.round(x * 100) + "%";
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- DOM helpers ---------- */
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) { if (k === "class") e.className = attrs[k]; else if (k === "html") e.innerHTML = attrs[k]; else if (k === "text") e.textContent = attrs[k]; else e.setAttribute(k, attrs[k]); }
    const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) return c.forEach(add); e.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c); };
    kids.forEach(add); return e;
  }
  function s(tag, attrs, ...kids) { const e = document.createElementNS(NS, tag); for (const k in attrs || {}) e.setAttribute(k, attrs[k]); kids.forEach((c) => c && e.appendChild(c)); return e; }
  const T = (txt, attrs) => { const e = s("text", attrs); e.textContent = txt; return e; };
  const svgBox = (w, hh, extra) => s("svg", Object.assign({ viewBox: `0 0 ${w} ${hh}`, width: "100%", role: "img" }, extra || {}));
  let uid = 0; const id = (p) => p + (++uid);
  const grad = (gid, stops, vertical) => s("linearGradient", { id: gid, x1: 0, y1: 0, x2: vertical ? 0 : 1, y2: vertical ? 1 : 0 }, ...stops.map((st) => s("stop", { offset: st[0], "stop-color": st[1], "stop-opacity": st[2] == null ? 1 : st[2] })));
  function smooth(pts) {
    if (pts.length < 2) return "";
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) { const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2, t = 0.18; d += `C${(p1[0] + (p2[0] - p0[0]) * t).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) * t).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) * t).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) * t).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`; }
    return d;
  }
  const drawOn = (path) => { if (reduce) return path; requestAnimationFrame(() => { try { path.style.setProperty("--len", path.getTotalLength()); path.classList.add("draw"); } catch (e) {} }); return path; };

  /* ---------- tooltip, info dots ---------- */
  const tip = h("div", { class: "tip", role: "status" }); document.body.appendChild(tip);
  const showTip = (html, e) => { tip.innerHTML = html; tip.classList.add("on"); const w = tip.offsetWidth; tip.style.left = Math.min(innerWidth - w - 12, e.clientX + 16) + "px"; tip.style.top = Math.min(innerHeight - tip.offsetHeight - 12, e.clientY + 18) + "px"; };
  const hideTip = () => tip.classList.remove("on");
  const bindTip = (el, html) => { el.addEventListener("mousemove", (e) => showTip(typeof html === "function" ? html() : html, e)); el.addEventListener("mouseleave", hideTip); return el; };
  const info = (text) => bindTip(h("span", { class: "i", text: "i", tabindex: "0", "aria-label": text }), `<span class="m">${esc(text)}</span>`);

  /* ---------- scaffolding ---------- */
  const app = document.getElementById("app");
  const NAV = [["pipeline", "Pipeline"], ["momentum", "Momentum"], ["convert", "Conversion"], ["leads", "Leads"], ["action", "Queue"], ["engine", "Engine"], ["people", "People"]];
  const grids = {};
  function section(idn, num, title) { app.appendChild(h("div", { class: "sec", id: idn }, h("span", { class: "num", text: num }), h("h2", { text: title }))); const g = h("div", { class: "grid" }); app.appendChild(g); grids[idn] = g; return g; }
  let cardN = 0;
  function card(span, title, hint, extra) {
    const c = h("section", { class: "card " + span, style: `animation-delay:${Math.min(cardN++ * 45, 500)}ms` });
    if (title) { const head = h("div", { class: "ch" }, h("h3", {}, title, hint ? info(hint) : null)); if (extra) head.appendChild(extra); c.appendChild(head); }
    c.addEventListener("mousemove", (e) => { const r = c.getBoundingClientRect(); c.style.setProperty("--mx", e.clientX - r.left + "px"); c.style.setProperty("--my", e.clientY - r.top + "px"); });
    return c;
  }
  const legend = (items) => h("div", { class: "legend", html: items.map((i) => `<span><i style="background:${i[1]}"></i>${i[0]}</span>`).join("") });
  const seg = (opts, cur, onPick) => { const w = h("div", { class: "seg", role: "group" }); opts.forEach((o) => { const b = h("button", { class: o[0] === cur ? "on" : "", text: o[1] }); b.onclick = () => { w.querySelectorAll("button").forEach((x) => x.classList.remove("on")); b.classList.add("on"); onPick(o[0]); }; w.appendChild(b); }); return w; };
  const gBadge = (g) => h("span", { class: "g g" + (GC[g] ? g : "U"), text: GC[g] ? g : "?" });
  const pill = (txt, kind) => h("span", { class: "pill p" + kind, text: txt });
  const bar = (v, mx, color, delay) => h("div", { class: "age" }, h("i", { style: `width:${clamp((v / Math.max(mx, 1)) * 100, 0, 100)}%;background:${color};animation-delay:${delay || 0}ms` }));
  function table(cols, rows, cls) {
    const t = h("table", { class: "tbl " + (cls || "") }, h("thead", {}, h("tr", {}, cols.map((c) => h("th", { class: c.r ? "r" : "", text: c.h })))));
    const body = h("tbody"); rows.forEach((r, i) => { const tr = h("tr", { style: `animation-delay:${i * 35}ms` }); cols.forEach((c) => tr.appendChild(h("td", { class: c.r ? "r" : "" }, c.f(r, i)))); body.appendChild(tr); });
    if (!rows.length) body.appendChild(h("tr", {}, h("td", { colspan: cols.length, class: "empty", text: "Nothing here." }))); t.appendChild(body); return t;
  }

  /* ---------- header ---------- */
  const themeBtn = h("button", { class: "btn", "aria-label": "Switch theme", text: "Theme" });
  themeBtn.onclick = () => { const cur = document.documentElement.dataset.theme, nx = cur === "dark" ? "light" : cur === "light" ? "auto" : "dark"; document.documentElement.dataset.theme = nx; try { nx === "auto" ? localStorage.removeItem("jobops-theme") : localStorage.setItem("jobops-theme", nx); } catch (e) {} };
  const head = h("header", { class: "head" }, h("div", { class: "logo" }, h("span", { class: "mark", text: "J" }), "JobOps"), h("div", { class: "sp" }),
    h("nav", { class: "nav", "aria-label": "Sections" }, NAV.map((n) => h("a", { href: "#" + n[0], "data-s": n[0], text: n[1] }))),
    h("a", { class: "btn", href: "/", text: "Board" }), h("button", { class: "btn", onclick: "location.reload()", text: "Refresh" }), themeBtn);
  app.appendChild(head); addEventListener("scroll", () => head.classList.toggle("scrolled", scrollY > 8), { passive: true });

  /* ---------- gauge ---------- */
  function gauge(value, label, sub, c1, c2) {
    const R = 62, A0 = 135, A1 = 405, C = 2 * Math.PI * R, arc = C * 0.75, gid = id("gg"), pt = (a) => [80 + R * Math.cos((a * Math.PI) / 180), 80 + R * Math.sin((a * Math.PI) / 180)];
    const [x0, y0] = pt(A0), [x1, y1] = pt(A1), d = `M${x0} ${y0} A${R} ${R} 0 1 1 ${x1} ${y1}`, v = clamp(value, 0, 1), svg = svgBox(160, 140, { "aria-label": label });
    svg.appendChild(s("defs", {}, grad(gid, [[0, c1], [1, c2]])));
    svg.appendChild(s("path", { d, fill: "none", stroke: "var(--hole)", "stroke-width": 12, "stroke-linecap": "round" }));
    svg.appendChild(s("path", { d, fill: "none", stroke: `url(#${gid})`, "stroke-width": 12, "stroke-linecap": "round", "stroke-dasharray": `${arc * v} ${arc}`, style: reduce ? "" : "animation:gsweep 1.4s cubic-bezier(.2,.8,.2,1) both" }));
    svg.appendChild(T(pct(value), { x: 80, y: 86, "text-anchor": "middle", style: "font:500 30px var(--sans);letter-spacing:-.04em;fill:var(--ink)" }));
    return bindTip(h("div", { class: "gauge" }, svg, h("div", { class: "gl", text: label })), `<b>${esc(label)}</b><br><span class="m">${esc(sub)}</span>`);
  }

  /* ---------- hero ---------- */
  const delta = K.last7 - K.prev7, arrow = (n) => (n > 0 ? "▲" : n < 0 ? "▼" : "▬");
  app.appendChild(h("div", { class: "hero", id: "top" },
    h("div", {},
      h("div", { class: "eyebrow" }, h("i"), "JobOps · " + D.today),
      h("h1", { class: "big", html: `<span class="n">${K.applied}</span> sent<span class="dot"> · </span><span class="n">${K.heard}</span> <em>answered</em>` }),
      h("div", { class: "chips" },
        h("span", { class: "chip", html: `<i>7 days</i> ${K.last7} <span class="${delta >= 0 ? "up" : "dn"}">${arrow(delta)} ${Math.abs(delta)}</span>` }),
        h("span", { class: "chip", html: `<i>wait</i> ${K.medianDays == null ? "–" : K.medianDays + " d"}` }),
        h("span", { class: "chip", html: `<i>in play</i> ${K.inPlay}` }),
        h("span", { class: "chip", html: `<i>warm</i> ${K.refsFirst}` }),
        h("span", { class: "chip", html: `<i>runs</i> ${K.runs}` }))),
    h("div", { class: "gauges" },
      gauge(G.heard, "Answered", `${K.heard} of ${K.applied} sent`, "#a78bfa", "#2dd4bf"),
      gauge(G.onTime, "On time", `${G.clocks} follow-up clocks, ${K.overdue} overdue`, "#2dd4bf", "#34d399"),
      gauge(G.cleared, "Sent vs ready", `${K.drafted} drafts still waiting`, "#fbbf24", "#fb7185"))));

  /* ---------- signal tiles: five numbers, no sentences ---------- */
  const oldest = D.draftedAge[0], topCh = D.byChannel[0];
  const tiles = [
    ["Median wait", K.medianDays == null ? "–" : K.medianDays + " d", `${D.responseSample} answers`, "var(--b)"],
    ["Pace vs last week", (delta >= 0 ? "+" : "") + delta, `${K.last7} now · ${K.prev7} before`, delta >= 0 ? "var(--ok)" : "var(--d)"],
    ["Oldest draft", oldest ? (oldest.age == null ? "–" : oldest.age + " d") : "–", oldest ? oldest.company : "none waiting", oldest && oldest.age >= 7 ? "var(--d)" : "var(--c)"],
    ["Main route", topCh ? topCh.k : "–", topCh ? `${topCh.n} sent · ${pct(topCh.rate)} answered` : "", "var(--a)"],
    ["Undecided leads", String(K.leadsOpen), `of ${K.leadsTotal} on file`, "var(--blue)"],
  ];
  app.appendChild(h("div", { class: "tiles" }, tiles.map((t, i) => h("div", { class: "tile", style: `--tc:${t[3]};animation-delay:${i * 60}ms` }, h("div", { class: "tl", text: t[0] }), h("div", { class: "tv", text: t[1] }), h("div", { class: "ts", text: t[2] })))));

  /* ---------- KPI strip ---------- */
  const kg = h("div", { class: "grid", style: "margin-top:16px" }); app.appendChild(kg);
  function spark(vals, color, w = 220, ht = 64) {
    const mx = Math.max(...vals, 1), n = vals.length, gid = id("sk"), pts = vals.map((v, i) => [(i / Math.max(1, n - 1)) * w, ht - 6 - (v / mx) * (ht - 14)]), line = smooth(pts), svg = svgBox(w, ht, { class: "sp", preserveAspectRatio: "none", "aria-hidden": "true" });
    svg.appendChild(s("defs", {}, grad(gid, [[0, color, 0.38], [1, color, 0]], true))); svg.appendChild(s("path", { d: `${line} L${w} ${ht} L0 ${ht} Z`, fill: `url(#${gid})` }));
    svg.appendChild(drawOn(s("path", { d: line, fill: "none", stroke: color, "stroke-width": 2, "stroke-linecap": "round", "vector-effect": "non-scaling-stroke" }))); return svg;
  }
  [
    ["Applied", K.applied, "", D.perDay.slice(-14).map((r) => r.total), "var(--a)", "#pipeline", `<span class="delta ${delta >= 0 ? "up" : "dn"}">${arrow(delta)} ${Math.abs(delta)}</span>`],
    ["Answered", K.heard, pct(K.heardRate), null, "var(--b)", "#convert", ""],
    ["In play", K.inPlay, "", null, "var(--a)", "#pipeline", ""],
    ["Drafts", K.drafted, "", D.draftedAge.length > 1 ? D.draftedAge.map((r) => r.age || 0).reverse() : null, "var(--c)", "#action", ""],
    ["Open leads", K.leadsOpen, "/ " + K.leadsTotal, D.leadFlowGrade.slice(-28).map((r) => r.A + r.B + r.C + r.D), "var(--blue)", "#leads", ""],
    ["Overdue", K.overdue, "", null, "var(--d)", "#action", ""],
  ].forEach((d, i) => {
    const c = h("a", { class: "card s2 kpi", href: d[5], style: `animation-delay:${i * 50}ms` }, h("div", { class: "k" }, d[0], d[6] ? h("span", { html: d[6] }) : null), h("div", { class: "v" }, h("span", { "data-n": d[1], text: "0" }), d[2] ? h("small", { text: d[2] }) : null));
    if (d[3] && d[3].length > 1) c.appendChild(spark(d[3], d[4]));
    c.addEventListener("mousemove", (e) => { const r = c.getBoundingClientRect(); c.style.setProperty("--mx", e.clientX - r.left + "px"); c.style.setProperty("--my", e.clientY - r.top + "px"); }); kg.appendChild(c);
  });

  /* ==================== 01 PIPELINE ==================== */
  const g1 = section("pipeline", "01", "Pipeline");

  (function () { /* flow funnel */
    const c = card("s8", "Lead to offer", "Each company counted once, at the furthest stage it reached. Column height is square-root scaled so the small late stages stay visible.");
    const st = D.funnel, n = st.length, W = 900, H = 310, cw = 58, top = Math.max(st[0].v, 1), hmax = 200, cy = 140, gap = (W - cw * n) / (n - 1), svg = svgBox(W, H), defs = s("defs");
    defs.appendChild(grad("fcol", [[0, "#a78bfa"], [1, "#2dd4bf"]], true)); defs.appendChild(grad("fband", [[0, "#a78bfa", 0.3], [1, "#2dd4bf", 0.12]])); svg.appendChild(defs);
    const hh = (v) => (v ? Math.max(8, Math.sqrt(v / top) * hmax) : 3);
    st.forEach((f, i) => {
      const x = i * (cw + gap), ht = hh(f.v), y = cy - ht / 2;
      if (i < n - 1) {
        const nx = (i + 1) * (cw + gap), h2 = hh(st[i + 1].v), y2 = cy - h2 / 2, mid = (x + cw + nx) / 2, conv = f.v ? st[i + 1].v / f.v : 0;
        const band = s("path", { d: `M${x + cw} ${y} C${mid} ${y} ${mid} ${y2} ${nx} ${y2} L${nx} ${y2 + h2} C${mid} ${y2 + h2} ${mid} ${y + ht} ${x + cw} ${y + ht} Z`, fill: "url(#fband)", style: reduce ? "" : `animation:fadein 1s ${i * 120}ms both` });
        bindTip(band, `<b>${esc(f.k)} → ${esc(st[i + 1].k)}</b><br><span class="m">${st[i + 1].v} of ${f.v} moved on (${pct(conv)})</span>`); svg.appendChild(band);
        svg.appendChild(T(f.v ? pct(conv) : "–", { x: mid, y: cy + 4, "text-anchor": "middle", style: "fill:var(--ink);font-size:11px;opacity:.9" }));
      }
      const col = s("rect", { x, y, width: cw, height: ht, rx: 10, fill: "url(#fcol)", style: reduce ? "" : `animation:colin .9s ${i * 110}ms cubic-bezier(.2,.9,.2,1) both;transform-box:fill-box;transform-origin:50% 50%` });
      bindTip(col, `<b>${esc(f.k)}</b><br><span class="m">${esc(f.note || "")}</span><br>${f.v} companies`); svg.appendChild(col);
      svg.appendChild(T(String(f.v), { x: x + cw / 2, y: y - 12, "text-anchor": "middle", style: "font:600 20px var(--sans);fill:var(--ink);letter-spacing:-.03em" }));
      const words = f.k.split(" "), m2 = Math.ceil(words.length / 2);
      svg.appendChild(T(words.slice(0, m2).join(" "), { x: x + cw / 2, y: 276, "text-anchor": "middle" })); if (words.length > 1) svg.appendChild(T(words.slice(m2).join(" "), { x: x + cw / 2, y: 291, "text-anchor": "middle" }));
    });
    c.appendChild(h("div", { class: "flow" }, svg)); g1.appendChild(c);
  })();

  (function () { /* donut */
    const c = card("s4", "Status mix", "Status of every sent application.");
    const tot = D.statusMix.reduce((a, b) => a + b.v, 0) || 1, R = 70, C = 2 * Math.PI * R; let off = 0;
    const shade = { sent: "var(--a)", "followed-up": "#8b7cf6", replied: "var(--b)", screening: "#22d3ee", interview: "var(--ok)", offer: "#a3e635", rejected: "var(--d)", ghosted: "var(--faint)", closed: "#475075" };
    const svg = svgBox(200, 200, { style: "width:190px;height:190px;max-width:100%" }); svg.appendChild(s("circle", { cx: 100, cy: 100, r: R, fill: "none", stroke: "var(--hole)", "stroke-width": 20 }));
    D.statusMix.forEach((m) => { const len = (m.v / tot) * C, ring = s("circle", { cx: 100, cy: 100, r: R, fill: "none", stroke: shade[m.k] || "var(--a)", "stroke-width": 20, "stroke-dasharray": `${Math.max(0, len - 3)} ${C}`, "stroke-dashoffset": -off, transform: "rotate(-90 100 100)", "stroke-linecap": "round", class: "arc" }); off += len; bindTip(ring, `<b>${esc(m.label)}</b><br><span class="m">${m.v} of ${tot} (${pct(m.v / tot)})</span>`); svg.appendChild(ring); });
    svg.appendChild(T(String(tot), { x: 100, y: 106, "text-anchor": "middle", style: "font:500 36px var(--sans);letter-spacing:-.05em;fill:var(--ink)" }));
    c.appendChild(h("div", { class: "donut" }, svg, h("div", { class: "dl" }, D.statusMix.map((m) => h("div", {}, h("i", { style: "background:" + (shade[m.k] || "var(--a)") }), m.label, h("b", { text: String(m.v) })))))); g1.appendChild(c);
  })();

  /* ==================== 02 MOMENTUM ==================== */
  const g2 = section("momentum", "02", "Momentum");

  (function () { /* sends per day with range toggle + crosshair */
    let range = 28; const c = card("s8", "Sends per day", "Stacked by grade. The line is the running total of applications (right axis).", seg([[14, "14d"], [28, "28d"], [70, "70d"]], 28, (r) => { range = r; draw(); }));
    const box = h("div"); c.appendChild(box); c.appendChild(legend([["A", "var(--a)"], ["B", "var(--b)"], ["C", "var(--c)"], ["D", "var(--d)"], ["Total", "var(--blue)"]]));
    function draw() {
      box.innerHTML = ""; const rows = D.perDay.slice(-range), cum = D.cumulative.slice(-range), n = rows.length, W = 760, H = 270, L = 34, B = 28, Tp = 14, Rr = 40, bw = (W - L - Rr) / n;
      const mx = Math.max(...rows.map((r) => r.total), 3), cmx = Math.max(cum[n - 1].v, 1), cmn = cum[0].v, svg = svgBox(W, H), defs = s("defs"); defs.appendChild(grad("cumg", [[0, "#60a5fa", 0.28], [1, "#60a5fa", 0]], true)); svg.appendChild(defs);
      const ax = s("g", { class: "axis" }); for (let i = 0; i <= 3; i++) { const y = Tp + (H - Tp - B) * (1 - i / 3); ax.appendChild(s("line", { x1: L, x2: W - Rr, y1: y, y2: y })); ax.appendChild(T(String(Math.round((mx * i) / 3)), { x: L - 8, y: y + 3.5, "text-anchor": "end" })); ax.appendChild(T(String(Math.round(cmn + ((cmx - cmn) * i) / 3)), { x: W - Rr + 8, y: y + 3.5 })); } svg.appendChild(ax);
      const yC = (v) => Tp + (H - Tp - B) * (1 - (v - cmn) / Math.max(cmx - cmn, 1)), pts = cum.map((r, i) => [L + i * bw + bw / 2, yC(r.v)]), line = smooth(pts);
      svg.appendChild(s("path", { d: `${line} L${pts[n - 1][0]} ${H - B} L${pts[0][0]} ${H - B} Z`, fill: "url(#cumg)" }));
      const band = s("rect", { y: Tp, height: H - Tp - B, width: bw, fill: "var(--hole)", opacity: 0, rx: 6 }); svg.appendChild(band);
      rows.forEach((r, i) => { const x = L + i * bw + bw * 0.17, w = bw * 0.66; let yb = H - B; ["A", "B", "C", "D"].forEach((g) => { const hh = (r[g] / mx) * (H - Tp - B); if (!hh) return; yb -= hh; svg.appendChild(s("rect", { x, y: yb, width: w, height: hh - 1, rx: Math.min(4, w / 2), fill: GC[g], class: reduce ? "" : "pop", style: `animation-delay:${i * 14}ms` })); }); if (i % Math.ceil(n / 8) === 0 || i === n - 1) svg.appendChild(T(short(r.d), { x: x + w / 2, y: H - 8, "text-anchor": "middle" })); });
      svg.appendChild(drawOn(s("path", { d: line, fill: "none", stroke: "var(--blue)", "stroke-width": 2.4, "stroke-linecap": "round", "stroke-linejoin": "round", style: "filter:drop-shadow(0 0 7px color-mix(in srgb,var(--blue) 70%,transparent))" })));
      const dot = s("circle", { r: 4.5, fill: "var(--blue)", stroke: "var(--bg)", "stroke-width": 2, opacity: 0 }); svg.appendChild(dot);
      const hit = s("rect", { x: L, y: Tp, width: W - L - Rr, height: H - Tp - B, fill: "transparent" });
      hit.addEventListener("mousemove", (e) => { const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W, i = clamp(Math.floor((x - L) / bw), 0, n - 1), row = rows[i]; band.setAttribute("x", L + i * bw); band.setAttribute("width", bw); band.setAttribute("opacity", 1); dot.setAttribute("cx", pts[i][0]); dot.setAttribute("cy", pts[i][1]); dot.setAttribute("opacity", 1); showTip(`<b>${short(row.d)}</b> · ${row.total} sent` + (row.total ? "<br>" + ["A", "B", "C", "D"].filter((g) => row[g]).map((g) => `<span class="sw" style="background:${GC[g]}"></span>${g} ${row[g]}`).join(" &nbsp;") : "") + `<br><span class="m">total ${cum[i].v}</span>`, e); });
      hit.addEventListener("mouseleave", () => { band.setAttribute("opacity", 0); dot.setAttribute("opacity", 0); hideTip(); }); svg.appendChild(hit); box.appendChild(svg);
    }
    draw(); g2.appendChild(c);
  })();

  (function () { /* heatmap */
    const c = card("s4", "Ten weeks", "A send counts most, then a new lead, then a scout run. Rows are Monday to Sunday, oldest week on the left.");
    const cells = D.heat, mx = Math.max(...cells.map((x) => x.v), 1), grid = h("div", { class: "heat" }), first = (new Date(cells[0].d + "T00:00:00Z").getUTCDay() + 6) % 7;
    for (let p = 0; p < first; p++) grid.appendChild(h("i", { style: "visibility:hidden" }));
    cells.forEach((x) => { const t = x.v / mx, e = h("i", { style: x.v ? `background:color-mix(in srgb,var(--a) ${Math.round(22 + 78 * t)}%,transparent);box-shadow:0 0 ${Math.round(2 + 14 * t)}px color-mix(in srgb,var(--a) ${Math.round(60 * t)}%,transparent)` : "" }); bindTip(e, `<b>${short(x.d)}</b><br><span class="m">${x.sends} sent · ${x.leads} leads · ${x.runs} runs</span>`); grid.appendChild(e); });
    c.appendChild(grid); g2.appendChild(c);
  })();

  (function () { /* weekly */
    const c = card("s7", "By week", "Answers are counted against the week the application went out, so recent weeks have had less time to hear back.");
    const rows = D.perWeek, n = rows.length, W = 700, H = 230, L = 30, B = 30, Tp = 16, bw = (W - L) / n, mx = Math.max(...rows.map((r) => r.sends), 1), svg = svgBox(W, H), ax = s("g", { class: "axis" });
    for (let i = 0; i <= 3; i++) { const y = Tp + (H - Tp - B) * (1 - i / 3); ax.appendChild(s("line", { x1: L, x2: W, y1: y, y2: y })); ax.appendChild(T(String(Math.round((mx * i) / 3)), { x: L - 8, y: y + 3.5, "text-anchor": "end" })); } svg.appendChild(ax);
    const defs = s("defs"); defs.appendChild(grad("wk1", [[0, "#a78bfa"], [1, "#6d5be0"]], true)); defs.appendChild(grad("wk2", [[0, "#2dd4bf"], [1, "#0e9f8e"]], true)); svg.appendChild(defs);
    rows.forEach((r, i) => { const x = L + i * bw + bw * 0.14, w = bw * 0.34, h1 = (r.sends / mx) * (H - Tp - B), h2 = (r.heard / mx) * (H - Tp - B);
      const b1 = s("rect", { x, y: H - B - h1, width: w, height: Math.max(h1, 1.5), rx: 5, fill: "url(#wk1)", class: reduce ? "" : "pop", style: `animation-delay:${i * 40}ms` }), b2 = s("rect", { x: x + w + 4, y: H - B - h2, width: w, height: Math.max(h2, 1.5), rx: 5, fill: "url(#wk2)", class: reduce ? "" : "pop", style: `animation-delay:${i * 40 + 20}ms` });
      [b1, b2].forEach((b) => bindTip(b, `<b>Week of ${short(r.w)}</b><br>${r.sends} sent · ${r.heard} answered${r.sends ? " (" + pct(r.heard / r.sends) + ")" : ""}<br><span class="m">${r.leads} leads posted</span>`));
      svg.appendChild(b1); svg.appendChild(b2); if (r.sends) svg.appendChild(T(String(r.sends), { x: x + w / 2, y: H - B - h1 - 6, "text-anchor": "middle", style: "fill:var(--ink)" })); svg.appendChild(T(short(r.w), { x: x + w + 2, y: H - 9, "text-anchor": "middle" })); });
    c.appendChild(svg); c.appendChild(legend([["Sent", "var(--a)"], ["Answered", "var(--b)"]])); g2.appendChild(c);
  })();

  (function () { /* weekday */
    const c = card("s5", "By weekday", "Count of all sends by weekday, from the tracker dates.");
    const rows = D.weekday, W = 460, H = 210, B = 28, Tp = 22, bw = W / rows.length, mx = Math.max(...rows.map((r) => r.v), 1), svg = svgBox(W, H), top = rows.findIndex((r) => r.v === mx), defs = s("defs"); defs.appendChild(grad("wdg", [[0, "#fbbf24"], [1, "#fb7185"]], true)); svg.appendChild(defs);
    rows.forEach((r, i) => { const x = i * bw + bw * 0.2, w = bw * 0.6, ht = Math.max((r.v / mx) * (H - Tp - B), 2), b = s("rect", { x, y: H - B - ht, width: w, height: ht, rx: 8, fill: i === top ? "url(#wdg)" : "var(--hole)", stroke: i === top ? "none" : "var(--line2)", class: reduce ? "" : "pop", style: `animation-delay:${i * 50}ms` }); bindTip(b, `<b>${r.k}</b> · ${r.v} sent`); svg.appendChild(b); svg.appendChild(T(String(r.v), { x: x + w / 2, y: H - B - ht - 7, "text-anchor": "middle", style: "fill:var(--ink)" })); svg.appendChild(T(r.k, { x: x + w / 2, y: H - 9, "text-anchor": "middle" })); });
    c.appendChild(svg); g2.appendChild(c);
  })();

  /* ==================== 03 CONVERSION ==================== */
  const g3 = section("convert", "03", "Conversion");

  (function () { /* bubble matrix */
    const c = card("s7", "Framing × channel", "Bubble size is the number of sends, colour the share that answered. Dashed, faded bubbles have under 10 sends: a hint, not a result.");
    const all = D.matrix, cols = D.chansK, rowsK = D.framesK, useR = rowsK.map((_, r) => r).filter((r) => all[r].some((x) => x.n)), useC = cols.map((_, k) => k).filter((k) => all.some((r) => r[k].n));
    const cw = 118, rh = 68, L = 112, Tp = 30, W = L + useC.length * cw + 10, H = Tp + useR.length * rh + 10, mxN = Math.max(...all.flat().map((x) => x.n), 1), svg = svgBox(W, H, { class: "mx" });
    useC.forEach((k, ci) => svg.appendChild(T(cols[k], { x: L + ci * cw + cw / 2, y: 14, "text-anchor": "middle" })));
    useR.forEach((r, ri) => { svg.appendChild(T(rowsK[r], { x: 0, y: Tp + ri * rh + rh / 2 + 4, style: "fill:var(--ink);font:600 12px var(--sans)" })); svg.appendChild(s("line", { x1: L - 8, x2: W, y1: Tp + ri * rh + rh, y2: Tp + ri * rh + rh, stroke: "var(--line)" }));
      useC.forEach((k, ci) => { const x = all[r][k], cx = L + ci * cw + cw / 2, cy = Tp + ri * rh + rh / 2; if (!x.n) { svg.appendChild(s("circle", { cx, cy, r: 2.5, fill: "var(--line2)" })); return; }
        const rad = 9 + Math.sqrt(x.n / mxN) * 26, rate = x.heard / x.n, thin = x.n < 10, t = Math.min(1, rate / 0.5), col = rate === 0 ? "var(--faint)" : `color-mix(in srgb,var(--b) ${Math.round(30 + 70 * t)}%,var(--a))`;
        const b = s("circle", { cx, cy, r: rad, fill: col, "fill-opacity": rate === 0 ? 0.22 : thin ? 0.5 : 0.92, stroke: thin ? col : "none", "stroke-dasharray": thin ? "3 3" : "", "stroke-width": 1.4, class: reduce ? "" : "bub", style: `animation-delay:${(ri + ci) * 60}ms` });
        bindTip(b, `<b>${esc(rowsK[r])} · ${esc(cols[k])}</b><br>${x.n} sent · ${x.heard} answered (${pct(rate)})`); svg.appendChild(b); svg.appendChild(T(String(x.n), { x: cx, y: cy + 4, "text-anchor": "middle", style: "fill:var(--ink);font:600 11.5px var(--sans)" })); }); });
    c.appendChild(svg); g3.appendChild(c);
  })();

  (function () { /* one table: grade, channel and framing */
    const c = card("s5 r2", "Answer rate", "Pale bar is everything sent, bright bar is what answered. Hatched rows have under 10 sends. A clear rejection counts as an answer; silence does not.");
    const rows = [["Grade", D.byGrade], ["Channel", D.byChannel], ["Framing", D.byFraming]].flatMap(([g, r]) => [{ group: g }, ...r]);
    const mx = Math.max(...[...D.byGrade, ...D.byChannel, ...D.byFraming].map((r) => r.n), 1);
    c.appendChild(table([
      { h: "", f: (r) => (r.group ? h("span", { class: "grp", text: r.group }) : h("span", { text: r.k })) },
      { h: "", f: (r) => r.group ? "" : h("div", { class: "dual" + (r.thin ? " thin" : "") }, h("i", { style: `width:${(r.n / mx) * 100}%` }), h("b", { style: `width:${(r.heard / mx) * 100}%` })) },
      { h: "Sent", r: true, f: (r) => (r.group ? "" : String(r.n)) },
      { h: "Ans.", r: true, f: (r) => (r.group ? "" : String(r.heard)) },
      { h: "Rate", r: true, f: (r) => (r.group ? "" : h("b", { text: pct(r.rate) })) },
    ], rows, "rate")); g3.appendChild(c);
  })();

  (function () { /* response time */
    const c = card("s7", "Time to answer", `Days from send to the first status change for the ${D.responseSample} answers so far. The line is the running share.`);
    const rows = D.buckets, n = rows.length, W = 700, H = 210, L = 30, Rr = 44, B = 30, Tp = 22, bw = (W - L - Rr) / n, mx = Math.max(...rows.map((b) => b.v), 1), tot = Math.max(rows.reduce((a, b) => a + b.v, 0), 1), svg = svgBox(W, H), defs = s("defs"); defs.appendChild(grad("hgr", [[0, "#2dd4bf"], [1, "#6d5be0"]], true)); svg.appendChild(defs);
    const ax = s("g", { class: "axis" }); [0, 0.5, 1].forEach((t) => { const y = Tp + (H - Tp - B) * (1 - t); ax.appendChild(s("line", { x1: L, x2: W - Rr, y1: y, y2: y })); ax.appendChild(T(Math.round(t * 100) + "%", { x: W - Rr + 8, y: y + 3.5 })); }); svg.appendChild(ax);
    let run = 0; const pts = [];
    rows.forEach((b, i) => { const hh = (b.v / mx) * (H - Tp - B - 24), x = L + i * bw + bw * 0.25, w = bw * 0.5, r = s("rect", { x, y: H - B - hh, width: w, height: Math.max(hh, 2), rx: 9, fill: "url(#hgr)", class: reduce ? "" : "pop", style: `animation-delay:${i * 70}ms` }); bindTip(r, `<b>${b.k}</b> · ${b.v} answer${b.v === 1 ? "" : "s"}`); svg.appendChild(r); svg.appendChild(T(String(b.v), { x: x + w / 2, y: H - B - hh - 7, "text-anchor": "middle", style: "fill:var(--ink);font-weight:600" })); svg.appendChild(T(b.k, { x: x + w / 2, y: H - 9, "text-anchor": "middle" })); run += b.v; pts.push([x + w / 2, Tp + (H - Tp - B) * (1 - run / tot)]); });
    svg.appendChild(drawOn(s("path", { d: smooth(pts), fill: "none", stroke: "var(--c)", "stroke-width": 2.4, "stroke-linecap": "round", style: "filter:drop-shadow(0 0 6px color-mix(in srgb,var(--c) 70%,transparent))" }))); pts.forEach((p) => svg.appendChild(s("circle", { cx: p[0], cy: p[1], r: 3.5, fill: "var(--c)", stroke: "var(--bg)", "stroke-width": 2 })));
    c.appendChild(svg); g3.appendChild(c);
  })();

  /* ==================== 04 LEADS ==================== */
  const g4 = section("leads", "04", "Leads");

  (function () { /* stacked area */
    const c = card("s7", "New leads per day", "New leads by grade over the last 70 days, by the date the posting went up.");
    const rows = D.leadFlowGrade, n = rows.length, W = 760, H = 250, L = 30, B = 28, Tp = 12, step = (W - L - 10) / (n - 1), keys = ["A", "B", "C", "D"], hex = { A: "#a78bfa", B: "#2dd4bf", C: "#fbbf24", D: "#fb7185" };
    const tot = rows.map((r) => r.A + r.B + r.C + r.D), mx = Math.max(...tot, 1), svg = svgBox(W, H), defs = s("defs"); keys.forEach((k) => defs.appendChild(grad("lg" + k, [[0, hex[k], 0.7], [1, hex[k], 0.04]], true))); svg.appendChild(defs);
    const ax = s("g", { class: "axis" }); for (let i = 0; i <= 3; i++) { const y = Tp + (H - Tp - B) * (1 - i / 3); ax.appendChild(s("line", { x1: L, x2: W - 10, y1: y, y2: y })); ax.appendChild(T(String(Math.round((mx * i) / 3)), { x: L - 8, y: y + 3.5, "text-anchor": "end" })); } svg.appendChild(ax);
    const yy = (v) => Tp + (H - Tp - B) * (1 - v / mx), acc = rows.map(() => 0), layers = [];
    keys.forEach((k) => { const base = acc.slice(); rows.forEach((r, i) => (acc[i] += r[k])); layers.push({ k, top: acc.map((v, i) => [L + i * step, yy(v)]), base: base.map((v, i) => [L + i * step, yy(v)]) }); });
    layers.slice().reverse().forEach((ly) => { const back = ly.base.slice().reverse(); svg.appendChild(s("path", { d: `${smooth(ly.top)} L${back[0][0]} ${back[0][1]} ${smooth(back).replace(/^M[^C]*/, "")} Z`, fill: `url(#lg${ly.k})`, style: reduce ? "" : "animation:fadein 1s both" })); svg.appendChild(drawOn(s("path", { d: smooth(ly.top), fill: "none", stroke: hex[ly.k], "stroke-width": 1.6, "stroke-linecap": "round" }))); });
    [0, 14, 28, 42, 56, 69].forEach((i) => svg.appendChild(T(short(rows[i].d), { x: L + i * step, y: H - 8, "text-anchor": i === 0 ? "start" : i === 69 ? "end" : "middle" })));
    const rule = s("line", { y1: Tp, y2: H - B, stroke: "var(--ink)", "stroke-opacity": 0.35, "stroke-dasharray": "3 4", opacity: 0 }); svg.appendChild(rule);
    const hit = s("rect", { x: L, y: Tp, width: W - L - 10, height: H - Tp - B, fill: "transparent" });
    hit.addEventListener("mousemove", (e) => { const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W, i = clamp(Math.round((x - L) / step), 0, n - 1), row = rows[i]; rule.setAttribute("x1", L + i * step); rule.setAttribute("x2", L + i * step); rule.setAttribute("opacity", 1); showTip(`<b>${short(row.d)}</b> · ${tot[i]} new<br>${keys.map((g) => `<span class="sw" style="background:${GC[g]}"></span>${g} ${row[g]}`).join(" &nbsp;")}`, e); });
    hit.addEventListener("mouseleave", () => { rule.setAttribute("opacity", 0); hideTip(); }); svg.appendChild(hit);
    c.appendChild(svg); c.appendChild(legend([["A", "var(--a)"], ["B", "var(--b)"], ["C", "var(--c)"], ["D", "var(--d)"]])); g4.appendChild(c);
  })();

  (function () { /* decisions table */
    const c = card("s5", "Grade outcome", "Open is undecided, done is worked, passed is a no.");
    const lgrades = D.leadGrade.filter((g) => g.open + g.done + g.passed > 0), lmx = Math.max(...lgrades.map((g) => g.open + g.done + g.passed), 1);
    c.appendChild(table([
      { h: "", f: (g) => gBadge(g.k) },
      { h: "", f: (g, i) => { const part = (v, col) => (v ? `<i style="display:block;height:100%;width:${(v / lmx) * 100}%;background:${col};animation:grow 1s ${i * 60}ms both;transform-origin:left"></i>` : ""); return h("div", { class: "stk", html: part(g.open, "var(--a)") + part(g.done, "var(--b)") + part(g.passed, "var(--faint)") }); } },
      { h: "Open", r: true, f: (g) => String(g.open) }, { h: "Done", r: true, f: (g) => String(g.done) }, { h: "Pass", r: true, f: (g) => String(g.passed) },
    ], lgrades, "grades")); c.appendChild(legend([["Open", "var(--a)"], ["Done", "var(--b)"], ["Passed", "var(--faint)"]])); g4.appendChild(c);
  })();

  (function () { /* sources */
    const c = card("s12", "Lead sources", "Source of the first link on each lead. Used is the number that went on to be worked.");
    const mx = Math.max(...D.leadSource.map((x) => x.n), 1), box = h("div", { class: "srcs" });
    D.leadSource.forEach((x, i) => box.appendChild(bindTip(h("div", { class: "src" }, h("div", { class: "sn", text: x.n }), h("div", { class: "sb" }, h("i", { style: `height:${Math.max(6, (x.n / mx) * 100)}%;animation-delay:${i * 60}ms` })), h("div", { class: "sk", text: x.k })), `<b>${esc(x.k)}</b><br>${x.n} leads · ${x.used} used`)));
    c.appendChild(box); g4.appendChild(c);
  })();

  /* ==================== 05 QUEUE ==================== */
  const g5 = section("action", "05", "Queue");

  (function () { /* one table: drafts and follow-ups */
    const c = card("s12", "Needs you", "Finished drafts waiting to be sent and follow-ups past their date. Older is worse: a posting fills and a founder stops reading.");
    const rows = [...D.draftedAge.map((r) => ({ type: "Send", company: r.company, grade: r.grade, days: r.age, cls: r.age == null ? "mut" : r.age >= 7 ? "bad" : r.age >= 3 ? "warn" : "ok", info: "draft" })), ...D.overdue.map((r) => ({ type: "Follow up", company: r.company, grade: r.grade, days: r.late, cls: r.late >= 7 ? "bad" : "warn", info: r.status }))].sort((a, b) => (b.days ?? -1) - (a.days ?? -1)), more = Math.max(0, rows.length - 12);
    rows.length = Math.min(rows.length, 12);
    const mx = Math.max(...rows.map((r) => r.days || 0), 7), col = { bad: "var(--d)", warn: "var(--c)", ok: "var(--ok)", mut: "var(--faint)" };
    c.appendChild(table([
      { h: "Grade", f: (r) => gBadge(r.grade) },
      { h: "Company", f: (r) => h("b", { text: r.company }) },
      { h: "Action", f: (r) => h("span", { class: "tag " + (r.type === "Send" ? "t1" : "t2"), text: r.type }) },
      { h: "Age", f: (r, i) => bar(r.days || 0, mx, col[r.cls], i * 40) },
      { h: "Days", r: true, f: (r) => pill(r.days == null ? "n/a" : r.days + " d", r.cls) },
    ], rows, "queue")); if (more) c.appendChild(h("div", { class: "kv", html: `<span>+ ${more} more waiting on the board</span><b>${D.draftedAge.length + D.overdue.length} in total</b>` })); g5.appendChild(c);
  })();

  /* ==================== 06 ENGINE ==================== */
  const g6 = section("engine", "06", "Engine");

  (function () { /* small multiples */
    const c = card("s7", "Rows per source", "Each tile is one source over the last ten scout days.");
    const mult = h("div", { class: "mult" });
    D.sourceSeries.forEach((x) => { const vals = x.series.map((p) => p.v), w = 200, ht = 42, mx = Math.max(...vals, 1), pts = vals.map((v, i) => [(i / Math.max(1, vals.length - 1)) * w, ht - 4 - (v / mx) * (ht - 10)]), gid = id("mu"), svg = svgBox(w, ht, { preserveAspectRatio: "none", "aria-hidden": "true" });
      svg.appendChild(s("defs", {}, grad(gid, [[0, "#a78bfa", 0.4], [1, "#a78bfa", 0]], true))); svg.appendChild(s("path", { d: `${smooth(pts)} L${w} ${ht} L0 ${ht} Z`, fill: `url(#${gid})` })); svg.appendChild(drawOn(s("path", { d: smooth(pts), fill: "none", stroke: "var(--a)", "stroke-width": 1.8, "vector-effect": "non-scaling-stroke" })));
      mult.appendChild(bindTip(h("div", { class: "mt" }, h("div", { class: "a", text: x.name }), h("div", { class: "b", text: String(x.last) }), svg), `<b>${esc(x.name)}</b><br><span class="m">${x.last} today · ${x.total} over ${vals.length} days</span>`)); });
    if (!D.sourceSeries.length) mult.appendChild(h("div", { class: "empty", text: "No source rows logged." })); c.appendChild(mult); g6.appendChild(c);
  })();

  (function () { /* channels table */
    const c = card("s5", "Browser channels", "What each Chrome channel last reported.");
    c.appendChild(table([
      { h: "", f: (x) => h("span", { class: "g gB", text: x.name.charAt(0) }) }, { h: "Channel", f: (x) => h("b", { text: x.name }) }, { h: "Last run", f: (x) => short(x.date) },
      { h: "Result", r: true, f: (x) => pill(x.status, x.status === "ok" ? "ok" : x.status === "partial" ? "warn" : "bad") },
    ], D.channels, "chan")); g6.appendChild(c);
  })();

  (function () { /* runs by day */
    const c = card("s7", "Scout runs by day", "Sources that answered cleanly against ones that did not.");
    const rows = D.runsPerDay; if (!rows.length) { c.appendChild(h("div", { class: "empty", text: "No runs logged." })); g6.appendChild(c); return; }
    const n = rows.length, W = 700, H = 200, L = 28, B = 26, Tp = 12, bw = (W - L) / n, mx = Math.max(...rows.map((r) => r.ok + r.bad), 1), svg = svgBox(W, H);
    rows.forEach((r, i) => { const x = L + i * bw + bw * 0.2, w = bw * 0.6, ho = (r.ok / mx) * (H - B - Tp), hb = (r.bad / mx) * (H - B - Tp), a = s("rect", { x, y: H - B - ho, width: w, height: ho, rx: 5, fill: "var(--b)", class: reduce ? "" : "pop", style: `animation-delay:${i * 40}ms` }), b = s("rect", { x, y: H - B - ho - hb, width: w, height: hb, rx: 5, fill: "var(--d)", class: reduce ? "" : "pop", style: `animation-delay:${i * 40 + 30}ms` });
      [a, b].forEach((e) => { bindTip(e, `<b>${short(r.d)}</b> · ${r.runs} run${r.runs === 1 ? "" : "s"}<br>${r.ok} ok · ${r.bad} not ok`); svg.appendChild(e); }); svg.appendChild(T(short(r.d), { x: x + w / 2, y: H - 8, "text-anchor": "middle" })); });
    c.appendChild(svg); c.appendChild(legend([["OK", "var(--b)"], ["Not ok", "var(--d)"]])); g6.appendChild(c);
  })();

  (function () { /* host health table */
    const c = card("s5", "Host health", "Share of logged requests that came back clean, weakest first.");
    c.appendChild(table([
      { h: "Host", f: (x) => x.name }, { h: "", f: (x, i) => bar(x.rate, 1, x.rate < 0.8 ? "var(--d)" : "var(--ok)", i * 40) },
      { h: "Runs", r: true, f: (x) => String(x.runs) }, { h: "Clean", r: true, f: (x) => h("b", { text: pct(x.rate) }) },
    ], D.hostHealth, "host")); g6.appendChild(c);
  })();

  /* ==================== 07 PEOPLE ==================== */
  const g7 = section("people", "07", "People");

  (function () { /* referral states as one stacked bar */
    const c = card("s5", "Referral rows", "State of each row in inbox/referrals.md.");
    const tot = D.refMix.reduce((a, b) => a + b.v, 0) || 1, pal = ["var(--a)", "var(--b)", "var(--c)", "var(--d)", "var(--blue)", "var(--faint)"];
    const stack = h("div", { class: "stk big" }); D.refMix.forEach((x, i) => stack.appendChild(bindTip(h("i", { style: `width:${(x.v / tot) * 100}%;background:${pal[i % pal.length]};animation-delay:${i * 80}ms` }), `<b>${esc(x.k)}</b> · ${x.v}`)));
    c.appendChild(stack);
    c.appendChild(table([{ h: "", f: (x, i) => h("i", { class: "dotc", style: `background:${pal[i % pal.length]}` }) }, { h: "State", f: (x) => x.k }, { h: "Rows", r: true, f: (x) => h("b", { text: String(x.v) }) }], D.refMix, "tight"));
    c.appendChild(h("div", { class: "kv" }, h("span", { text: "Already 1st degree" }), h("b", { text: `${K.refsFirst} / ${K.referrals}` }))); g7.appendChild(c);
  })();
  (function () { /* cold table */
    const c = card("s7", "Cold segment", "Direct cold email and LinkedIn to startups, one real artifact each.");
    c.appendChild(table([
      { h: "", f: (r) => h("span", { class: "g gC", text: r.company.charAt(0) }) }, { h: "Company", f: (r) => h("b", { text: r.company }) }, { h: "Person", f: (r) => r.person }, { h: "Method", f: (r) => r.method }, { h: "State", r: true, f: (r) => pill(r.state, "warn") },
    ], D.coldRows, "cold")); g7.appendChild(c);
  })();

  app.appendChild(h("div", { class: "foot", text: `generated ${new Date(D.generated).toLocaleString()} · nothing here is sent anywhere` }));

  /* ---------- count-up, scrollspy ---------- */
  document.querySelectorAll("[data-n]").forEach((el) => { const to = +el.getAttribute("data-n"), t0 = performance.now(), dur = reduce ? 0 : 1000; (function step(t) { const p = dur ? Math.min(1, (t - t0) / dur) : 1; el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); })(t0); });
  if ("IntersectionObserver" in window) { const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("on", a.dataset.s === e.target.id)); }), { rootMargin: "-25% 0px -65% 0px" }); NAV.forEach((n) => { const el = document.getElementById(n[0]); if (el) io.observe(el); }); }
})();
