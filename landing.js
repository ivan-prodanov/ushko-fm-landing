// ushko.fm: everything on the page except the hero animation (wall.js builds that inside [data-wall-mount]).
// It reads the theses, the three fires and the replayed 2026 headlines from theses.js, fills in how many
// theses there are, plays one agent's year with and without Ushko, walks through one agent's wake-ups up
// to the order it placed, and lists every thesis.
// The model: each thesis's agent asks Ushko for news on its subject ("Nvidia news"). Ushko, plain code,
// wakes it when such news arrives; the agent reads it, most times concludes "not yet", and acts when
// the evidence lines up. A static site: no server behind it, and nothing here writes to the console.

(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const arr = (x) => (Array.isArray(x) ? x : []);
  const theses = arr(window.USHKO_THESES).filter((t) => t && t.id != null && t.thesis);
  const noise = arr(window.USHKO_NOISE).filter((n) => n && n.headline);
  const byId = new Map(theses.map((t) => [String(t.id), t]));
  const N = theses.length;

  // ---- small helpers ------------------------------------------------------------------------

  const h = (tag, cls, ...kids) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    for (const k of kids) if (k != null) el.append(k);
    return el;
  };
  // a hyphenated word ("wake-up", "stop-loss", "10-year") never splits at its hyphen. The web fonts have no non-breaking
  // hyphen (U+2011 would show a fallback glyph), so the word goes in a nowrap span: words(text) gives the nodes to append.
  const words = (s) => String(s == null ? "" : s).split(/([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)/).map((p, i) => (i % 2 ? h("span", "nw", p) : p)).filter((p) => p !== "");
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const FIRST = LENGTHS.reduce((a, n, i) => (a.push(a[i] + n), a), [0]); // day of year each month starts
  // "Mar 14" -> 72 (days since Jan 1), or -1 if it can't be read
  const dayOf = (s) => {
    const m = /^\s*([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})/.exec(String(s || ""));
    if (!m) return -1;
    const mi = MONTHS.findIndex((x) => x.toLowerCase() === m[1].toLowerCase());
    return mi < 0 ? -1 : Math.min(FIRST[mi] + Number(m[2]) - 1, 364);
  };
  const dateOf = (day) => {
    const d = Math.max(0, Math.min(364, Math.floor(day)));
    let mi = 0;
    while (mi < 11 && d >= FIRST[mi + 1]) mi++;
    return `${MONTHS[mi]} ${d - FIRST[mi] + 1}`;
  };
  const hhmm = (s) => (/^\s*\d{1,2}:\d{2}\s*$/.test(String(s || "")) ? String(s).trim() : "");
  // minutes since Jan 1 (US Eastern); an item with no time sits at midday, as in the hero
  const momentOf = (date, time) => {
    const d = dayOf(date);
    if (d < 0) return -1;
    const t = hhmm(time);
    return d * 1440 + (t ? Number(t.split(":")[0]) * 60 + Number(t.split(":")[1]) : 720);
  };
  const plain = (s) => String(s || "").replace(/^\s*[✓✔↓✕✗×]\s*/, "");
  const upFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");
  const lcFirst = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : "");
  const verdictKind = (v) => (/^\s*↓/.test(v || "") ? "warn" : /^\s*[✕✗×]/.test(v || "") ? "no" : "ok");
  // "wakes on tariff news", but "wakes on Nvidia news": a watch that starts with one of these generic words is
  // lowercased mid-sentence (the same list as in wall.js; add a word to both when a new generic watch needs it)
  const softWatch = (w) => (/^(Tariff|Oil|Sports|Election|Crypto|Retail|Weather|Gold|Bank|Bond|Housing|Jobs|Chip|Space|Media|Gaming|Natural|Metals|Crop|Shipping|Health|Obesity|Power|Bitcoin)\b/.test(w) ? lcFirst(w) : w);
  const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
  const word = (n) => WORDS[n] || String(n);
  const times = (n) => ["no times", "once", "twice"][n] || `${lcFirst(word(n))} times`;
  const andList = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  // an agent's reading, with "Not yet:" or "Now:" in bold
  const takeInto = (el, s) => {
    const m = /^(Not yet:|Now:)\s*(.*)$/.exec(String(s || ""));
    if (m) el.append(h("b", null, m[1]), " ", ...words(m[2]));
    else el.append(...words(s));
    return el;
  };
  const dateTime = (date, time) => {
    const el = h("span", "arc-d", String(date || ""));
    if (hhmm(time)) el.append(" ", h("small", null, hhmm(time)));
    return el;
  };

  // the agents that acted, in date order
  const fires = arr(window.USHKO_FIRES)
    .map((f) => ({ f, t: f && byId.get(String(f.thesis)), day: f ? dayOf(f.date) : -1, m: f ? momentOf(f.date, f.time) : -1 }))
    .filter((x) => x.t && x.day >= 0)
    .sort((a, b) => a.m - b.m);
  // the worked example: the one whose thesis came true the next morning, else the last one
  const example = fires.find((x) => x.f.followup && x.f.followup.headline) || fires[fires.length - 1];
  // the last day the news covers ("Dec 12"): the year so far ends there, the rest of it hasn't happened
  const lastItem = Math.max(-1, ...noise.map((n) => dayOf(n.date)), ...fires.map((x) => dayOf(x.f.followup ? x.f.followup.date : x.f.date)));
  const asOf = Math.max(lastItem, dayOf(window.USHKO_ASOF));
  const END = asOf >= 0 ? (asOf + 1) / 365 : 1;
  const checksBy = Math.round(END * 8760);

  // ---- how many theses, and how many acted ---------------------------------------------------

  function counts() {
    if (N) {
      const n = N.toLocaleString("en-US");
      document.querySelectorAll("[data-n]").forEach((el) => { el.textContent = n; });
    }
    const k = fires.length;
    const acts = document.querySelector("[data-acts-word]");
    if (acts) acts.textContent = k ? `${word(k)} acted` : "None acted";
    const upTo = document.querySelector("[data-asof]");
    if (upTo && asOf >= 0) upTo.textContent = dateOf(asOf);
    const dates = document.querySelector("[data-acts-dates]");
    if (dates) dates.textContent = k ? `. ${word(k)} agent${k === 1 ? "" : "s"} acted: on ${andList(fires.map((x) => `${x.f.date}${x.f.label ? ` (${x.f.label})` : ""}`))}` : "";
    if (!k) return;
    const order = document.querySelector("[data-order]");
    if (order && example && example.f.order) order.textContent = example.f.order;
  }

  // ---- one year, with and without Ushko -----------------------------------------------------
  // Without: an LLM re-reads the news every hour. With: one agent sleeps until news on its subject
  // arrives; each wake-up is a tick on the line, and the one it acted on is an amber pod. The playhead
  // stops on the last day the news covers: the rest of the year stays in the fog.

  function year() {
    const root = document.getElementById("yearplot");
    if (!root) return;
    const plot = root.querySelector(".year-plot");
    const btn = root.querySelector("[data-year-toggle]");
    const clock = root.querySelector("[data-clock]");
    const [laneOff, laneOn] = root.querySelectorAll(".lane");
    const countOff = laneOff.querySelector("[data-count]"), unitOff = laneOff.querySelector("[data-unit]");
    const countOn = laneOn.querySelector("[data-count]"), unitOn = laneOn.querySelector("[data-unit]");
    const sleeper = laneOn.querySelector("[data-sleeper]");
    const track = laneOn.querySelector(".track");
    const list = laneOn.querySelector("[data-wakes]");
    const fog = track.querySelector(".fog");
    const fogs = root.querySelectorAll(".fog");

    // the agent on the line: the first one that acted and was on the wall all year
    const lane = fires.find((x) => !x.t.added) || fires[0];
    const evs = [];
    if (lane) {
      const F = lane.f, tops = new Set(arr(lane.t.topics).map(String));
      for (const w of arr(F.wakes)) if (w && w.headline) evs.push({ kind: "wait", date: w.date, m: momentOf(w.date, w.time), head: w.short || w.headline, full: w.headline, take: w.take || "Not yet" });
      evs.push({ kind: "act", date: F.date, m: lane.m, head: F.short || F.headline, full: F.headline, take: F.take, order: F.order });
      // news on its subject after it acted wakes it too
      for (const n of noise) {
        const m = momentOf(n.date, n.time);
        if (m > lane.m && arr(n.topics).some((x) => tops.has(String(x)))) evs.push({ kind: "later", date: n.date, m, full: n.headline });
      }
      const fu = F.followup;
      if (fu && fu.headline && momentOf(fu.date, fu.time) > lane.m) evs.push({ kind: "later", date: fu.date, m: momentOf(fu.date, fu.time), full: fu.headline });
      evs.sort((a, b) => a.m - b.m);

      const thesis = laneOn.querySelector("[data-lane-thesis]"), watch = laneOn.querySelector("[data-lane-watch]");
      if (thesis) thesis.replaceChildren(...words(lane.t.thesis));
      if (watch) watch.textContent = softWatch(String(lane.t.watch || "news on its subject"));
    }

    list.replaceChildren();
    const pins = evs.filter((e) => e.m >= 0).map((e) => {
      const at = (Math.floor(e.m / 1440) + 0.5) / 365;
      const pod = e.kind === "act" ? h("span", "pod asleep xxs", h("i"), h("i")) : null;
      const dot = h("span", pod ? "wake" : "wake tick", pod);
      dot.style.setProperty("--s", at.toFixed(4));
      track.insertBefore(dot, fog);
      let tag = null;
      if (e.kind !== "later") {
        tag = h("li", `wake-tag is-${e.kind}`, h("b", "wt-d", e.date), h("span", "wt-h", ...words(e.head)), takeInto(h("span", "wt-k"), e.take));
        if (e.order) tag.append(h("span", "wt-o", `→ ${e.order}`));
        list.append(tag);
      }
      return { at, dot, pod, tag };
    });

    if (lane) {
      const told = evs.filter((e) => e.kind !== "later").map((e) => (e.kind === "act"
        ? `on ${e.date}, “${e.full}”, it acted${e.order ? ` and proposed “${e.order}”` : ""}`
        : `on ${e.date}, “${e.full}”, it concluded “${e.take}”`)).join("; ");
      plot.setAttribute("aria-label",
        `2026 so far (Jan 1 to ${dateOf(Math.min(END * 365 - 1, 364))}), twice. Without Ushko, an LLM re-reads the news every hour for a thesis: ${checksBy.toLocaleString("en-US")} check-ins, and almost all of them find nothing. ` +
        `With Ushko, the agent holding “${lane.t.thesis}” asked for ${softWatch(String(lane.t.watch || "news on its subject"))} and sleeps. ` +
        `In that time news on its subject woke it ${times(pins.length)}: ${told}.`);
    } else {
      plot.setAttribute("aria-label", `2026 so far (Jan 1 to ${dateOf(Math.min(END * 365 - 1, 364))}), twice. Without Ushko, an LLM re-reads the news every hour for a thesis: ${checksBy.toLocaleString("en-US")} check-ins, and almost all of them find nothing. With Ushko, an agent sleeps until news on its subject arrives.`);
      list.hidden = true;
    }
    countOn.textContent = String(pins.length);

    // The months under the moving date step aside while it passes over them. On a narrow track, wake-ups a few
    // days apart (Jan 9, Jan 17) would merge into one mark: each keeps a little room from the one before it, and
    // lights up when the playhead reaches it where it is drawn.
    const scale = root.querySelector(".scale");
    const months = [...scale.querySelectorAll("span")].map((el) => ({ el, m: parseFloat(el.style.getPropertyValue("--m")), w: 0 }));
    let SW = 0, BW = 0, lastQ = 0;
    const place = () => {
      const TW = track.clientWidth;
      if (!TW) return;
      let prev = null;
      for (const p of pins) {
        const half = p.pod ? 12 : 4.5, edge = p.pod ? 16 : 8;
        let x = Math.max(edge, Math.min(TW - edge, p.at * TW));
        if (prev) x = Math.max(x, prev.x + prev.half + half + 5);
        Object.assign(p, { x, half, shown: x / TW });
        p.dot.style.left = x.toFixed(1) + "px";
        prev = p;
      }
    };
    const measure = () => {
      SW = scale.clientWidth;
      BW = clock.offsetWidth;
      for (const mo of months) mo.w = mo.el.offsetWidth;
      place();
    };
    const dodge = (q) => {
      const x = Math.max(30, Math.min(SW - 30, q * SW));
      for (const mo of months) mo.el.classList.toggle("under", mo.w > 0 && Math.abs(mo.m * SW - x) < (BW + mo.w) / 2 + 14);
    };
    let queued = 0;
    const remeasure = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; measure(); const q = lastQ; shownQ = -1; show(q); }); };
    measure();
    addEventListener("resize", remeasure, { passive: true });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(remeasure);

    // Each frame writes only what changed: the fog and the playhead move by transform (no restyle of the whole
    // plot and no layout), the date and the counts only when their text changes, and nothing while it holds.
    let shownChecks = -1, shownWakes = -1, shownQ = -1, shownClock = "";
    clock.style.left = "0px";
    const show = (q) => {
      if (q === shownQ) return;
      shownQ = lastQ = q;
      for (const f of fogs) f.style.transform = `translateX(${(q * 100).toFixed(3)}%)`;
      clock.style.transform = `translateX(${Math.max(30, Math.min(SW - 30, q * SW)).toFixed(1)}px)`;
      const day = dateOf(Math.min(q * 365, END * 365 - 1));
      if (day !== shownClock) { shownClock = day; clock.textContent = day; }
      dodge(q);
      const checks = Math.round(q * 8760);
      if (checks !== shownChecks) {
        shownChecks = checks;
        countOff.textContent = checks.toLocaleString("en-US");
        unitOff.textContent = checks === 1 ? "check-in" : "check-ins";
      }
      let woke = 0, fresh = false;
      for (const p of pins) {
        const on = q >= (p.shown || p.at);
        p.dot.classList.toggle("on", on);
        if (p.pod) {
          p.pod.classList.toggle("asleep", !on);
          p.pod.classList.toggle("awake", on);
        }
        if (p.tag) p.tag.classList.toggle("on", on);
        if (on) { woke++; if (q - p.at < 14 / 365) fresh = true; }
      }
      if (woke !== shownWakes) {
        if (woke > shownWakes && shownWakes >= 0) {
          countOn.parentElement.classList.remove("tick");
          void countOn.offsetWidth;
          countOn.parentElement.classList.add("tick");
        }
        shownWakes = woke;
        countOn.textContent = String(woke);
        unitOn.textContent = woke === 1 ? "news wake-up" : "news wake-ups";
      }
      sleeper.classList.toggle("asleep", !fresh);
      sleeper.classList.toggle("awake", fresh);
    };

    if (reduced) { show(END); return; }

    const SWEEP = 12, HOLD = 3.6, REWIND = 0.8, LOOP = SWEEP + HOLD + REWIND;
    const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
    let t = 0, last = 0, raf = 0, seen = false, paused = false;
    const frame = (now) => {
      raf = 0;
      if (!seen || paused || document.hidden) return;
      t += Math.min(0.05, (now - last) / 1000);
      last = now;
      if (t > LOOP) t = 0;
      show(END * (t <= SWEEP ? t / SWEEP : t <= SWEEP + HOLD ? 1 : 1 - ease((t - SWEEP - HOLD) / REWIND)));
      raf = requestAnimationFrame(frame);
    };
    const run = () => {
      if (raf || !seen || paused || document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const label = btn.querySelector(".pb-label");
    const setPaused = (v) => {
      paused = v;
      btn.dataset.state = v ? "paused" : "playing";
      label.textContent = v ? "Play" : "Pause";
      root.classList.toggle("is-paused", v || !seen);
      run();
    };
    btn.hidden = false;
    btn.addEventListener("click", () => setPaused(!paused));
    new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      root.classList.toggle("is-paused", paused || !seen);
      run();
    }, { threshold: 0.3 }).observe(plot);
    document.addEventListener("visibilitychange", run);
    show(0);
  }

  // ---- one agent, from its thesis to its order --------------------------------------------
  // Every wake-up it had (each one news on its subject, each one "not yet"), the one it acted on,
  // the risk engine's verdict, and what happened next.

  function arc() {
    const root = document.querySelector("[data-arc]");
    if (!root) return;
    if (!example) {
      // no agent acted: no worked example (the static one in the page would not match the data)
      root.hidden = true;
      document.querySelectorAll("[data-arc-note], [data-arc-sub]").forEach((el) => { el.hidden = true; });
      return;
    }
    const { f: F, t: T } = example;
    // "One agent's November": the month its story runs in, or the year when it spans more than one
    const span = document.querySelector("[data-arc-when]");
    if (span) {
      const first = [T.added, ...arr(F.wakes).map((w) => w && w.date)].map(dayOf).filter((d) => d >= 0);
      const mo = (d) => MONTHS.findIndex((m, i) => d >= FIRST[i] && d < FIRST[i + 1]);
      const a = first.length ? Math.min(...first) : example.day, b = example.day;
      span.textContent = mo(a) === mo(b) ? MONTH_NAMES[mo(b)] : "2026";
    }
    const head = h("div", "arc-head",
      h("span", "pod awake sm", h("i"), h("i")),
      h("p", null, h("span", "arc-k", "Thesis"), " ", h("b", "arc-th", ...words(T.thesis)), " ",
        h("span", "arc-w", ...words(`Wakes on: ${T.watch || "news on its subject"}${T.added ? ` · written down ${T.added}` : ""}`))));
    head.firstChild.setAttribute("aria-hidden", "true");
    const log = h("ol", "arc-log");
    for (const w of arr(F.wakes)) {
      if (!w || !w.headline) continue;
      log.append(h("li", "is-wait", dateTime(w.date, w.time), h("span", "arc-h", ...words(w.headline)), takeInto(h("span", "arc-t"), w.take || "Not yet")));
    }
    const kind = verdictKind(F.verdict);
    const rejected = !!F.rejected || kind === "no";
    const flow = h("span", "arc-flow");
    if (F.order) flow.append(h("span", "af", h("small", null, "Proposes"), " ", h("b", null, ...words(F.order))));
    if (F.verdict) flow.append(h("span", `af af-${kind}`, h("small", null, "Risk engine"), " ", h("b", null, ...words(upFirst(plain(F.verdict))))));
    if (F.outcome) flow.append(h("span", `af ${rejected ? "af-no" : "af-ok"}`, h("small", null, rejected ? "Result" : "Broker"), " ", h("b", null, ...words(F.outcome))));
    log.append(h("li", "is-act", dateTime(F.date, F.time), h("span", "arc-h", ...words(F.headline)), takeInto(h("span", "arc-t"), F.take || "Acts"), flow));
    const fu = F.followup;
    if (fu && fu.headline) {
      const t = h("span", "arc-t", h("b", null, "Came true."));
      // ("9½ hours" never splits over two lines)
      if (fu.note) t.append(" ", ...words(String(fu.note).replace(/(\d½?|½) (hours?|minutes?)\b/g, "$1\u00a0$2")));
      log.append(h("li", "is-true", dateTime(fu.date, fu.time), h("span", "arc-h", ...words(fu.headline)), t));
    }
    root.replaceChildren(head, log);
  }

  // ---- every thesis, grouped by tag ---------------------------------------------------------

  function list() {
    const root = document.querySelector("[data-theses]");
    if (!root || !N) return;
    const acted = new Map(fires.map((x) => [String(x.f.thesis), x.f]));
    const groups = new Map();
    for (const t of theses) {
      const k = String(t.tag || "Other");
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
    const frag = document.createDocumentFragment();
    for (const [tag, items] of groups) {
      const ul = h("ul");
      ul.setAttribute("role", "list");
      for (const t of items) {
        const f = acted.get(String(t.id));
        const th = h("span", "th", ...words(t.thesis));
        if (f) th.append(" ", h("span", "fires", h("span", "sr", "(in 2026 its agent "), `acted ${f.date}`, h("span", "sr", ")")));
        // what it watches, then, apart from it, what it leans toward if it acts: the news is never the trade
        const wk = h("span", "wk", h("span", "wk-k", "Wakes on:"), " ", ...words(t.watch || "news on its subject"));
        if (t.then) {
          const dot = h("span", "wk-sep", "\u00a0· ");
          dot.setAttribute("aria-hidden", "true");
          // each move ("buy XLE", "sell the euro") stays whole and a line breaks only after its comma; "If it acts:"
          // stays whole too, and on the line of the first move
          const then = h("span", "then");
          String(t.then).split(/,\s*/).forEach((mv, i) => { if (i) then.append(", "); then.append(h("span", "nw", mv)); });
          wk.append(h("span", "sr", ";"), dot, h("span", "wk-k", "If it acts:"), "\u00a0", then);
        }
        ul.append(h("li", f ? "fired" : null, th, " ", wk));
      }
      frag.append(h("section", "tg", h("h3", null, tag, " ", h("span", "tg-n", String(items.length), h("span", "sr", items.length === 1 ? " thesis" : " theses"))), ul));
    }
    root.replaceChildren(frag);

    // A long list starts as a preview: every tag with its first few theses (and the ones that
    // acted), and a button that shows them all.
    const more = document.querySelector("[data-theses-more]");
    if (!more || N <= 40) return;
    const label = more.querySelector("[data-more-label]") || more;
    const closed = label.textContent;
    let open = false;
    const set = (v) => {
      open = v;
      root.classList.toggle("is-preview", !open);
      more.setAttribute("aria-expanded", String(open));
      label.textContent = open ? "Show fewer" : closed;
    };
    more.hidden = false;
    more.addEventListener("click", () => {
      set(!open);
      // the list just got much shorter: bring the button, which keeps the focus, back into view
      if (!open) more.scrollIntoView({ block: "nearest" });
    });
    set(false);
  }

  // ---- the page around it ------------------------------------------------------------------

  function reveal() {
    if (reduced || !("IntersectionObserver" in window)) return;
    const els = document.querySelectorAll(".reveal");
    document.documentElement.classList.add("reveal-on");
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    els.forEach((el) => io.observe(el));
  }

  function header() {
    const top = document.getElementById("top");
    const hero = document.getElementById("hero");
    if (!top || !hero) return;
    // On one column the words under the picture are ink on the light part of the sky: once that part is under the
    // header, the header turns light (on two columns, once the hero has gone)
    const stage = hero.querySelector(".stage");
    const oneCol = matchMedia("(max-width: 1023px)");
    top.classList.add("is-fixed");
    const on = () => {
      const light = oneCol.matches && stage ? stage.getBoundingClientRect().bottom : hero.getBoundingClientRect().bottom;
      const past = light < top.offsetHeight;
      top.classList.toggle("is-scrolled", scrollY > 8 && !past);
      top.classList.toggle("is-light", past);
    };
    addEventListener("scroll", on, { passive: true });
    addEventListener("resize", on, { passive: true });
    on();
  }

  counts();
  year();
  arc();
  list();
  reveal();
  header();
})();
