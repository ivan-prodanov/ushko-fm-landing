/* Ushko · the wall (final): the hero animation for ushko.fm.

   A deep field of small sleeping pods, one per thesis, sways slowly in parallax. Ushko, the coral
   pod, sits on the news ticker at the bottom. A year of real headlines replays through the ticker;
   for each one Ushko glances down at it, a shimmer runs over the field, and nothing wakes ("0 of N
   theses match"). Three times a year a confirmed event matches exactly one thesis: a coral beam finds
   that one pod, it wakes, and the camera dives from the whole field into it while the rest blurs and
   falls away. The card shows the thesis and four steps (woken, proposed, checked, sent or nothing),
   and an order ticket goes from the card through the risk engine into the broker, or is stopped at
   the risk engine and drops away. Then the camera pulls back out and that pod keeps a badge.

   The intro (optional, once per page load, about ten seconds): the camera starts very close on one
   sleeping pod with its thesis under it, steps back as a second pod pops in with its own, and the
   first line of text appears ("You already know what you'd do."). Then it pulls all the way out while
   the rest of the field pops in, faster and faster ("You just don't know when."; the two first pods
   keep a faint ring so the eye can follow them), Ushko pops up on the ticker ("Ushko does."), and the
   three lines shrink into their corner and land there together, where the page's own heading takes
   over; then the count chip comes in under it, and the year starts. The two close-up pods are the
   first two that fire, so the year pays the intro off. A click or tap on the picture, Space, Enter or
   Escape skips to the end of it; a small "Skip intro" button turns into a quiet "Replay intro" once
   it is over.

   Drop-in:  window.UshkoWall.mount(el, { theses, fires, noise, full, intro }) -> { pause(), play(), destroy() }
   It builds everything inside el (el itself is left as it is): a .w-scene[role=img] with the
   picture, and a Pause button (plus the Skip / Replay intro button) over its top right corner.
     full: true          the picture is the whole screen: a narrower ticker, the dive's card kept clear
                         of the page's heading, the count chip under that heading
     intro: { lines: [3 strings], stack: element }
                         play the intro with these three lines; stack is the page's heading that holds
                         the same three lines (one child each) in their corner: the lines fly into it,
                         and it is hidden while the intro plays
   Elements with [data-wall-mount] mount themselves from window.USHKO_THESES / USHKO_FIRES /
   USHKO_NOISE; [data-wall-full] sets full, and [data-wall-intro="#selector"] names the heading
   (its children's text are the lines).
   Everything on screen is a pure function of one clock, so ?debug&t=SECONDS freezes any beat, with
   t counted from the start of the intro (add &info for the beat times, &nofilter to try the
   no-canvas-filter path). ?skip starts right after the intro. ?fire=N skips the intro and starts the
   year just before the Nth moment (and picks the still frame under reduced motion). Under reduced
   motion there is no intro: one still frame, with the three lines already in their corner. */
