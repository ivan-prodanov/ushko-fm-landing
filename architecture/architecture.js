// ushko.fm — system design page. Draws the map, runs the panel (components, walkthroughs, modes)
// and renders the full design from content.js (window.ARCH). Every text from content goes in
// through textContent, so the content file can never inject markup.

(() => {
  "use strict";

  const A = window.ARCH || {};
  const S = A.sections || {};
  const SC = A.scenarios || {};
  const NS = "http://www.w3.org/2000/svg";
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Below this width the map and the panel stack (keep in step with architecture.css).
  const STACK = matchMedia("(max-width: 1150px)");
  const smooth = reduced ? "auto" : "smooth";

  // ---- the map's geometry --------------------------------------------------------------------------

  const NODES = [
    { id: "market", label: "Market data", sub: "prices, volume", kind: "external", x: 40, y: 40, w: 165, h: 64 },
    { id: "filings", label: "Filings, news", sub: "what was said", kind: "external", x: 225, y: 40, w: 165, h: 64 },
    { id: "fundamentals", label: "Fundamentals", sub: "what was reported", kind: "external", x: 410, y: 40, w: 165, h: 64 },
    { id: "macro", label: "Macro events", sub: "releases, calendar", kind: "external", x: 595, y: 40, w: 165, h: 64 },
    { id: "store", label: "Point-in-time data store", sub: "every fact stamped with when it was known", kind: "code", x: 40, y: 160, w: 720, h: 72 },
    { id: "ushko", label: "Ushko", sub: "the trigger engine", kind: "ushko", x: 40, y: 300, w: 300, h: 80 },
    { id: "agents", label: "LLM agents", sub: "read, reason, propose", kind: "llm", x: 460, y: 300, w: 300, h: 80 },
    { id: "journal", label: "Journal and replay", sub: "every input and fill", kind: "code", x: 40, y: 470, w: 300, h: 80 },
    { id: "risk", label: "Risk and execution", sub: "the only key to the broker", kind: "code", x: 460, y: 470, w: 300, h: 80 },
    { id: "broker", label: "Broker", sub: "holds the exits", kind: "external", x: 460, y: 630, w: 300, h: 64 },
  ];

  const EDGES = [
    { id: "market-store", from: "market", to: "store", d: "M122.5 104 V156", desc: "raw data, ingested and stamped" },
    { id: "filings-store", from: "filings", to: "store", d: "M307.5 104 V156", desc: "filings and news, ingested and stamped" },
    { id: "fundamentals-store", from: "fundamentals", to: "store", d: "M492.5 104 V156", desc: "reported figures, ingested and stamped" },
    { id: "macro-store", from: "macro", to: "store", d: "M677.5 104 V156", desc: "releases and calendar, ingested and stamped" },
    { id: "store-ushko", from: "store", to: "ushko", d: "M190 236 V296", both: true, label: "new data", lx: 200, ly: 268, desc: "every new observation as it lands, plus as-of reads for context packs: Ushko asks, data comes back" },
    { id: "agents-store", from: "agents", to: "store", d: "M610 298 V236", both: true, label: "query", lx: 620, ly: 268, desc: "queries, answered as of now: the agent asks, data comes back" },
    { id: "ushko-agents", from: "ushko", to: "agents", d: "M340 326 H456", label: "wake", lx: 400, ly: 316, anchor: "middle", desc: "a wake with its context pack" },
    { id: "agents-ushko", from: "agents", to: "ushko", d: "M460 356 H344", label: "subscribe", lx: 400, ly: 376, anchor: "middle", desc: "subscriptions to conditions, and start_run / end_run for each run" },
    { id: "agents-risk", from: "agents", to: "risk", d: "M580 380 V466", label: "intent", lx: 570, ly: 428, anchor: "end", desc: "order intents" },
    { id: "risk-agents", from: "risk", to: "agents", d: "M650 470 V384", label: "decision", lx: 660, ly: 428, desc: "the decision: accepted, rejected or resized" },
    { id: "store-risk", from: "store", to: "risk", d: "M764 186 H780 V500 H764", both: true, label: "prices", lx: 774, ly: 440, anchor: "end", desc: "price checks, evidence look-ups and source health: risk asks, the store answers" },
    { id: "risk-store", from: "risk", to: "store", d: "M760 530 H800 V206 H764", label: "account", lx: 806, ly: 440, desc: "fills, positions and risk state, written back as account observations" },
    { id: "risk-broker", from: "risk", to: "broker", d: "M580 550 V626", label: "orders", lx: 570, ly: 592, anchor: "end", desc: "bracket orders and cancels" },
    { id: "broker-risk", from: "broker", to: "risk", d: "M650 630 V554", label: "fills", lx: 660, ly: 592, desc: "fills, order status and positions" },
    { id: "ushko-journal", from: "ushko", to: "journal", d: "M190 380 V466", label: "log", lx: 200, ly: 428, desc: "subscriptions and wakes" },
    { id: "agents-journal", from: "agents", to: "journal", d: "M480 380 L344 466", desc: "prompts, tool calls, intents and rationale" },
    { id: "risk-journal", from: "risk", to: "journal", d: "M460 510 H344", label: "log", lx: 400, ly: 500, anchor: "middle", desc: "decisions, orders, fills and kill-switch events; the journal acks each write before risk sends an order that adds risk" },
  ];

  const ORDER = ["market", "filings", "fundamentals", "macro", "store", "ushko", "agents", "risk", "broker", "journal"];
  const KIND_LABEL = { external: "Outside system", code: "Deterministic code", llm: "LLM agents", ushko: "Ushko · deterministic code" };
  const KIND_SPOKEN = { external: "outside system", code: "deterministic code", llm: "LLM agents", ushko: "deterministic code" };
  const MODE_TAGS = {
    replay: { market: "recorded", filings: "recorded", fundamentals: "recorded", macro: "recorded", store: "replaying", broker: "simulated" },
    paper: { broker: "paper account" },
    live: { broker: "live account" },
  };

  const byId = Object.fromEntries(NODES.map((n) => [n.id, n]));
  const EDGE_IDS = new Set(EDGES.map((e) => e.id));
  const nameOf = (id) => (byId[id] ? byId[id].label : id);
  const kindOf = (id) => (byId[id] ? byId[id].kind : "code");

  // ---- small helpers -------------------------------------------------------------------------------

  const svgEl = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  const h = (tag, props, ...kids) => {
    const e = document.createElement(tag);
    for (const k in props || {}) {
      if (props[k] == null || props[k] === false) continue;
      if (k === "class") e.className = props[k];
      else if (k === "text") e.textContent = props[k];
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), props[k]);
      else e.setAttribute(k, props[k]);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid);
    return e;
  };
  // Text with `backticks` becomes text with <code>; nothing else is interpreted.
  const rich = (text) => {
    const frag = document.createDocumentFragment();
    String(text == null ? "" : text).split("`").forEach((part, i) => {
      if (!part) return;
      frag.append(i % 2 ? h("code", { text: part }) : document.createTextNode(part));
    });
    return frag;
  };
  const plain = (text) => String(text == null ? "" : text).replace(/`/g, "");
  const arr = (x) => (Array.isArray(x) ? x : []);
  const srOnly = (text) => h("span", { class: "sr-only", text });

  // One live region for the whole page, never re-rendered, so screen readers hear every change.
  const status = h("p", { class: "sr-only", role: "status" });
  let sayTimer = null;
  const announce = (text) => {
    // Clear first, then set, so the same words said twice are still read out.
    status.textContent = "";
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => { status.textContent = text; }, 60);
  };

  // ---- draw the map --------------------------------------------------------------------------------

  const svg = document.getElementById("sysmap");
  const mapWrap = document.querySelector(".map-wrap");
  const mapScroll = document.querySelector(".map-scroll");
  const defs = svgEl("defs", {}, svg);
  const marker = svgEl("marker", { id: "ah", viewBox: "0 0 10 10", refX: "8.5", refY: "5", markerWidth: "7", markerHeight: "7", orient: "auto-start-reverse" }, defs);
  svgEl("path", { d: "M1.5 1.5L8.5 5L1.5 8.5", fill: "none", stroke: "context-stroke", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" }, marker);

  // The same connections are listed, with words, under "Talks to" in the panel.
  const edgeEls = {};
  const edgeLayer = svgEl("g", { class: "edges", "aria-hidden": "true" }, svg);
  for (const e of EDGES) {
    const g = svgEl("g", { class: "edge", "data-id": e.id }, edgeLayer);
    const p = svgEl("path", { d: e.d, "marker-end": "url(#ah)" }, g);
    if (e.both) p.setAttribute("marker-start", "url(#ah)");
    const t = svgEl("title", {}, g);
    t.textContent = `${nameOf(e.from)} ${e.both ? "and" : "to"} ${nameOf(e.to)}: ${e.desc}`;
    if (e.label) {
      const tx = svgEl("text", { x: e.lx, y: e.ly, "text-anchor": e.anchor || "start", "dominant-baseline": "central" }, g);
      tx.textContent = e.label;
    }
    edgeEls[e.id] = g;
  }

  const nodeEls = {};
  const nodeLayer = svgEl("g", { class: "nodes" }, svg);
  for (const n of NODES) {
    const g = svgEl("g", { class: `node k-${n.kind}`, "data-id": n.id, tabindex: "0", role: "button", "aria-controls": "p-component", "aria-current": "false", "aria-label": `${n.label}, ${n.sub} (${KIND_SPOKEN[n.kind]})` }, nodeLayer);
    // A focus ring of its own, so no selected or coloured state can hide where focus is.
    svgEl("rect", { class: "focus-ring", x: n.x - 6, y: n.y - 6, width: n.w + 12, height: n.h + 12, rx: 21 }, g);
    if (n.kind === "ushko") svgEl("rect", { class: "halo", x: n.x - 2, y: n.y - 2, width: n.w + 4, height: n.h + 4, rx: 18 }, g);
    svgEl("rect", { class: "box", x: n.x, y: n.y, width: n.w, height: n.h, rx: 16 }, g);
    const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
    if (n.kind === "ushko") {
      const ic = svgEl("g", { class: "pod-ic", transform: `translate(${n.x + 22} ${cy - 13})` }, g);
      svgEl("rect", { width: 32, height: 26, rx: 9 }, ic);
      svgEl("circle", { cx: 10, cy: 12, r: 2.6 }, ic);
      svgEl("circle", { cx: 22, cy: 12, r: 2.6 }, ic);
    }
    const t1 = svgEl("text", { class: "t1", x: cx, y: n.sub ? cy - 9 : cy, "text-anchor": "middle", "dominant-baseline": "central" }, g);
    t1.textContent = n.label;
    if (n.sub) {
      const t2 = svgEl("text", { class: "t2", x: cx, y: cy + 15, "text-anchor": "middle", "dominant-baseline": "central" }, g);
      t2.textContent = n.sub;
    }
    const mt = svgEl("g", { class: "mt", visibility: "hidden" }, g);
    svgEl("rect", { class: "mtag-bg", x: n.x + n.w - 108, y: n.y - 13, width: 100, height: 24, rx: 12 }, mt);
    svgEl("text", { class: "mtag", x: n.x + n.w - 58, y: n.y - 1, "text-anchor": "middle", "dominant-baseline": "central" }, mt);
    g.addEventListener("click", () => selectNode(n.id, { fromMap: true }));
    g.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selectNode(n.id, { fromMap: true }); }
    });
    nodeEls[n.id] = g;
  }

  const setHot = (id) => {
    for (const e of EDGES) edgeEls[e.id].classList.toggle("hot", !!id && (e.from === id || e.to === id));
  };
  const trace = (nodes, edges) => {
    const on = !!(nodes && nodes.length) || !!(edges && edges.length);
    svg.classList.toggle("tracing", on);
    for (const id in nodeEls) nodeEls[id].classList.toggle("on", on && arr(nodes).includes(id));
    for (const id in edgeEls) edgeEls[id].classList.toggle("on", on && arr(edges).includes(id));
  };
  // On phones the map scrolls sideways: bring the highlighted boxes into the middle of it.
  const centreOn = (ids) => {
    if (mapScroll.scrollWidth <= mapScroll.clientWidth + 4) return;
    const els = ids.map((id) => nodeEls[id]).filter(Boolean);
    if (!els.length) return;
    const rects = els.map((el) => el.getBoundingClientRect());
    let left = Math.min(...rects.map((r) => r.left)), right = Math.max(...rects.map((r) => r.right));
    const box = mapScroll.getBoundingClientRect();
    if (right - left > box.width) { left = rects[0].left; right = rects[0].right; }
    mapScroll.scrollBy({ left: (left + right) / 2 - (box.left + box.width / 2), behavior: smooth });
  };

  // ---- the panel -----------------------------------------------------------------------------------

  const tabs = [...document.querySelectorAll('.tabs [role="tab"]')];
  const panels = { component: document.getElementById("p-component"), walk: document.getElementById("p-walk"), modes: document.getElementById("p-modes") };
  document.querySelector(".panel").append(status);
  let tab = "component";
  let selected = "ushko";

  const showTab = (name, focus) => {
    tab = name;
    for (const t of tabs) {
      const on = t.dataset.tab === name;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    }
    for (const k in panels) panels[k].hidden = k !== name;
    if (name !== "walk") { stopPlay(); trace(); }
    if (name !== "modes") setMode(null);
    if (name === "walk") playStep();
    if (name === "modes") renderModes();
    checkDock();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => showTab(t.dataset.tab));
    t.addEventListener("keydown", (ev) => {
      if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
      let to = null;
      if (ev.key === "ArrowRight") to = (i + 1) % tabs.length;
      else if (ev.key === "ArrowLeft") to = (i - 1 + tabs.length) % tabs.length;
      else if (ev.key === "Home") to = 0;
      else if (ev.key === "End") to = tabs.length - 1;
      if (to == null) return;
      ev.preventDefault();
      showTab(tabs[to].dataset.tab, true);
    });
  });

  // components
  function selectNode(id, opts) {
    opts = opts || {};
    selected = id;
    for (const k in nodeEls) {
      nodeEls[k].classList.toggle("sel", k === id);
      nodeEls[k].setAttribute("aria-current", String(k === id));
    }
    setHot(id);
    if (tab !== "component") showTab("component");
    const narrow = STACK.matches;
    renderComponent(id, !!(opts.fromMap && narrow));
    if (opts.fromMap && narrow) panels.component.scrollIntoView({ behavior: smooth, block: "start" });
    if (!opts.quiet) announce(`${nameOf(id)}: details shown${narrow ? " below the map" : " beside the map"}.`);
  }

  function badge(kind) {
    const b = h("span", { class: `badge k-${kind}` });
    if (kind === "ushko") b.append(h("span", { class: "mini-pod", "aria-hidden": "true" }, h("i"), h("i")));
    b.append(KIND_LABEL[kind]);
    return b;
  }

  // In the panel a chip switches the panel; in the full design it is a link to that component.
  const nodeChip = (id) => h("button", { class: `chip k-${kindOf(id)}`, type: "button", text: nameOf(id), onclick: () => selectNode(id) });
  const nodeLink = (id) => h("a", { class: `chip k-${kindOf(id)}`, href: `#c-${id}`, text: nameOf(id) });

  // An input's source or an output's target: "store", "store (market-store)", "ushko and risk (replay only)".
  // Node ids become links; anything else stays as written.
  function who(raw) {
    const s = String(raw == null ? "" : raw);
    const m = /^([a-z]+(?:\s+and\s+[a-z]+)*)\s*(\(.*\))?$/.exec(s);
    const ids = m ? m[1].split(/\s+and\s+/) : [];
    if (!ids.length || !ids.every((x) => byId[x])) return h("span", { class: "who" }, h("b", { text: s }));
    let note = m[2] ? m[2].slice(1, -1).trim() : "";
    if (EDGE_IDS.has(note)) note = "";
    return h("span", { class: "who" }, ids.map((x, i) => [i ? " and " : null, nodeLink(x)]), note ? h("span", { class: "via" }, rich(note)) : null);
  }

  function renderComponent(id, focusTitle) {
    const s = S[id] || {};
    const k = kindOf(id);
    const p = panels.component;
    // The chip that was clicked is about to be replaced: move focus to the new heading instead.
    const hadFocus = p.contains(document.activeElement);
    p.replaceChildren();
    p.append(badge(k));
    p.append(h("h3", { class: "p-title", tabindex: "-1", text: s.title || nameOf(id) }));
    if (s.tagline) p.append(h("p", { class: "p-tag" }, rich(s.tagline)));
    if (s.summary) p.append(h("p", { class: "p-sum" }, rich(s.summary)));
    const links = EDGES.filter((e) => e.from === id || e.to === id);
    if (links.length) {
      p.append(h("h4", { class: "p-h", text: "Talks to" }));
      p.append(h("div", { class: "links" }, links.map((e) => {
        const out = e.from === id;
        const other = out ? e.to : e.from;
        return h("div", { class: "link-row" },
          h("span", { class: "dir" }, h("span", { "aria-hidden": "true", text: e.both ? "⇄" : out ? "→" : "←" }), srOnly(e.both ? "Exchanges with" : out ? "Sends to" : "Receives from")),
          nodeChip(other), h("span", { class: "what", text: e.desc }));
      })));
    }
    if (S[id]) p.append(h("a", { class: "more", href: `#c-${id}`, text: "Read the full design ↓" }));
    else p.append(h("p", { class: "hint", text: "The full design for this part is being written." }));
    if (hadFocus || focusTitle) p.querySelector(".p-title").focus({ preventScroll: true });
  }

  // walkthroughs
  const SCN = [];
  if (SC.lifecycle) SCN.push({ id: "lifecycle", kind: "life", title: SC.lifecycle.title, intro: SC.lifecycle.intro, steps: arr(SC.lifecycle.steps) });
  for (const d of arr(SC.drills)) if (arr(d.steps).length) SCN.push({ id: d.id, kind: "drill", title: d.title, intro: d.intro, steps: arr(d.steps), lesson: d.lesson });
  let scn = 0, step = 0, timer = null, lastSaid = "";
  const TICK_MS = 4200;

  // The player is built once; each step only updates it, so focus never has to move (and a screen
  // reader is not told "Pause, button" again on every autoplay tick).
  const W = {};
  function buildWalk() {
    const p = panels.walk;
    if (!SCN.length) { p.append(h("p", { class: "hint", text: "Walkthroughs are being written." })); return; }
    W.name = h("p", { class: "scn-name" });
    W.count = h("span", { class: "step-count" });
    W.pips = h("span", { class: "pips", "aria-hidden": "true" });
    W.back = h("button", { class: "ctl", type: "button", "data-ctl": "back", text: "← Back", onclick: () => go(-1) });
    W.play = h("button", { class: "ctl primary", type: "button", "data-ctl": "play", onclick: togglePlay });
    W.next = h("button", { class: "ctl", type: "button", "data-ctl": "next", text: "Next →", onclick: () => go(1) });
    W.body = h("div", { class: "step-body" });
    W.list = h("div", { class: "scn-list" });
    W.items = SCN.map((x, i) => {
      if (i === 0) W.list.append(h("p", { class: "scn-group", text: "A trade, start to finish" }));
      if (x.kind === "drill" && (i === 0 || SCN[i - 1].kind !== "drill")) W.list.append(h("p", { class: "scn-group", text: "Failure drills" }));
      const b = h("button", { class: `scn ${x.kind === "drill" ? "drill" : ""}`, type: "button", "data-ctl": `scn-${i}`, onclick: () => { scn = i; step = 0; stopPlay(); playStep(); } },
        h("span", { class: "dot", "aria-hidden": "true" }), x.title);
      W.list.append(b);
      return b;
    });
    // The controls sit above the text, so they stay put however long a step is.
    p.append(h("div", { class: "player" }, W.name, h("div", { class: "player-top" }, W.count, W.pips), h("div", { class: "controls" }, W.back, W.play, W.next), W.body),
      h("p", { class: "scn-more", text: "More walkthroughs" }), W.list);
  }
  // Disabling a focused button drops focus to the page: hand it to Play first.
  const safeDisable = (btn, off, fallback) => {
    if (off && document.activeElement === btn) fallback.focus({ preventScroll: true });
    btn.disabled = off;
  };
  function renderWalk() {
    if (!SCN.length) return;
    if (!W.play) buildWalk();
    const x = SCN[scn];
    const s = x.steps[step] || {};
    const last = step >= x.steps.length - 1;
    W.name.textContent = x.title;
    W.count.textContent = `Step ${step + 1} of ${x.steps.length}`;
    W.pips.replaceChildren(...x.steps.map((_, i) => h("i", { class: i === step ? "on" : i < step ? "past" : "" })));
    W.play.textContent = timer ? "Pause" : last ? "Replay" : "Play";
    safeDisable(W.back, step === 0, W.play);
    safeDisable(W.next, last, W.play);
    W.body.replaceChildren(...[
      step === 0 && x.intro ? h("p", { class: "scn-intro" }, rich(x.intro)) : null,
      h("p", { class: "step-title" }, rich(s.title)),
      h("p", { class: "step-text" }, rich(s.text)),
      last && x.lesson ? h("p", { class: "lesson" }, h("b", { text: "The lesson: " }), rich(x.lesson)) : null,
    ].filter(Boolean));
    W.items.forEach((b, i) => b.setAttribute("aria-pressed", String(i === scn)));
    updateDock();
  }
  function playStep() {
    if (!SCN.length) { renderWalk(); return; }
    const x = SCN[scn];
    const s = x.steps[step] || {};
    const nodes = arr(s.nodes).filter((n) => nodeEls[n]);
    trace(nodes, arr(s.edges).filter((e) => edgeEls[e]));
    renderWalk();
    centreOn(nodes);
    const key = `${scn}:${step}`;
    if (key !== lastSaid) {
      lastSaid = key;
      announce(`${plain(x.title)}. Step ${step + 1} of ${x.steps.length}: ${plain(s.title)}`);
    }
  }
  function startTimer() {
    if (timer) clearInterval(timer);
    timer = setInterval(() => go(1, true), TICK_MS);
    svg.classList.add("playing");
  }
  function stopPlay() {
    if (timer) { clearInterval(timer); timer = null; }
    svg.classList.remove("playing");
  }
  function go(d, auto) {
    if (!SCN.length) return;
    const n = SCN[scn].steps.length;
    step = Math.max(0, Math.min(n - 1, step + d));
    if (step >= n - 1) stopPlay();          // the last step ends autoplay at once
    else if (timer && !auto) startTimer();  // a manual step gets a full interval before the next
    playStep();
  }
  function togglePlay() {
    if (timer) { stopPlay(); renderWalk(); return; }
    if (step >= SCN[scn].steps.length - 1) step = 0;
    startTimer();
    playStep();
  }
  panels.walk.addEventListener("keydown", (ev) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    if (ev.target.closest(".scn")) return;
    if (ev.key === "ArrowRight") { ev.preventDefault(); go(1); }
    if (ev.key === "ArrowLeft") { ev.preventDefault(); go(-1); }
  });

  // When the map and the panel are stacked, a small dock keeps the walkthrough controls next to the map.
  const dock = h("div", { class: "walk-dock", role: "group", "aria-label": "Walkthrough controls", hidden: "" });
  const dockCount = h("span", { class: "dock-count" });
  const dockTitle = h("span", { class: "dock-title" });
  const dockBack = h("button", { class: "dock-btn", type: "button", "aria-label": "Previous step", text: "←", onclick: () => go(-1) });
  const dockPlay = h("button", { class: "dock-btn play", type: "button", onclick: togglePlay });
  const dockNext = h("button", { class: "dock-btn", type: "button", "aria-label": "Next step", text: "→", onclick: () => go(1) });
  dock.append(dockCount, dockTitle, dockBack, dockPlay, dockNext);
  // Right after the map in the DOM, so Tab goes map → dock → panel; position: fixed keeps it on screen.
  mapWrap.after(dock);
  function updateDock() {
    if (!SCN.length) return;
    const x = SCN[scn];
    const last = step >= x.steps.length - 1;
    dockCount.textContent = `${step + 1}/${x.steps.length}`;
    dockTitle.textContent = plain((x.steps[step] || {}).title);
    dockPlay.textContent = timer ? "Pause" : last ? "Replay" : "Play";
    safeDisable(dockBack, step === 0, dockPlay);
    safeDisable(dockNext, last, dockPlay);
  }
  function checkDock() {
    let show = false;
    if (tab === "walk" && STACK.matches && SCN.length) {
      const m = mapWrap.getBoundingClientRect();
      const c = panels.walk.querySelector(".controls");
      const cr = c ? c.getBoundingClientRect() : null;
      const mapIn = m.bottom > 140 && m.top < innerHeight - 140;
      const ctlIn = !!cr && cr.top < innerHeight - 8 && cr.bottom > 72;
      show = (mapIn && !ctlIn) || (dock.contains(document.activeElement) && !ctlIn);
    }
    // Hiding a focused dock would drop focus: hand it to the same control in the panel.
    if (!show && dock.contains(document.activeElement) && W.play) {
      const f = document.activeElement;
      const to = f === dockBack ? W.back : f === dockNext ? W.next : W.play;
      (to.disabled ? W.play : to).focus({ preventScroll: true });
    }
    dock.hidden = !show;
  }
  let dockQueued = null;
  const queueDock = () => { if (!dockQueued) dockQueued = setTimeout(() => { dockQueued = null; checkDock(); }, 50); };
  addEventListener("scroll", queueDock, { passive: true });
  addEventListener("resize", queueDock);

  // modes
  let mode = null;
  const MODES = arr(SC.modes).filter((m) => m && m.id);
  const ribbon = document.getElementById("mode-ribbon");
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  function setMode(id) {
    mode = id;
    const tags = (id && MODE_TAGS[id]) || {};
    for (const n of NODES) {
      const mt = nodeEls[n.id].querySelector(".mt");
      const tag = tags[n.id];
      const t = mt.querySelector("text"), bg = mt.querySelector("rect");
      mt.setAttribute("visibility", tag ? "visible" : "hidden");
      t.textContent = tag || "";
      if (tag) {
        // Size the pill from the text, right-aligned to the box (hidden text is still laid out).
        const w = Math.ceil(t.getComputedTextLength()) + 26;
        bg.setAttribute("width", w);
        bg.setAttribute("x", n.x + n.w - 8 - w);
        t.setAttribute("x", n.x + n.w - 8 - w / 2);
      }
    }
    const m = MODES.find((x) => x.id === id);
    ribbon.hidden = !m;
    ribbon.textContent = m ? `${cap(m.id)} mode` : "";
  }
  function renderModes() {
    const p = panels.modes;
    const had = p.contains(document.activeElement) ? document.activeElement.getAttribute("data-ctl") : null;
    p.replaceChildren();
    if (!MODES.length) { p.append(h("p", { class: "hint", text: "Modes are being written." })); return; }
    if (!mode) setMode(MODES[0].id);
    p.append(h("div", { class: "mode-btns", role: "group", "aria-label": "Mode" }, MODES.map((m) =>
      h("button", { type: "button", "data-ctl": `mode-${m.id}`, "aria-pressed": String(m.id === mode), text: cap(m.id), onclick: () => { setMode(m.id); renderModes(); announce(`${cap(m.id)} mode shown on the map.`); } }))));
    const m = MODES.find((x) => x.id === mode);
    p.append(h("h3", { class: "p-title", text: m.title || cap(m.id) }));
    if (m.text) p.append(h("p", { class: "p-sum" }, rich(m.text)));
    if (arr(m.swaps).length) {
      p.append(h("h4", { class: "p-h", text: "What changes" }));
      p.append(h("div", { class: "swaps" }, m.swaps.map((sw) => h("p", { class: "swap" }, h("b", { text: `${nameOf(sw.node)}: ` }), rich(sw.becomes)))));
    }
    if (m.promoteWhen) p.append(h("div", { class: "promote" }, h("b", { text: m.id === "live" ? "Stays live while" : "Move on when" }), rich(m.promoteWhen)));
    if (had) { const el = p.querySelector(`[data-ctl="${had}"]`); if (el) el.focus({ preventScroll: true }); }
  }

  // ---- the full design -----------------------------------------------------------------------------

  const card = (title, cls, ...kids) => h("section", { class: `card ${cls || ""}` }, h("h4", { text: title }), ...kids);
  // A card that starts folded: its title and a count, opened on demand.
  const foldAt = (level, title, count, cls, ...kids) => h("details", { class: `card fold ${cls || ""}` },
    h("summary", {}, h(level, { text: title }), h("span", { class: "count" }, String(count), srOnly(count === 1 ? " item" : " items"))),
    h("div", { class: "fold-body" }, ...kids));
  const fold = (...args) => foldAt("h4", ...args);
  const ul = (items) => h("ul", {}, arr(items).map((x) => h("li", {}, rich(x))));
  const ol = (items) => h("ol", {}, arr(items).map((x) => h("li", {}, rich(x))));
  // Definitions keep their columns and scroll sideways; tabindex lets a keyboard scroll them too.
  const code = (text, label) => h("pre", { tabindex: "0", role: "group", "aria-label": label }, h("code", { text }));
  // Tables keep explicit roles, so they stay tables for screen readers when phones show rows as cards.
  const table = (heads, rows) => h("div", { class: "tbl-wrap" }, h("table", { class: "fail", role: "table" },
    h("thead", { role: "rowgroup" }, h("tr", { role: "row" }, heads.map((x) => h("th", { scope: "col", role: "columnheader", text: x })))),
    h("tbody", { role: "rowgroup" }, rows.map((cells) => h("tr", { role: "row" }, cells.map((c, i) => h("td", { role: "cell", "data-label": heads[i] }, c)))))));

  function renderSections() {
    const root = document.getElementById("sections");
    const index = document.getElementById("comp-index");
    for (const id of ORDER) {
      const s = S[id];
      if (!s) continue;
      const k = kindOf(id);
      index.append(h("a", { href: `#c-${id}`, class: `k-${k}` }, k === "ushko" ? h("span", { class: "mini-pod", "aria-hidden": "true" }, h("i"), h("i")) : null, nameOf(id)));
      const openAll = h("button", { class: "to-map", type: "button", text: "Open all", "aria-expanded": "false" });
      const head = h("header", { class: "comp-head" },
        h("div", {}, badge(k), h("h3", { text: s.title || nameOf(id) }), s.tagline ? h("p", { class: "comp-tag" }, rich(s.tagline)) : null),
        h("div", { class: "comp-acts" },
          openAll,
          h("button", { class: "to-map", type: "button", text: "Show on the map", onclick: () => {
            document.getElementById("map").scrollIntoView({ behavior: smooth });
            selectNode(id, { quiet: true });
            nodeEls[id].focus({ preventScroll: true });
          } })),
        s.summary ? h("p", { class: "comp-sum" }, rich(s.summary)) : null,
        id === "ushko" ? h("p", { class: "is-ushko-note" }, h("span", { class: "mini-pod", "aria-hidden": "true" }, h("i"), h("i")),
          "Carried over from the Ushko that already wakes the agent farm when builds, reviews and tickets change.") : null);
      const cards = h("div", { class: "cards" });
      if (id === "ushko" && arr(s.fromUshko).length) cards.append(card("What carries over from Ushko, and what changes", "wide ushko-carry", ul(s.fromUshko)));
      if (arr(s.responsibilities).length) cards.append(card("Responsibilities", "", ul(s.responsibilities)));
      if (arr(s.inputs).length || arr(s.outputs).length) {
        const io = h("div", { class: "io" });
        if (arr(s.inputs).length) {
          io.append(h("p", { class: "io-label", text: "In" }));
          for (const x of s.inputs) io.append(h("div", { class: "io-row" }, who(x.from), h("span", { class: "what" }, rich(x.what))));
        }
        if (arr(s.outputs).length) {
          io.append(h("p", { class: "io-label", text: "Out" }));
          for (const x of s.outputs) io.append(h("div", { class: "io-row" }, who(x.to), h("span", { class: "what" }, rich(x.what))));
        }
        cards.append(card("Inputs and outputs", "io-card", io));
      }
      if (id !== "ushko" && arr(s.fromUshko).length) cards.append(card("Carried over from Ushko", "wide ushko-carry", ul(s.fromUshko)));
      if (arr(s.decisions).length) cards.append(fold("Design decisions", s.decisions.length, "wide", h("dl", { class: "dec" }, s.decisions.map((d) => [h("dt", {}, rich(d.decision)), h("dd", {}, rich(d.why))]))));
      if (arr(s.failures).length) {
        cards.append(fold("Failure modes", s.failures.length, "wide", table(["What breaks", "How we notice", "What happens"],
          s.failures.map((f) => [rich(f.failure), rich(f.detect), rich(f.respond)]))));
      }
      if (arr(s.interfaces).length) {
        cards.append(fold("Interfaces", s.interfaces.length, "wide", ...s.interfaces.map((x) => h("details", { class: "iface" },
          h("summary", {}, h("span", { text: x.name }), h("span", { class: "kind", text: x.kind })),
          code(x.definition, `${x.name} definition`)))));
      }
      if (arr(s.buildOrder).length) cards.append(fold("Build first", s.buildOrder.length, "", ol(s.buildOrder)));
      if (arr(s.candidates).length) cards.append(fold("Candidates to evaluate", s.candidates.length, "", h("div", { class: "cands" }, s.candidates.map((c) => h("p", { class: "cand" }, h("b", { text: c.name }), " ", h("span", {}, rich(c.note)))))));
      if (arr(s.openQuestions).length) cards.append(fold("Open questions", s.openQuestions.length, "", ul(s.openQuestions)));
      const article = h("article", { class: `comp k-${k}`, id: `c-${id}`, "aria-labelledby": `c-${id}-h` }, head, cards);
      root.append(article);
      head.querySelector("h3").id = `c-${id}-h`;
      const folds = [...article.querySelectorAll("details.fold, details.iface")];
      const sync = () => {
        const all = folds.every((d) => d.open);
        openAll.textContent = all ? "Close all" : "Open all";
        openAll.setAttribute("aria-expanded", String(all));
      };
      openAll.addEventListener("click", () => { const open = !folds.every((d) => d.open); folds.forEach((d) => { d.open = open; }); sync(); });
      folds.forEach((d) => d.addEventListener("toggle", sync));
    }
  }

  function renderContract() {
    const c = A.contract;
    const root = document.getElementById("contract-body");
    if (!c) return;
    const grid = h("div", { class: "contract-grid" });
    if (arr(c.glossary).length) grid.append(foldAt("h3", "Glossary", c.glossary.length, "wide", h("dl", { class: "gloss" }, c.glossary.map((g) => [h("dt", {}, rich(g.term)), h("dd", {}, rich(g.meaning))]))));
    if (arr(c.limits).length) {
      grid.append(foldAt("h3", "Hard limits the risk engine enforces", c.limits.length, "wide", table(["Limit", "Meaning", "Example default"],
        c.limits.map((l) => [h("code", { text: l.name }), rich(l.meaning), rich(l.exampleDefault)]))));
    }
    if (arr(c.records).length) {
      grid.append(foldAt("h3", "Records", c.records.length, "wide", ...c.records.map((r) => h("details", { class: "iface" },
        h("summary", {}, h("span", { text: r.name }), h("span", { class: "kind", text: byId[r.owner] ? `written by ${nameOf(r.owner)}` : "shared" })),
        h("p", { class: "rec-purpose" }, rich(r.purpose)),
        code(r.definition, `${r.name} definition`)))));
    }
    root.append(grid);
  }

  // ---- start -----------------------------------------------------------------------------------------

  if (!window.ARCH) {
    const msg = "The design content did not load. Reload the page to try again.";
    document.getElementById("sections").append(h("p", { class: "noscript", text: msg }));
    panels.component.append(h("p", { class: "hint", text: msg }));
    return;
  }
  renderSections();
  renderContract();
  selectNode(selected, { quiet: true });
})();