(function () {
  "use strict";
  if (window.UshkoWall) return;

  // ---- small helpers ----------------------------------------------------------------------------
  const PI2 = Math.PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const env = (a, b, t) => clamp((t - a) / (b - a), 0, 1);
  const lerp = (a, b, x) => a + (b - a) * x;
  const smooth = (x) => x * x * (3 - 2 * x);
  const inOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const out3 = (x) => 1 - Math.pow(1 - x, 3);
  const backOut = (x) => { const c = 1.7; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
  const bump = (a, b, t) => Math.sin(Math.PI * env(a, b, t));
  const fin = (...a) => a.every((x) => typeof x === "number" && isFinite(x));
  const rgb = (c, a) => (a == null ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`);
  const mixc = (c1, c2, x) => [lerp(c1[0], c2[0], x), lerp(c1[1], c2[1], x), lerp(c1[2], c2[2], x)];
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th");
  // keep "300 → 120" and hyphenated words in one piece when a narrow card wraps
  const tidy = (s) => esc(s).replace(/([A-Za-z])-([A-Za-z])/g, "$1\u2011$2").replace(/(\d[\d,.]*\s*→\s*\d[\d,.]*)/g, '<span class="w-nw">$1</span>');
  function seeded(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const hash = (a, b) => { let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35); h ^= h >>> 13; h = Math.imul(h, 0x27d4eb2f); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

  // ---- the calendar -----------------------------------------------------------------------------
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MLEN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const MSTART = MLEN.map((_, i) => MLEN.slice(0, i).reduce((a, b) => a + b, 0));
  function parseDay(s) {
    const m = /^\s*([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{1,2})/.exec(String(s || ""));
    if (!m) return -1;
    const mi = MON.indexOf(m[1][0].toUpperCase() + m[1].slice(1).toLowerCase());
    return mi < 0 ? -1 : MSTART[mi] + clamp(+m[2], 1, MLEN[mi]) - 1;
  }
  function dayLabel(d) {
    d = clamp(Math.floor(d + 1e-6), 0, 364);
    let mi = 11;
    while (MSTART[mi] > d) mi--;
    return MON[mi] + " " + (d - MSTART[mi] + 1);
  }
  const hhmm = (s) => (/^\s*\d{1,2}:\d{2}\s*$/.test(String(s || "")) ? String(s).trim() : "");

  // ---- the beats ----------------------------------------------------------------------------------
  // One fire, in seconds from the moment its headline lands in the ticker.
  const B = {
    lock: 0.22, beamA: 0.28, beamB: 0.8, wake: 0.8,
    zoomA: 1.3, zoomB: 2.95, cardA: 2.55, cardB: 3.0, ticks: [3.1, 3.7, 4.35, 5.0],
    grey: 5.45, foldA: 7.3, foldB: 7.55, backA: 7.35, backB: 8.95, badge: 8.65,
  };
  const FIRE = 9.5;      // a fire's slot
  const GAP0 = 1.15;     // the quick headlines that open the year
  const GAP = 1.3;       // an ordinary headline's slot
  const NEAR = 1.9;      // a headline that nearly matches a thesis (that thesis shows beside it)
  const ADD = 3.0;       // a headline on the day a new thesis is written down (its pod drops in)
  const FOLLOW = 3.4;    // what happened next, right after a fire
  const RUN = 0.3;       // the calendar rolls on to the new headline's date as it lands
  const END_HOLD = 3.6;  // the end of the year: the woken pods ringed and labelled
  const RESET = 0.5;     // the badges fade, the year starts again
  const MAX_LOOP = 62;
  const RING = 1.3;      // the shimmer that runs over the field when Ushko hears something
  const STILL_U = B.ticks[3] + 1.0; // reduced motion: a fire with its card open, ticks done, ticket docked

  // The intro, in seconds from the page load. The year starts at IB.end.
  const IB = {
    pod1: 0.15, tag1: 0.55,              // one pod, very close (the camera creeps in on it); then its thesis
    out1A: 1.3, out1B: 2.6,              // the camera steps back...
    pod2: 1.95, tag2d: 0.3,              // ...and a second pod pops in beside it as soon as it is in frame
                                         // (pod2 is the earliest; the layout may make it later), its thesis tag2d after
    l1: 3.45,                            // "You already know what you'd do." (the two theses have the screen to themselves first)
    crowdA: 4.0, crowdB: 7.3,            // the rest pop in, a few, then more and more
    tagsOff: 4.8,                        // the two theses step aside (their pods keep a faint ring)
    out2A: 4.5, out2B: 7.7,              // the camera pulls all the way out
    l2: 5.3,                             // "You just don't know when."
    tick: 7.25, ushko: 7.6,              // the ticker slides up, Ushko pops up on it
    l3: 8.35,                            // "Ushko does." (and Ushko's attention runs over the field)
    flyA: 9.95, end: 10.75,              // the lines shrink into their corner and land there together; the year starts
    chip: 0.3,                           // then the count chip fades in under it
  };
  const IL = [IB.l1, IB.l2, IB.l3];
  const IN = 0.5;      // a line's way in
  const BACK = 0.56;   // an earlier line steps back to this size when the next one arrives

  function buildTimeline(fires, noise) {
    // the headlines between the fires: every picked one (and every one that adds a thesis), at least
    // three before the first fire and three between the first two, at least one between later fires
    const cuts = [-1].concat(fires.map((F) => F.day), [366]);
    const hasPicks = noise.some((n) => n.pick);
    const groups = [];
    for (let i = 0; i + 1 < cuts.length; i++) groups.push(noise.filter((n) => n.day > cuts[i] && n.day < cuts[i + 1]));
    const minOf = (i) => (!fires.length ? 8 : i <= 1 ? 3 : i < fires.length ? 1 : fires[i - 1] && fires[i - 1].follow ? 0 : 1);
    const lenOf = (n, i) => (n.adds ? ADD : n.near != null ? NEAR : i === 0 && fires.length ? GAP0 : GAP);
    const sel = groups.map((g, i) => {
      let s = g.filter((n) => n.adds || (hasPicks && n.pick));
      let need = Math.min(g.length, Math.max(minOf(i), hasPicks ? 0 : Math.round((cuts[i + 1] - Math.max(0, cuts[i])) / 40)));
      if (s.length < need) {
        const rest = g.filter((n) => s.indexOf(n) < 0), k = need - s.length;
        for (let j = 0; j < k; j++) s.push(rest[Math.min(rest.length - 1, Math.floor(((j + 0.5) * rest.length) / k))]);
        s = Array.from(new Set(s)).sort((a, b) => a.day - b.day);
      }
      return s;
    });
    const total = () => fires.reduce((a, F) => a + FIRE + (F.follow ? FOLLOW : 0), END_HOLD + RESET) + sel.reduce((a, s, i) => a + s.reduce((b, n) => b + lenOf(n, i), 0), 0);
    while (total() > MAX_LOOP) {
      let bi = -1;
      sel.forEach((s, i) => { if (s.filter((n) => !n.adds).length > minOf(i) && (bi < 0 || s.length > sel[bi].length)) bi = i; });
      if (bi < 0) break;
      const s = sel[bi];
      let k = s.length - 1;
      while (k >= 0 && (s[k].adds || s[k].near != null)) k--;
      if (k < 0) k = s.findIndex((n) => !n.adds);
      if (k < 0) break;
      s.splice(k, 1);
    }
    const stops = [];
    sel.forEach((s, i) => {
      const F = i > 0 ? fires[i - 1] : null;
      if (F) stops.push({ kind: "fire", day: F.day, F, len: FIRE });
      const items = s.map((n) => ({ kind: "noise", day: n.day, text: n.headline, near: n.near, why: n.why, adds: n.adds || null, len: lenOf(n, i) }));
      if (F && F.follow) items.push({ kind: "follow", day: F.follow.day, F, len: FOLLOW });
      items.sort((a, b) => a.day - b.day || (a.kind === "follow" ? -1 : 1));
      stops.push(...items);
    });
    let t = 0;
    stops.forEach((s) => { s.t0 = t; if (s.kind === "fire") s.F.h = t; t += s.len; });
    const lastDay = Math.max(0, ...fires.map((F) => (F.follow ? F.follow.day : F.day)), ...noise.map((n) => n.day));
    stops.push({ kind: "end", day: Math.max(lastDay, stops.length ? stops[stops.length - 1].day : 0), t0: t, len: END_HOLD + RESET });
    const E = stops[stops.length - 1];
    const L = t + END_HOLD + RESET;
    const stopAt = (tau) => {
      let i = 0;
      while (i + 1 < stops.length && stops[i + 1].t0 <= tau) i++;
      return i;
    };
    // the date rolls to the new headline's day while that headline lands, never ahead of it
    const dayAt = (tau) => {
      const i = stopAt(tau), s = stops[i];
      const from = i > 0 ? stops[i - 1].day : 0;
      return lerp(from, Math.max(from, s.day), inOut(env(0, RUN, tau - s.t0)));
    };
    // when the little "If ..." tags may show: never around a fire, a follow-up, a near miss or a new
    // thesis (those bring their own), never at the end of the year
    const quiet = fires.map((F) => [F.h - 0.6, F.h + B.backB + 0.35]);
    stops.forEach((s) => { if (s.kind === "follow" || s.adds || s.near != null) quiet.push([s.t0 - 0.3, s.t0 + s.len + 0.1]); });
    quiet.push([E.t0 - 0.4, L + 1]);
    return { L, stops, E, stopAt, dayAt, quiet };
  }

  // ---- the pods ---------------------------------------------------------------------------------
  const INK = [28, 23, 71];
  const PAL = {
    sleep: { top: [226, 223, 255], bot: [170, 162, 247] },
    ok: { top: [255, 222, 168], bot: [255, 178, 84] },
    no: { top: [226, 224, 236], bot: [172, 168, 196] },
    awake: { top: [255, 216, 150], bot: [255, 168, 64] },
    ushko: { top: [255, 156, 152], bot: [255, 84, 104] },
  };

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  // The brand's pod: 64 × 56 with 20 px corners, lit from the top left, a darker lip at the bottom,
  // a soft shadow under it, and two eyes at 30% from either side. Closed eyes are two small "‿".
  function drawPod(c, cx, cy, w, top, bot, eyes, lx, ly, shadow, eyeScale) {
    if (!fin(cx, cy, w) || w <= 0) return;
    const h = w * 0.875, x = cx - w / 2, y = cy - h / 2;
    if (shadow) {
      c.save();
      c.translate(cx, y + h + w * 0.08);
      c.scale(1, 0.24);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, w * 0.5);
      g.addColorStop(0, "rgba(28,23,71,.3)");
      g.addColorStop(1, "rgba(28,23,71,0)");
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, w * 0.5, 0, PI2);
      c.fill();
      c.restore();
    }
    const g = c.createLinearGradient(x + w * 0.22, y, x + w * 0.62, y + h);
    g.addColorStop(0, rgb(top));
    g.addColorStop(0.72, rgb(bot));
    g.addColorStop(1, rgb(bot));
    c.fillStyle = g;
    roundRect(c, x, y, w, h, w * 0.3125);
    c.fill();
    c.save();
    c.clip();
    const lip = c.createLinearGradient(0, y + h * 0.84, 0, y + h);
    lip.addColorStop(0, "rgba(28,23,71,0)");
    lip.addColorStop(0.45, "rgba(28,23,71,.1)");
    lip.addColorStop(1, "rgba(28,23,71,.13)");
    c.fillStyle = lip;
    c.fillRect(x, y + h * 0.84, w, h * 0.17);
    const hi = c.createLinearGradient(0, y, 0, y + h * 0.16);
    hi.addColorStop(0, "rgba(255,255,255,.6)");
    hi.addColorStop(0.35, "rgba(255,255,255,.22)");
    hi.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = hi;
    c.fillRect(x, y - 1, w, h * 0.16 + 1);
    c.restore();
    const er = w * 0.07 * (eyeScale || 1), ey = y + h * 0.44 + w * 0.07, dx = w * 0.13;
    c.fillStyle = rgb(INK);
    c.strokeStyle = rgb(INK);
    if (eyes < 0.3) {
      c.lineWidth = Math.max(0.8, w * 0.045);
      c.lineCap = "round";
      for (const s of [-1, 1]) {
        c.beginPath();
        c.arc(cx + s * dx, ey - er * 0.45, er * 0.95, 0.16 * Math.PI, 0.84 * Math.PI);
        c.stroke();
      }
    } else {
      const o = clamp((eyes - 0.3) / 0.7, 0.14, 1);
      for (const s of [-1, 1]) {
        c.beginPath();
        c.ellipse(cx + s * dx + lx * w * 0.05, ey + ly * w * 0.04, er, er * o, 0, 0, PI2);
        c.fill();
      }
    }
  }

  // Sprites: each pod state pre-drawn at a few sizes and blur levels, so hundreds of pods and a
  // depth of field cost one drawImage each.
  const TIERS = [24, 48, 96, 168];
  const LEVELS = [0, 0.02, 0.045, 0.08, 0.125, 0.18, 0.26];
  // Does this browser blur on a canvas? Setting ctx.filter where it is not supported only adds a
  // plain property, so test the pixels: a blurred square leaks colour outside its edge.
  let FILTER = false;
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    const x = c.getContext("2d");
    if (x && "filter" in x && !/[?&]nofilter\b/.test(location.search)) {
      x.filter = "blur(3px)";
      x.fillStyle = "#000";
      x.fillRect(6, 6, 4, 4);
      FILTER = x.getImageData(2, 8, 1, 1).data[3] > 0;
    }
  } catch (e) { FILTER = false; }
  const spriteCache = {};
  function sprite(state, tier, level) {
    const key = state + tier + "-" + level;
    if (spriteCache[key]) return spriteCache[key];
    const Bw = TIERS[tier], blur = LEVELS[level] * Bw;
    const pad = Math.ceil(Bw * 0.12 + blur * 2.6 + 2);
    const w = Math.ceil(Bw + pad * 2), h = Math.ceil(Bw * 0.875 + Bw * 0.14 + pad * 2);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d");
    const cx = w / 2, cy = pad + (Bw * 0.875) / 2;
    if (blur > 0 && FILTER) x.filter = "blur(" + blur.toFixed(2) + "px)";
    drawPod(x, cx, cy, Bw, PAL[state].top, PAL[state].bot, 0, 0, 0, true);
    if (blur > 0 && !FILTER) {
      // no canvas filter: blur by shrinking and growing back, a few times, with smoothing on
      const k = Math.max(1.5, blur / 1.2), sw = Math.max(2, Math.round(w / k)), sh = Math.max(2, Math.round(h / k));
      const s = document.createElement("canvas");
      s.width = sw;
      s.height = sh;
      const sx = s.getContext("2d");
      sx.imageSmoothingEnabled = x.imageSmoothingEnabled = true;
      sx.imageSmoothingQuality = x.imageSmoothingQuality = "high";
      for (let i = 0; i < 3; i++) {
        sx.clearRect(0, 0, sw, sh);
        sx.drawImage(c, 0, 0, sw, sh);
        x.clearRect(0, 0, w, h);
        x.drawImage(s, 0, 0, w, h);
      }
    }
    return (spriteCache[key] = { c, cx, cy, B: Bw });
  }
  const glowSprites = {};
  function glow(kind) {
    if (glowSprites[kind]) return glowSprites[kind];
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const x = c.getContext("2d");
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    const col = kind === "ok" ? "255,186,90" : "255,255,255";
    g.addColorStop(0, `rgba(${col},.95)`);
    g.addColorStop(0.45, `rgba(${col},.42)`);
    g.addColorStop(1, `rgba(${col},0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    return (glowSprites[kind] = c);
  }

  // ---- icons --------------------------------------------------------------------------------------
  const ICON = {
    ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.6l4 4 8-9" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    warn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v12M6.8 12.6l5.2 5.2 5.2-5.2" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    no: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 7.5l9 9M16.5 7.5l-9 9" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/></svg>',
    dot: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.8" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 14 14" aria-hidden="true"><rect x="2.5" y="1.5" width="3" height="11" rx="1.2" fill="currentColor"/><rect x="8.5" y="1.5" width="3" height="11" rx="1.2" fill="currentColor"/></svg>',
    replay: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="M4.4 1.9v3.1h3.1" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    play: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 1.9v10.2a.9.9 0 0 0 1.37.77l8.2-5.1a.9.9 0 0 0 0-1.54l-8.2-5.1A.9.9 0 0 0 3.5 1.9z" fill="currentColor"/></svg>',
    lock: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2.5" y="7" width="11" height="7.5" rx="2" fill="currentColor"/><path d="M5 7V5.2a3 3 0 0 1 6 0V7" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>',
    tray: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 9.5h3.2l1 1.8h3.6l1-1.8H14v3.2a1.3 1.3 0 0 1-1.3 1.3H3.3A1.3 1.3 0 0 1 2 12.7z" fill="currentColor"/><path d="M3.6 8.2 4.8 3.6h6.4l1.2 4.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  };
  const verdictKind = (v) => (/^\s*[↓]/.test(v || "") ? "warn" : /^\s*[✕✗×]/.test(v || "") ? "no" : "ok");
  const stripMark = (v) => String(v || "").replace(/^\s*[✓✔↓✕✗×]\s*/, "");

  // =================================================================================================
  function mount(el, opts) {
    opts = opts || {};
    const noop = () => {};
    // the page may hide its heading until the intro has taken it over (html.intro-wait): give it back
    // whenever there is no intro to play
    const unwait = () => document.documentElement.classList.remove("intro-wait");
    const theses = (opts.theses || []).filter((t) => t && t.id != null && t.if && t.then);
    if (!el || !theses.length) { unwait(); return { pause: noop, play: noop, destroy: noop }; }
    const N = theses.length;
    const year = opts.year || 2026;
    const index = {};
    theses.forEach((t, i) => { if (!(String(t.id) in index)) index[String(t.id)] = i; });
    const seen = {};
    const fires = (opts.fires || [])
      .map((f) => ({ f, day: parseDay(f && f.date), ti: f ? index[String(f.thesis)] : undefined }))
      .filter((F) => F.day >= 0 && F.ti != null && !seen[F.ti] && (seen[F.ti] = 1))
      .sort((a, b) => a.day - b.day);
    fires.forEach((F, j) => {
      F.j = j;
      F.rej = !!F.f.rejected || verdictKind(F.f.verdict) === "no";
      F.ok = !F.rej;
      if (j && F.day <= fires[j - 1].day) F.day = Math.min(363, fires[j - 1].day + 1);
      F.time = hhmm(F.f.time);
      F.label = String(F.f.label || theses[F.ti].tag || ordinal(j + 1));
      const fu = F.f.followup;
      const fd = fu ? parseDay(fu.date) : -1;
      F.follow = fu && fu.headline && fd >= F.day ? { day: fd, time: hhmm(fu.time), headline: String(fu.headline), note: String(fu.note || ""), date: String(fu.date) } : null;
    });
    fires.forEach((F, j) => { if (F.follow && fires[j + 1] && F.follow.day >= fires[j + 1].day) F.follow = null; });
    const fireDays = new Set(fires.map((F) => F.day));
    const followDays = new Set(fires.filter((F) => F.follow).map((F) => F.follow.day));
    // a thesis can be written down during the year ("added"): its pod drops in on that day's headline
    const addedOn = {};
    theses.forEach((t, i) => { const d = parseDay(t.added); if (d >= 0) (addedOn[d] = addedOn[d] || []).push(i); });
    const noise = (opts.noise || [])
      .map((n) => ({ day: parseDay(n && n.date), headline: n && n.headline, pick: !!(n && n.pick), near: n && n.near != null && index[String(n.near)] != null ? index[String(n.near)] : null, why: n && n.why ? String(n.why) : "" }))
      .filter((n) => n.day >= 0 && n.headline && !fireDays.has(n.day) && !followDays.has(n.day))
      .sort((a, b) => a.day - b.day);
    noise.forEach((n) => { if (addedOn[n.day] && !n.adds) { n.adds = addedOn[n.day]; addedOn[n.day].done = true; } });
    const tl = buildTimeline(fires, noise);
    // theses added on a day with no headline in the replay are on the wall from the start
    const addAt = {};
    tl.stops.forEach((s) => { if (s.adds) s.adds.forEach((ti) => { addAt[ti] = s; }); });
    // the theses written down during the year without a headline of their own: their pods drop in wearing their label
    let amb = [];
    const presentAt = (tau) => { let n = N; for (const k in addAt) if (tau < addAt[k].t0 + 0.8) n--; for (const g of amb) if (tau < g.s0 + 0.45) n--; return n; };
    const fmt = (n) => n.toLocaleString("en-US");
    const fmtN = fmt(N);

    // the intro: three lines, and the first two theses to fire as its two close-up pods
    const full = !!opts.full;
    const introOpt = opts.intro || null;
    const introLines = introOpt && Array.isArray(introOpt.lines) ? introOpt.lines.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 3) : [];
    const INTRO = introLines.length === 3 && fires.length >= 2 ? IB.end : 0;
    // (the heading keeps its corner, its clear field and the count chip under it with or without the intro)
    const stackEl = introOpt && introOpt.stack && introOpt.stack.nodeType === 1 ? introOpt.stack : null;
    const stackKids = stackEl ? Array.from(stackEl.children).slice(0, 3) : [];

    // ---- the DOM ----
    const root = document.createElement("div");
    root.className = "wall" + (full ? " is-full" : "");
    const line = '<div class="w-line"><p class="w-hl"></p><p class="w-sub"></p></div>';
    root.innerHTML =
      '<div class="w-scene" role="img">' +
      '<canvas class="w-canvas"></canvas>' +
      '<div class="w-count"><span class="w-count-pod"></span><span class="w-count-txt"></span></div>' +
      '<div class="w-tag"><span class="w-tag-in"></span></div>'.repeat(3) +
      '<div class="w-tag is-forced"><span class="w-tag-in"></span></div>' +
      '<div class="w-chip"></div>'.repeat(fires.length) +
      (INTRO ? '<div class="w-itag"><span class="w-itag-k"></span><span class="w-itag-t"></span></div>'.repeat(2) : "") +
      '<div class="w-ticket"><span class="w-tk-ord"></span><span class="w-tk-x">+ SL · TP</span><i class="w-tk-stamp">' + ICON.no + "</i></div>" +
      '<div class="w-gate"><i>' + ICON.lock + "</i><span>Risk engine</span></div>" +
      '<div class="w-ticker"><span class="w-seat"></span><span class="w-date"></span><span class="w-name">Ushko</span>' +
      '<span class="w-broker"><i>' + ICON.tray + '</i><span>Broker</span><b class="w-bk-s"></b></span>' +
      '<div class="w-news">' + line + line + '<div class="w-line w-measure"><p class="w-hl"></p><p class="w-sub">0</p></div></div></div>' +
      (INTRO ? '<div class="w-ibig">' + introLines.map((s, i) => `<p class="w-iline${i === 2 ? " is-key" : ""}"><span>${esc(s)}</span></p>`).join("") +
        introLines.map((s, i) => `<p class="w-iline is-sm${i === 2 ? " is-key" : ""}"><span>${esc(s)}</span></p>`).join("") + "</div>" : "") +
      '<div class="w-tip"></div>' +
      "</div>" +
      '<div class="w-ctl">' + (INTRO ? '<button class="w-skip" type="button"></button>' : "") + '<button class="w-btn" type="button"></button></div>';
    el.appendChild(root);
    const $ = (s) => root.querySelector(s);
    const scene = $(".w-scene"), canvas = $(".w-canvas"), ctx = canvas.getContext("2d");
    const countEl = $(".w-count"), countTxt = $(".w-count-txt");
    const ticker = $(".w-ticker"), dateEl = $(".w-date"), nameEl = $(".w-name"), seatEl = $(".w-seat");
    const tip = $(".w-tip"), btn = $(".w-btn"), skipBtn = $(".w-skip");
    const smEls = Array.from(root.querySelectorAll(".w-iline.is-sm"));
    const ibig = INTRO ? Array.from(root.querySelectorAll(".w-iline:not(.is-sm)")).map((e, i) => ({ el: e, span: e.firstChild, w: 0, h: 0, sw: 0, sx: 0, fs: 0, wrap: false, sm: { el: smEls[i], span: smEls[i].firstChild, key: "" } })) : [];
    const itags = INTRO ? Array.from(root.querySelectorAll(".w-itag")).map((e) => ({ el: e, k: e.firstChild, txt: e.lastChild, w: 0, h: 0, on: false, below: null })) : [];
    const ticketEl = $(".w-ticket"), tkOrd = $(".w-tk-ord"), gateEl = $(".w-gate"), brokerEl = $(".w-broker"), bkS = $(".w-bk-s");
    const lines = Array.from(root.querySelectorAll(".w-news > .w-line:not(.w-measure)")).map((e) => ({ el: e, hl: e.querySelector(".w-hl"), sub: e.querySelector(".w-sub"), key: null }));
    const measure = $(".w-measure"), measureHl = measure.querySelector(".w-hl");
    const tags = Array.from(root.querySelectorAll(".w-tag:not(.is-forced)")).map((e) => ({ el: e, txt: e.firstChild, key: -1, w: 0, h: 0, on: false, below: null }));
    const ftag = { el: $(".w-tag.is-forced"), key: null, w: 0, h: 0, on: false, below: null };
    ftag.txt = ftag.el.firstChild;
    const chips = Array.from(root.querySelectorAll(".w-chip")).map((e, j) => ({ el: e, F: fires[j], w: 0, h: 0, on: false }));
    chips.forEach((c) => { c.el.innerHTML = `${esc(c.F.label)} <i class="${c.F.ok ? "is-ok" : "is-no"}">${c.F.ok ? ICON.ok : ICON.no}</i>`; });

    // one card per fire, built once
    fires.forEach((F) => { F.card = buildCard(F); scene.insertBefore(F.card.el, ticketEl); });

    // the intro's two theses, in their labels
    itags.forEach((g, i) => {
      const T = theses[fires[i].ti];
      g.k.textContent = T.tag || "Thesis";
      g.txt.innerHTML = `<b>If</b> ${esc(T.if)} <b>→</b> ${esc(T.then)}`;
    });

    // The picture is one image to screen readers: its aria-label is its text alternative, and every
    // word drawn inside it (the intro's lines, the chip, the ticker, the cards) is hidden from them, so
    // nothing is read twice. The page's own heading carries the message.
    const hideKids = () => Array.from(scene.children).forEach((c) => c.setAttribute("aria-hidden", "true"));
    hideKids();
    const th = (F) => theses[F.ti];
    const story = () =>
      `${fmtN} theses sleep as small lilac pods in a deep field. Ushko, the coral pod, sits on a news ticker that replays ${year}’s real headlines; the theses, orders and fills are illustrative. Most headlines match no thesis, and nothing wakes. ` +
      fires.map((F) => `On ${F.f.date}${F.time ? " at " + F.time + " Eastern" : ""}, “${F.f.headline}”, confirmed by ${F.f.publishers} independent publishers, wakes the one pod holding “If ${th(F).if}, ${th(F).then}”. ${still ? "" : "The view dives into it; "}its agent proposes “${F.f.order}”, the risk engine says “${stripMark(F.f.verdict)}”, and ${F.rej ? "the order is stopped at the risk engine: nothing is sent to the broker" : "the order goes through to the broker: " + String(F.f.outcome || "filled").replace(/\s*·\s*/g, ", ").toLowerCase()}.${still ? "" : " Then the view pulls back out."}` +
        (F.follow ? ` Next, on ${F.follow.date}${F.follow.time ? " at " + F.follow.time : ""}: “${F.follow.headline}”. ${F.follow.note}.` : "")).join(" ") +
      (fires.length ? ` By the end of the replay ${fires.length} of ${fmtN} theses woke.` : "");
    // (said for what is on screen: the animation with its intro, or the still picture under reduced motion)
    function setLabel() {
      const F = still ? stillF : null;
      const lead = still
        ? `Still picture of an animation${F ? `: the moment “${F.f.headline}” wakes the one pod holding “If ${th(F).if}, ${th(F).then}”, its card open` : ": the end of the replayed year"}. The animation: `
        : `Animation: ${INTRO ? "it opens on two sleeping agents, one thesis each, then pulls back to hundreds. " : ""}`;
      scene.setAttribute("aria-label", lead + story());
    }

    const DEBUG = /[?&]debug(?:[=&]|$)/.test(location.search);
    let freezeT = null, info = null, tipN = null;
    if (DEBUG) {
      const m = /[?&]t=(-?[\d.]+)/.exec(location.search);
      if (m) freezeT = parseFloat(m[1]);
      const n = /[?&]tip=(\d+)/.exec(location.search);
      if (n) tipN = +n[1];
      if (/[?&]info(?:[=&]|$)/.test(location.search)) {
        info = document.createElement("div");
        info.className = "w-debug";
        info.setAttribute("aria-hidden", "true");
        scene.appendChild(info);
      }
    }
    const fm = /[?&]fire=(\d+)/.exec(location.search);
    const startFire = fm ? fires[clamp(+fm[1], 1, Math.max(1, fires.length)) - 1] || null : null;
    const startSkip = /[?&]skip(?:[=&]|$)/.test(location.search);

    // ---- the layout (redone when the box changes) ----
    // While the box keeps changing (a window being dragged to a new size) the field is not rebuilt:
    // the same pods stretch with it (layout(false)). Once the size has held still for a moment, the
    // field is laid out again exactly as a page loaded at that size would lay it out (layout(true)),
    // and the pods glide from where they are to their new places (the morph, further down).
    let W = 0, H = 0, dpr = 1, mode = "side", short = false, FL = 1, S = 1, AX = 0, AY = 0, dirty = true, ready = false;
    let U = { x: 0, y: 0, w: 78, h: 68, top: 0 }, tkTop = 0, tkM = 6, tkL = 6, tkR = 0, Rmax = 400, countH = 34, topBand = 52;
    // the page's heading and the count chip under it (full screen): nothing else may cover them
    let mast = null, keep = [], ctlB = 52, yieldMast = false;
    // the intro's camera and its pods' moments, worked out per layout
    let IC = null;
    let pods = [], nearPods = [], count = 0, nameBox = { l: 0, r: 0 }, K = { x: 0, y: 0, w: 60 }, gateW = 100, gateH = 26;
    const ZL = [3.0, 3.8, 4.8, 6.0, 7.4], ZP = [0.12, 0.18, 0.22, 0.24, 0.24], ZT = 4.4;
    const tagMemo = new Map();

    function layout(rebuild) {
      const r = scene.getBoundingClientRect();
      const w = Math.round(r.width), h = Math.round(r.height);
      const nd = Math.min(2, window.devicePixelRatio || 1);
      if (w < 80 || h < 120) { ready = false; return false; } // not laid out yet
      if (!rebuild && !dirty && ready && w === W && h === H && nd === dpr && pods.length) return false;
      // (a change of size with a field already on screen: stretch it now, rebuild it once the size settles)
      const live = !rebuild && !dirty && ready && pods.length > 0;
      // (a layout asked for afresh, as when the web fonts arrive, comes out exactly as on a page loaded
      // with them: only the pods' places glide, nothing of the field before it is kept)
      const fresh = dirty;
      const fr0 = fieldRect();
      dirty = false;
      W = w; H = h; dpr = nd;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      const mode0 = mode;
      mode = W >= 540 ? "side" : "stack";
      // (crossing 540 px: an open card snaps to its other shape, see renderCard)
      if (live && mode !== mode0) flipAt = performance.now();
      // (a phone held sideways is laid out wide, but keeps the phone's compact type and controls)
      short = mode === "side" && H < 460;
      root.classList.toggle("is-narrow", mode === "stack" || short);

      // the ticker is as tall as the longest headline needs (two lines at most)
      ticker.style.height = "";
      let hl = 0;
      for (const s of tl.stops) {
        const txt = s.kind === "fire" ? s.F.f.headline : s.kind === "follow" ? s.F.follow.headline : s.kind === "noise" ? s.text : "";
        if (!txt) continue;
        measure.classList.toggle("is-hot", s.kind === "fire");
        measureHl.textContent = txt;
        hl = Math.max(hl, measure.offsetHeight);
      }
      const news = ticker.querySelector(".w-news"), ns = getComputedStyle(news);
      const tkH = Math.ceil(Math.max(mode === "side" ? 64 : 62, hl + (parseFloat(ns.top) || 15) + (parseFloat(ns.bottom) || 9) + 2));
      ticker.style.height = tkH + "px";
      // where the ticker is comes from the style sheet (full screen: narrower, and centred)
      ticker.style.opacity = ""; ticker.style.transform = "";
      tkM = mode === "side" ? 6 : 4;
      tkTop = ticker.offsetTop;
      tkL = ticker.offsetLeft;
      tkR = tkL + ticker.offsetWidth;
      // Ushko sits whole on the ticker's top edge
      const uw = mode === "side" ? 78 : 60, uh = uw * 0.875;
      const bw = brokerEl.offsetWidth, bm = mode === "side" ? 14 : 10;
      // phones: keep Ushko clear of the broker (in its widest state) and of the date pill
      let ux = (tkL + tkR) / 2;
      if (mode !== "side") {
        const bc = brokerEl.className, bt = bkS.textContent;
        brokerEl.classList.add("is-filled"); bkS.textContent = "✓";
        const bwMax = brokerEl.offsetWidth;
        brokerEl.className = bc; bkS.textContent = bt;
        const dr = tkL + (parseFloat(getComputedStyle(dateEl).left) || 14) + Math.max(dateEl.offsetWidth, 70);
        ux = Math.max(dr + 8 + uw / 2, Math.min(ux, tkR - bm - bwMax - 8 - uw / 2));
      }
      U = { w: uw, h: uh, x: ux, y: tkTop + 2 - uh / 2 };
      U.top = U.y - uh / 2;
      seatEl.style.left = (U.x - tkL - uw * 0.62).toFixed(1) + "px";
      seatEl.style.width = (uw * 1.24).toFixed(1) + "px";
      const nl = U.x + uw / 2 + 8;
      nameEl.style.left = (nl - tkL).toFixed(1) + "px";
      nameBox = { l: nl, r: nl + nameEl.offsetWidth };
      K = { x: tkR - bm - bw / 2, y: tkTop, w: bw };
      gateW = gateEl.offsetWidth;
      gateH = gateEl.offsetHeight;
      FL = Math.max(W, H) * 0.9;
      Rmax = Math.max(Math.hypot(U.x, U.y), Math.hypot(W - U.x, U.y)) * 1.04;

      // the counter's widest text decides how much room it keeps
      const keepTxt = countTxt.innerHTML;
      countTxt.innerHTML = `<b>${fmtN}</b> theses · ${fires.length} woke in ${year}`;
      countH = countEl.offsetHeight;
      const countW = countEl.offsetWidth;
      countTxt.innerHTML = keepTxt;
      const ctl = $(".w-ctl");
      // (hidden under reduced motion: where it would be)
      ctlB = ctl.offsetHeight ? ctl.offsetTop + ctl.offsetHeight : (parseFloat(getComputedStyle(ctl).top) || 8) + 44;
      // full screen: the count chip sits under the page's heading, and that corner is kept clear
      keep = [];
      mast = null;
      if (stackEl) {
        const sr = scene.getBoundingClientRect(), hr = stackEl.getBoundingClientRect();
        const hx = hr.left - sr.left, hy = hr.top - sr.top;
        const cy = hy + hr.height + (mode === "side" ? 14 : 10);
        countEl.style.left = hx.toFixed(1) + "px";
        countEl.style.top = cy.toFixed(1) + "px";
        mast = { x0: hx, y0: hy, x1: Math.max(hx + hr.width, hx + countW), y1: cy + countH, hy1: hy + hr.height, hx1: hx + hr.width };
        keep.push({ x0: mast.x0 - 10, y0: mast.y0 - 10, x1: mast.x1 + 14, y1: mast.y1 + 10 });
        // each of its lines: where its words sit (a line's own box is as wide as the heading), and its type
        stackKids.forEach((k) => {
          const rg = document.createRange();
          rg.selectNodeContents(k);
          const r = rg.getBoundingClientRect(), cs = getComputedStyle(k);
          k.__r = { x: r.left - sr.left, y: r.top - sr.top, w: r.width, h: r.height, fs: parseFloat(cs.fontSize) || 20, ls: cs.letterSpacing, lh: cs.lineHeight };
        });
      } else { countEl.style.left = ""; countEl.style.top = ""; }
      keep.push({ x0: ctl.offsetLeft - 8, y0: 0, x1: W, y1: ctlB + 8 });
      // the band at the top that the field's words stay under (wide screens: the heading's corner is kept by keep[])
      topBand = mast ? (mode === "side" ? ctlB + 8 : mast.y1 + 6) : Math.max(countEl.offsetTop + countH, ctlB) + (mode === "side" ? 8 : 6);
      ready = true;
      placeCards();
      if (live) {
        stretchField(fr0);
        measureIntro();
        aimIntro(IC);
        fieldStale = true;
      } else {
        // (the field as it is on screen now, to glide from; none on the first layout)
        const was = morphFrom();
        const keep = fresh ? null : was;
        buildField();
        if (keep) keepLabels(keep);
        // (a label on screen whose thesis the new field has no place for, as on a screen too small for
        // labels at all, fades out where it is rather than vanishing: see fadeLost)
        const now = performance.now();
        [ftag, ...tags].forEach((g) => { g.lost = keep && g.on ? { t0: now, a0: parseFloat(g.el.style.opacity) || 0 } : null; });
        tagMemo.clear();
        buildAmb(keep);
        measureIntro();
        buildIntro(keep);
        if (was) startMorph(was, fresh);
        fieldStale = false;
      }
      tags.forEach((g) => { g.key = -1; });
      ftag.key = null;
      chips.forEach((c) => { c.w = 0; });
      tkFor = null;
      tickKey = mastKey = "";
      if (hov) setTip(null, true);
      return true;
    }
    const hits = (r, k) => r.x0 < k.x1 && r.x1 > k.x0 && r.y0 < k.y1 && r.y1 > k.y0;
    const kept = (r) => keep.some((k) => hits(r, k));

    // where each fire's pod lands when the camera dives into it, where its card unfolds, and the
    // path of its order ticket: out of the card, through the risk engine, into the broker
    function placeCards() {
      const now = performance.now();
      fires.forEach((F) => {
        const c = F.card, ce = c.el;
        // (where its pod, card and risk engine are on screen now: if the new layout puts them somewhere
        // else entirely, as when the card moves from beside the heading to under it, they glide there)
        const was = F.P1 && shown && !still ? placedNow(F, now) : null;
        ce.classList.remove("is-tight", "is-tighter", "is-tightest", "is-up", "is-down", "is-cover");
        c.ticks.forEach((tk) => { tk.li.style.gridTemplateRows = "1fr"; });
        c.wrap.style.borderTopColor = "";
        // F.yield: 1, the count chip steps aside while the card is open; 2, the heading does too
        F.yield = 0;
        if (mode === "side") {
          const Wt = clamp(W * 0.2, 100, 132);
          // under the card: room for the ticket, the risk engine, and the ticket again
          let bottom = Math.min(U.top - 30, tkTop - 13 - gateH - 56), cover = false;
          // one place to try: the card as wide as the room from L0 allows (460 at most), tightened until it fits
          const R = full ? W - clamp(W * 0.03, 16, 48) : W - 10;
          const fit = (L0, top0) => {
            ce.classList.remove("is-tight", "is-tighter");
            const width = Math.min(460, R - L0 - Wt - 26);
            ce.style.width = width + "px";
            let hgt = ce.offsetHeight;
            if (hgt > bottom - top0) { ce.classList.add("is-tight"); hgt = ce.offsetHeight; }
            if (hgt > bottom - top0) { ce.classList.add("is-tighter"); hgt = ce.offsetHeight; }
            // (a phone held sideways: and without its kicker line)
            ce.classList.remove("is-tightest");
            if (hgt > bottom - top0 && short) { ce.classList.add("is-tightest"); hgt = ce.offsetHeight; }
            return { L0, top0, width, hgt, ok: hgt <= bottom - top0 };
          };
          let P;
          if (!full) P = fit(44, topBand + 12);
          else {
            // full screen: the pod and its card sit beside the page's heading, centred in the room
            // that is left; if that is too narrow, under the heading, centred on the screen. A screen
            // too short for either (a phone held sideways): the heading steps aside while the card is
            // open, and if even that is not enough the card covers Ushko. Never the buttons' row.
            const m = clamp(W * 0.03, 16, 48), top0 = ctlB + 12;
            if (mast && R - (mast.x1 + 32) - Wt - 26 >= 380) P = fit(mast.x1 + 32, top0);
            if (!P || !P.ok) { const Q = fit(m, mast ? Math.max(top0, mast.y1 + 20) : top0); if (!P || Q.ok) P = Q; }
            if (!P.ok && mast) { F.yield = 2; P = fit(m, top0); }
            if (!P.ok) { cover = true; bottom = tkTop - 20; P = fit(P.L0, P.top0); }
          }
          const { L0, top0, width } = P, hgt = P.hgt;
          const cl = full ? L0 + (R - L0 - (Wt + 26 + width)) * 0.5 : L0;
          const px = cl + Wt / 2, left = cl + Wt + 26;
          let top = top0 + Math.max(0, (bottom - top0 - hgt) * 0.42);
          if (top + hgt > bottom) top = Math.max(full ? top0 : 8, bottom - hgt);
          const py = clamp(top + clamp(hgt * 0.36, 64, 124), top + 40, Math.max(top + 40, bottom - Wt * 0.44));
          F.Wt = Wt;
          F.P1 = { x: px, y: py };
          F.box = { left, top, width, h: hgt, tail: py - top, anchor: "top" };
          if (cover) ce.classList.add("is-cover");
          const gx = Math.min(left + width - 18 - gateW / 2, tkR - 14 - gateW / 2);
          F.pipe = { gx, gy: cover ? top + hgt : lerp(top + hgt, tkTop - 13, 0.5), cover };
        } else {
          // phones: the pod comes up close under the counter and the Pause button and peeks over the
          // top of its card; the card sits above Ushko, or (short screens) over Ushko, never over the ticker
          const Wt = clamp(W * 0.28, 84, 104), ph = Wt * 0.875;
          const left = 8, width = W - 16;
          ce.style.width = width + "px";
          ce.classList.add("is-down");
          let hgt = ce.offsetHeight;
          let band = topBand, peek = true;
          const lim = Math.min(U.top - 14, tkTop - 13 - gateH - 22);
          // short phones: if the card would have to cover Ushko under the heading and its chip, only the
          // count chip steps aside while the card is open; the card comes up right under the heading's
          // words (which stay), and its pod is tucked behind the card's top edge instead of peeking over it
          if (mast && band + 2 + ph * 0.66 + hgt > lim) {
            ce.classList.add("is-tighter");
            if (band + 2 + ph * 0.66 + ce.offsetHeight > lim) { band = mast.hy1 + 8; peek = false; F.yield = 1; }
            ce.classList.remove("is-tighter");
          }
          const podTop = band + 2;
          let top = peek ? podTop + ph * 0.66 : band;
          let bottom = lim;
          let cover = false;
          if (top + hgt > bottom) { ce.classList.add("is-tighter"); hgt = ce.offsetHeight; }
          if (top + hgt > bottom) { cover = true; bottom = tkTop - 20; }
          if (top + hgt > bottom) top = Math.max(band + (peek ? 2 : 0), bottom - hgt);
          const py = peek ? Math.min(podTop + ph / 2, top + ph * 0.18) : top + 8 + ph / 2;
          const px = W / 2;
          F.Wt = Wt;
          F.P1 = { x: px, y: py };
          F.box = { left, top, width, h: hgt, bottom: top + hgt, anchor: "top", tailx: px - left };
          if (cover) ce.classList.add("is-cover");
          const gx = cover ? Math.max(left + 12 + gateW / 2, K.x - K.w / 2 - 10 - gateW / 2) : tkR - 10 - gateW / 2;
          // lift the gate off Ushko's head when they share a column
          const hitsU = !cover && gx - gateW / 2 < U.x + U.w / 2 + 4;
          const gy = cover ? top + hgt : hitsU ? Math.max(top + hgt + 4 + gateH / 2, Math.min(lerp(top + hgt, tkTop - 13, 0.5), U.top - 4 - gateH / 2)) : lerp(top + hgt, tkTop - 13, 0.5);
          F.pipe = { gx, gy, cover };
        }
        // each tick row's height, so the card's live bottom is known while the rows grow
        c.rowH = c.ticks.map((tk) => tk.li.offsetHeight);
        ce.style.visibility = "hidden";
        ce.style.opacity = "0";
        c.on = false;
        // (a glide under way starts again from where it has got to, toward the newest place)
        if (was && (F.glide || Math.hypot(was.x - F.P1.x, was.y - F.P1.y) > 40 || Math.abs(was.left - F.box.left) > 40 || Math.abs(was.top - F.box.top) > 40 || Math.abs(was.wt - F.Wt) > 8)) F.glide = { ...was, t0: now };
      });
    }
    // a fire's placement gliding from where it was to where the layout now has it: the woken pod's spot
    // and size in the dive (x, y, wt), and how far the card (dx, dy) and the risk engine (gdx, gdy) are
    // still from their new places; null when there is no glide. (It eases out, fastest at its start, so
    // that starting it again at every step of a drag still moves it along.)
    function glideOf(F, now) {
      const g = F.glide;
      if (!g) return null;
      const k = out3(env(g.t0, g.t0 + GLIDE * 1000, now)), r = 1 - k;
      if (k >= 1 || still) { F.glide = null; return null; }
      return { x: lerp(g.x, F.P1.x, k), y: lerp(g.y, F.P1.y, k), wt: lerp(g.wt, F.Wt, k), dx: (g.left - F.box.left) * r, dy: (g.top - F.box.top) * r, gdx: (g.gx - F.pipe.gx) * r, gdy: (g.gy - F.pipe.gy) * r };
    }
    function placedNow(F, now) {
      const q = glideOf(F, now);
      return q ? { x: q.x, y: q.y, wt: q.wt, left: F.box.left + q.dx, top: F.box.top + q.dy, gx: F.pipe.gx + q.gdx, gy: F.pipe.gy + q.gdy }
        : { x: F.P1.x, y: F.P1.y, wt: F.Wt, left: F.box.left, top: F.box.top, gx: F.pipe.gx, gy: F.pipe.gy };
    }

    function buildField() {
      const rnd = seeded(91731);
      const x0 = 12, x1 = W - 12, y0 = 12, y1 = tkTop - 4;
      const area = Math.max(1, (x1 - x0) * (y1 - y0));
      count = Math.min(N, Math.max(Math.min(N, 12), Math.round(area / 1200)));
      const inClearing = (x, y) => Math.hypot((x - U.x) / 1.45, y - U.y) < U.w * 0.85;
      const pts = [];
      for (let i = 0; i < count; i++) {
        let best = null, bd = -1;
        for (let k = 0; k < 14 || !best; k++) {
          const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0);
          if (k < 40 && inClearing(x, y)) continue;
          let md = 1e12;
          for (let j = 0; j < pts.length; j++) {
            const dx = pts[j].x - x, dy = pts[j].y - y, dd = dx * dx + dy * dy;
            if (dd < md) md = dd;
          }
          if (md > bd) { bd = md; best = { x, y }; }
        }
        pts.push(best);
      }
      // the pods that will fire sit at good spots: well inside the field, clear of the counter
      // (with the intro, the first two sit side by side near the middle: the camera starts on them)
      const spots = INTRO
        ? (mode === "side" ? [[0.545, 0.53], [0.455, 0.49], [0.75, 0.66], [0.84, 0.58], [0.3, 0.66]] : [[0.56, 0.66], [0.44, 0.52], [0.28, 0.8], [0.8, 0.5], [0.7, 0.4]])
        : (mode === "side" ? [[0.76, 0.36], [0.3, 0.34], [0.64, 0.64], [0.84, 0.58], [0.46, 0.46]] : [[0.72, 0.38], [0.27, 0.32], [0.62, 0.6], [0.8, 0.52], [0.42, 0.46]]);
      const fireAt = {};
      fires.forEach((F, j) => {
        const s = spots[j % spots.length], tx = lerp(x0, x1, s[0]), ty = lerp(y0, y1, s[1]);
        let bi = -1, bd = 1e12;
        pts.forEach((p, i) => {
          if (fireAt[i] != null) return;
          const d = Math.hypot(p.x - tx, p.y - ty);
          if (d < bd) { bd = d; bi = i; }
        });
        if (bi >= 0) fireAt[bi] = j;
      });
      // theses for the rest, in a fixed shuffle
      const fireTi = {};
      fires.forEach((F) => { fireTi[F.ti] = 1; });
      const order = theses.map((_, i) => i).filter((i) => !fireTi[i]);
      const r2 = seeded(4242);
      for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r2() * (i + 1)); const t = order[i]; order[i] = order[j]; order[j] = t; }
      const sNear = clamp(Math.sqrt(area / count) * 1.12, 24, 50);
      S = (sNear * ZL[0]) / FL;
      AX = (8 * ZL[0]) / FL;
      AY = (5 * ZL[0]) / FL;
      let oi = 0;
      pods = pts.map((p, i) => {
        let z;
        const fj = fireAt[i];
        if (fj != null) z = ZT;
        else {
          let u = rnd(), li = 0;
          while (li < ZL.length - 1 && u > ZP[li]) { u -= ZP[li]; li++; }
          z = ZL[li] + (rnd() - 0.5) * 0.36;
        }
        return {
          x: ((p.x - W / 2) * z) / FL, y: ((p.y - H / 2) * z) / FL, z, bx: p.x, by: p.y,
          ti: fj != null ? fires[fj].ti : order[oi++ % Math.max(1, order.length)],
          fire: fj != null ? fires[fj] : null,
          w: PI2 / (3.1 + rnd() * 1.6), ph: rnd() * PI2,
          haze: lerp(1, 0.66, clamp((z - ZL[0]) / (ZL[ZL.length - 1] - ZL[0]), 0, 1)),
          sx: 0, sy: 0, ss: 0, vis: false, a: 0,
        };
      });
      // the near pods that can wear a little "If ..." tag hold the most recognisable theses: the ones
      // the replay's near misses point at first, then the hero set at the top of the data file
      const yTop = topBand + 40, yBot = tkTop - 64;
      const slots = pods.filter((p) => !p.fire && p.z < 3.9 && p.bx > W * 0.12 && p.bx < W * 0.88 && p.by > yTop && p.by < yBot &&
        Math.hypot((p.bx - U.x) / 1.6, p.by - U.y) > U.w * 1.6 &&
        // never under the page's heading, nor with a tag that could reach it
        !kept({ x0: p.bx - tagMax() / 2 - 10, x1: p.bx + tagMax() / 2 + 10, y0: p.by - 90, y1: p.by + 30 }));
      const want = [];
      tl.stops.forEach((s) => { if (s.near != null && !fireTi[s.near] && want.indexOf(s.near) < 0) want.push(s.near); });
      tl.stops.forEach((s) => { if (s.adds) s.adds.forEach((ti) => { if (!fireTi[ti] && want.indexOf(ti) < 0) want.push(ti); }); });
      for (let i = 0; i < Math.min(30, N); i++) if (!fireTi[i] && want.indexOf(i) < 0) want.push(i);
      const holder = new Map();
      pods.forEach((p) => { if (!p.fire) holder.set(p.ti, p); });
      let si = 0;
      for (const ti of want) {
        // a slot whose own thesis is not wanted, and where this thesis' tag fits
        while (si < slots.length && want.indexOf(slots[si].ti) >= 0 && want.indexOf(slots[si].ti) < want.indexOf(ti)) si++;
        if (si >= slots.length) break;
        const slot = slots[si];
        if (slot.ti === ti) { si++; continue; }
        const h = holder.get(ti), old = slot.ti;
        slot.ti = ti;
        slot.tw = null;
        holder.set(ti, slot);
        if (h && h !== slot) { h.ti = old; h.tw = null; holder.set(old, h); }
        si++;
      }
      pods.sort((a, b) => b.z - a.z || a.y - b.y);
      fires.forEach((F) => { F.pod = pods.find((p) => p.fire === F) || null; });
      podOf = (ti) => pods.find((p) => p.ti === ti) || null;
      slotPods = slots;
      pickNear();
    }
    let podOf = () => null, slotPods = [];
    // of those slots, the pods whose thesis may show in a little tag
    function pickNear() {
      const hero = (p) => p.ti < 30;
      const fits = (p) => tagWidth(p) <= tagMax() * 2 - 30; // two lines at most
      nearPods = slotPods.filter((p) => hero(p) && fits(p));
      if (nearPods.length < 4) nearPods = slotPods.filter(fits);
      nearPods.sort((a, b) => a.ti - b.ti);
    }
    function fieldRect() { return { x0: 12, x1: W - 12, y0: 12, y1: tkTop - 4, fl: FL }; }
    // how big the nearest pods are drawn, for n pods in a field of this area
    const nearSize = (area, n) => clamp(Math.sqrt(area / Math.max(1, n)) * 1.12, 24, 50);
    const hazeOf = (z) => lerp(1, 0.66, clamp((z - ZL[0]) / (ZL[ZL.length - 1] - ZL[0]), 0, 1));
    // a pod's place in the field from where it sits on screen at rest (bx, by) and its depth
    function seat(p) {
      p.x = ((p.bx - W / 2) * p.z) / FL;
      p.y = ((p.by - H / 2) * p.z) / FL;
      p.haze = hazeOf(p.z);
    }

    // ---- the intro: its words, measured once per layout ----
    let bigFs = 40, bigBW = 600;
    function measureIntro() {
      if (!INTRO) return;
      // big display type: as large as the widest line allows on one line (two on phones)
      const side = mode === "side";
      bigFs = side ? clamp(Math.min(W * 0.056, H * 0.095), 38, 84) : clamp(W * 0.098, 28, 44);
      bigBW = Math.min(W - (side ? 64 : 24), 1240);
      ibig.forEach((b, i) => {
        // the punchline is the payoff: on phones it is set larger than the two lines before it
        b.el.style.fontSize = (i === 2 && !side ? Math.min(bigFs * 1.2, (W - 24) / 5.2) : bigFs).toFixed(1) + "px";
        b.el.style.width = bigBW + "px";
        b.el.style.transform = "none";
        const lr = b.el.getBoundingClientRect(), sr = b.span.getBoundingClientRect();
        b.w = b.el.offsetWidth; b.h = b.el.offsetHeight;
        b.sx = sr.left - lr.left; b.sy = sr.top - lr.top; b.sw = sr.width; b.sh = sr.height;
        b.key = "";
        // a line that wraps (phones) cannot shrink into its one-line place in the heading: as it steps
        // back it turns into its one-line copy, set exactly as the heading's line is, which then only moves
        const k = stackKids[i] && stackKids[i].__r, m = b.sm;
        b.wrap = !!k && b.span.getClientRects().length > 1;
        m.key = "";
        if (k) {
          m.el.style.fontSize = k.fs + "px";
          m.el.style.letterSpacing = k.ls;
          m.el.style.lineHeight = k.lh;
          m.el.style.transform = "none";
          const ml = m.el.getBoundingClientRect(), ms = m.span.getBoundingClientRect();
          m.sx = ms.left - ml.left; m.sy = ms.top - ml.top; m.w = ms.width; m.h = ms.height;
        }
      });
      itags.forEach((g) => {
        // (a phone held sideways: narrower labels, so the two still sit side by side)
        g.el.style.maxWidth = (side ? (short ? 230 : 340) : Math.min(300, W - 32)) + "px";
        g.el.style.visibility = "visible";
        g.w = g.el.offsetWidth; g.h = g.el.offsetHeight;
        g.el.style.visibility = "hidden"; g.on = false;
      });
    }

    // ---- the intro's camera ----
    // The camera is a zoom Z (how many times bigger the two close-up pods look than in the whole field;
    // both sit at depth ZT), an anchor X in the field, and the point S on screen where X is held. Up
    // close and while it steps back to the pair, X and S stay put, so that step reads as a pull-back
    // about one point, not a pan. As Z comes down to 1, S slides to where X sits in the whole field,
    // so the camera lands exactly on the field the year then plays in.
    // (was: the field this one replaces after a resize, if the intro is playing: its second pod's moment is kept)
    function buildIntro(was) {
      pods.forEach((p) => { p.ia = null; });
      IC = null;
      aimIntro();
      if (!IC) return;
      const p1 = IC.p1, p2 = IC.p2;
      const at = (p, tt) => { const c = introCam(tt, 0, 0), k = FL / (p.z - c.cz); return { x: W / 2 + (p.x - c.cx) * k, y: H / 2 + (p.y - c.cy) * k, s: S * k }; };
      // the second pod pops in as soon as it is well inside the frame (not off the edge, where its pop would be missed)
      for (let tt = IB.pod2; tt < IB.out1B; tt += 0.02) {
        const q = at(p2, tt), r = q.s * 0.6;
        IC.pod2 = tt;
        if (q.x - r > W * 0.05 && q.x + r < W * 0.95 && q.y - r > ctlB && q.y + r < H - 12) break;
      }
      IC.tag2 = IC.pod2 + IB.tag2d;
      if (was && was.IC && was.intro) { IC.pod2 = was.IC.pod2; IC.tag2 = was.IC.tag2; }
      // when each pod pops in: the two close-up pods on cue; the rest in a wave out from them, a few at
      // first, then more and more; and never while the camera is still so close that it would loom
      const cz = [];
      for (let k = 0; k <= 160; k++) { const tt = (k / 160) * IB.end; cz.push([tt, introCam(tt, 0, 0).cz]); }
      const okAt = (z) => { for (const c of cz) if (z - c[1] >= 1.45) return c[0]; return IB.out2B; };
      const bx = (p1.bx + p2.bx) / 2, by = (p1.by + p2.by) / 2;
      const rest = pods.filter((p) => p !== p1 && p !== p2 && !addAt[p.ti] && p.amb == null);
      // nearest first; the big soft pods right in front come with the fast tail, never first
      const rank = (p) => Math.hypot(p.bx - bx, (p.by - by) * 1.2) * (p.z < 3.45 ? 2.4 : 1);
      rest.sort((a, b) => rank(a) - rank(b));
      // and none pops in on top of the two theses' labels while they show
      const labelsAt = (tt) => [p1, p2].map((p, i) => {
        const q = at(p, tt), g = itags[i], r = itagAt(i, q.x, q.y, q.s);
        return { x0: r.x - 14, x1: r.x + g.w + 14, y0: r.y - 14, y1: r.y + g.h + 14 };
      });
      rest.forEach((p, r) => {
        const x = (r + 0.5) / rest.length;
        let ia = Math.max(IB.crowdA + (IB.crowdB - IB.crowdA) * Math.pow(x, 0.42) + (hash(r, 7) - 0.5) * 0.12, okAt(p.z));
        if (ia < IB.tagsOff + 0.45) {
          const q = at(p, ia), h = q.s * 0.6;
          if (labelsAt(ia).some((L) => q.x + h > L.x0 && q.x - h < L.x1 && q.y + h > L.y0 && q.y - h < L.y1)) ia = IB.tagsOff + 0.45 + hash(r, 11) * 0.3;
        }
        p.ia = ia;
      });
      p1.ia = IB.pod1;
      p2.ia = IC.pod2;
      introStale = false;
    }
    // the intro's camera for the field as it is now: where it starts, close on the first pod, and how it
    // steps back to the pair (redone as the field stretches or glides; the moments the pods pop in are kept).
    // keep: a camera whose choice of framing (the upper label above its pod, or not) is kept, so that the
    // camera never jumps from one framing to the other while the field stretches or glides
    function aimIntro(keep) {
      const was = IC;
      IC = null;
      if (!INTRO) return;
      if (!fires[0].pod || !fires[1].pod) return;
      const side = mode === "side";
      IC = frameIntro(was, keep, side, side && short);
      // (a resize that switches the framing while the intro plays, across 540 px or to or from a screen
      // too short for labels under the pods: the camera moves from the old framing to the new one over a
      // moment, rather than jumping. The old framing is aimed afresh at the pods as they stretch or glide;
      // a move under way carries on.)
      const now = performance.now(), prev = was || keep, live = shown && inIntro(t);
      const going = [was, keep].find((c) => c && c.mix && now - c.mix.t0 < MIX * 1000);
      let m = null;
      if (live && prev && (prev.side !== IC.side || prev.beside !== IC.beside)) m = { fam: { side: prev.side, beside: prev.beside, flip: prev.flip, pod2: prev.pod2, tag2: prev.tag2 }, t0: now };
      else if (live && going) m = going.mix;
      if (m) { m.from = frameIntro(m.fam, m.fam, m.fam.side, m.fam.beside); IC.mix = m; }
    }
    // the camera for one framing (side: wide screens; beside: wide but short, each label beside its pod)
    function frameIntro(was, keep, side, beside) {
      const p1 = fires[0].pod, p2 = fires[1].pod;
      const n0 = (S * FL) / ZT; // how big the two look in the whole field
      // up close: the first pod about half the screen's height (a tall tablet: a third of its width),
      // a third of a phone's width
      const big = side ? clamp(Math.min(H * 0.5, W * 0.34), 120, 460) : clamp(W * 0.36, 100, 140);
      const Z0 = Math.max(2, big / n0);
      // the second step: both in frame, far enough apart for their labels to sit side by side
      // (wide screens) or one above the other (phones)
      const dx = Math.abs(p2.x - p1.x) * FL / ZT, dy = Math.abs(p2.y - p1.y) * FL / ZT;
      const lw = Math.max(itags[0].w, itags[1].w), lh = Math.max(itags[0].h, itags[1].h);
      // wide screens: both labels under their pods, side by side, if that keeps the pods a sensible
      // size; if not, the upper pod wears its label above it (flip; never on a short screen, where
      // there is no height for it). Phones: one above the other.
      // A short screen (a phone held sideways): each label beside its pod, facing out, so the pair
      // needs width, not height.
      let Zm = beside ? (W - 40 - 2 * (lw + 12)) / Math.max(1, dx + n0) : side ? (lw + 36) / Math.max(1, dx) : (lh + 56) / Math.max(1, dy - n0);
      let flip = false;
      const stick = !!keep && keep.side === side && keep.beside === beside;
      if (stick ? keep.flip : side && !beside && !(n0 * Zm <= Math.min(140, H * 0.16))) { flip = true; Zm = Math.min(120, H * 0.14) / n0; }
      if (!(Zm > 0)) Zm = 2.4;
      // the first line of text sits above the pair; the pair and its labels fill the room under it,
      // down to just above the line of small print (a short phone: the line goes up under the buttons)
      const sh0 = ibig[0] ? ibig[0].sh : 0;
      const cY1 = side ? H * 0.28 : H < 640 ? ctlB + 16 + sh0 / 2 : H * 0.25;
      // all three lines end up a little above the middle, on the bluer sky ("Ushko does." included)
      const cY2 = H * (side ? 0.36 : 0.4);
      const T0 = cY1 + sh0 / 2 + (side ? 28 : 22), B0 = H - (side ? 24 : 20);
      let a, b;
      if (beside) {
        Zm = clamp(Math.min(Zm, (B0 - T0) / Math.max(1, dy + n0 * 0.875), (B0 - T0 - lh) / Math.max(1, dy)), 1.4, Z0 * 0.62);
        a = b = (Zm * dy) / 2 + Math.max(Zm * n0 * 0.875, lh) / 2;
      } else {
        const room = (B0 - T0 - (flip ? 24 + 2 * lh : 12 + lh)) / (dy + n0 * 0.875);
        Zm = Math.min(clamp(Zm, 1.9, Z0 * 0.62), Math.max(1.4, room));
        a = (Zm * dy) / 2 + (Zm * n0 * 0.875) / 2 + (flip ? 12 + lh : 0);
        b = (Zm * dy) / 2 + (Zm * n0 * 0.875) / 2 + 12 + lh;
      }
      // the pair with its labels, centred in that room
      const Pm = { x: W / 2, y: clamp((T0 + B0) / 2 + (a - b) / 2, T0 + a, B0 - b) };
      const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
      const k0 = (FL * Z0) / ZT, km = (FL * Zm) / ZT; // screen pixels per field unit, up close and on the pair
      // up close, the first pod sits part of the way to where it will be in the pair's framing
      const f1 = { x: Pm.x + km * (p1.x - mx), y: Pm.y + km * (p1.y - my) };
      // (beside: the first pod and its label, together, centred)
      const r1 = p1.x > p2.x;
      const Pc = beside ? { x: W / 2 + (r1 ? -1 : 1) * (lw + 12) / 2, y: H * 0.5 } : { x: lerp(W / 2, f1.x, side ? 0.6 : 0.5), y: lerp(H * (side ? 0.45 : 0.42), f1.y, side ? 0.25 : 0.3) };
      // the one field point that is in the same place on screen in both framings
      const X = { x: (Pm.x - Pc.x + k0 * p1.x - km * mx) / (k0 - km), y: (Pm.y - Pc.y + k0 * p1.y - km * my) / (k0 - km) };
      return {
        p1, p2, lz0: Math.log(Z0), lzm: Math.log(Zm), cY1, cY2, flip, upper: p2.y < p1.y ? 1 : 0, side, beside, right: r1 ? 0 : 1,
        X, S: { x: Pc.x + k0 * (X.x - p1.x), y: Pc.y + k0 * (X.y - p1.y) },
        // (the moments its second pod and that pod's label come in: kept while the field stretches or glides)
        pod2: was ? was.pod2 : IB.pod2, tag2: was ? was.tag2 : IB.pod2 + IB.tag2d,
      };
    }
    // where the intro's camera is at a moment (swx, swy: the field's slow sway, which it lands on)
    // (ic: the camera to use, by default the one in use)
    function introCam(time, swx, swy, ic = IC) {
      const a = inOut(env(IB.out1A, IB.out1B, time)), b = inOut(env(IB.out2A, IB.out2B, time));
      // up close it creeps in a little, so the first frame breathes; on the pair it drifts back a little
      const lzA = ic.lz0 - 0.035 * (1 - smooth(env(IB.pod1, IB.out1A, time)));
      const lzB = ic.lzm + 0.07 * (1 - env(IB.out1B, IB.out2A, time));
      const lz = lerp(lerp(lzA, lzB, a), 0, b);
      const D = ZT / Math.exp(lz);
      // where the anchor sits in the whole field: the camera slides there as the zoom runs out
      const nx = W / 2 + ((ic.X.x - swx) * FL) / ZT, ny = H / 2 + ((ic.X.y - swy) * FL) / ZT;
      const w = clamp(lz / ic.lzm, 0, 1);
      const px = lerp(nx, ic.S.x, w), py = lerp(ny, ic.S.y, w);
      const c = { cx: ic.X.x - ((px - W / 2) * D) / FL, cy: ic.X.y - ((py - H / 2) * D) / FL, cz: ZT - D, w };
      // (moving from another framing after a resize: part way between that camera and this one)
      const m = ic.mix;
      const k = m && m.from ? smooth(env(m.t0, m.t0 + MIX * 1000, performance.now())) : 1;
      if (k >= 1) return c;
      const o = introCam(time, swx, swy, m.from);
      return { cx: lerp(o.cx, c.cx, k), cy: lerp(o.cy, c.cy, k), cz: ZT - Math.exp(lerp(Math.log(ZT - o.cz), Math.log(D), k)), w: lerp(o.w, c.w, k) };
    }

    // ---- resizing: the field stretches while the window is dragged, then glides into its new layout ----
    // (this is the one part that runs on real time rather than the clock: a resize happens in real time)
    const SETTLE = 0.26;   // how long the size must hold still before the field is laid out again (s)
    const GLIDE = 0.85;    // the pods' glide from the stretched field into the new one (s)
    const FADE_IN = 0.6, FADE_OUT = 0.45; // a pod with no partner in the other layout fades in, or out, where it is
    const MIX = 0.6;       // the intro's camera moving from one framing to the other, when a resize switches it (s)
    const FLIP_MS = 250;   // an open card coming back in after it snaps to its other shape across 540 px (ms)
    let vidSeq = 0, slideNow = null, morph = null, ghosts = [], fading = [], fieldStale = false, introStale = false, settleTimer = 0, mraf = 0, shown = false, labelled = [];
    let diveNow = 0, flipAt = -1e9;
    const mixing = (now) => !!(IC && IC.mix && now - IC.mix.t0 < MIX * 1000);

    // the window is being dragged: every pod keeps its place in the field's box, and its depth, and the
    // pods grow or shrink with the box as a field of that many pods at that size would have them
    function stretchField(fr0) {
      bakeMorph();
      const fr = fieldRect();
      const kx = (fr.x1 - fr.x0) / Math.max(1, fr0.x1 - fr0.x0), ky = (fr.y1 - fr.y0) / Math.max(1, fr0.y1 - fr0.y0);
      const move = (p) => { p.bx = fr.x0 + (p.bx - fr0.x0) * kx; p.by = fr.y0 + (p.by - fr0.y0) * ky; seat(p); };
      pods.forEach(move);
      ghosts.forEach((g) => move(g.p));
      const a0 = Math.max(1, (fr0.x1 - fr0.x0) * (fr0.y1 - fr0.y0)), a1 = Math.max(1, (fr.x1 - fr.x0) * (fr.y1 - fr.y0));
      S = (S * fr0.fl * (nearSize(a1, count) / nearSize(a0, count))) / FL;
      AX = (8 * ZL[0]) / FL;
      AY = (5 * ZL[0]) / FL;
    }
    // the field as it is on screen now (before it is laid out again), or nothing to glide from: the
    // first layout, a field never drawn, or reduced motion (there the new layout simply replaces it)
    function morphFrom() {
      if (!shown || !pods.length || still || !ready) return null;
      bakeMorph();
      const intro = inIntro(t) && !!IC, L = tl.L;
      return { pods: pods.slice(), S, time: t, intro, tau: intro ? 0 : (((t - INTRO) % L) + L) % L, IC, amb: amb.slice(), labelled: labelled.slice() };
    }
    // a pod wearing a label right now keeps its thesis: of the new pods where a label may sit (the
    // slots: clear of the heading, its count chip and the buttons), the one nearest to it takes that
    // thesis over, and glides there with its label on (a sleeping pod's thesis does not show, so which
    // pod holds which one can change unseen). A thesis the smaller field has no pod for takes a slot too,
    // so its label stays on. With no slot at all (a screen too small for labels), it stays with its own
    // pod, or, if it has none, its label fades out (fadeLost).
    function keepLabels(was) {
      const taken = new Set(), cue = new Set();
      // (a slot holding a thesis a headline will point at, a near miss or a new one, keeps it)
      tl.stops.forEach((s) => { if (s.near != null) cue.add(s.near); if (s.adds) s.adds.forEach((x) => cue.add(x)); });
      for (const ti of was.labelled) {
        const q = was.pods.find((p) => p.ti === ti), own = podOf(ti);
        if (!q || (own && own.fire)) continue;
        let best = null, bd = 1e12;
        // (first among the slots whose thesis no headline points at; failing that, any slot)
        for (let pass = 0; pass < 2 && !best; pass++) {
          for (const p of slotPods) {
            if (p.fire || taken.has(p) || ((addAt[p.ti] || (!pass && cue.has(p.ti))) && p !== own)) continue;
            const d = Math.hypot(p.bx - q.bx, p.by - q.by);
            if (d < bd) { bd = d; best = p; }
          }
        }
        if (!best) best = own;
        if (!best) continue;
        taken.add(best);
        if (best !== own) { if (own) { own.ti = best.ti; own.tw = null; } best.ti = ti; best.tw = null; }
      }
      if (taken.size) pickNear();
    }
    // pair each new pod with one on screen now, and set them all gliding from there
    // (fresh: the new field keeps nothing of the old one but where its pods were on screen)
    function startMorph(was, fresh) {
      const now = performance.now(), L = tl.L, tau = was.tau, S1 = S;
      // (a thesis not written down yet at this moment is not on the wall: nothing to glide)
      const away = (p) => { const ad = addAt[p.ti], a0 = ad ? ad.t0 + 0.5 : p.amb; return a0 != null && (tau < a0 || tau >= L - RESET * 0.5); };
      const pairs = new Map(), usedOld = new Set();
      // the pods that must stay themselves: the ones that fire (the intro's two among them), and any wearing a label
      for (const p of pods) {
        if (!p.fire && was.labelled.indexOf(p.ti) < 0) continue;
        const q = was.pods.find((o) => (p.fire ? o.fire === p.fire : o.ti === p.ti));
        if (q) { pairs.set(p, q); usedOld.add(q); }
      }
      // every other one: the nearest pod on screen (in place and in size), unless none is near enough
      const fr = fieldRect();
      const reach = Math.max(90, 3 * Math.sqrt(((fr.x1 - fr.x0) * (fr.y1 - fr.y0)) / Math.max(1, pods.length)));
      const freeNew = pods.filter((p) => !pairs.has(p) && !away(p)), freeOld = was.pods.filter((q) => q.on && !usedOld.has(q));
      const G0 = was.S * FL, G1 = S1 * FL, cand = [];
      for (let i = 0; i < freeNew.length; i++) {
        const p = freeNew[i];
        for (let j = 0; j < freeOld.length; j++) {
          const q = freeOld[j], d = Math.hypot(p.bx - q.bx, p.by - q.by, (G1 / p.z - G0 / q.z) * 0.8);
          if (d < reach) cand.push([d, i, j]);
        }
      }
      cand.sort((a, b) => a[0] - b[0]);
      const ni = new Uint8Array(freeNew.length), oj = new Uint8Array(freeOld.length);
      for (const c of cand) {
        if (ni[c[1]] || oj[c[2]]) continue;
        ni[c[1]] = oj[c[2]] = 1;
        pairs.set(freeNew[c[1]], freeOld[c[2]]);
        usedOld.add(freeOld[c[2]]);
      }
      const list = [];
      fading = [];
      for (const p of pods) {
        const q = pairs.get(p);
        // (for the tests under ?debug: a pod that glides on from an old one is the same pod on screen)
        p.vid = q ? (q.vid != null ? q.vid : (q.vid = ++vidSeq)) : ++vidSeq;
        p.mA = 1;
        p.ft = null;
        if (q) {
          p.m = { bx: q.bx, by: q.by, z: q.z, tx: p.bx, ty: p.by, tz: p.z, x: p.x, y: p.y, haze: p.haze, w: q.w, ph: q.ph };
          list.push(p);
          // (in the intro: it has popped in already, or pops in when it would have)
          if (was.intro && !fresh) p.ia = q.ia;
          p.fa = q.on ? (q.mA == null ? 1 : q.mA) : 0;
        } else p.fa = 0;
        if (p.fa < 1) { p.ft = now; p.mA = p.fa; fading.push(p); }
      }
      // the pods on screen that found no partner fade out where they are
      for (const q of was.pods) if (q.on && !usedOld.has(q)) ghosts.push({ p: q, t0: now, a0: q.a, k: 0 });
      // (the intro, if it is replayed later, is worked out afresh for the field as it is then)
      if (!fresh) introStale = true;
      morph = { t0: now, S0: was.S, S1, list };
      applyMorph(now, fresh ? null : was.IC);
    }
    // where every pod is at this moment of the glide (and how far the fades have got)
    // (keep: the intro camera whose framing the glide keeps; by default the one in use)
    function applyMorph(now, keep) {
      if (morph) {
        const k = clamp((now - morph.t0) / (GLIDE * 1000), 0, 1), e = smooth(k);
        for (const p of morph.list) {
          const m = p.m;
          p.bx = lerp(m.bx, m.tx, e);
          p.by = lerp(m.by, m.ty, e);
          p.z = 1 / lerp(1 / m.z, 1 / m.tz, e); // (its size, not its depth, changes evenly)
          seat(p);
          p.mk = e;
        }
        S = lerp(morph.S0, morph.S1, e);
        if (k >= 1) endMorph();
        // (the intro's camera follows its two pods as they glide)
        aimIntro(keep || IC);
      }
      if (fading.length) {
        fading = fading.filter((p) => {
          const x = smooth(env(p.ft + 150, p.ft + 150 + FADE_IN * 1000, now));
          p.mA = lerp(p.fa, 1, x);
          if (x < 1) return true;
          p.mA = 1;
          p.ft = null;
          return false;
        });
      }
      if (ghosts.length) ghosts = ghosts.filter((g) => (g.k = smooth(env(g.t0, g.t0 + FADE_OUT * 1000, now))) < 1);
    }
    // the glide is over: every pod exactly where the new layout put it
    function endMorph() {
      for (const p of morph.list) {
        const m = p.m;
        p.bx = m.tx; p.by = m.ty; p.z = m.tz; p.x = m.x; p.y = m.y; p.haze = m.haze;
        p.m = null;
      }
      S = morph.S1;
      morph = null;
    }
    // a new drag in the middle of a glide: the pods stay where the glide has got them, and stretch from there
    function bakeMorph() {
      if (!morph) return;
      applyMorph(performance.now());
      if (!morph) return;
      for (const p of morph.list) p.m = null;
      morph = null;
    }
    // a pod's gentle bob (in a glide, it eases from its old partner's rhythm into its own)
    const bobOf = (p, time) => { const b = Math.sin(time * p.w + p.ph); return p.m ? lerp(Math.sin(time * p.m.w + p.m.ph), b, p.mk) : b; };
    // frames for the glide and the fades when the clock itself is not running (paused, frozen, reduced motion)
    // (a card's glide that has run its time is let go here: only the diving fire's glide is read while
    // drawing, so a finished glide on another fire would otherwise keep asking for frames for ever)
    function kick() {
      const now = performance.now();
      fires.forEach((F) => glideOf(F, now));
      if (!mraf && (morph || fading.length || ghosts.length || fires.some((F) => F.glide) || mixing(now) || now - flipAt < FLIP_MS || [ftag, ...tags].some((g) => g.lost && now - g.lost.t0 < LOST_MS))) mraf = requestAnimationFrame(mtick);
    }
    function mtick() {
      mraf = 0;
      if (!root.isConnected) return;
      if (!raf) { applyMorph(performance.now()); render(t); }
      kick();
    }
    // the size has held still: lay the field out again for it, and glide there
    function settle() {
      settleTimer = 0;
      if (!root.isConnected || !fieldStale) return;
      // (a dive under way: the camera is so close to the woken pod that the field's glide would sweep
      // across the whole screen behind its card; the field stays stretched until the camera has stepped back)
      if (diveNow > 0.01 && !still) { settleTimer = setTimeout(settle, SETTLE * 1000); return; }
      if (layout(true)) {
        if (still) { stillF = stillDefault(); t = stillTime(stillF); setLabel(); }
        render(t);
        kick();
      }
    }

    // ---- state ----
    let t = 0, last = 0, raf = 0, userPaused = false, onScreen = true, tabHidden = !!document.hidden, still = false, stillF = null;
    let hov = null, tipFor = null, tipW = 0, tipH = 0, countKey = "", dateKey = "", hotKey = null, tkFor = null, nameHidden = null;
    let tickKey = "", mastKey = "", skipKey = "";
    const par = { x: 0, y: 0, tx: 0, ty: 0 };
    const mq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    const inIntro = (time) => INTRO > 0 && !still && time < INTRO;

    // ---- drawing one moment ----
    // time counts from the page load: the intro runs from 0 to INTRO, then the year loops
    function render(time) {
      if (!ready) return;
      applyMorph(performance.now());
      if (!fin(time, S, W, H, FL) || W <= 0 || H <= 0) return;
      const L = tl.L;
      const intro = inIntro(time) && !!IC;
      const rt = time - INTRO; // the year's own clock
      let tau = intro ? 0 : ((rt % L) + L) % L;
      const si = tl.stopAt(tau), stop = tl.stops[si];
      const day = tl.dayAt(tau);
      let A = null, u = 0;
      if (!intro && stop.kind === "fire" && stop.F.pod && stop.F.P1) { A = stop.F; u = still ? STILL_U : tau - A.h; }
      const T = A ? A.pod : null;
      // (after a resize that moved this fire's card somewhere else: where it is on its way there)
      const slide = A ? glideOf(A, performance.now()) : null;
      slideNow = slide;
      const e = A && !still ? inOut(env(B.zoomA, B.zoomB, u)) * (1 - inOut(env(B.backA, B.backB, u))) : 0;
      diveNow = e;
      const atEnd = !intro && stop.kind === "end";
      const reset = env(L - RESET, L - 0.05, tau);
      const sAge = tau - stop.t0;
      const FU = !intro && stop.kind === "follow" ? stop.F : null;

      // the camera: a slow sway (and a little of the pointer), or a dive into the one pod, or the intro
      const swx = AX * (Math.sin((time * PI2) / 26) + 0.9 * par.x), swy = AY * (Math.sin((time * PI2) / 33 + 1.3) + 0.9 * par.y);
      let cx = swx, cy = swy, cz = 0, iw = 0;
      if (intro) {
        const c = introCam(time, swx, swy);
        cx = c.cx; cy = c.cy; cz = c.cz; iw = c.w;
      } else if (T && e > 0) {
        const D0 = T.z, D1 = (S * FL) / (slide ? slide.wt : A.Wt);
        const p0x = W / 2 + ((T.x - swx) * FL) / D0, p0y = H / 2 + ((T.y - swy) * FL) / D0;
        const D = Math.exp(lerp(Math.log(D0), Math.log(D1), e));
        const px = lerp(p0x, slide ? slide.x : A.P1.x, e), py = lerp(p0y, slide ? slide.y : A.P1.y, e);
        cx = T.x - ((px - W / 2) * D) / FL;
        cy = T.y - ((py - H / 2) * D) / FL;
        cz = T.z - D;
      }
      const focus = intro ? lerp(4.6, ZT - cz, iw) : T && e > 0 ? lerp(4.6, T.z - cz, e) : 4.6;
      const ap = still ? 0 : intro ? lerp(0.07, 0.16, iw) : lerp(0.07, 0.2, e);

      // the shimmer rings and Ushko's glances come from the headlines (in the intro: from "Ushko does.")
      const rings = [];
      let gulp = 0, down = 0, up = 0;
      if (intro) {
        const a = time - IB.l3;
        if (a >= 0 && a < RING * 1.3) rings.push({ r: out3(a / (RING * 1.3)) * Rmax, a: 1 - a / (RING * 1.3), fire: false });
        gulp = Math.max(bump(IB.ushko + 0.25, IB.ushko + 0.6, time), bump(IB.l3 - 0.05, IB.l3 + 0.3, time));
      }
      for (let k = Math.max(0, si - 1); k <= si && !intro; k++) {
        const s = tl.stops[k];
        if (s.kind === "end" || still) continue;
        const a = tau - s.t0;
        if (a >= 0 && a < RING) rings.push({ r: out3(a / RING) * Rmax, a: (1 - a / RING) * (s.kind === "fire" ? 1 : 0.85), fire: s.kind === "fire" });
        gulp = Math.max(gulp, bump(-0.05, 0.3, a));
        if (s.kind !== "fire") { down = Math.max(down, bump(0, 0.55, a)); up = Math.max(up, bump(0.45, 1.2, a)); }
        else down = Math.max(down, bump(0, 0.3, a));
      }

      // the little tags on near pods (decided first, so their pods can glow), and the one forced tag
      // of a near miss, a new thesis, or a follow-up
      const tagOn = still || intro ? [] : activeTags(tau);
      let forced = null;
      if (intro) forced = null;
      else if (!still && stop.kind === "noise" && stop.adds) {
        const p = podOf(stop.adds[0]);
        if (p) forced = { p, kind: "add", a: env(0.95, 1.25, sAge) * (1 - env(stop.len - 0.3, stop.len - 0.05, sAge)) };
      } else if (!still && stop.kind === "noise" && stop.near != null) {
        const p = podOf(stop.near);
        if (p) forced = { p, kind: "near", a: env(0.25, 0.5, sAge) * (1 - env(stop.len - 0.3, stop.len - 0.05, sAge)) };
      }
      // (the theses wearing a label now: if the window is resized, their pods stay themselves)
      labelled = tagOn.filter((g) => g.a > 0.01).map((g) => g.p.ti);
      if (forced && forced.a > 0.01) labelled.push(forced.p.ti);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      // ring lines, faint, behind the pods
      for (const r of rings) {
        // (it thins out before it reaches the far corners, where it would read as a stray line)
        ctx.globalAlpha = r.a * (r.fire ? 0.55 : 0.3) * (1 - e) * (1 - smooth(env(0.45, 0.85, r.r / Rmax)));
        ctx.strokeStyle = r.fire ? "#ff5468" : "#ffffff";
        ctx.lineWidth = r.fire ? 2.5 : 1.5;
        ctx.beginPath();
        ctx.arc(U.x, U.y, r.r, 0, PI2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // where the woken pod is drawn: in the field, or (reduced motion) where the dive would land
      let Tscr = null;
      const awake = A && u > B.wake - 0.12;
      const stillPos = still && A ? { x: A.P1.x, y: A.P1.y, s: A.Wt * (mode === "side" ? 0.8 : 1), a: 1 } : null;

      // the intro's two theses: once their labels go, their pods keep a faint ring and glow, so the eye can
      // follow them into the crowd (they are the first two to wake); it fades as the lines fly to their corner
      const keepA = intro ? smooth(env(IB.tagsOff, IB.tagsOff + 0.5, time)) * (1 - smooth(env(IB.flyA, INTRO, time))) : 0;

      // pods left over from the layout before a resize, fading out where they are
      for (const g of ghosts) {
        const p = g.p, dz = p.z - cz;
        if (dz < 0.18) continue;
        const k = FL / dz, sx = W / 2 + (p.x - cx) * k, sy = H / 2 + (p.y + Math.sin(time * p.w + p.ph) * S * 0.05 - cy) * k, size = S * k;
        const a = g.a0 * (1 - g.k) * (1 - e);
        if (a < 0.02 || !fin(sx, sy, size)) continue;
        blit("sleep", sx, sy, size, ap * Math.abs(1 - dz / focus) + e * 0.06, a);
      }

      // the field, far to near
      const late = [];
      for (let i = 0; i < pods.length; i++) {
        const p = pods[i];
        p.vis = false;
        p.on = false;
        const isT = p === T;
        // the intro: each pod pops in from nothing at its own moment (and the two close-up pods glow as they do)
        let pop = 1, popA = 1, flash = 0;
        if (intro) {
          if (p.ia == null || time < p.ia) continue;
          pop = backOut(env(p.ia, p.ia + 0.45, time));
          popA = smooth(env(p.ia, p.ia + 0.14, time));
          flash = (1 - env(p.ia, p.ia + 0.7, time)) * (p.fire ? 1 : 0.7);
        }
        // a thesis written down later in the year is not on the wall yet; on its day its pod drops in
        let drop = 0, addA = 1;
        const ad = addAt[p.ti];
        const a0 = ad ? ad.t0 + 0.5 : p.amb != null ? p.amb : null;
        if (a0 != null) {
          if (tau < a0 || tau >= L - RESET * 0.5) continue;
          const q = env(a0, a0 + 0.55, tau);
          drop = (1 - backOut(q)) * -46;
          addA = smooth(env(a0, a0 + 0.2, tau));
        }
        const dz = p.z - cz;
        // (the intro's two pods are the ones the camera starts on: no near fade for them, however close)
        const mine = intro && (p === IC.p1 || p === IC.p2);
        if (dz < (mine ? 0.02 : 0.18)) continue;
        const k = FL / dz;
        const bob = isT && awake ? 0 : bobOf(p, time) * S * 0.05;
        const sx = W / 2 + (p.x - cx) * k, sy = H / 2 + (p.y + bob - cy) * k + drop, size = S * k;
        p.sx = sx; p.sy = sy; p.ss = size;
        if (!fin(sx, sy, size) || sx < -size * 1.5 || sx > W + size * 1.5 || sy < -size * 1.5 || sy > H + size * 1.5) continue;
        let a = (mine ? lerp(p.haze, 1, iw) : p.haze * smooth(env(0.18, 0.75, dz))) * addA * popA * (p.mA == null ? 1 : p.mA);
        if (T && !isT && p.z < T.z) a *= 1 - smooth(env(0.08, 0.5, e));
        if (stillPos && (isT || Math.hypot(sx - stillPos.x, sy - stillPos.y) < stillPos.s * 0.95)) continue;
        if (a < 0.02) continue;
        let bf = ap * Math.abs(1 - dz / focus);
        if (!isT) bf += e * 0.06;
        p.a = a;
        p.vis = !intro && e < 0.05 && a > 0.3;
        p.on = true;

        // the shimmer passing over it, or the glow of a tag
        let sh = 0;
        if (rings.length) {
          const d = Math.hypot(sx - U.x, sy - U.y);
          for (const r of rings) { const q = (d - r.r) / 42; sh += r.a * Math.exp(-q * q); }
        }
        for (const g of tagOn) if (g.p === p) sh = Math.max(sh, 0.55 * g.a);
        if (forced && forced.p === p) sh = Math.max(sh, 0.7 * forced.a);
        sh = Math.max(sh, flash);
        if (keepA > 0 && (p === IC.p1 || p === IC.p2)) sh = Math.max(sh, 0.4 * keepA);
        if (sh > 0.02) {
          const gs = size * 2.1;
          ctx.globalAlpha = Math.min(0.85, sh * 0.75) * a;
          ctx.drawImage(glow("w"), sx - gs / 2, sy - gs / 2, gs, gs);
        }

        // the pod that is waking is drawn on top of everything; the ones that already fired, on top of the crowd
        if (isT && awake) { Tscr = { x: sx, y: sy, s: size, a }; continue; }
        const F = p.fire;
        const done = F && F !== A && tau >= F.h + B.badge - 0.01 ? 1 - reset : 0;
        if (done > 0) { late.push({ F, p, sx, sy, size, bf, a, done }); continue; }
        if (intro) {
          // it grows out of nothing, a little past its size, and settles; up close it is drawn as vectors, crisp
          const ps = size * pop;
          if (ps * dpr > 150 && bf < 0.035) { ctx.globalAlpha = a; drawPod(ctx, sx, sy, ps, PAL.sleep.top, PAL.sleep.bot, 0, 0, 0, true); }
          else blit("sleep", sx, sy, ps, bf, a);
          continue;
        }
        blit("sleep", sx, sy, size, bf, a);
        if (isT) Tscr = { x: sx, y: sy, s: size, a };
      }
      for (const q of late) {
        if (q.done < 1) blit("sleep", q.sx, q.sy, q.size, q.bf, q.a);
        const gs = q.size * 2.4;
        const pulse = FU === q.F ? bump(0.15, 1.4, sAge) : 0;
        if (q.F.ok) {
          ctx.globalAlpha = Math.min(1, 0.55 + 0.45 * pulse) * q.done * q.a * (1 - e);
          ctx.drawImage(glow("ok"), q.sx - gs * (1 + pulse * 0.4) / 2, q.sy - gs * (1 + pulse * 0.4) / 2, gs * (1 + pulse * 0.4), gs * (1 + pulse * 0.4));
        }
        blit(q.F.ok ? "ok" : "no", q.sx, q.sy - pulse * q.size * 0.25, q.size, q.bf, Math.max(q.a, 0.92) * q.done);
        if (q.bf < 0.1) drawBadge(q.sx, q.sy - pulse * q.size * 0.25, q.size, q.F.ok, q.done * (1 - e), 1 + pulse * 0.3);
        // what happened next: the pod that acted the night before pulses as the news lands
        if (FU === q.F) {
          for (const off of [0.1, 0.55, 1.0]) {
            const r = env(off, off + 1.1, sAge);
            if (r <= 0 || r >= 1) continue;
            ctx.globalAlpha = (1 - r) * 0.9;
            ctx.strokeStyle = "#ffb04f";
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(q.sx, q.sy, q.size * (0.7 + r * 1.5), 0, PI2);
            ctx.stroke();
          }
        }
      }
      if (stillPos) Tscr = stillPos;
      if (keepA > 0.01) {
        for (const p of [IC.p1, IC.p2]) {
          if (!p.on || !(p.ss > 0)) continue;
          // (Ushko's shimmer brightens the ring as it passes)
          let sh = 0;
          for (const r of rings) { const q = (Math.hypot(p.sx - U.x, p.sy - U.y) - r.r) / 42; sh += r.a * Math.exp(-q * q); }
          ctx.globalAlpha = keepA * clamp(0.6 + sh * 0.4, 0, 1) * Math.min(1, p.a * 1.1);
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, Math.max(p.ss * 0.8, 13), 0, PI2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;

      // a few drifting "z"s over sleeping pods
      if (e < 0.3 && !still) {
        const za = 1 - e / 0.3;
        ctx.textAlign = "center";
        for (let k = 0; k < 7; k++) {
          const P = 2.9, ph = (time + (k * P) / 7) / P, cyc = Math.floor(ph), x = ph - cyc;
          // (the intro's two close-up pods snore first)
          const mine = intro && k < 2 && time < IB.out2A + 0.6;
          const p = mine ? fires[k].pod : pods[Math.floor(hash(k, cyc) * pods.length)];
          if (!p || !p.on || (p.fire && !mine) || p.ss < 17 || p.sx < 40 || p.sx > W - 40 || p.sy < topBand + 30 || p.sy > tkTop - 30 || tagOn.some((g) => g.p === p) || (forced && forced.p === p)) continue;
          if (kept({ x0: p.sx, x1: p.sx + p.ss, y0: p.sy - p.ss, y1: p.sy })) continue;
          const fs = 8 + p.ss * 0.2;
          ctx.globalAlpha = za * Math.sin(Math.PI * x) * 0.9 * p.haze;
          ctx.fillStyle = "#ffffff";
          ctx.font = `700 ${fs.toFixed(1)}px "Bricolage Grotesque", system-ui, sans-serif`;
          ctx.fillText("z", p.sx + p.ss * 0.42 + x * 10, p.sy - p.ss * 0.45 - x * 22);
        }
        ctx.globalAlpha = 1;
      }

      // the hovered pod
      if (hov && hov.vis && e < 0.05) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.5;
        ctx.globalAlpha = 0.95;
        roundRect(ctx, hov.sx - hov.ss * 0.62, hov.sy - hov.ss * 0.56, hov.ss * 1.24, hov.ss * 1.12, hov.ss * 0.38);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // while the camera is in, the field steps back a little: a soft dusk in the middle, none at the edges
      if (e > 0.01) {
        const R = Math.hypot(W, H) * 0.55;
        const g = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, R);
        g.addColorStop(0, "rgba(58,52,150,.26)");
        g.addColorStop(0.6, "rgba(58,52,150,.14)");
        g.addColorStop(1, "rgba(58,52,150,0)");
        ctx.globalAlpha = e;
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
      }

      // the woken pod's own light, under the feather so it can never meet the edge of the box
      if (A && Tscr && (awake || still)) drawShine(Tscr, u, A, still ? 1 : e);

      // the words over the field (the intro's big lines, or the heading in its corner): the field
      // clears softly behind them, so they always read
      // (and behind the little thesis tags, so no pod shows through one while it fades in or out)
      const clear = renderWords(time, A, u).concat(renderTags(tagOn), renderForced(forced) || []);
      for (const r of clear) carve(r);

      // the field fades into the sky at every edge, so no pod is cut by the box (in the intro, the
      // bottom edge only rises to the ticker as the camera pulls out: up close there is no ticker yet)
      feather(intro ? smooth(env(IB.out2A, IB.out2B, time)) : 1);

      // the end of the year: the pods that woke, ringed so the eye finds them
      if (atEnd) {
        const k = env(tl.E.t0, tl.E.t0 + 0.4, tau) * (1 - reset);
        for (const F of fires) {
          const p = F.pod;
          if (!p || !p.ss) continue;
          const ph = ((tau - tl.E.t0) * 1.1 + F.j * 0.33) % 1;
          ctx.globalAlpha = k * (1 - ph) * 0.95;
          ctx.strokeStyle = F.ok ? "#ffb04f" : "#ff5468";
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, p.ss * (0.75 + ph * 1.1), 0, PI2);
          ctx.stroke();
          ctx.globalAlpha = k;
          drawBadge(p.sx, p.sy, p.ss, F.ok, k, 1);
        }
        ctx.globalAlpha = 1;
      }

      // the beam from Ushko to the one pod
      if (A && Tscr && fin(Tscr.x, Tscr.y, Tscr.s)) {
        const prog = still ? 1 : out3(env(B.beamA, B.beamB, u));
        let fade = still ? 1 : A.rej ? 1 - env(B.grey, B.grey + 0.5, u) : 1 - env(B.foldA, B.foldA + 0.35, u);
        if (mode === "stack") fade *= still ? 0 : 1 - env(B.cardA, B.cardB, u); // on phones the card covers its path
        if (prog > 0 && fade > 0) drawBeam(Tscr, prog, fade, still ? 1 : e);
      }

      // the woken pod, and its badge as the camera arrives back out
      if (A && Tscr && (awake || still) && fin(Tscr.x, Tscr.y, Tscr.s)) {
        Tscr.ds = drawTarget(Tscr.x, Tscr.y, Tscr.s, u, A, Tscr.a, still ? 1 : e);
        if (!still && u >= B.badge - 0.05) {
          const x = env(B.badge, B.badge + 0.35, u);
          drawBadge(Tscr.x, Tscr.y, Tscr.ds || Tscr.s, A.ok, x, 0.4 + 0.6 * backOut(x));
          for (const off of [0, 0.45]) {
            const q = env(B.badge + off, B.badge + off + 1.1, u);
            if (q <= 0 || q >= 1) continue;
            ctx.globalAlpha = (1 - q) * 0.9;
            ctx.strokeStyle = A.ok ? "#ffb04f" : "#ff5468";
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.arc(Tscr.x, Tscr.y, Tscr.s * (0.7 + q * 1.6), 0, PI2);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
      }

      // Ushko, always in frame, seated on the ticker
      let lx = 0, ly = -0.35, eyes = 1;
      lx = lerp(lx, -0.45, down); ly = lerp(ly, 0.95, down);
      ly = lerp(ly, -0.95, up);
      const look = A && Tscr ? Tscr : forced && forced.a > 0.2 ? { x: forced.p.sx, y: forced.p.sy, k: forced.a } : FU && FU.pod && FU.pod.ss ? { x: FU.pod.sx, y: FU.pod.sy, k: bump(0.1, stop.len - 0.2, sAge) } : null;
      if (A && Tscr && (u > B.lock || still) && u < B.backB + 0.2) {
        const dx = Tscr.x - U.x, dy = Tscr.y - U.y, dl = Math.hypot(dx, dy) || 1;
        const lock = still ? 1 : smooth(env(B.lock, B.lock + 0.2, u)) * (1 - smooth(env(B.backB - 0.2, B.backB + 0.2, u)));
        lx = lerp(lx, dx / dl, lock);
        ly = lerp(ly, dy / dl, lock);
      } else if (!A && look) {
        // a near miss or a new thesis: Ushko looks over at that one pod
        const dx = look.x - U.x, dy = look.y - U.y, dl = Math.hypot(dx, dy) || 1, k = smooth(clamp(look.k * 1.6, 0, 1));
        lx = lerp(lx, dx / dl, k);
        ly = lerp(ly, dy / dl, k);
      } else if (!still) {
        const bl = (time + 1.3) % 4.3;
        if (bl < 0.14) eyes = 0.32 + Math.abs(bl - 0.07) * 9;
      }
      // the intro: Ushko pops up on the ticker, looks out over the field, then up at "Ushko does."
      let us = 1, ua = 1;
      if (intro) {
        us = backOut(env(IB.ushko, IB.ushko + 0.5, time));
        ua = smooth(env(IB.ushko, IB.ushko + 0.12, time));
        const p1 = fires[0].pod;
        const k1 = smooth(env(IB.ushko + 0.35, IB.ushko + 0.6, time)) * (1 - smooth(env(IB.l3 - 0.2, IB.l3 + 0.1, time)));
        if (p1 && p1.on) { const dx = p1.sx - U.x, dy = p1.sy - U.y, dl = Math.hypot(dx, dy) || 1; lx = lerp(lx, dx / dl, k1); ly = lerp(ly, dy / dl, k1); }
        const k2 = smooth(env(IB.l3 - 0.1, IB.l3 + 0.15, time)) * (1 - smooth(env(IB.flyA + 0.3, IB.end, time)));
        if (wordsAt) { const dx = wordsAt.x - U.x, dy = wordsAt.y - U.y, dl = Math.hypot(dx, dy) || 1; lx = lerp(lx, dx / dl, k2); ly = lerp(ly, dy / dl, k2); }
      }
      const heat = A ? (still ? 0.6 : bump(-0.1, B.zoomB, u)) : intro ? bump(IB.ushko, IB.ushko + 0.9, time) + bump(IB.l3, IB.l3 + 1.2, time) : 0;
      const gr = Math.min(U.w * 1.2, U.x - 2, W - U.x - 2);
      if (gr > 4 && fin(U.x, U.y) && ua > 0.01) {
        ctx.globalAlpha = clamp(0.32 + heat * 0.45 + gulp * 0.25, 0, 1) * ua;
        const g = ctx.createRadialGradient(U.x, U.y, 0, U.x, U.y, gr);
        g.addColorStop(0, "rgba(255,84,104,.7)");
        g.addColorStop(0.6, "rgba(255,84,104,.22)");
        g.addColorStop(1, "rgba(255,84,104,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(U.x, U.y, gr, 0, PI2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      const sq = gulp * 0.06;
      if (us > 0.01) {
        ctx.save();
        ctx.globalAlpha = ua;
        ctx.translate(U.x, U.y + U.h / 2);
        ctx.scale((1 + sq) * us, (1 - sq) * us);
        drawPod(ctx, 0, -U.h / 2, U.w, PAL.ushko.top, PAL.ushko.bot, eyes, lx, ly, false, 1.08);
        ctx.restore();
      }

      // ---- the words on top ----
      renderTicker(rt, tau, si, stop, day, A, u, intro ? time : null);
      let woke = 0;
      for (const F of fires) if (F.h != null && tau >= F.h + B.wake) woke++;
      const present = presentAt(tau);
      const ck = atEnd ? "end" : woke + "/" + present;
      if (ck !== countKey) {
        countKey = ck;
        countTxt.innerHTML = `<b>${atEnd ? fmtN : fmt(present)}</b> theses · ` + (atEnd ? `${fires.length} woke in ${year}` : woke ? `${woke} woke` : "asleep");
        countEl.classList.toggle("is-woke", atEnd ? fires.length > 0 : woke > 0);
      }
      let cb = A && !still ? bump(B.wake, B.wake + 0.5, u) : 0;
      for (const k in addAt) cb = Math.max(cb, bump(addAt[k].t0 + 0.75, addAt[k].t0 + 1.3, tau));
      for (const g of amb) cb = Math.max(cb, bump(g.s0 + 0.3, g.s0 + 0.85, tau));
      countEl.style.transform = cb > 0.001 ? `scale(${(1 + 0.08 * cb).toFixed(3)})` : "";
      const cardVis = A ? renderCard(A, u) : (renderCard(null, 0), 0);
      renderPipe(A, u, tau, cardVis);
      renderChips(atEnd ? env(tl.E.t0 + 0.2, tl.E.t0 + 0.6, tau) * (1 - reset) : FU ? env(0.4, 0.8, sAge) * (1 - env(stop.len - 0.3, stop.len - 0.02, sAge)) : 0, atEnd ? null : FU);
      renderITags(time, intro);
      if (hov && (!hov.vis || e >= 0.05)) setTip(null, true);
      else if (hov) placeTip();
      // the intro's button: "Skip intro" while it plays, "Replay intro" after
      if (skipBtn) {
        const sk = still ? "none" : intro ? "skip" : "replay";
        if (sk !== skipKey) {
          skipKey = sk;
          skipBtn.hidden = sk === "none";
          // (after the intro a quiet link; on phones just its icon, so it keeps its name for screen readers and a tooltip)
          skipBtn.innerHTML = sk === "skip" ? "Skip intro" : ICON.replay + "<span>Replay intro</span>";
          skipBtn.classList.toggle("is-replay", sk === "replay");
          if (sk === "replay") { skipBtn.setAttribute("aria-label", "Replay intro"); skipBtn.title = "Replay intro"; }
          else { skipBtn.removeAttribute("aria-label"); skipBtn.removeAttribute("title"); }
        }
      }
      if (info) info.textContent = `${INTRO ? (intro ? "intro " : "year ") + "t " + time.toFixed(2) + (IC ? " (pod 2 at " + IC.pod2.toFixed(2) + ")" : "") + " · " : ""}t ${rt.toFixed(2)} · τ ${tau.toFixed(2)} / ${L.toFixed(1)} · fires ${fires.map((F) => F.h.toFixed(2)).join(", ")} · end ${tl.E.t0.toFixed(2)} · ${W}×${H} · ${pods.length} pods · ${tl.stops.filter((s) => s.kind === "noise").length} headlines${FILTER ? "" : " · no filter"}`;
      shown = true;
    }

    // ---- the words: the intro's three big lines, then the page's heading in its corner ----
    // Each line comes in big and centred (it rises as it fades in); when the next one arrives the
    // earlier ones step back, smaller, above it. At the end all three shrink into the page's heading
    // and land on its lines, which take over in that frame. Returns the rectangles the field clears behind.
    let wordsAt = null;
    function renderWords(time, A, u) {
      const out = [];
      wordsAt = null;
      // a screen too short for a card under the heading and its count chip: the chip steps aside while the
      // card is open (yield 1), and on one too short for any card beside or under it, the heading too (2)
      const yf = A && A.yield ? (still ? 1 : smooth(env(B.zoomA - 0.4, B.zoomA + 0.1, u)) * (1 - smooth(env(B.foldB, B.backB - 0.3, u)))) : 0;
      const yh = A && A.yield === 2 ? yf : 0;
      const pad = (r, a) => ({ x0: r.x0 - 30, y0: r.y0 - 22, x1: r.x1 + 40, y1: r.y1 + 22, a, blur: 30 });
      if (!INTRO || still || time >= INTRO || !ibig.length) {
        hideBig();
        // (right after the intro, the count chip fades in under the heading the lines just landed in)
        const chip = INTRO && !still ? smooth(env(INTRO, INTRO + IB.chip, time)) : 1;
        setMast([1 - yh, 1 - yh, 1 - yh], chip * (1 - yf));
        if (mast && yh < 0.99) out.push(pad(mast, 1 - yh));
        return out;
      }
      const cX = W / 2;
      const cY = IC ? lerp(IC.cY1, IC.cY2, smooth(env(IB.out2A, IB.out2B, time))) : H * 0.4;
      const st = ibig.map((b, i) => {
        const occ = smooth(env(IL[i], IL[i] + IN, time));
        const a = out3(env(IL[i], IL[i] + IN, time));
        const back = i < 2 ? smooth(env(IL[i + 1], IL[i + 1] + 0.6, time)) : 0;
        const s = lerp(1, BACK, back);
        // (a wrapping line turns into its one-line copy as it steps back)
        const sw = b.wrap ? smooth(env(0.15, 0.85, back)) : 0;
        // one after the other, never both at once: the big line is gone before its copy shows
        const swO = b.wrap ? smooth(env(0.1, 0.45, back)) : 0, swM = b.wrap ? smooth(env(0.55, 0.9, back)) : 0;
        // the amber punchline comes in at full strength almost at once (amber half-faded over blue looks muddy);
        // its rise and growth still take the whole way in
        const ao = i === 2 ? smooth(env(IL[i], IL[i] + 0.14, time)) : a;
        return { b, occ, a, ao, back, s, sw, swO, swM, hh: lerp(b.sh * s, b.sm.h || 0, sw) };
      });
      const gap = bigFs * 0.2;
      let Hb = 0;
      st.forEach((q, i) => { Hb += q.occ * (q.hh + (i ? gap : 0)); });
      let y = cY - Hb / 2;
      let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9, bA = 0;
      const box = (x0, y0, x1, y1, o) => { if (o > 0.01) { bx0 = Math.min(bx0, x0); by0 = Math.min(by0, y0); bx1 = Math.max(bx1, x1); by1 = Math.max(by1, y1); bA = Math.max(bA, o); } };
      st.forEach((q, i) => {
        const b = q.b, m = b.sm;
        if (i) y += gap * q.occ;
        // where it sits in the stack (it rises a little as it fades in)
        const rise = (1 - q.a) * bigFs * 0.45;
        let s = q.s;
        let ex = cX - (b.sx + b.sw / 2) * s;
        let ey = y + (q.hh - b.sh * s) / 2 - b.sy * s + rise;
        let mx = cX - m.w / 2 - m.sx, my = y + (q.hh - m.h) / 2 - m.sy + rise;
        y += q.hh * q.occ;
        // its flight into the corner: all three land together at the end of the intro, exactly where the
        // heading's lines are, and the heading takes over from them in that one frame (so the words are
        // never on screen twice). A big line shrinks to the heading's width as it goes; a one-line copy
        // already is the heading's line, and only moves.
        const fl = inOut(env(IB.flyA + i * 0.07, INTRO, time));
        let o = q.ao * lerp(1, 0.9, q.back * (1 - fl));
        let om = o * q.swM;
        o *= 1 - q.swO;
        const k = stackKids[i] && stackKids[i].__r;
        if (k && fl > 0) {
          const ts = k.w / Math.max(1, b.sw);
          ex = lerp(ex, k.x - b.sx * ts, fl);
          ey = lerp(ey, k.y + k.h / 2 - (b.sy + b.sh / 2) * ts, fl);
          s = Math.exp(lerp(Math.log(s), Math.log(ts), fl));
          mx = lerp(mx, k.x - m.sx, fl);
          my = lerp(my, k.y - m.sy, fl);
        } else if (fl > 0) { o *= 1 - smooth(fl); om *= 1 - smooth(fl); }
        const key = ex.toFixed(1) + "," + ey.toFixed(1) + "," + s.toFixed(4) + "," + o.toFixed(3);
        if (key !== b.key) {
          b.key = key;
          b.el.style.visibility = o > 0.01 ? "visible" : "hidden";
          b.el.style.opacity = o.toFixed(3);
          b.el.style.transform = `translate(${ex.toFixed(1)}px, ${ey.toFixed(1)}px) scale(${s.toFixed(4)})`;
        }
        const mk = mx.toFixed(1) + "," + my.toFixed(1) + "," + om.toFixed(3);
        if (mk !== m.key) {
          m.key = mk;
          m.el.style.visibility = om > 0.01 ? "visible" : "hidden";
          m.el.style.opacity = om.toFixed(3);
          m.el.style.transform = `translate(${mx.toFixed(1)}px, ${my.toFixed(1)}px)`;
        }
        box(ex + b.sx * s, ey + b.sy * s, ex + (b.sx + b.sw) * s, ey + (b.sy + b.sh) * s, o);
        box(mx + m.sx, my + m.sy, mx + m.sx + m.w, my + m.sy + m.h, om);
      });
      wordsAt = { x: cX, y: cY };
      if (bA > 0.01) out.push({ x0: bx0 - bigFs * 0.5, y0: by0 - bigFs * 0.3, x1: bx1 + bigFs * 0.5, y1: by1 + bigFs * 0.3, a: bA, blur: Math.max(30, bigFs * 0.7) });
      // (the heading stays hidden until the lines land, the count chip until after that; the corner
      // clears as the lines set off for it)
      setMast([0, 0, 0], 0);
      if (mast) { const c = smooth(env(IB.flyA, IB.flyA + 0.4, time)); if (c > 0.01) out.push(pad(mast, c)); }
      return out;
    }
    function hideBig() {
      ibig.forEach((b) => {
        if (b.key !== "off") { b.key = "off"; b.el.style.visibility = "hidden"; b.el.style.opacity = "0"; }
        if (b.sm.key !== "off") { b.sm.key = "off"; b.sm.el.style.visibility = "hidden"; b.sm.el.style.opacity = "0"; }
      });
    }
    function setMast(o, chip) {
      const key = o.map((x) => x.toFixed(3)).join(",") + "/" + chip.toFixed(3);
      if (key === mastKey) return;
      mastKey = key;
      stackKids.forEach((k, i) => { k.style.opacity = o[i] >= 0.999 ? "" : o[i].toFixed(3); });
      countEl.style.opacity = chip >= 0.999 ? "" : chip.toFixed(3);
      countEl.style.visibility = chip <= 0.01 ? "hidden" : "";
    }
    // clear the field softly behind a rectangle: a blurred shape cut out of what is drawn so far
    // (its shadow does the cutting, so no canvas filter is needed)
    function carve(r) {
      if (!(r.a > 0.01) || !fin(r.x0, r.y0, r.x1, r.y1)) return;
      const off = 20000;
      ctx.save();
      ctx.globalCompositeOperation = "destination-out";
      ctx.globalAlpha = clamp(r.a, 0, 1);
      ctx.shadowColor = "#000";
      ctx.shadowBlur = (r.blur || 34) * dpr;
      ctx.shadowOffsetX = off * dpr;
      ctx.fillStyle = "#000";
      roundRect(ctx, r.x0 - off, r.y0, r.x1 - r.x0, r.y1 - r.y0, Math.min(40, (r.y1 - r.y0) / 2));
      ctx.fill();
      ctx.restore();
    }
    // the intro's two theses, each under its pod
    function renderITags(time, intro) {
      itags.forEach((g, i) => {
        const p = fires[i] && fires[i].pod;
        const t0 = i ? (IC ? IC.tag2 : IB.pod2 + IB.tag2d) : IB.tag1;
        const a = intro && p && p.on ? smooth(env(t0, t0 + 0.4, time)) * (1 - smooth(env(IB.tagsOff, IB.tagsOff + 0.45, time))) : 0;
        if (a <= 0.01) { if (g.on) { g.on = false; g.el.style.visibility = "hidden"; g.el.style.opacity = "0"; } return; }
        if (!g.on) { g.on = true; g.el.style.visibility = "visible"; }
        const r = itagAt(i, p.sx, p.sy, p.ss);
        if (r.side !== g.below) { g.below = r.side; g.el.classList.toggle("is-above", r.side === "above"); g.el.classList.toggle("is-l", r.side === "l"); g.el.classList.toggle("is-r", r.side === "r"); }
        g.el.style.setProperty("--w-tx", clamp(p.sx - r.x, 18, g.w - 18).toFixed(1) + "px");
        g.el.style.opacity = a.toFixed(3);
        g.el.style.transform = `translate(${r.x.toFixed(1)}px, ${(r.y + (1 - a) * 10).toFixed(1)}px)`;
      });
    }
    // where an intro label sits for its pod (at sx, sy, size ss): under it; above it, for the upper pod
    // when the two labels would meet (flip); or beside it, facing out, on a short screen (beside)
    function itagAt(i, sx, sy, ss) {
      const g = itags[i];
      if (IC && IC.beside) {
        const right = i === IC.right;
        return { x: clamp(right ? sx + ss * 0.5 + 12 : sx - ss * 0.5 - 12 - g.w, 12, W - 12 - g.w), y: sy - g.h / 2, side: right ? "r" : "l" };
      }
      const above = !!(IC && IC.flip && IC.upper === i);
      return { x: clamp(sx - g.w / 2, 12, W - 12 - g.w), y: above ? sy - ss * 0.5 - 12 - g.h : sy + ss * 0.5 + 12, side: above ? "above" : "" };
    }

    function feather(fk) {
      ctx.globalCompositeOperation = "destination-out";
      const sw = clamp(W * 0.07, 26, 54);
      edge(0, 0, sw, 0, 0, 0, sw, H);
      edge(W, 0, W - sw, 0, W - sw, 0, sw, H);
      // (full screen: the field thins out under the header row, so the wordmark and the buttons read)
      if (full) {
        const tf = ctlB + 34, g = ctx.createLinearGradient(0, 0, 0, tf);
        g.addColorStop(0, "rgba(0,0,0,1)");
        g.addColorStop((ctlB * 0.6) / tf, "rgba(0,0,0,.92)");
        g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, tf);
      } else edge(0, 0, 0, 40, 0, 0, W, 40);
      // the bottom: the field sinks into the light behind Ushko and the ticker
      const f0 = lerp(H - 30, tkTop - 46, fk), f1 = lerp(H, tkTop + 6, fk);
      const g = ctx.createLinearGradient(0, f0, 0, f1);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,1)");
      ctx.fillStyle = g;
      ctx.fillRect(0, f0, W, H - f0);
      ctx.globalCompositeOperation = "source-over";
    }
    function edge(x0, y0, x1, y1, rx, ry, rw, rh) {
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, "rgba(0,0,0,1)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(rx, ry, rw, rh);
    }

    function blit(state, sx, sy, size, bf, a) {
      if (!fin(sx, sy, size) || size <= 0) return;
      const dev = size * dpr;
      let li = 0, bd = 1e9;
      for (let i = 0; i < LEVELS.length; i++) { const d = Math.abs(LEVELS[i] - bf); if (d < bd) { bd = d; li = i; } }
      let tier = 0;
      while (tier < TIERS.length - 1 && TIERS[tier] < dev * 0.9) tier++;
      if (li >= 4) tier = Math.min(tier, 2);
      const sp = sprite(state, tier, li), k = size / sp.B;
      ctx.globalAlpha = a;
      ctx.drawImage(sp.c, sx - sp.cx * k, sy - sp.cy * k, sp.c.width * k, sp.c.height * k);
    }

    function drawBadge(sx, sy, size, ok, a, sc) {
      if (a <= 0.01 || !fin(sx, sy, size)) return;
      const r = Math.max(7, size * 0.21), x = sx + size * 0.42, y = sy - size * 0.38;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(x, y);
      ctx.scale(sc, sc);
      ctx.beginPath();
      ctx.arc(0, 0, r + 2, 0, PI2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, PI2);
      ctx.fillStyle = ok ? "#13945a" : "#e0364d";
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = r * 0.3;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      if (ok) { ctx.moveTo(-r * 0.42, r * 0.02); ctx.lineTo(-r * 0.1, r * 0.34); ctx.lineTo(r * 0.45, -r * 0.3); }
      else { ctx.moveTo(-r * 0.32, -r * 0.32); ctx.lineTo(r * 0.32, r * 0.32); ctx.moveTo(r * 0.32, -r * 0.32); ctx.lineTo(-r * 0.32, r * 0.32); }
      ctx.stroke();
      ctx.restore();
    }

    // how the woken pod looks at moment u: colour, eyes, size, hop
    function targetLook(size0, u, F, e) {
      const wk = still ? 1 : smooth(env(B.wake, B.wake + 0.3, u));
      // a filled order: it settles amber as the camera leaves; a rejected one falls back asleep, grey, while we watch
      const fade = still ? (F.rej ? 1 : 0) : F.ok ? smooth(env(B.backB - 0.75, B.backB - 0.05, u)) : smooth(env(B.grey, B.grey + 0.6, u));
      // in the crowd it swells a little so the eye finds it; up close it is exactly its framed size
      const size = still ? size0 : size0 * (1 + 0.6 * wk * (1 - e) * (1 - fade));
      let dy = still ? 0 : -Math.sin(Math.PI * env(B.wake + 0.05, B.wake + 0.6, u)) * size * 0.42;
      if (!still) for (const k of B.ticks) dy -= bump(k, k + 0.3, u) * size * 0.05 * (1 - fade);
      return { wk, fade, size, dy };
    }
    // its light, drawn before the feather and never wider than its distance to the nearest edge
    function drawShine(T, u, F, e) {
      if (!fin(T.x, T.y, T.s)) return;
      const lk = targetLook(T.s, u, F, e);
      const shine = lk.wk * (1 - lk.fade);
      if (shine <= 0.01) return;
      const cy = T.y + lk.dy;
      const r = Math.min(lk.size * 1.5, T.x, W - T.x, cy + 20, tkTop + 30 - cy);
      if (!(r > 4)) return;
      ctx.globalAlpha = 0.85 * shine * T.a;
      const g = ctx.createRadialGradient(T.x, cy, 0, T.x, cy, r);
      g.addColorStop(0, "rgba(255,190,90,.95)");
      g.addColorStop(0.55, "rgba(255,176,79,.35)");
      g.addColorStop(1, "rgba(255,176,79,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(T.x, cy, r, 0, PI2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // the one pod that fired, drawn as vectors so it stays crisp however close the camera gets
    function drawTarget(sx, sy, size0, u, F, a, e) {
      const { wk, fade, size, dy } = targetLook(size0, u, F, e);
      let top = mixc(PAL.sleep.top, PAL.awake.top, wk), bot = mixc(PAL.sleep.bot, PAL.awake.bot, wk), eyes = wk;
      const to = F.ok ? PAL.ok : PAL.no;
      top = mixc(top, to.top, fade);
      bot = mixc(bot, to.bot, fade);
      eyes *= 1 - fade;
      const wr = still ? 0 : env(B.wake, B.wake + 0.75, u);
      if (wr > 0 && wr < 1) {
        ctx.globalAlpha = (1 - wr) * 0.9 * a;
        ctx.strokeStyle = "#ffb04f";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(sx, sy, size * (0.6 + wr * 1.5), 0, PI2);
        ctx.stroke();
      }
      // it looks at Ushko when it wakes, then reads its own card
      const toCard = still ? 1 : smooth(env(B.cardA, B.cardB, u));
      const ux = U.x - sx, uy = U.y - sy, ul = Math.hypot(ux, uy) || 1;
      const lx = lerp(ux / ul, mode === "side" ? 0.95 : 0, toCard), ly = lerp(uy / ul, mode === "side" ? 0.05 : 0.95, toCard);
      ctx.globalAlpha = a;
      drawPod(ctx, sx, sy + dy, size, top, bot, eyes, lx, ly, true);
      // a rejected pod: back to sleep, a "z" or two drifting up beside it, never over the counter
      if (!still && F.rej && e > 0.3) {
        for (const off of [0, 0.75]) {
          const q = env(B.grey + 0.55 + off, B.grey + 2.0 + off, u);
          if (q <= 0 || q >= 1) continue;
          ctx.globalAlpha = Math.sin(Math.PI * q) * e;
          ctx.fillStyle = "#ffffff";
          ctx.textAlign = "center";
          const fs = size * (mode === "side" ? 0.3 : 0.26);
          ctx.font = `800 ${fs.toFixed(1)}px "Bricolage Grotesque", system-ui, sans-serif`;
          let zx, zy;
          if (mode === "side") { zx = sx - size * 0.12 + off * size * 0.3 + q * size * 0.12; zy = sy - size * 0.62 - q * size * 0.5; }
          else { zx = sx + size * 0.62 + off * size * 0.2 + q * size * 0.3; zy = sy - size * 0.1 - q * size * 0.3; }
          zy = Math.max(zy, topBand + 16 + fs * 0.7);
          ctx.fillText("z", zx, zy);
        }
      }
      ctx.globalAlpha = 1;
      return size;
    }

    // from the top of Ushko's head to the bottom of the pod, in a soft arc
    function drawBeam(T, prog, fade, e) {
      const ts = T.ds || T.s;
      const x0 = U.x, y0 = U.top + 4;
      const x1 = T.x, y1 = T.y + ts * 0.42;
      const dx = x1 - x0, dy = y1 - y0, dl = Math.hypot(dx, dy) || 1;
      const bend = Math.min(90, dl * 0.24);
      const ax = x0 + dx / 2 + (dy / dl) * bend * (dx > 0 ? -1 : 1), ay = y0 + dy / 2 - Math.abs(dx / dl) * bend * 0.6;
      const bx = mode === "side" ? x1 : (x0 + x1) / 2, by = mode === "side" ? y0 - 6 : (y0 + y1) / 2;
      const qx = lerp(ax, bx, e), qy = lerp(ay, by, e);
      if (!fin(x0, y0, x1, y1, qx, qy)) return;
      const pt = (s) => [(1 - s) * (1 - s) * x0 + 2 * (1 - s) * s * qx + s * s * x1, (1 - s) * (1 - s) * y0 + 2 * (1 - s) * s * qy + s * s * y1];
      const n = 40, m = Math.max(1, Math.round(n * prog));
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (let i = 0; i <= m; i++) { const p = pt(i / n); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
      ctx.globalAlpha = 0.32 * fade;
      ctx.strokeStyle = "#ff5468";
      ctx.lineWidth = 11;
      ctx.stroke();
      ctx.globalAlpha = fade;
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.globalAlpha = 0.9 * fade;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (prog < 1) {
        const head = pt(prog);
        ctx.globalAlpha = fade;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(head[0], head[1], 4.5, 0, PI2);
        ctx.fill();
      }
      ctx.restore();
    }

    // ---- the ticker: the date, the headline, and what it matched ----
    const INTRO_STOP = { kind: "intro" };
    function lineText(s, tau) {
      if (!s) return null;
      if (s.kind === "intro") return { hl: `Replaying ${year}’s real headlines`, sub: "Ushko reads every one" };
      if (s.kind === "fire") return { hot: true, hl: s.F.f.headline, sub: `<b>CONFIRMED</b> · ${esc(s.F.f.publishers)} independent publisher${+s.F.f.publishers === 1 ? "" : "s"}` };
      if (s.kind === "follow") return { next: true, hl: s.F.follow.headline, sub: esc(s.F.follow.note || `The ${s.F.label} agent woke on ${s.F.f.date}`) };
      if (s.kind === "end") {
        const k = fires.length;
        return { end: true, hl: `${k} woke. ${fmt(N - k)} still asleep.`, sub: s.day >= 364 ? `That was ${year}.` : `${year}, so far · Ushko’s still listening` };
      }
      const n = presentAt(s.t0 + 0.01);
      const x = s.adds ? "you write a new one" : s.why ? esc(s.why) : "";
      // phones keep the reason and shorten the count
      return { hl: s.text, sub: x ? `<span class="w-sl">0 of ${esc(fmt(n))} theses match</span><span class="w-ss">no match</span> · ${x}` : `0 of ${esc(fmt(n))} theses match` };
    }
    function setLine(ln, key, s, inP, outP) {
      if (!s) { ln.el.style.opacity = "0"; ln.key = null; return; }
      if (ln.key !== key) {
        ln.key = key;
        const x = lineText(s);
        ln.el.classList.toggle("is-hot", !!x.hot);
        ln.el.classList.toggle("is-next", !!x.next);
        ln.el.classList.toggle("is-end", !!x.end);
        ln.hl.textContent = x.hl;
        ln.sub.innerHTML = x.sub;
      }
      ln.el.style.opacity = (inP * (1 - outP)).toFixed(3);
      ln.el.style.transform = `translateY(${((1 - inP) * 14 - outP * 14).toFixed(1)}px)`;
    }
    function renderTicker(time, tau, si, stop, day, A, u, it) {
      // the intro: the ticker slides up just before Ushko, with a line of its own
      if (it != null) {
        const a = smooth(env(IB.tick, IB.tick + 0.4, it)), dy = (1 - out3(env(IB.tick, IB.tick + 0.55, it))) * 34;
        const key = a.toFixed(3) + "," + dy.toFixed(1);
        if (key !== tickKey) {
          tickKey = key;
          ticker.style.opacity = a.toFixed(3);
          ticker.style.visibility = a > 0.01 ? "" : "hidden";
          ticker.style.transform = `translateY(${dy.toFixed(1)}px)`;
        }
        setLine(lines[0], null, null, 0, 0);
        setLine(lines[1], -1, INTRO_STOP, out3(env(IB.tick + 0.3, IB.tick + 0.65, it)), 0);
        const lb = dayLabel(0);
        if (lb !== dateKey) { dateKey = lb; dateEl.textContent = lb; }
        if (hotKey !== false) { hotKey = false; dateEl.classList.remove("is-hot"); }
        return;
      }
      if (tickKey !== "on") { tickKey = "on"; ticker.style.opacity = ""; ticker.style.visibility = ""; ticker.style.transform = ""; }
      const loop = Math.floor(time / tl.L), n = tl.stops.length;
      const idx = loop * n + si, age = still ? 9 : tau - stop.t0;
      const cur = lines[((idx % 2) + 2) % 2], prev = lines[(((idx - 1) % 2) + 2) % 2];
      setLine(cur, idx, stop, out3(env(0.08, 0.34, age)), 0);
      const ps = si > 0 ? tl.stops[si - 1] : time >= tl.L ? tl.stops[n - 1] : INTRO && !still ? INTRO_STOP : null;
      setLine(prev, idx - 1, still || age > 0.2 ? null : ps, 1, smooth(env(0, 0.14, age)));
      let label = dayLabel(day);
      const hot = !!A || stop.kind === "follow";
      // the time of day, where there is room for it (the card shows it on phones)
      const tm = A ? A.time : stop.kind === "follow" ? stop.F.follow.time : "";
      if (tm && mode === "side" && age > RUN * 0.8) label += " · " + tm + " ET";
      if (label !== dateKey) { dateKey = label; dateEl.textContent = label; }
      if (hot !== hotKey) { hotKey = hot; dateEl.classList.toggle("is-hot", hot); }
    }

    // ---- the order ticket: out of the card, through the risk engine, into the broker ----
    // u-times, relative to the fire
    const P_PRINT = B.ticks[1] + 0.1, P_IN = B.ticks[2] - 0.2, P_CHECK = B.ticks[2] + 0.1, P_OUT = B.ticks[3] - 0.05;
    function orderText(F, resized) {
      let o = String(F.f.order || "").toUpperCase();
      if (resized) {
        const m = /(\d[\d,]*)\s*→\s*(\d[\d,]*)/.exec(F.f.verdict || "");
        if (m) o = o.replace(/\d[\d,]*/, m[2]);
      }
      return o;
    }
    function liveBottom(A, u) {
      const bx = A.box, c = A.card;
      let h = bx.h;
      c.ticks.forEach((tk, i) => { h -= (1 - out3(env(B.ticks[i], B.ticks[i] + 0.32, u))) * (c.rowH[i] || 0); });
      return bx.top + h;
    }
    function renderPipe(A, u, tau, cardVis) {
      if (!A || !A.pipe) { hidePipe(); return; }
      const F = A, pp = F.pipe, kind = verdictKind(F.f.verdict);
      const resized = kind === "warn";
      const stage = still ? "dock" : u < P_PRINT ? "none" : u < P_IN ? "print" : u < P_CHECK + 0.15 ? "in" : u < P_OUT ? "held" : "out";
      if (stage === "none") { hidePipe(); return; }
      if (tkFor !== F) {
        tkFor = F;
        ticketEl.classList.toggle("is-rej", F.rej);
        ticketEl.dataset.r = "";
        tkOrd.textContent = orderText(F, false);
        ticketEl.classList.remove("is-resized", "is-stamped", "is-sltp");
        F.tw = ticketEl.offsetWidth;
        F.th = ticketEl.offsetHeight;
        ticketEl.classList.add("is-sltp");
        F.tw2 = ticketEl.offsetWidth;
        F.th2 = ticketEl.offsetHeight;
        ticketEl.classList.remove("is-sltp");
        gateEl.classList.remove("is-ok", "is-warn", "is-no");
        brokerEl.classList.remove("is-filled", "is-empty");
        bkS.textContent = "";
      }
      const checked = still || u >= P_CHECK;
      const passed = F.ok && (still || u >= P_OUT + 0.2);
      gateEl.classList.toggle("is-" + kind, checked);
      ticketEl.classList.toggle("is-resized", resized && checked);
      if (resized && checked && ticketEl.dataset.r !== "1") { ticketEl.dataset.r = "1"; tkOrd.textContent = orderText(F, true); }
      if (!(resized && checked) && ticketEl.dataset.r === "1") { ticketEl.dataset.r = ""; tkOrd.textContent = orderText(F, false); }
      ticketEl.classList.toggle("is-sltp", F.ok && (still || u >= P_OUT));
      ticketEl.classList.toggle("is-stamped", F.rej && (still || u >= P_CHECK + 0.2));
      brokerEl.classList.toggle("is-filled", passed);
      brokerEl.classList.toggle("is-empty", F.rej && (still || u >= P_OUT + 0.2));
      const bs = passed ? "✓" : F.rej && (still || u >= P_OUT + 0.2) ? "· nothing" : "";
      if (bkS.textContent !== bs) bkS.textContent = bs;

      // where things are
      const tw = F.ok && (still || u >= P_OUT) ? F.tw2 : F.tw, th = F.ok && (still || u >= P_OUT) ? F.th2 : F.th;
      const sd = slideNow || { dy: 0, gdx: 0, gdy: 0 };
      const gx = pp.gx + sd.gdx, gy = pp.gy + sd.gdy;
      const txc = (x) => clamp(x, tw / 2 + 6, W - 6 - tw / 2);
      const cardB = liveBottom(F, u) + sd.dy;
      const S0 = { x: txc(gx), y: cardB - th / 2 - 4 }, S1 = { x: txc(gx), y: cardB + th / 2 + 8 };
      const G = { x: txc(gx), y: gy };
      const Dk = pp.cover ? { x: txc(K.x), y: tkTop + th / 2 + 6 } : { x: txc(K.x + K.w / 2 - tw / 2 + 2), y: tkTop - 13 - th / 2 - 3 };
      let x, y, a = 1, rot = 0;
      if (stage === "print") { const q = out3(env(P_PRINT, P_PRINT + 0.35, u)); x = S0.x; y = lerp(S0.y, S1.y, q); a = smooth(env(P_PRINT, P_PRINT + 0.15, u)); }
      else if (stage === "in" || (stage === "held" && F.ok)) { const q = inOut(env(P_IN, P_IN + 0.3, u)); x = lerp(S1.x, G.x, q); y = lerp(S1.y, G.y, q); }
      else if (stage === "held" && F.rej && pp.cover) { x = G.x; y = G.y; a = 1 - env(P_CHECK, P_CHECK + 0.1, u); }
      else if (stage === "held" && F.rej) {
        // stopped at the risk engine: it bounces back out, stamped
        const q = out3(env(P_CHECK, P_CHECK + 0.25, u));
        x = G.x + Math.sin((u - P_CHECK) * 46) * 4 * (1 - env(P_CHECK, P_CHECK + 0.45, u));
        y = lerp(G.y, G.y - gateH / 2 - th / 2 - 4, q);
      } else if (stage === "out" || stage === "dock") {
        if (F.ok) {
          const q = still ? 1 : inOut(env(P_OUT, P_OUT + 0.45, u));
          x = lerp(G.x, Dk.x, q); y = lerp(G.y, Dk.y, q);
          if (pp.cover) a = 1 - smooth(env(0.7, 1, q));
        } else if (pp.cover) {
          a = 0; x = G.x; y = G.y;
        } else {
          const q = still ? 1 : env(P_OUT, P_OUT + 0.75, u);
          x = G.x - q * 60; y = G.y - gateH / 2 - th / 2 - 4 + q * q * 120; rot = -q * 28; a = 1 - smooth(env(0.35, 1, q));
          if (still) a = 0;
        }
      }
      // it all goes as the fire's slot ends; the gate goes when the card folds
      const slotEnd = 1 - env(FIRE - 0.6, FIRE - 0.25, u);
      a *= slotEnd;
      // (over the card's bottom edge, the risk engine is gone before the card's last row grows into it)
      const gOff = F.ok ? (pp.cover ? [P_OUT + 0.02, P_OUT + 0.2] : [P_OUT + 0.35, P_OUT + 0.6]) : [B.foldA, B.foldB];
      const ga = (still ? (F.ok ? 0 : 1) : smooth(env(P_PRINT, P_PRINT + 0.3, u)) * (1 - env(gOff[0], gOff[1], u)));
      const ba = (still ? 1 : smooth(env(P_PRINT, P_PRINT + 0.3, u))) * slotEnd;
      showAt(ticketEl, x - tw / 2, y - th / 2, a, rot);
      showAt(gateEl, gx - gateW / 2, gy - gateH / 2, ga, 0);
      brokerEl.style.opacity = ba.toFixed(3);
      brokerEl.style.visibility = ba > 0.01 ? "visible" : "hidden";
      // on phones the broker takes the place of Ushko's name for the moment
      const clash = nameBox.r + 6 > K.x - K.w / 2;
      const hideName = clash && ba > 0.01;
      if (hideName !== nameHidden) { nameHidden = hideName; nameEl.style.opacity = hideName ? "0" : ""; }
      gateEl.classList.toggle("is-over", pp.cover);
    }
    function showAt(elx, x, y, a, rot) {
      if (!fin(x, y, a)) a = 0;
      elx.style.opacity = a.toFixed(3);
      elx.style.visibility = a > 0.01 ? "visible" : "hidden";
      if (a > 0.01) elx.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)` + (rot ? ` rotate(${rot.toFixed(1)}deg)` : "");
    }
    function hidePipe() {
      for (const x of [ticketEl, gateEl, brokerEl]) { if (x.style.visibility !== "hidden") { x.style.visibility = "hidden"; x.style.opacity = "0"; } }
      if (nameHidden) { nameHidden = false; nameEl.style.opacity = ""; }
    }

    // ---- the "If ..." tags ----
    const TAG_P = 1.3, TAG_D = 3.6, TAG_MIN = 1.5, TAG_OFF = 0.7;
    const quietAt = (x) => tl.quiet.some((q) => x >= q[0] && x < q[1]);
    const quietFrom = (x) => { let m = 1e9; for (const q of tl.quiet) if (q[0] >= x && q[0] < m) m = q[0]; return m; };
    // the tags of the two slots before slot k, where they sit
    const prevTags = (k) => [k - 1, k - 2].filter((j) => j >= 0).map((j) => tagMemo.get(j)).filter(Boolean).map(tagRect);
    // may pod p wear the tag of a slot, after the tags prev?
    function tagOk(p, used, prev) {
      if (used.has(p) || addAt[p.ti]) return false;
      const r = tagRect(p);
      // never over another tag, and never over a pod that already fired (its badge must stay readable)
      if (prev.some((q) => q.p === p || (r.x0 < q.x1 + 10 && r.x1 > q.x0 - 10 && r.y0 < q.y1 + 14 && r.y1 > q.y0 - 14))) return false;
      if (fires.some((F) => F.pod && F.pod.bx > r.x0 - 26 && F.pod.bx < r.x1 + 26 && F.pod.by > r.y0 - 30 && F.pod.by < r.y1 + 30)) return false;
      return !kept(r);
    }
    function tagPick(k, used) {
      if (tagMemo.has(k)) return tagMemo.get(k);
      const prev = prevTags(k);
      let pick = null;
      for (let a = 0; a < 24 && !pick && nearPods.length; a++) {
        const p = nearPods[Math.floor(hash(k, a + 7) * nearPods.length)];
        if (tagOk(p, used, prev)) pick = p;
      }
      tagMemo.set(k, pick);
      return pick;
    }
    // a tag shows its whole thesis or is not shown: measure it in the tag's own type
    const tagMax = () => (mode === "side" ? 300 : Math.min(260, W - 20));
    function tagWidth(p) {
      if (p.tw == null || p.twKey !== mode) {
        ctx.font = (mode === "side" ? "600 13px" : "600 12.5px") + ' "Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif';
        p.tw = Math.ceil(ctx.measureText("If " + theses[p.ti].if + " → " + theses[p.ti].then).width + (mode === "side" ? 26 : 24));
        p.twKey = mode;
      }
      return p.tw;
    }
    // where a tag would sit, before it is ever drawn
    function tagRect(p) {
      const w = Math.min(tagMax(), tagWidth(p)), h = tagWidth(p) > tagMax() ? 44 : 27;
      const size = (S * FL) / p.z, x0 = clamp(p.bx - w / 2, 10, W - 10 - w);
      let y0 = p.by - size * 0.56 - 8 - h;
      if (y0 < topBand + 6) y0 = p.by + size * 0.56 + 8; // same flip as renderTags
      return { p, x0, x1: x0 + w, y0, y1: y0 + h };
    }
    // (was: the field this one replaces after a resize. Its schedule is kept: the same theses drop in at
    // the same moments, wearing their label wherever it still fits the new field (one on screen now
    // always keeps it); where it does not, another thesis that fits takes that moment, or the thesis
    // drops in without its label. So the count of theses never jumps.)
    function buildAmb(was) {
      pods.forEach((p) => { p.amb = null; });
      amb = [];
      const used = new Set(), before = new Map(), near = new Set(nearPods);
      if (was) was.amb.forEach((g) => before.set(g.k, g));
      for (let k = 0; TAG_OFF + k * TAG_P < tl.L; k++) {
        const s0 = TAG_OFF + k * TAG_P;
        if (quietAt(s0) || quietAt(s0 + TAG_MIN) || quietFrom(s0) < s0 + TAG_MIN) continue;
        let p, silent = false;
        if (!was) p = tagPick(k, used);
        else {
          const g = before.get(k), q0 = g ? podOf(g.ti) : null, q = q0 && !q0.fire && !used.has(q0) && !addAt[q0.ti] ? q0 : null;
          // (showing now, or about to: kept whatever the new field is like)
          const live = !!g && was.tau >= g.s0 - 0.5 && was.tau < g.end;
          if (q && !g.silent && (live || (near.has(q) && tagOk(q, used, prevTags(k))))) { p = q; tagMemo.set(k, p); }
          else if (g && !g.silent && (p = tagPick(k, used))) silent = false;
          else if (g) { p = q; silent = true; tagMemo.set(k, null); }
          else { p = null; tagMemo.set(k, null); }
          if (g && !p) { amb.push({ k, p: null, ti: g.ti, s0, end: Math.min(s0 + TAG_D, quietFrom(s0)), silent: true }); continue; }
        }
        if (!p) continue;
        used.add(p);
        p.amb = s0;
        amb.push({ k, p, ti: p.ti, s0, end: Math.min(s0 + TAG_D, quietFrom(s0)), silent });
      }
      countKey = null;
    }
    function activeTags(tau) {
      const out = [];
      for (const g of amb) {
        if (g.silent || tau < g.s0 || tau >= g.end) continue;
        out.push({ k: g.k, p: g.p, a: env(g.s0 + 0.3, g.s0 + 0.6, tau) * (1 - env(g.end - 0.3, g.end, tau)) });
      }
      return out;
    }
    function placeTag(g, p, a, lift) {
      const x = clamp(p.sx - g.w / 2, 10, W - 10 - g.w);
      let y = p.sy - p.ss * 0.56 - g.h - 8;
      const below = y < topBand + 6;
      if (below) y = p.sy + p.ss * 0.56 + 8;
      y = clamp(y, 8, tkTop - 20 - g.h);
      if (below !== g.below) { g.below = below; g.el.classList.toggle("is-below", below); }
      g.el.style.setProperty("--w-tx", clamp(p.sx - x, 14, g.w - 14).toFixed(1) + "px");
      g.el.style.opacity = a.toFixed(3);
      const ty = y + (1 - a) * (lift || 4);
      g.el.style.transform = `translate(${x.toFixed(1)}px, ${ty.toFixed(1)}px)`;
      return { x0: x + 3, y0: ty + 3, x1: x + g.w - 3, y1: ty + g.h - 3, a: a * 0.95, blur: 8 };
    }
    function renderTags(on) {
      const out = [];
      tags.forEach((g, i) => {
        const it = on.find((q) => q.k % tags.length === i);
        if (!it || it.a <= 0.01 || !it.p.ss) {
          if (g.on && !fadeLost(g)) { g.on = false; g.el.style.visibility = "hidden"; g.el.style.opacity = "0"; }
          return;
        }
        g.lost = null;
        if (g.key !== it.k) {
          g.key = it.k;
          g.el.style.maxWidth = tagMax() + "px";
          g.txt.innerHTML = `<b>If</b> ${esc(theses[it.p.ti].if)} <b>→</b> ${esc(theses[it.p.ti].then)}`;
          g.el.style.visibility = "visible";
          g.w = g.el.offsetWidth;
          g.h = g.el.offsetHeight;
        }
        if (!g.on) { g.on = true; g.el.style.visibility = "visible"; }
        out.push(placeTag(g, it.p, it.a));
      });
      return out;
    }
    // a label that lost its pod when the field was laid out again after a resize: it fades out where it
    // is (false once it has, and it is hidden)
    const LOST_MS = 300;
    function fadeLost(g) {
      const L = g.lost;
      if (!L) return false;
      const k = env(L.t0, L.t0 + LOST_MS, performance.now());
      if (k >= 1) { g.lost = null; return false; }
      g.el.style.opacity = (L.a0 * (1 - smooth(k))).toFixed(3);
      return true;
    }
    // a near miss shows the thesis the headline nearly matched; a new thesis shows itself, whole
    function renderForced(f) {
      const g = ftag;
      if (!f || f.a <= 0.01 || !f.p.ss) {
        if (g.on && !fadeLost(g)) { g.on = false; g.el.style.visibility = "hidden"; g.el.style.opacity = "0"; }
        return null;
      }
      g.lost = null;
      const key = f.kind + f.p.ti;
      if (g.key !== key) {
        g.key = key;
        const T = theses[f.p.ti];
        g.el.classList.toggle("is-new", f.kind === "add");
        g.el.style.maxWidth = (mode === "side" ? 300 : Math.min(260, W - 20)) + "px";
        g.txt.innerHTML = (f.kind === "add" ? '<span class="w-new">New thesis</span>' : "") + `<b>If</b> ${esc(T.if)} <b>→</b> ${esc(T.then)}`;
        g.el.style.visibility = "visible";
        g.w = g.el.offsetWidth;
        g.h = g.el.offsetHeight;
      }
      if (!g.on) { g.on = true; g.el.style.visibility = "visible"; }
      return placeTag(g, f.p, f.a, 8);
    }
    // the end of the year (and a follow-up): a small label on each pod that woke
    function renderChips(a, only) {
      chips.forEach((c) => {
        const p = c.F.pod;
        const on = a > 0.01 && p && p.ss && (!only || only === c.F);
        if (!on) { if (c.on) { c.on = false; c.el.style.visibility = "hidden"; c.el.style.opacity = "0"; } return; }
        if (!c.on) { c.on = true; c.el.style.visibility = "visible"; }
        if (!c.w) { c.w = c.el.offsetWidth; c.h = c.el.offsetHeight; }
        const x = clamp(p.sx - c.w / 2, 8, W - 8 - c.w);
        let y = p.sy + p.ss * 0.62 + 6;
        if (y + c.h > tkTop - 16) y = p.sy - p.ss * 0.62 - 6 - c.h;
        c.el.style.opacity = a.toFixed(3);
        c.el.style.transform = `translate(${x.toFixed(1)}px, ${(y + (1 - a) * 6).toFixed(1)}px)`;
      });
    }

    // ---- the cards ----
    function buildCard(F) {
      const T = theses[F.ti], f = F.f;
      const ce = document.createElement("div");
      ce.className = "w-card";
      const kind = verdictKind(f.verdict);
      const when = [f.date, F.time ? F.time + " ET" : ""].filter(Boolean).map(esc).join(" · ");
      const facts = Array.isArray(f.facts) ? f.facts.filter(Boolean).slice(0, 3) : [];
      const outcome = stripMark(f.outcome || (F.rej ? "Nothing sent" : "Filled"));
      const cut = outcome.indexOf(" · ");
      const outHTML = F.rej ? `<span>${tidy(outcome)}</span>` : cut > 0 ? `<span><b>${tidy(outcome.slice(0, cut))}</b><span class="w-detail">${tidy(outcome.slice(cut))}</span></span>` : `<span><b>${tidy(outcome)}</b></span>`;
      const posted = hhmm(f.posted);
      const auto = !f.kicker && posted && F.time;
      const kicker = f.kicker ? String(f.kicker) : auto ? `Posted ${posted} · confirmed ${F.time} ET` : "";
      // phones: "Nov 22 · posted 21:54 · woke 23:27 ET" in the header instead of a separate line
      const whenN = auto ? `Posted ${posted} · <b>Woke</b> ${F.time} ET` : `<b>Woke</b> · ${when}`;
      ce.innerHTML =
        `<p class="w-card-top"><span class="w-when"><b>Woke</b> · ${when}</span><span class="w-when-n">${whenN}</span><span class="w-nth">${ordinal(F.j + 1)} this year</span></p>` +
        (kicker ? `<p class="w-kicker${auto ? " is-auto" : ""}">${tidy(kicker)}</p>` : "") +
        `<p class="w-if"><b>IF</b>${esc(T.if)}</p>` +
        `<p class="w-then"><b>→</b><span>${esc(T.then)}</span></p>` +
        '<ol class="w-ticks">' +
        `<li class="w-tick"><div class="w-tick-in"><div class="w-tick-row"><i>${ICON.ok}</i><span>Woken with the facts</span>${facts.length ? `<ul class="w-facts">${facts.map((x) => `<li>${tidy(x)}</li>`).join("")}</ul>` : ""}</div></div></li>` +
        `<li class="w-tick${F.rej ? " is-dot" : ""}"><div class="w-tick-in"><div class="w-tick-row"><i>${F.rej ? ICON.dot : ICON.ok}</i><span>Proposed: <b class="w-order">${esc(f.order)}</b></span></div></div></li>` +
        `<li class="w-tick is-${kind}"><div class="w-tick-in"><div class="w-tick-row"><i>${ICON[kind]}</i><span>Risk engine: <b>${tidy(stripMark(f.verdict))}</b></span></div></div></li>` +
        `<li class="w-tick${F.rej ? " is-nothing" : ""}"><div class="w-tick-in"><div class="w-tick-row"><i>${F.rej ? ICON.no : ICON.ok}</i>${outHTML}</div></div></li>` +
        "</ol>";
      return { el: ce, wrap: ce.querySelector(".w-ticks"), ticks: Array.from(ce.querySelectorAll(".w-tick")).map((li) => ({ li, icon: li.querySelector("i") })), order: ce.querySelector(".w-order"), on: false, rowH: [] };
    }

    // returns how much of the card is showing (0..1)
    function renderCard(A, u) {
      fires.forEach((F) => {
        if (F !== A && F.card.on) { F.card.on = false; F.card.el.style.visibility = "hidden"; F.card.el.style.opacity = "0"; }
      });
      if (!A) return 0;
      const c = A.card, ce = c.el, bx = A.box;
      if (!(u >= B.cardA && u < B.foldB)) {
        if (c.on) { c.on = false; ce.style.visibility = "hidden"; ce.style.opacity = "0"; }
        return 0;
      }
      if (!c.on) {
        c.on = true;
        ce.style.visibility = "visible";
        ce.style.left = bx.left.toFixed(1) + "px";
        ce.style.top = bx.top.toFixed(1) + "px";
        ce.style.bottom = "auto";
        if (mode === "side") {
          ce.style.setProperty("--w-tail", bx.tail.toFixed(1) + "px");
          ce.style.transformOrigin = `0 ${bx.tail.toFixed(1)}px`;
        } else {
          ce.style.setProperty("--w-tailx", bx.tailx.toFixed(1) + "px");
          ce.style.transformOrigin = `${bx.tailx.toFixed(1)}px 0`;
        }
      }
      // it opens out of the pod, and folds back toward it, quickly and whole (never a see-through ghost)
      const open = backOut(env(B.cardA, B.cardB, u)), close = smooth(env(B.foldA, B.foldB, u));
      const s = (0.86 + 0.14 * open) * (1 - 0.06 * close);
      const vis = env(B.cardA, B.cardA + 0.22, u) * (1 - close);
      const tx = mode === "side" ? -18 * close : 0, ty = mode === "side" ? 0 : -14 * close;
      // (the window has just crossed 540 px: the card has snapped to its other shape, from beside its
      // pod to the width of a phone's screen or back; it comes back in there quickly rather than jumping whole)
      const fk = env(flipAt, flipAt + FLIP_MS, performance.now());
      ce.style.opacity = (vis * (fk < 1 ? 0.15 + 0.85 * smooth(fk) : 1)).toFixed(3);
      // (gliding to a new place after a resize, it never leaves the screen: a card that has just become
      // as wide as a phone's screen only slides up or down)
      const sd = slideNow || { dx: 0, dy: 0 };
      const sdx = Math.max(Math.min(sd.dx, W - 8 - bx.left - bx.width), Math.min(0, 8 - bx.left));
      ce.style.transform = `translate(${(tx + sdx).toFixed(1)}px, ${(ty + sd.dy).toFixed(1)}px) scale(${s.toFixed(4)})`;
      // a rejected order: the card goes cold and grey, the order is struck out, nothing is sent
      const grey = A.rej ? smooth(env(B.grey, B.grey + 0.5, u)) : 0;
      ce.style.background = grey > 0 ? rgb(mixc([255, 247, 241], [234, 232, 241], grey)) : "";
      ce.classList.toggle("is-dead", grey > 0.5);
      c.wrap.style.borderTopColor = u >= B.ticks[0] ? "" : "transparent";
      c.ticks.forEach((tk, i) => {
        const x = env(B.ticks[i], B.ticks[i] + 0.32, u);
        tk.li.style.gridTemplateRows = out3(x).toFixed(3) + "fr";
        tk.li.style.opacity = smooth(env(B.ticks[i] + 0.08, B.ticks[i] + 0.32, u)).toFixed(3);
        tk.icon.style.transform = `scale(${(0.3 + 0.7 * out3(env(B.ticks[i] + 0.1, B.ticks[i] + 0.4, u))).toFixed(3)})`;
      });
      c.order.classList.toggle("is-struck", A.rej && u >= B.ticks[2] + 0.15);
      return vis;
    }

    // ---- hover or tap a pod ----
    function pick(ev) {
      const r = scene.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      if (y > tkTop - 6) return null;
      for (let i = pods.length - 1; i >= 0; i--) {
        const p = pods[i];
        if (p.vis && Math.abs(x - p.sx) < p.ss * 0.6 + 3 && Math.abs(y - p.sy) < p.ss * 0.52 + 3) return p;
      }
      return null;
    }
    function setTip(p, quiet) {
      if (p === hov) return;
      hov = p;
      if (!p) { tip.classList.remove("is-on"); tipFor = null; }
      else {
        const T = theses[p.ti];
        tip.innerHTML = `<span class="w-tip-tag">${esc(T.tag || "Thesis")}</span><b>If</b> ${esc(T.if)} <b>→</b> ${esc(T.then)}`;
        tipFor = p;
        tipW = tip.offsetWidth;
        tipH = tip.offsetHeight;
        placeTip();
        tip.classList.add("is-on");
      }
      if (!quiet && !raf) render(t);
    }
    function placeTip() {
      if (!tipFor) return;
      const p = tipFor;
      const x = clamp(p.sx - tipW / 2, 8, W - tipW - 8);
      let y = p.sy - p.ss * 0.6 - tipH - 8;
      if (y < 8) y = p.sy + p.ss * 0.6 + 8;
      y = clamp(y, 8, Math.max(8, tkTop - 20 - tipH));
      tip.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    const onMove = (ev) => {
      if (ev.pointerType !== "mouse" || inIntro(t)) return;
      setTip(pick(ev));
      const r = scene.getBoundingClientRect();
      par.tx = clamp(((ev.clientX - r.left) / r.width - 0.5) * 2, -1, 1);
      par.ty = clamp(((ev.clientY - r.top) / r.height - 0.5) * 2, -1, 1);
    };
    const onLeave = (ev) => { if (ev.pointerType === "mouse") { setTip(null); par.tx = par.ty = 0; } };
    const onDown = (ev) => { if (ev.pointerType !== "mouse" && !inIntro(t)) { const p = pick(ev); setTip(p === hov ? null : p); } };
    scene.addEventListener("pointermove", onMove);
    scene.addEventListener("pointerleave", onLeave);
    scene.addEventListener("pointerdown", onDown);

    // ---- the clock ----
    const shouldRun = () => !userPaused && onScreen && !tabHidden && !still && freezeT == null;
    function frame(ts) {
      raf = 0;
      if (!shouldRun()) return;
      const dt = last ? Math.min(0.1, (ts - last) / 1000) : 0;
      last = ts;
      t += dt;
      const k = 1 - Math.exp(-dt * 2.2);
      par.x += (par.tx - par.x) * k;
      par.y += (par.ty - par.y) * k;
      render(t);
      raf = requestAnimationFrame(frame);
    }
    function sync() {
      if (shouldRun()) { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }
      else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }
    function setButton() {
      btn.innerHTML = userPaused ? ICON.play : ICON.pause;
      btn.setAttribute("aria-label", userPaused ? "Play the animation" : "Pause the animation");
    }
    // the still frame (reduced motion): the moment with a follow-up, or the last one, or the one asked
    // for; on a screen too short for its card beside or under the heading (a phone held sideways), the
    // end of the year instead (the pods that woke, ringed and labelled), so the heading stays in view
    const stillDefault = () => { const F = startFire || fires.find((x) => x.follow) || fires[fires.length - 1] || null; return F && F.yield === 2 ? null : F; };
    function stillTime(F) { return INTRO + (F ? F.h + STILL_U : fires.length ? tl.E.t0 + 1.0 : 0.5); }
    function setStill() {
      still = !!(mq && mq.matches);
      root.classList.toggle("is-still", still);
      stillF = still ? stillDefault() : null;
      if (still) t = stillTime(stillF);
      setLabel();
      tags.forEach((g) => { g.key = -1; });
      tkFor = null;
      sync();
      render(t);
    }
    // the intro: skip to its end, or play it again from the start
    let skippedAt = -1e9;
    function skipIntro() {
      if (!inIntro(t)) return;
      skippedAt = performance.now();
      t = INTRO;
      if (freezeT != null) freezeT = t;
      tkFor = null;
      render(t);
    }
    function replayIntro() {
      // (a held key or a double click that just skipped it does not start it again at once)
      if (!INTRO || still || performance.now() - skippedAt < 700) return;
      // (a resize during the intro kept the moments its pods had popped in at: work them out afresh)
      if (introStale) buildIntro(null);
      t = 0;
      if (freezeT != null) freezeT = t;
      userPaused = false;
      setButton();
      setTip(null, true);
      sync();
      render(t);
    }
    if (skipBtn) skipBtn.addEventListener("click", (ev) => { ev.stopPropagation(); if (inIntro(t)) skipIntro(); else replayIntro(); });
    // any click or tap on the picture, or Space, Enter or Escape, skips the intro (Space and Enter only
    // when no button or link has the focus: there they keep their own meaning)
    const isCtl = (x) => !!(x && x.closest && x.closest("button, a, input, select, textarea, [contenteditable]"));
    // A mouse skips it as the button goes down. A finger or a pen skips it as it lifts, and only if it
    // was a tap: a finger that moved (a swipe to scroll down the page), whose touch the browser took
    // over for scrolling, or under which the page scrolled, leaves the intro playing.
    let tap = null;
    const onSkipDown = (ev) => {
      tap = null;
      if (!inIntro(t) || isCtl(ev.target)) return;
      if (ev.pointerType === "mouse") { if (ev.button === 0) skipIntro(); return; }
      if (ev.isPrimary) tap = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, sy: window.scrollY };
    };
    const onSkipMove = (ev) => { if (tap && ev.pointerId === tap.id && Math.hypot(ev.clientX - tap.x, ev.clientY - tap.y) >= 10) tap = null; };
    const onSkipUp = (ev) => {
      const k = tap;
      tap = null;
      if (k && ev.pointerId === k.id && inIntro(t) && Math.hypot(ev.clientX - k.x, ev.clientY - k.y) < 10 && Math.abs(window.scrollY - k.sy) < 2) skipIntro();
    };
    const onSkipCancel = () => { tap = null; };
    const onKey = (ev) => {
      // (scrolled down to the section, the page keeps its own keys: Space scrolls there)
      if (!inIntro(t) || !onScreen || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      if (ev.key === "Escape" || ((ev.key === " " || ev.key === "Enter") && !isCtl(ev.target))) { ev.preventDefault(); skipIntro(); }
    };
    if (INTRO) {
      el.addEventListener("pointerdown", onSkipDown);
      el.addEventListener("pointermove", onSkipMove);
      el.addEventListener("pointerup", onSkipUp);
      el.addEventListener("pointercancel", onSkipCancel);
      document.addEventListener("keydown", onKey);
    }
    btn.addEventListener("click", () => { userPaused = !userPaused; setButton(); sync(); });
    const onVis = () => { tabHidden = !!document.hidden; sync(); };
    document.addEventListener("visibilitychange", onVis);
    const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; sync(); }) : null;
    if (io) io.observe(root);
    const ro = "ResizeObserver" in window ? new ResizeObserver(() => {
      if (layout(false)) { if (still) { stillF = stillDefault(); t = stillTime(stillF); setLabel(); } render(t); kick(); }
      // (the field is laid out again once the size has held still for a moment)
      if (fieldStale) { clearTimeout(settleTimer); settleTimer = setTimeout(settle, SETTLE * 1000); }
    }) : null;
    if (ro) ro.observe(scene);
    const onMq = () => setStill();
    if (mq) { if (mq.addEventListener) mq.addEventListener("change", onMq); else if (mq.addListener) mq.addListener(onMq); }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!root.isConnected) return; dirty = true; layout(); if (tipFor) { tipW = tip.offsetWidth; tipH = tip.offsetHeight; } if (!raf) render(t); kick(); });

    layout();
    setButton();
    if (startSkip) t = INTRO;
    if (startFire) t = INTRO + startFire.h - 0.45;
    if (freezeT != null) t = freezeT;
    setStill();
    // the heading's lines now follow the clock (hidden while the intro plays), so the page can stop hiding them
    unwait();
    if (tipN != null) setTip(pods[tipN % pods.length]);
    // (?debug: where every pod on screen is drawn right now, for the resize tests)
    if (DEBUG) {
      window.__ushkoPods = () => pods.filter((p) => p.on).map((p) => ({ id: p.vid != null ? p.vid : (p.vid = ++vidSeq), ti: p.ti, x: +p.sx.toFixed(2), y: +p.sy.toFixed(2), s: +p.ss.toFixed(2) }));
      window.__ushkoState = () => ({ W, H, mode, t: +t.toFixed(3), pods: pods.length, morph: morph ? 1 : fading.length || ghosts.length ? 0.5 : 0, stale: fieldStale, labelled: labelled.slice(), slots: slotPods.length, L: tl.L, count: countTxt.textContent });
    }

    return {
      pause() { userPaused = true; setButton(); sync(); },
      play() { userPaused = false; setButton(); sync(); },
      destroy() {
        userPaused = true;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        if (mraf) cancelAnimationFrame(mraf);
        mraf = 0;
        clearTimeout(settleTimer);
        if (io) io.disconnect();
        if (ro) ro.disconnect();
        document.removeEventListener("visibilitychange", onVis);
        if (mq) { if (mq.removeEventListener) mq.removeEventListener("change", onMq); else if (mq.removeListener) mq.removeListener(onMq); }
        scene.removeEventListener("pointermove", onMove);
        scene.removeEventListener("pointerleave", onLeave);
        scene.removeEventListener("pointerdown", onDown);
        el.removeEventListener("pointerdown", onSkipDown);
        el.removeEventListener("pointermove", onSkipMove);
        el.removeEventListener("pointerup", onSkipUp);
        el.removeEventListener("pointercancel", onSkipCancel);
        document.removeEventListener("keydown", onKey);
        stackKids.forEach((k) => { k.style.opacity = ""; });
        root.remove();
      },
    };
  }

  window.UshkoWall = { mount };

  function auto() {
    document.querySelectorAll("[data-wall-mount]").forEach((el) => {
      if (el.__ushkoWall) return;
      // [data-wall-intro="#heading"]: the heading whose children hold the intro's three lines
      const sel = el.getAttribute("data-wall-intro");
      const stack = sel ? document.querySelector(sel) : null;
      const intro = stack ? { lines: Array.from(stack.children).map((k) => k.textContent), stack } : null;
      el.__ushkoWall = mount(el, { theses: window.USHKO_THESES, fires: window.USHKO_FIRES, noise: window.USHKO_NOISE, full: el.hasAttribute("data-wall-full"), intro });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", auto);
  else auto();
})();
