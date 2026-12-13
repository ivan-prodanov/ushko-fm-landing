/* Ushko · the wall: the hero animation for ushko.fm.

   A deep field of small sleeping pods, one per thesis. Ushko, the coral pod, sits on a news ticker
   that replays a year of real headlines. Each headline carries a few structured topics, and Ushko
   wakes exactly the pods whose subscription shares one (a plain set intersection, never the words):
   thin coral threads go out to them, they open their eyes and read, and almost always close them
   again. The ticker says so: "Fed news · woke 6 agents · none acted". When the woken pod belongs to
   the next agent to act, its label shows what it concluded before it closes its eyes ("Not yet: the
   board said no").
   Three times a year a woken agent acts. It stays awake, the camera flies through the field into it,
   and a small card beside it (under it on phones) shows its thesis, its earlier wake-ups (each "not
   yet"), why it acts now, the order it proposed, and the risk engine's one-line verdict; only then do
   the ticker and the counter say what came of it. The replay ends on the last one coming true the next
   morning ("9½ hours before the news"), then the shape of the year so far, on the last day the news covers.

   Drop-in:  window.UshkoWall.mount(el, { theses, fires, noise, asOf, still }) -> { pause(), play(), destroy() }
   It builds everything inside el (el itself is left as it is): a .w-scene[role=img] with the
   picture, a Pause button over its top right corner, and a one-line caption under it. Elements with
   [data-wall-mount] mount themselves from window.USHKO_THESES / USHKO_FIRES / USHKO_NOISE / USHKO_ASOF
   ([data-wall-still="climax"] freezes on the last fire's follow-up, for the share image).
   Everything on screen is a pure function of one clock, so ?debug&t=SECONDS freezes any beat
   (add &info for the beat times, &nofilter to try the no-canvas-filter path). ?fire=N starts the
   loop just before the Nth fire (and picks the still frame under reduced motion).
   With the data as shipped the loop is 53.15 s: fires land at 8.30, 16.70 and 36.45 (verdicts 3.2 s
   later), the follow-up at 45.45, the end at 50.20. */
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
  const lcFirst = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : "");
  const NUMW = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const timesText = (n) => ["no times", "once", "twice"][n] || `${NUMW[n] || n} times`;
  // an agent's one-line reading: "Not yet:" or "Now:" in bold
  // (a reading that lists things, "sell-off, board's no, Trump presses", wraps only after a comma)
  const phrases = (s) => (/, /.test(s) ? s.split(", ").map((p) => p.replace(/ /g, " ")).join(", ") : s);
  // a hyphenated word ("wake-up", "stop-loss", "10-year") never splits at its hyphen. The web fonts have no non-breaking
  // hyphen (U+2011 would show a fallback glyph), so the word goes in a nowrap span. (hy takes escaped text, no tags.)
  const hy = (h) => h.replace(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+/g, '<span class="w-nw">$&</span>');
  const escHy = (s) => hy(esc(s));
  const takeHTML = (x) => { const m = /^(Not yet:|Now:)\s*(.*)$/.exec(String(x)); return m ? `<b>${esc(m[1])}</b> ${escHy(phrases(m[2]))}` : escHy(x); };
  // A verdict that has to wrap breaks only where it reads: it is a few parts that each stay whole, with a plain space
  // between them ("Risk engine resized it:" "300 → 120 · filled"; "Risk engine:" "shorting not allowed ·" "nothing sent",
  // so no line ends in "not"). A short tail stays with the verdict ("within limits · filled"); a long one keeps the dot
  // on the line before. (Whole parts, not text next to a nowrap span: a balanced line breaks better around them.)
  const nbh = (s) => hy(esc(s).replace(/ (\S+:)/g, "\u00a0$1"));
  const nw = (h) => '<span class="w-nw">' + h + "</span>";
  function verdictHTML(s) {
    s = String(s);
    const head = (h) => { const m = /^(Risk engine)\s+(.+)$/.exec(h); return m ? [m[1], m[2]] : [h]; };
    let parts = null;
    const n = /^(.*?:)\s*(\d[\d,.]*\s*→\s*\d[\d,.]*) · (\S+(?: \S+)?)$/.exec(s);
    if (n) parts = [...head(n[1]), n[2] + " · " + n[3]];
    else {
      const m = /^([^:]+:) (.+?) · ([^·]+)$/.exec(s);
      if (m) parts = [...head(m[1]), ...(m[2].length + m[3].length <= 24 ? [m[2] + " · " + m[3]] : [m[2] + " ·", m[3]])];
    }
    return parts ? parts.map((p) => nw(escHy(p))).join(" ") : nbh(s).replace(/ · /g, "\u00a0· ").replace(/ (\S+)$/, "\u00a0$1");
  }
  // "wakes on tariff news", but "wakes on Nvidia news"
  const softWatch = (w) => (/^(Tariff|Oil|Sports|Election|Crypto|Retail|Weather|Gold|Bank|Bond|Housing|Jobs|Chip|Space|Media|Gaming|Natural|Metals|Crop|Shipping|Health|Obesity|Power|Bitcoin)\b/.test(w) ? lcFirst(w) : w);
  function seeded(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const hash = (a, b) => { let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35); h ^= h >>> 13; h = Math.imul(h, 0x27d4eb2f); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  // style writes only when the value changes (most of the page is still most of the time)
  const sty = (el, k, v) => { const c = el.__ws || (el.__ws = {}); if (c[k] !== v) { c[k] = v; el.style[k] = v; } };
  const tog = (el, cls, on) => { const k = "c:" + cls, c = el.__ws || (el.__ws = {}); if (c[k] !== !!on) { c[k] = !!on; el.classList.toggle(cls, !!on); } };
  function hide(el) { sty(el, "visibility", "hidden"); sty(el, "opacity", "0"); }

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
  const minsOf = (s) => { const x = hhmm(s); return x ? +x.split(":")[0] * 60 + +x.split(":")[1] : -1; };
  // a moment: minutes since Jan 1, 00:00 (US Eastern); a news item with no time sits at midday
  const momentOf = (date, time, dflt) => { const d = parseDay(date); if (d < 0) return -1; const m = minsOf(time); return d * 1440 + (m >= 0 ? m : dflt); };
  // "9½ hours", from two moments
  function hoursText(mins) {
    const h = Math.round(mins / 30) / 2;
    if (!(h > 0)) return "";
    const whole = Math.floor(h);
    return (whole ? whole : "") + (h % 1 ? "½" : "") + (h === 1 ? " hour" : " hours");
  }

  // ---- the beats ----------------------------------------------------------------------------------
  // In seconds from the moment a headline lands in the ticker.
  const B = {
    open: [0.1, 0.36],     // the woken pods open their eyes as the threads reach them (far ones a little later)
    shut: [0.86, 1.1],     // ... and close them again: not yet
    lock: 0.45, beam: [0.5, 0.95], wake: 0.9, // the one that acts stays awake, hops, and the beam finds it
    zoom: [1.15, 2.6],     // the camera flies through the field into it
    card: [2.3, 2.75],     // its card unfolds
    verdict: 3.2,          // the risk engine's verdict; the counter and the ticker say what came of it in that frame
    grey: 3.6,             // a rejected one falls back asleep
    hold: 6.8,             // the card folds (later for the fire with a follow-up)
  };
  // a headline that wakes the next agent to act: its label says what it concluded, just before it closes its eyes.
  // "wakes on …" fades out, the bubble takes the size of the new line, then "Not yet: …" fades in: never both at once.
  const TAKE = { out: [0.6, 0.72], size: [0.66, 0.82], in: [0.8, 0.96] };
  const ADD_LAND = 0.62;  // a thesis written down: its pod has landed, and the counter counts it
  // the follow-up: what happened next, the year's climax
  const FB = { hop: [0.2, 0.75], cam: [0.45, 1.45], chip: [1.2, 1.5], stamp: [1.35, 1.75], out: [3.85, 4.7] };
  const START = 0.7;     // Jan 1: everyone asleep, two of them labelled
  const GAP0 = 1.15;     // the quick headlines that open the year
  const GAP = 1.2;       // an ordinary headline (never faster than this: calm, no flicker)
  const ARC = 2.65;      // a wake-up of the next agent to act: its label's "Not yet: …" stays up 1.8 s
  const ADD = 2.2;       // a thesis written down: its pod arrives on the wall
  const FOLLOW = 4.75;   // the follow-up and its stamp
  const SNAP = 0.1;      // the old headline has gone: the new one, and its date, start to show
  const END_HOLD = 2.45; // the end of the replay: the pods that acted, ringed and labelled
  const RESET = 0.5;     // the badges fade, the year starts again
  const MAX_LOOP = 54;
  const STILL_U = B.verdict + 1.2; // reduced motion: a fire with its card open and its verdict in
  const SHORT_H = 480;   // a phone scene shorter than this: the smaller Ushko, and the cards drop their extra rows
  const fireBeats = (extra) => { const fold = B.hold + extra; return { fold, foldB: fold + 0.25, backA: fold + 0.05, backB: fold + 1.35, badge: fold + 1.05, len: fold + 1.6 }; };

  function buildTimeline(fires, noise, adds, endDay) {
    // the headlines shown: every picked one (all of them if none is), every thesis written down and the
    // headline that prompted it; the loop ends on the last fire's follow-up
    const last = fires[fires.length - 1];
    const stopM = last && last.follow ? last.follow.m : Infinity;
    const hasPicks = noise.some((n) => n.pick);
    const cands = noise
      .filter((n) => n.m < stopM && (!hasPicks || n.pick || adds.some((a) => a.day === n.day && a.m > n.m)))
      .map((n) => {
        const arc = fires.find((F) => F.m > n.m && n.woken.indexOf(F.ti) >= 0) || null;
        const w = arc ? arc.wakes.find((x) => x.headline === n.headline) : null;
        return { kind: "noise", m: n.m, day: n.day, time: n.time, text: n.headline, topics: n.topics, woken: n.woken, arc, take: w && w.take ? String(w.take) : "" };
      })
      .concat(adds.filter((a) => a.m < stopM).map((a) => ({ kind: "add", m: a.m, day: a.day, time: a.time, ti: a.ti, woken: [] })));
    // never cut: a thesis written down, the headline that prompted it, and the earlier wake-ups of an agent that acts
    cands.forEach((c) => { c.must = c.kind === "add" || !!c.arc || adds.some((a) => a.day === c.day && a.m > c.m); });
    const groups = [];
    for (let i = 0; i <= fires.length; i++) {
      const lo = i ? fires[i - 1].m : -Infinity, hi = i < fires.length ? fires[i].m : Infinity;
      groups.push(cands.filter((c) => c.m > lo && c.m < hi).sort((a, b) => a.m - b.m));
    }
    // only the next agent to act is followed: an earlier wake-up of a later one is a plain headline (still never cut)
    groups.forEach((g, i) => g.forEach((c) => { if (c.arc && c.arc !== fires[i]) { c.arc = null; c.take = ""; c.quiet = true; } }));
    // (between two fires a stretch may go quiet: the wake-ups of the agents that act matter more)
    const minOf = (i) => (!fires.length ? 8 : i === 0 ? 3 : i < fires.length ? 0 : last.follow ? 0 : 1);
    const lenOf = (c, i) => (c.kind === "add" ? ADD : c.arc ? ARC : i === 0 && fires.length ? GAP0 : GAP);
    const total = () => START + END_HOLD + RESET + fires.reduce((a, F) => a + F.beats.len + (F.follow ? FOLLOW : 0), 0) +
      groups.reduce((a, g, i) => a + g.reduce((b, c) => b + lenOf(c, i), 0), 0);
    // too long: drop the quietest headline (fewest woken) from the stretch with the most to spare, and first from the
    // stretch before the first fire (the first act comes soon)
    const spare = (i) => groups[i].filter((c) => !c.must).length;
    while (total() > MAX_LOOP) {
      let bi = -1, bn = 0;
      groups.forEach((g, i) => { const free = spare(i); if (free && g.length > minOf(i) && free >= bn) { bi = i; bn = free; } });
      if (fires.length && spare(0) && groups[0].length > minOf(0)) bi = 0;
      if (bi < 0) break;
      const g = groups[bi];
      let k = -1;
      g.forEach((c, j) => { if (!c.must && (k < 0 || c.woken.length <= g[k].woken.length)) k = j; });
      g.splice(k, 1);
    }
    const stops = [{ kind: "start", day: 0, len: START, woken: [] }];
    groups.forEach((g, i) => {
      const F = i ? fires[i - 1] : null;
      if (F) stops.push({ kind: "fire", F, m: F.m, day: F.day, time: F.time, topics: F.topics, woken: F.woken, len: F.beats.len });
      const items = g.map((c) => Object.assign(c, { len: lenOf(c, i) }));
      if (F && F.follow) items.push({ kind: "follow", F, m: F.follow.m, day: F.follow.day, time: F.follow.time, topics: F.topics, woken: F.follow.woken, len: FOLLOW });
      items.sort((a, b) => a.m - b.m);
      stops.push(...items);
    });
    let t = 0;
    stops.forEach((s) => { s.t0 = t; if (s.kind === "fire") s.F.h = t; if (s.kind === "follow") s.F.fh = t; t += s.len; });
    // the replay ends on the last day the data covers (the year is not over)
    stops.push({ kind: "end", day: endDay, t0: t, len: END_HOLD + RESET, woken: [] });
    const E = stops[stops.length - 1];
    const L = t + END_HOLD + RESET;
    const stopAt = (tau) => {
      let i = 0;
      while (i + 1 < stops.length && stops[i + 1].t0 <= tau) i++;
      return i;
    };
    return { L, stops, E, stopAt };
  }

  // ---- the pods ---------------------------------------------------------------------------------
  const INK = [28, 23, 71];
  const PAL = {
    sleep: { top: [226, 223, 255], bot: [170, 162, 247] },
    read: { top: [255, 222, 168], bot: [255, 178, 84] },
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
  // depth of field cost one drawImage each. "read" is a woken pod: amber, eyes open, looking down.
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
    const open = state === "read";
    drawPod(x, cx, cy, Bw, PAL[state].top, PAL[state].bot, open ? 1 : 0, 0, open ? 0.9 : 0, true);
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
    pause: '<svg viewBox="0 0 14 14" aria-hidden="true"><rect x="2.5" y="1.5" width="3" height="11" rx="1.2" fill="currentColor"/><rect x="8.5" y="1.5" width="3" height="11" rx="1.2" fill="currentColor"/></svg>',
    play: '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 1.9v10.2a.9.9 0 0 0 1.37.77l8.2-5.1a.9.9 0 0 0 0-1.54l-8.2-5.1A.9.9 0 0 0 3.5 1.9z" fill="currentColor"/></svg>',
  };
  const verdictKind = (v) => (/^\s*[↓]/.test(v || "") ? "warn" : /^\s*[✕✗×]/.test(v || "") ? "no" : "ok");
  const stripMark = (v) => String(v || "").replace(/^\s*[✓✔↓✕✗×]\s*/, "");

  // =================================================================================================
  function mount(el, opts) {
    opts = opts || {};
    const noop = () => {};
    // (the same filter as landing.js, so the hero's count and the page's always agree)
    const theses = (opts.theses || []).filter((t) => t && t.id != null && t.thesis);
    if (!el || !theses.length) {
      // no data (theses.js missing or empty): show the page's own still picture, the one it gives without JavaScript
      const ns = el && el.querySelector("noscript");
      if (ns && !el.querySelector(".wall-still")) el.insertAdjacentHTML("beforeend", ns.textContent);
      return { pause: noop, play: noop, destroy: noop };
    }
    const N = theses.length;
    const year = opts.year || 2026;
    const fmt = (n) => n.toLocaleString("en-US");
    const fmtN = fmt(N);
    const index = {};
    theses.forEach((t, i) => { if (!(String(t.id) in index)) index[String(t.id)] = i; });
    const tops = theses.map((t) => (Array.isArray(t.topics) ? t.topics.map(String) : []));
    const addedM = theses.map((t) => (t.added ? momentOf(t.added, t.addedTime, 0) : -1));
    const byTopic = {};
    tops.forEach((ts, i) => ts.forEach((x) => { (byTopic[x] = byTopic[x] || []).push(i); }));
    // who a news item wakes: every thesis on the wall whose topics share one with it. Plain code: a set
    // intersection on structured fields, never the words.
    function wokenBy(topics, m) {
      const out = new Set();
      (topics || []).forEach((x) => (byTopic[x] || []).forEach((i) => { if (addedM[i] < 0 || addedM[i] < m) out.add(i); }));
      return Array.from(out).sort((a, b) => a - b);
    }
    // what a topic is called, from what the theses that watch only it asked for ("Fed news")
    const NAME = {};
    theses.forEach((t, i) => { if (tops[i].length === 1 && t.watch && !NAME[tops[i][0]]) NAME[tops[i][0]] = String(t.watch); });
    function subjectOf(topics) {
      const names = (topics || []).map((x) => NAME[x] || x.charAt(0) + x.slice(1).toLowerCase() + " news");
      if (names.length < 2) return names[0] || "News";
      if (names.every((n) => / news$/.test(n))) return names.map((n) => n.replace(/ news$/, "")).join(" + ") + " news";
      return names.join(" + ");
    }
    const watchOf = (ti) => softWatch(String(theses[ti].watch || subjectOf(tops[ti])));

    // the three that act, and what happened next
    const seen = {};
    const fires = (opts.fires || [])
      .map((f) => ({ f, day: parseDay(f && f.date), m: f ? momentOf(f.date, f.time, 720) : -1, ti: f ? index[String(f.thesis)] : undefined }))
      .filter((F) => F.day >= 0 && F.ti != null && !seen[F.ti] && (seen[F.ti] = 1))
      .sort((a, b) => a.m - b.m);
    fires.forEach((F, j) => {
      F.j = j;
      F.kind = verdictKind(F.f.verdict);
      F.rej = !!F.f.rejected || F.kind === "no";
      F.ok = !F.rej;
      F.time = hhmm(F.f.time);
      F.label = String(F.f.label || theses[F.ti].tag || ordinal(j + 1));
      F.topics = Array.isArray(F.f.topics) && F.f.topics.length ? F.f.topics.map(String) : tops[F.ti];
      F.woken = wokenBy(F.topics, F.m);
      if (F.woken.indexOf(F.ti) < 0) F.woken.push(F.ti);
      F.wakes = (Array.isArray(F.f.wakes) ? F.f.wakes : []).filter((w) => w && w.headline);
      const fu = F.f.followup;
      const fm = fu ? momentOf(fu.date, fu.time, 720) : -1;
      F.follow = fu && fu.headline && fm > F.m
        ? { day: Math.floor(fm / 1440), m: fm, time: hhmm(fu.time), date: String(fu.date), headline: String(fu.headline), note: String(fu.note || ""), woken: wokenBy(F.topics, fm) }
        : null;
    });
    fires.forEach((F, j) => {
      if (F.follow && fires[j + 1] && F.follow.m >= fires[j + 1].m) F.follow = null;
      if (F.follow) {
        // how long before the news it acted: from the two times when both are known, else the data's own note
        const hrs = F.time && F.follow.time ? hoursText(F.follow.m - F.m) : "";
        const nm = /(\d[\d½.,]*\s*(?:½\s*)?hours?)/.exec(F.follow.note);
        F.follow.hours = hrs || (nm ? nm[1] : "");
      }
      F.beats = fireBeats(F.follow ? 0.6 : 0);
    });
    const fireDays = new Set(fires.map((F) => F.day));
    const followDays = new Set(fires.filter((F) => F.follow).map((F) => F.follow.day));
    const noise = (opts.noise || [])
      .map((n) => n && { day: parseDay(n.date), time: hhmm(n.time), m: momentOf(n.date, n.time, 720), headline: n.headline, topics: Array.isArray(n.topics) ? n.topics.map(String) : [], pick: !!n.pick })
      .filter((n) => n && n.day >= 0 && n.headline && !fireDays.has(n.day) && !followDays.has(n.day))
      .sort((a, b) => a.m - b.m);
    noise.forEach((n) => { n.woken = wokenBy(n.topics, n.m); });
    // theses written down during the year
    const adds = [];
    theses.forEach((t, i) => { if (addedM[i] >= 0) adds.push({ ti: i, m: addedM[i], day: Math.floor(addedM[i] / 1440), time: hhmm(t.addedTime) }); });
    // the shape of the year so far, from the whole data file: every wake-up of every news item, and how many acted
    const yearWakes = noise.reduce((a, n) => a + n.woken.length, 0) + fires.reduce((a, F) => a + F.woken.length + (F.follow ? F.follow.woken.length : 0), 0);
    // the last day the data covers ("Dec 12"), never before its last item
    const lastDay = Math.max(0, ...noise.map((n) => n.day), ...fires.map((F) => (F.follow ? F.follow.day : F.day)));
    const endDay = Math.max(lastDay, parseDay(opts.asOf));
    const asOf = dayLabel(endDay);

    const tl = buildTimeline(fires, noise, adds, endDay);
    const addAt = {};
    tl.stops.forEach((s) => { if (s.kind === "add") addAt[s.ti] = s; });
    tl.stops.forEach((s) => { if (s.topics) s.subj = subjectOf(s.topics); });
    // The count is true on every frame: a thesis written down during the replay is not on the wall, and not counted,
    // until its pod lands (the still frame shows every pod, so it counts them all).
    const addStops = tl.stops.filter((s) => s.kind === "add");
    const countAt = (tau) => N - (still ? 0 : addStops.filter((s) => tau < s.t0 + ADD_LAND).length);

    // ---- the DOM ----
    const root = document.createElement("div");
    root.className = "wall";
    const line = '<div class="w-line"><p class="w-hl"></p><p class="w-sub"></p></div>';
    root.innerHTML =
      '<div class="w-scene" role="img">' +
      '<canvas class="w-canvas"></canvas>' +
      '<div class="w-count"><span class="w-count-pod"></span><span class="w-count-txt"></span></div>' +
      '<div class="w-tag"><span class="w-tag-in"></span></div>'.repeat(2) +
      '<div class="w-chip"></div>'.repeat(fires.length) +
      '<div class="w-chip is-true"></div>' +
      '<div class="w-stamp"><span class="w-stamp-k"></span><span class="w-stamp-b"></span></div>' +
      '<div class="w-ticker"><span class="w-seat"></span><span class="w-date"></span><span class="w-name">Ushko</span>' +
      '<div class="w-news">' + line + line + '<div class="w-line w-measure"><p class="w-hl"></p><p class="w-sub">0</p></div></div></div>' +
      '<div class="w-tip"></div>' +
      "</div>" +
      '<button class="w-btn" type="button"></button>' +
      '<p class="w-cap"></p>';
    el.appendChild(root);
    const $ = (s) => root.querySelector(s);
    const scene = $(".w-scene"), canvas = $(".w-canvas"), ctx = canvas.getContext("2d");
    const countEl = $(".w-count"), countTxt = $(".w-count-txt");
    const ticker = $(".w-ticker"), news = $(".w-news"), dateEl = $(".w-date"), nameEl = $(".w-name"), seatEl = $(".w-seat");
    const tip = $(".w-tip"), btn = $(".w-btn"), stampEl = $(".w-stamp");
    const lines = Array.from(root.querySelectorAll(".w-news > .w-line:not(.w-measure)")).map((e) => ({ el: e, hl: e.querySelector(".w-hl"), sub: e.querySelector(".w-sub"), key: null }));
    const measure = $(".w-measure"), measureHl = measure.querySelector(".w-hl");
    const tags = Array.from(root.querySelectorAll(".w-tag")).map((e) => ({ el: e, txt: e.firstChild, key: null, w: 0, h: 0, wl: null, kl: null }));
    const chipEls = Array.from(root.querySelectorAll(".w-chip:not(.is-true)"));
    const chips = fires.map((F, j) => ({ el: chipEls[j], F, w: 0, h: 0 }));
    chips.forEach((c) => { c.el.innerHTML = `${esc(c.F.label)} <i class="${c.F.ok ? "is-ok" : "is-no"}">${c.F.ok ? ICON.ok : ICON.no}</i>`; });
    const trueChip = { el: $(".w-chip.is-true"), key: null, w: 0, h: 0 };
    $(".w-cap").innerHTML = `<b>Each pod is one thesis.</b> Real ${year} news; the theses, readings and orders are illustrative.`;

    // one card per fire, built once
    fires.forEach((F) => { F.card = buildCard(F); scene.insertBefore(F.card.el, stampEl); });

    // the order the agent proposed ("Buy 300 NVDA"); the thesis's lean ("buy NVDA") where the data has none
    function orderOf(F) { return String(F.f.order || theses[F.ti].then || ""); }
    // Two or three sentences for screen readers (the worked example and the list of theses on the page carry the
    // detail), in words, no symbols. The still frame (reduced motion) is not an animation, so it does not say so.
    function sceneLabel() {
      const k = fires.length, FU = fires.find((F) => F.follow);
      const did = FU ? stampKicker(FU).replace(/^The agent /, "") : "";
      const later = still ? [] : addStops;
      const more = !later.length ? "" : later.length === 1 ? `, and a ${ordinal(N)} written down on ${dayLabel(later[0].day)}` : `, and ${later.length} more written down during the year`;
      return `${still ? "" : "Animation: "}${fmt(N - later.length)} theses as sleeping pods${more}. Ushko replays ${year}’s real headlines and wakes only the agents that watch each one’s subject; most go back to sleep. ` +
        (k ? `${timesText(k).replace(/^./, (c) => c.toUpperCase())} an agent acted.` : "No agent acted.") +
        (FU && did !== "acted" ? ` One ${did} ${FU.follow.hours ? FU.follow.hours + " " : ""}before “${FU.follow.headline}”.` : "");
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
        scene.appendChild(info);
      }
    }
    const fm = /[?&]fire=(\d+)/.exec(location.search);
    const startFire = fm ? fires[clamp(+fm[1], 1, Math.max(1, fires.length)) - 1] || null : null;
    const forceStill = opts.still ? String(opts.still) : "";

    // ---- the layout (redone when the box changes) ----
    let W = 0, H = 0, dpr = 1, mode = "side", FL = 1, S = 1, AX = 0, AY = 0, dirty = true, ready = false;
    let U = { x: 0, y: 0, w: 104, h: 91, top: 0 }, tkTop = 0, tkM = 6, Rmax = 400, topBand = 52, newsW = 300, tfmt = "et";
    let pods = [], count = 0, podFor = {}, tagChipW = 56;
    const ZL = [3.0, 3.8, 4.8, 6.0, 7.4], ZP = [0.12, 0.18, 0.22, 0.24, 0.24], ZT = 4.4;

    function textW(s, font) { ctx.font = font; return ctx.measureText(String(s).replace(/<[^>]+>/g, "")).width; }
    const FONT = (w, px) => `${w} ${px}px "Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif`;

    // (keep: the web font has just arrived. The box is the same, so every label stays on the thesis it had, and is
    // only measured and placed again: a label on screen never jumps to another pod.)
    function layout(force, keep) {
      const r = scene.getBoundingClientRect();
      const w = Math.round(r.width), h = Math.round(r.height);
      const nd = Math.min(2, window.devicePixelRatio || 1);
      if (w < 80 || h < 120) { ready = false; return false; } // not laid out yet
      if (!force && !dirty && ready && w === W && h === H && nd === dpr && pods.length) return false;
      const prev = keep && ready && w === W && h === H && pods.length ? tl.stops.map((s) => (s.tags || []).map((g) => ({ ti: g.ti, take: g.take, isNew: g.isNew, pl: g.pl }))) : null;
      dirty = false;
      W = w; H = h; dpr = nd;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      mode = W >= 540 ? "side" : "stack";
      root.classList.toggle("is-narrow", mode === "stack");

      // the ticker is as tall as the longest line needs (two lines of headline at most)
      ticker.style.height = "";
      const ns = getComputedStyle(news);
      newsW = ticker.clientWidth - (parseFloat(ns.left) || 16) - (parseFloat(ns.right) || 16);
      for (const s of tl.stops) s.lt = lineText(s);
      let hl = 0;
      for (const s of tl.stops) {
        if (!s.lt || !s.lt.hl) continue;
        measure.className = "w-line w-measure" + (s.lt.cls ? " " + s.lt.cls : "");
        measureHl.innerHTML = escHy(s.lt.hl);
        hl = Math.max(hl, measure.offsetHeight);
      }
      const tkH = Math.ceil(Math.max(mode === "side" ? 66 : 64, hl + (parseFloat(ns.top) || 15) + (parseFloat(ns.bottom) || 9) + 2));
      ticker.style.height = tkH + "px";
      tkM = mode === "side" ? 6 : 4;
      tkTop = H - tkM - tkH;
      // Ushko sits whole on the ticker's top edge, clear of the date pill and with room for its name. On phones the
      // pill carries the time only for a fire and its follow-up (the 9½ hours), in the longest form whose widest
      // label still leaves the row [date][Ushko][name] room: "· 23:27 ET", then "· 23:27" with a smaller pill
      // and Ushko, else none.
      let uw = mode === "side" ? 104 : 76, ux = W / 2;
      tfmt = "et";
      tog(ticker, "is-tight", false);
      if (mode !== "side") {
        const nw = nameEl.offsetWidth;
        let fit = null;
        // (a short scene, a phone with its browser bars showing, takes the smaller Ushko first: the pod that acts
        // and its card need the height, and the pod that acts stays bigger than Ushko)
        const forms = H < SHORT_H ? [[true, "et", 64], [true, "hm", 64], [true, "", 64]] : [[false, "et", 76], [false, "hm", 76], [true, "et", 64], [true, "hm", 64], [false, "", 76]];
        for (const [tight, f, w] of forms) {
          tog(ticker, "is-tight", tight);
          tfmt = f;
          const dl = parseFloat(getComputedStyle(dateEl).left) || 14;
          let pw = 64;
          for (const s of tl.stops) { dateEl.textContent = dateText(s); pw = Math.max(pw, dateEl.offsetWidth); }
          const lo = tkM + dl + pw + 8 + w / 2, hi = W - tkM - 8 - nw - 8 - w / 2;
          fit = { w, lo, hi };
          if (lo <= hi) break;
        }
        uw = fit.w;
        ux = Math.max(fit.lo, Math.min(ux, fit.hi));
        dateKey = "";
      }
      const uh = uw * 0.875;
      U = { w: uw, h: uh, x: ux, y: tkTop + 2 - uh / 2 };
      U.top = U.y - uh / 2;
      seatEl.style.left = (U.x - tkM - uw * 0.62).toFixed(1) + "px";
      seatEl.style.width = (uw * 1.24).toFixed(1) + "px";
      nameEl.style.left = (U.x + uw / 2 + 8 - tkM).toFixed(1) + "px";
      FL = Math.max(W, H) * 0.9;
      Rmax = Math.max(Math.hypot(U.x, U.y), Math.hypot(W - U.x, U.y)) * 1.04;

      // the counter, at its widest text, decides how much room it keeps (the year's wake-ups are the ticker's to say)
      countTxt.innerHTML = `<b>${fmtN}</b> theses · none acted yet`;
      topBand = Math.max(countEl.offsetHeight, btn.offsetHeight || 44) + (mode === "side" ? 8 : 6);
      countKey = "";
      // the "Thesis" tag at the start of a pod label, measured once with the fonts it has
      const chip = document.createElement("b");
      chip.className = "w-tg-b";
      chip.textContent = "Thesis";
      chip.style.cssText = "position:absolute;visibility:hidden;left:0;top:0";
      scene.appendChild(chip);
      tagChipW = chip.offsetWidth + (parseFloat(getComputedStyle(chip).marginRight) || 0);
      chip.remove();
      ready = true;
      buildField();
      placeCards();
      placeClimax();
      pickTags(prev);
      tags.forEach((g) => { g.key = null; });
      chips.forEach((c) => { c.w = 0; });
      trueChip.key = null;
      stampKey = null;
      lines.forEach((ln) => { ln.key = null; });
      if (hov) setTip(null, true);
      return true;
    }

    // ---- the ticker's words for each moment ----
    // the date pill: the day, and the time of day where there is room for it (on phones, only for a fire and its
    // follow-up, in the form layout() found room for)
    function dateText(s) {
      let l = dayLabel(s.day);
      if (s.time && (mode === "side" || (tfmt && (s.kind === "fire" || s.kind === "follow")))) l += " · " + s.time + (mode === "side" || tfmt === "et" ? " ET" : "");
      return l;
    }
    // the status line: what Ushko did (which subject, how many it woke), and what came of it. Ushko knows
    // nothing of theses: it never says one came true.
    // (a fire's line says what came of it only once the risk engine has spoken: [as it lands, at the verdict])
    function status(s, tail, later) {
      const k = s.woken.length, ag = k === 1 ? "agent" : "agents";
      const sub = esc(s.subj), end = (x) => (x ? " · " + x : "");
      const forms = (x) => [`<b>${sub}</b> · woke ${k} ${ag}${end(x)}`, `<b>${sub}</b> · ${k} woke${end(x)}`, `${k} woke${end(x)}`];
      // the longer line picks the form, so the verdict only adds its words to the end
      const i = fitAt(forms(later || tail));
      return later ? [forms(tail)[i], forms(later)[i]] : forms(tail)[i];
    }
    function fitAt(list) {
      for (let i = 0; i < list.length; i++) if (textW(list[i], FONT(600, 13)) <= newsW - 2) return i;
      return list.length - 1;
    }
    const fitSub = (list) => list[fitAt(list)];
    function lineText(s) {
      if (s.kind === "start") { const n0 = fmt(countAt(0)); return { cls: "is-end", hl: `${year}’s news, replayed.`, sub: fitSub([`${n0} agents asleep, each waiting for news on its subject`, `${n0} agents asleep, waiting for news`, `${n0} agents asleep`]) }; }
      if (s.kind === "noise") return { hl: s.text, sub: status(s, "none acted") };
      if (s.kind === "fire") { const v = status(s, "", s.F.rej ? "nothing sent" : "1 acted"); return { cls: "is-hot", hl: s.F.f.headline, sub: v[0], subV: v[1] }; }
      if (s.kind === "follow") return { cls: "is-next", hl: s.F.follow.headline, sub: status(s, "") };
      // a thesis written down: the date pill already says when
      if (s.kind === "add") return { cls: "is-add", hl: `New thesis: ${theses[s.ti].thesis}`, sub: `wakes on ${esc(watchOf(s.ti))}` };
      // the end of the replay, the day the data stops: the year is not over
      if (s.kind === "end") return { cls: "is-end", hl: `${fmt(yearWakes)} news wake-ups. ${fires.length} acted.`, sub: fitSub([`Most ended in “not yet”. ${year} so far.`, `Most ended in “not yet”.`]) };
      return null;
    }

    // where each fire's pod lands when the camera flies into it, and where its card unfolds
    function placeCards() {
      fires.forEach((F) => {
        const c = F.card, ce = c.el;
        ce.classList.remove("is-tight", "is-down", "is-short", "is-shorter");
        sty(ce, "visibility", "hidden");
        if (mode === "side") {
          // the pod on the left, big; the card beside it, smaller, pointing at it; the two centred together
          const Wt = clamp(W * 0.235, 120, 152), width = Math.min(360, W - Wt - 24 - 40);
          const x0 = Math.max(30, (W - (Wt + 24 + width)) / 2), px = x0 + Wt / 2, left = x0 + Wt + 24;
          ce.style.width = width + "px";
          const top0 = topBand + 10, bottom = U.top - 18;
          let hgt = ce.offsetHeight;
          if (hgt > bottom - top0) { ce.classList.add("is-tight"); hgt = ce.offsetHeight; }
          let top = top0 + Math.max(0, (bottom - top0 - hgt) * 0.4);
          if (top + hgt > bottom) top = Math.max(8, bottom - hgt);
          const py = clamp(top + Math.max(Wt * 0.5, hgt * 0.34), top + Wt * 0.44, top + hgt - Wt * 0.3);
          F.Wt = Wt;
          F.P1 = { x: px, y: py };
          F.box = { left, top, width, h: hgt, tail: py - top };
        } else {
          // phones: the pod up top, the card under it (never over it), Ushko and the ticker under that. Short of
          // room, the card drops its row of earlier wake-up dates (the replay showed them), then, in the still, its
          // "came true" row (the ticker under it carries that news), and the pod shrinks, never below Ushko's size.
          ce.classList.add("is-down");
          const left = 10, width = W - 20;
          ce.style.width = width + "px";
          let Wt = clamp(W * 0.31, 92, 116);
          const minWt = Math.max(64, U.w + 8);
          const podTop = topBand + 4, bottom = U.top - 10;
          let gap = 16, hgt = ce.offsetHeight;
          const room = () => bottom - (podTop + Wt * 0.875 + gap);
          const fitWt = () => { if (hgt > room()) Wt = Math.max(minWt, (bottom - gap - hgt - podTop) / 0.875); };
          fitWt();
          if (hgt > room()) { ce.classList.add("is-short"); hgt = ce.offsetHeight; Wt = clamp(W * 0.31, 92, 116); fitWt(); }
          if (hgt > room() && still) { ce.classList.add("is-shorter"); hgt = ce.offsetHeight; fitWt(); }
          if (hgt > room()) { gap = 10; Wt = Math.max(U.w, (bottom - gap - hgt - podTop) / 0.875); }
          const ph = Wt * 0.875;
          // (only if it still cannot fit does it cover the top of Ushko)
          const top = Math.min(podTop + ph + gap, Math.max(podTop + ph + 6, bottom - hgt));
          F.Wt = Wt;
          F.P1 = { x: W / 2, y: podTop + ph / 2 };
          F.box = { left, top, width, h: hgt, tailx: W / 2 - left };
        }
        sty(ce, "opacity", "0");
        c.on = false;
      });
    }

    // the follow-up: the stamp up top, the pod under it (closer than the rest, and bigger than Ushko), its "came
    // true" label under that. Short of room, it steps down: a smaller stamp and tighter gaps, then the label beside
    // the pod, then a smaller pod (still bigger than Ushko); it never runs into Ushko.
    function placeClimax() {
      fires.forEach((F) => {
        if (!F.follow) return;
        const side = mode === "side";
        const big = Math.round(Math.max(side ? 124 : 92, U.w * 1.2)), small = Math.round(U.w * 1.08);
        const steps = [
          { tight: false, g1: side ? 30 : 24, g2: 14, Wc: big, beside: false },
          { tight: true, g1: side ? 20 : 16, g2: 10, Wc: big, beside: false },
          { tight: true, g1: side ? 20 : 16, g2: 10, Wc: Math.round(U.w * 1.2), beside: false },
          { tight: true, g1: side ? 18 : 14, g2: 12, Wc: Math.round(U.w * 1.2), beside: true },
          { tight: true, g1: 12, g2: 10, Wc: small, beside: true },
        ];
        const top = topBand + 8, bottom = U.top - 14;
        stampEl.style.maxWidth = (W - 28) + "px";
        stampEl.querySelector(".w-stamp-k").textContent = stampKicker(F);
        stampEl.querySelector(".w-stamp-b").innerHTML = stampBig(F);
        sty(stampEl, "visibility", "hidden");
        trueChip.el.innerHTML = trueChipHTML(F);
        let pick = null;
        for (const st of steps) {
          stampEl.classList.toggle("is-tight", st.tight);
          const sw = stampEl.offsetWidth, sh = stampEl.offsetHeight, ph = st.Wc * 0.875;
          trueChip.el.style.maxWidth = st.beside ? Math.max(140, W - 20 - st.Wc - 16 - 10) + "px" : side ? "460px" : "";
          fitChip(trueChip.el);
          const cw = trueChip.el.offsetWidth, ch = trueChip.el.offsetHeight;
          const row = st.beside ? Math.max(ph * 1.1, ch) : ph * 1.1 + st.g2 + ch;
          pick = { st, sw, sh, cw, ch, ph, tot: sh + st.g1 + row };
          if (pick.tot <= bottom - top) break;
        }
        const { st, sw, sh, cw, ch, ph, tot } = pick;
        const y0 = top + Math.max(0, (bottom - top - tot) * 0.45);
        F.Wc = st.Wc;
        F.stampTight = st.tight;
        F.stampBox = { x: (W - sw) / 2, y: y0, w: sw, h: sh };
        if (st.beside) {
          // the pod on the left and its label on the right, the two centred together under the stamp
          const rowH = Math.max(ph * 1.1, ch), x0 = Math.max(10, (W - (st.Wc + 16 + cw)) / 2);
          F.PC = { x: x0 + st.Wc / 2, y: y0 + sh + st.g1 + rowH / 2 };
          F.chipBox = { x: Math.min(W - 10 - cw, x0 + st.Wc + 16), y: y0 + sh + st.g1 + (rowH - ch) / 2, w: cw, h: ch };
        } else {
          F.PC = { x: W / 2, y: y0 + sh + st.g1 + ph * 0.55 };
          F.chipBox = { x: clamp(W / 2 - cw / 2, 10, W - 10 - cw), y: y0 + sh + st.g1 + ph * 1.1 + st.g2, w: cw, h: ch };
        }
      });
      trueChip.key = null;
    }
    // a label whose words wrap is as wide as its longest line, not the room it was given
    function fitChip(el) {
      el.style.width = "";
      const sp = el.querySelector("span");
      if (!sp || !document.createRange) return;
      const r = document.createRange();
      r.selectNodeContents(sp);
      let a = Infinity, b = -Infinity;
      for (const x of r.getClientRects()) { if (x.width > 0) { a = Math.min(a, x.left); b = Math.max(b, x.right); } }
      const box = sp.getBoundingClientRect();
      if (b > a && b - a < box.width - 1) el.style.width = Math.ceil(el.offsetWidth - (box.width - (b - a)) + 1) + "px";
    }
    const stampKicker = (F) => {
      const t = orderOf(F);
      const m = /^\s*(buy|sell)\s+(?:[\d,.]+\s+)?(\S+)/i.exec(t);
      return m ? `The agent ${m[1].toLowerCase() === "buy" ? "bought" : "sold"} ${m[2].replace(/,$/, "")}` : "The agent acted";
    };
    const stampBig = (F) => (F.follow.hours ? `<span>${esc(F.follow.hours)}</span> <span>before the news</span>` : "<span>before the news</span>");
    const trueChipHTML = (F) => `<i class="is-ok">${ICON.ok}</i><span><b>Came true:</b> ${escHy(theses[F.ti].thesis)}</span>`;

    function buildField() {
      const rnd = seeded(91731);
      const x0 = 12, x1 = W - 12, y0 = 12, y1 = tkTop - 4;
      const area = Math.max(1, (x1 - x0) * (y1 - y0));
      count = Math.min(N, Math.max(Math.min(N, 12), Math.round(area / 1150)));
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
      // the pods that act sit at good spots: well inside the field, clear of the counter
      const spots = mode === "side" ? [[0.76, 0.36], [0.3, 0.34], [0.64, 0.62]] : [[0.72, 0.38], [0.27, 0.32], [0.62, 0.58]];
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
      // who gets a pod when there are fewer pods than theses (phones): every thesis a replayed headline
      // wakes, every thesis written down, the hero set at the top of the file, then the rest
      const fireTi = {};
      fires.forEach((F) => { fireTi[F.ti] = 1; });
      const prio = [], have = {};
      const push = (i) => { if (!fireTi[i] && !have[i]) { have[i] = 1; prio.push(i); } };
      tl.stops.forEach((s) => (s.woken || []).forEach(push));
      adds.forEach((a) => push(a.ti));
      for (let i = 0; i < Math.min(30, N); i++) push(i);
      const rest = theses.map((_, i) => i).filter((i) => !have[i] && !fireTi[i]);
      const r2 = seeded(4242);
      for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(r2() * (i + 1)); const t = rest[i]; rest[i] = rest[j]; rest[j] = t; }
      const order = prio.concat(rest);
      // spread them over the free spots in a fixed shuffle, so the woken ones are everywhere
      const free = pts.map((_, i) => i).filter((i) => fireAt[i] == null);
      const r3 = seeded(777);
      for (let i = free.length - 1; i > 0; i--) { const j = Math.floor(r3() * (i + 1)); const t = free[i]; free[i] = free[j]; free[j] = t; }
      const tiAt = {};
      free.forEach((pi, k) => { tiAt[pi] = order[k % Math.max(1, order.length)]; });
      const sNear = clamp(Math.sqrt(area / count) * 1.12, 24, 50);
      S = (sNear * ZL[0]) / FL;
      AX = (8 * ZL[0]) / FL;
      AY = (5 * ZL[0]) / FL;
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
          ti: fj != null ? fires[fj].ti : tiAt[i],
          fire: fj != null ? fires[fj] : null,
          w: PI2 / (3.1 + rnd() * 1.6), ph: rnd() * PI2,
          haze: lerp(1, 0.66, clamp((z - ZL[0]) / (ZL[ZL.length - 1] - ZL[0]), 0, 1)),
          sx: 0, sy: 0, ss: 0, vis: false, a: 0, fg: false, delay: 0,
        };
      });
      // depth: a few big, soft pods right in front, at the left and right edges (ones no replayed
      // headline wakes); the camera flies past them on the way in
      const woke = {};
      tl.stops.forEach((s) => (s.woken || []).forEach((i) => { woke[i] = 1; }));
      // (just inside the edge feather, so they read as out-of-focus pods rather than a haze)
      const edgeD = (p) => Math.abs(Math.min(p.bx, W - p.bx) - W * 0.07);
      const fgc = pods.filter((p) => !p.fire && !woke[p.ti] && !addAt[p.ti] && p.by > topBand + 40 && p.by < U.top - 50).sort((a, b) => edgeD(a) - edgeD(b));
      const fgN = mode === "side" ? 4 : 2, fgs = [];
      for (const p of fgc) {
        if (fgs.length >= fgN) break;
        if (fgs.some((q) => Math.abs(q.by - p.by) < H * 0.22 && (q.bx < W / 2) === (p.bx < W / 2))) continue;
        if (fgs.filter((q) => (q.bx < W / 2) === (p.bx < W / 2)).length >= fgN / 2) continue;
        fgs.push(p);
      }
      fgs.forEach((p, k) => {
        p.fg = true;
        p.z = 1.15 + (k % 2) * 0.2;
        p.x = ((p.bx - W / 2) * p.z) / FL;
        p.y = ((p.by - H / 2) * p.z) / FL;
        p.haze = 1;
      });
      // a thesis written down during the year drops in at its spot: the pods there move aside, so it lands in a gap
      for (const q of pods) {
        if (!q.fire || !addAt[q.ti]) continue;
        const sq = (S * FL) / q.z;
        for (const p of pods) {
          if (p === q || p.fg) continue;
          const dx = p.bx - q.bx, dy = p.by - q.by, d = Math.hypot(dx, dy) || 0.01, need = (sq + (S * FL) / p.z) * 0.6 + 6;
          if (d >= need) continue;
          p.bx = clamp(q.bx + (dx / d) * need, x0, x1);
          p.by = clamp(q.by + (dy / d) * need, y0, y1);
          p.x = ((p.bx - W / 2) * p.z) / FL;
          p.y = ((p.by - H / 2) * p.z) / FL;
        }
      }
      pods.sort((a, b) => b.z - a.z || a.y - b.y);
      fires.forEach((F) => { F.pod = pods.find((p) => p.fire === F) || null; });
      podFor = {};
      pods.forEach((p) => { if (podFor[p.ti] == null) podFor[p.ti] = p; });
      // the threads take a moment to reach the far pods
      pods.forEach((p) => { p.delay = clamp(Math.hypot(p.bx - U.x, p.by - U.y) / Rmax, 0, 1) * 0.16; });
    }

    // ---- the labels on pods: which thesis it is, and what it wakes on ----
    const tagMaxW = () => (mode === "side" ? 300 : Math.min(290, W - 20));
    // (its second line is "wakes on …", or, on an agent that acts later, what it concluded: the wider decides)
    function tagSize(ti, take, pill) {
      if (pill) return { w: Math.ceil(textW("New", FONT(800, 13))) + 24, h: 26 };
      const t = theses[ti], max = tagMaxW();
      const w1 = tagChipW + textW(t.thesis, FONT(700, mode === "side" ? 13 : 12.5)), w2 = textW("wakes on " + watchOf(ti), FONT(500, 12));
      const w3 = take ? textW(take, FONT(600, 13)) : 0;
      const w = Math.min(max, Math.ceil(Math.max(w1, w2, w3)) + 24);
      return { w, h: 13 + (w1 + 24 > max ? 2 : 1) * 16 + (w3 + 24 > max ? 2 : 1) * 17 };
    }
    // where a label may sit: over its pod, or under it, centred or shifted to one side
    const PLACES = [{ dx: 0, below: false }, { dx: -0.36, below: false }, { dx: 0.36, below: false }, { dx: 0, below: true }, { dx: -0.36, below: true }, { dx: 0.36, below: true }];
    function tagRect(p, sz, pl, grow) {
      const size = ((S * FL) / p.z) * (grow || 1), x0 = clamp(p.bx - sz.w / 2 + pl.dx * sz.w, 10, W - 10 - sz.w);
      const y0 = pl.below ? p.by + size * 0.56 + 9 : p.by - size * 0.56 - 9 - sz.h;
      return { x0, x1: x0 + sz.w, y0, y1: y0 + sz.h };
    }
    function placeFor(p, sz, others, grow, s) {
      for (const pl of PLACES) {
        const r = tagRect(p, sz, pl, grow);
        if (tagFits(r, p, s) && !others.some((q) => overlaps(q.r, r, 14))) return { pl, r };
      }
      return null;
    }
    // a label may cover nothing that matters: Ushko, the ticker, the counter, a pod that acted (or its badge).
    // (Before it acts, an agent's pod is like any other, or not on the wall yet.)
    function tagFits(r, self, st) {
      // (a few pixels to spare at the top and bottom: the camera sways, and a label never flips once placed)
      if (r.y0 < topBand + 14 || r.y1 > tkTop - 26) return false;
      if (r.y1 > U.top - 10 && r.x1 > U.x - U.w * 0.85 && r.x0 < U.x + U.w * 0.85) return false;
      for (const F of fires) {
        const q = F.pod;
        if (!q || q === self || (st && F.h != null && F.h > st.t0)) continue;
        const s = (S * FL) / q.z;
        if (q.bx + s * 0.8 > r.x0 - 6 && q.bx - s * 0.62 < r.x1 + 6 && q.by + s * 0.6 > r.y0 - 6 && q.by - s * 0.8 < r.y1 + 6) return false;
      }
      return true;
    }
    const overlaps = (a, b, m) => a.x0 < b.x1 + m && a.x1 > b.x0 - m && a.y0 < b.y1 + m && a.y1 > b.y0 - m;
    function pickTags(prev) {
      const near = (p) => !p.fg && p.z < 4.3 && p.bx > 20 && p.bx < W - 20;
      tl.stops.forEach((s, si) => {
        s.tags = [];
        if (prev && prev[si]) {
          for (const g of prev[si]) {
            const p = podFor[g.ti];
            if (!p) continue;
            const sz = g.isNew ? tagSize(g.ti, "", true) : tagSize(g.ti, g.take);
            const f = placeFor(p, sz, s.kind === "start" ? s.tags : [], g.isNew ? 2.1 : 1, s);
            s.tags.push({ p, r: f ? f.r : tagRect(p, sz, g.pl || PLACES[0], g.isNew ? 2.1 : 1), pl: f ? f.pl : g.pl, ti: g.ti, take: g.take, isNew: g.isNew });
          }
          return;
        }
        if (s.kind === "start") {
          // two sleeping pods say what they hold: the recognisable ones from the top of the file first
          const cands = pods.filter((p) => near(p) && !p.fire && !addAt[p.ti]).sort((a, b) => (a.ti < 30 ? 0 : 1) - (b.ti < 30 ? 0 : 1) || a.z - b.z || a.ti - b.ti);
          for (const p of cands) {
            if (s.tags.length >= 2) break;
            const f = placeFor(p, tagSize(p.ti), s.tags, 1, s);
            if (f) s.tags.push({ p, r: f.r, pl: f.pl, ti: p.ti });
          }
        } else if (s.kind === "noise" && !s.quiet) {
          // one of the pods it wakes says which thesis it is: the next agent to act, else the nearest. (An earlier
          // wake-up of a later one goes by as a plain headline.)
          const arcP = s.arc && s.arc.pod;
          const cands = s.woken.map((ti) => podFor[ti]).filter((p) => p && (p === arcP || (near(p) && !p.fire)));
          cands.sort((a, b) => (a === arcP ? -1 : b === arcP ? 1 : a.z - b.z || hash(a.ti, s.t0 | 0) - hash(b.ti, s.t0 | 0)));
          for (const p of cands) {
            const take = p === arcP ? s.take : "";
            const f = placeFor(p, tagSize(p.ti, take), [], 1, s);
            if (f) { s.tags.push({ p, r: f.r, pl: f.pl, ti: p.ti, take }); break; }
          }
        } else if (s.kind === "add") {
          // the pod that arrives says only "New" (the ticker says which thesis), clear of the pod at its biggest
          const p = podFor[s.ti];
          if (p) { const f = placeFor(p, tagSize(s.ti, "", true), [], 2.1, s); s.tags.push({ p, pl: f ? f.pl : PLACES[0], ti: s.ti, isNew: true }); }
        }
      });
    }

    // ---- state ----
    let t = 0, last = 0, raf = 0, userPaused = false, onScreen = true, tabHidden = !!document.hidden, still = false, stillF = null, lastDraw = 0, busy = true;
    let hov = null, tipFor = null, tipW = 0, tipH = 0, countKey = "", dateKey = "", stampKey = null;
    const par = { x: 0, y: 0, tx: 0, ty: 0 };
    const mq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

    // ---- drawing one moment ----
    function render(time) {
      if (!ready || !fin(time, S, W, H, FL) || W <= 0 || H <= 0) return;
      const L = tl.L;
      const tau = ((time % L) + L) % L;
      const si = tl.stopAt(tau), stop = tl.stops[si], sAge = tau - stop.t0;
      const A = stop.kind === "fire" && stop.F.pod && stop.F.P1 ? stop.F : null;
      const u = A ? sAge : 0;
      const FU = stop.kind === "follow" && stop.F.pod && stop.F.PC ? stop.F : null;
      const atEnd = stop.kind === "end";
      const reset = env(L - RESET, L - 0.05, tau);

      // the camera: a slow sway (and a little of the pointer), a flight into the pod that acts, or a
      // push toward the one whose thesis came true
      let T = null, P1 = null, Wt = 0, e = 0;
      if (A) { T = A.pod; P1 = A.P1; Wt = A.Wt; e = still ? 1 : inOut(env(B.zoom[0], B.zoom[1], u)) * (1 - inOut(env(A.beats.backA, A.beats.backB, u))); }
      else if (FU) { T = FU.pod; P1 = FU.PC; Wt = FU.Wc; e = still ? 1 : inOut(env(FB.cam[0], FB.cam[1], sAge)) * (1 - inOut(env(FB.out[0], FB.out[1], sAge))); }
      busy = !!((A && ((u > B.zoom[0] - 0.1 && u < B.card[1] + 0.6) || (u > A.beats.fold - 0.1 && u < A.beats.backB + 0.1))) || (FU && (sAge < FB.stamp[1] + 0.1 || sAge > FB.out[0] - 0.1)));
      const swx = AX * (Math.sin((time * PI2) / 26) + 0.9 * par.x), swy = AY * (Math.sin((time * PI2) / 33 + 1.3) + 0.9 * par.y);
      let cx = swx, cy = swy, cz = 0;
      if (T && e > 0) {
        const D0 = T.z, D1 = (S * FL) / Wt;
        const p0x = W / 2 + ((T.x - swx) * FL) / D0, p0y = H / 2 + ((T.y - swy) * FL) / D0;
        const D = Math.exp(lerp(Math.log(D0), Math.log(D1), e));
        const px = lerp(p0x, P1.x, e), py = lerp(p0y, P1.y, e);
        cx = T.x - ((px - W / 2) * D) / FL;
        cy = T.y - ((py - H / 2) * D) / FL;
        cz = T.z - D;
      }
      const focus = T && e > 0 ? lerp(4.6, T.z - cz, e) : 4.6;
      // the follow-up's stamp reads against the sky: the pods right behind its words fade out
      const clr = FU && FU.stampBox ? (still ? 1 : smooth(env(FB.stamp[0] - 0.35, FB.stamp[1], sAge)) * (1 - smooth(env(FB.out[0], FB.out[0] + 0.3, sAge)))) : 0;
      const sb = clr > 0 ? FU.stampBox : null;
      const ap = lerp(0.07, 0.21, e);

      // who is reading right now: the pods this headline woke (they open their eyes as its thread
      // reaches them, and, but for the one that acts, close them again)
      const wk = new Map();
      if (!still && (stop.kind === "noise" || stop.kind === "fire" || stop.kind === "follow")) {
        for (const ti of stop.woken) {
          const p = podFor[ti];
          if (!p) continue;
          let r = smooth(env(B.open[0] + p.delay, B.open[1] + p.delay, sAge));
          if (p !== T) r *= 1 - smooth(env(B.shut[0], B.shut[1], sAge));
          if (r > 0.004) wk.set(p, r);
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      // a thesis written down today: its pod arrives about twice its size, and the pods around it step aside
      // while it does (layout() keeps a gap at its spot, so at its own size it lands on no other pod)
      let room = null;
      if (stop.kind === "add" && !still) {
        const q = podFor[stop.ti], dz = q ? q.z - cz : 0;
        if (q && dz >= 0.18) {
          const k = FL / dz, bob = Math.sin(time * q.w + q.ph) * S * 0.05;
          const settle = smooth(env(stop.len - 0.5, stop.len - 0.05, sAge));
          room = { p: q, x: W / 2 + (q.x - cx) * k, y: H / 2 + (q.y + bob - cy) * k, s: S * k * lerp(0.6 + 1.3 * backOut(env(0.2, 0.62, sAge)), 1, settle), f: 1 - settle };
        }
      }

      // the field, far to near
      let Tscr = null, arr = null;
      const late = [];
      for (let i = 0; i < pods.length; i++) {
        const p = pods[i];
        p.vis = false;
        const isT = p === T;
        // a thesis written down during the year is not on the wall before then; on its day it arrives
        const ad = addAt[p.ti];
        const arriving = !!ad && !still && stop === ad;
        const fill = !ad || still ? 1 : tau < ad.t0 ? 0 : arriving ? 1 : 1 - reset;
        const dz = p.z - cz;
        if (dz < 0.18) continue;
        const k = FL / dz;
        const bob = still || isT ? 0 : Math.sin(time * p.w + p.ph) * S * 0.05;
        let sx = W / 2 + (p.x - cx) * k, sy = H / 2 + (p.y + bob - cy) * k;
        const size = S * k;
        if (room && p !== room.p && !p.fg && room.f > 0) {
          const dx = sx - room.x, dy = sy - room.y, d = Math.hypot(dx, dy) || 0.01, need = (room.s + size) * 0.6 + 6;
          if (d < need) { sx += (dx / d) * (need - d) * room.f; sy += (dy / d) * (need - d) * room.f; }
        }
        p.sx = sx; p.sy = sy; p.ss = size;
        if (!fin(sx, sy, size) || sx < -size * 1.5 || sx > W + size * 1.5 || sy < -size * 1.5 || sy > H + size * 1.5) continue;
        // near ones grow and fly past the edges as the camera goes in, fading just before they pass
        let a = p.haze * smooth(env(0.22, 0.7, dz)) * (p.fg ? 0.78 : 1) * fill;
        if (sb && !isT) {
          const d = Math.hypot(Math.max(sb.x - sx, 0, sx - sb.x - sb.w), Math.max(sb.y - sy, 0, sy - sb.y - sb.h)) - size * 0.6;
          if (d < 36) a *= 1 - 0.92 * clr * (1 - smooth(clamp(d / 36, 0, 1)));
        }
        if (a < 0.02) { p.vis = false; continue; }
        let bf = ap * Math.abs(1 - dz / focus);
        if (!isT) bf += e * 0.05;
        if (p.fg) bf = Math.max(bf, 0.12);
        p.a = a;
        p.vis = e < 0.05 && a > 0.3 && !arriving && !still;
        if (isT) { Tscr = { x: sx, y: sy, s: size, a }; continue; }
        if (arriving) { arr = { p, sx, sy, size, a }; continue; }
        const F = p.fire;
        const done = F && F !== A && F.h != null && tau >= F.h + F.beats.badge - 0.01 ? 1 - reset : 0;
        if (done > 0) { late.push({ F, p, sx, sy, size, bf, a, done }); continue; }
        const r = wk.get(p) || 0;
        if (r > 0) {
          const d = p.delay, hop = -Math.sin(Math.PI * env(B.open[0] + d, B.open[0] + d + 0.5, sAge)) * size * 0.14;
          const gs = size * 2;
          ctx.globalAlpha = 0.5 * r * a;
          ctx.drawImage(glow("ok"), sx - gs / 2, sy + hop - gs / 2, gs, gs);
          blit("sleep", sx, sy + hop, size, bf, a * (1 - r));
          blit("read", sx, sy + hop, size, bf, a * r);
        } else blit("sleep", sx, sy, size, bf, a);
      }
      // the pods that already acted: amber with a check, or grey with a cross. While the camera is in they step back
      // with the rest of the field, and fade out of the band under the counter and the Pause button.
      for (const q of late) {
        if (q.done < 1) blit("sleep", q.sx, q.sy, q.size, q.bf, q.a);
        if (q.F.ok) {
          const gs = q.size * 2.4;
          ctx.globalAlpha = 0.55 * q.done * q.a * (1 - e);
          ctx.drawImage(glow("ok"), q.sx - gs / 2, q.sy - gs / 2, gs, gs);
        }
        const top = smooth(clamp((q.sy - q.size * 0.5 - topBand) / 30, 0, 1)), full = Math.max(q.a, 0.92);
        const pa = lerp(full, q.a * top, e);
        blit(q.F.ok ? "ok" : "no", q.sx, q.sy, q.size, q.bf, pa * q.done);
        // (its badge fades with it, so no lone check is left in the band as the camera leaves)
        if (q.bf < 0.1) drawBadge(q.sx, q.sy, q.size, q.F.ok, q.done * (1 - e) * (pa / full), 1);
      }
      // a thesis written down today: its pod arrives in front of the others
      if (arr) drawArrival(arr.p, arr.sx, arr.sy, arr.size, sAge, stop.len, arr.a);
      ctx.globalAlpha = 1;

      // Ushko's threads: out to exactly the pods it woke
      if (wk.size) {
        const fadeT = 1 - smooth(env(B.shut[0] - 0.2, B.shut[0] + 0.1, sAge));
        if (fadeT > 0) for (const [p, r] of wk) if (p !== T || !A) drawThread(p, sAge, fadeT * (1 - e));
      }

      // a few drifting "z"s over sleeping pods
      if (e < 0.3 && !still) {
        const za = 1 - e / 0.3;
        ctx.textAlign = "center";
        for (let k = 0; k < 6; k++) {
          const P = 2.9, ph = (time + (k * P) / 6) / P, cyc = Math.floor(ph), x = ph - cyc;
          const p = pods[Math.floor(hash(k, cyc) * pods.length)];
          if (!p || p.fire || p.fg || addAt[p.ti] || wk.has(p) || p.ss < 17 || p.sx < 40 || p.sx > W - 40 || p.sy < topBand + 30 || p.sy > tkTop - 30) continue;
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

      // while the camera is in, the field steps back: a dusk over it, deeper behind the follow-up's stamp.
      // An ellipse that fades to nothing 60 px inside every edge, so it can never show the box's outline.
      if (e > 0.01) {
        const m = 60, cx = W / 2;
        const cy = FU && FU.stampBox ? clamp((FU.stampBox.y + FU.chipBox.y + FU.chipBox.h) / 2, m + 40, H - m - 40) : (topBand + tkTop) / 2;
        const ry = Math.max(40, Math.min(cy - m, H - m - cy)), rx = Math.max(40, W / 2 - m);
        const c = FU ? "46,38,140" : "58,52,150", k = FU ? 1 : 0.5;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(rx / ry, 1);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
        g.addColorStop(0, `rgba(${c},${0.62 * k})`);
        g.addColorStop(0.5, `rgba(${c},${0.46 * k})`);
        g.addColorStop(0.8, `rgba(${c},${0.18 * k})`);
        g.addColorStop(1, `rgba(${c},0)`);
        ctx.globalAlpha = e;
        ctx.fillStyle = g;
        ctx.fillRect(-ry, -ry, ry * 2, ry * 2);
        ctx.restore();
        ctx.globalAlpha = 1;
      }

      // the woken pod's own light, under the feather so it can never meet the edge of the box
      if (A && Tscr) drawShine(Tscr, u, A, e);
      if (FU && Tscr) drawShine(Tscr, 0, null, e);

      // the field fades into the sky at every edge, so no pod is cut by the box
      feather();

      // the end of the year: the pods that acted, ringed so the eye finds them
      if (atEnd) {
        const k = env(tl.E.t0, tl.E.t0 + 0.4, tau) * (1 - reset);
        for (const F of fires) {
          const p = F.pod;
          if (!p || !p.ss) continue;
          const ph = ((tau - tl.E.t0) * 1.1 + F.j * 0.33) % 1;
          ctx.globalAlpha = still ? 0 : k * (1 - ph) * 0.95;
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

      // the beam from Ushko to the pod that acts (on phones it runs behind the card)
      if (A && Tscr && fin(Tscr.x, Tscr.y, Tscr.s)) {
        const prog = still ? 1 : out3(env(B.beam[0], B.beam[1], u));
        const fade = still ? (A.rej ? 0 : 1) : A.rej ? 1 - env(B.grey, B.grey + 0.5, u) : 1 - env(A.beats.fold, A.beats.fold + 0.35, u);
        Tscr.ds = targetLook(Tscr.s, u, A, e).size;
        if (prog > 0 && fade > 0) drawBeam(Tscr, prog, fade, e);
      }

      // the pod that acts, drawn crisp on top of everything; and its badge as the camera leaves
      if (A && Tscr && fin(Tscr.x, Tscr.y, Tscr.s)) {
        Tscr.ds = drawTarget(Tscr.x, Tscr.y, Tscr.s, u, A, Tscr.a, e);
        if (!still && u >= A.beats.badge - 0.05) {
          const x = env(A.beats.badge, A.beats.badge + 0.35, u);
          drawBadge(Tscr.x, Tscr.y, Tscr.ds || Tscr.s, A.ok, x, 0.4 + 0.6 * backOut(x));
          for (const off of [0, 0.45]) {
            const q = env(A.beats.badge + off, A.beats.badge + off + 1.1, u);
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
      // the follow-up: the pod whose thesis came true wakes again, hops, and rings
      if (FU && Tscr && fin(Tscr.x, Tscr.y, Tscr.s)) Tscr.ds = drawCameTrue(Tscr, FU, sAge);

      // Ushko, always in frame, seated on the ticker; it listens as each headline lands
      const listens = !still && (stop.kind === "noise" || stop.kind === "fire" || stop.kind === "follow" || stop.kind === "add");
      // before the first headline it is already listening: slow rings, one in flight on the very first frame
      const waits = !still && stop.kind === "start";
      if (listens || waits) {
        for (const off of [0, 0.22]) {
          const q = waits ? (((sAge + 0.4 + off * 2) % 1.25) / 1.25) : env(off, off + 0.85, sAge);
          if (q <= 0 || q >= 1) continue;
          ctx.globalAlpha = (1 - q) * 0.75;
          ctx.strokeStyle = "#ff5468";
          ctx.lineWidth = 2.2;
          roundRect(ctx, U.x - U.w * (0.5 + q * 0.5), U.y - U.h * (0.5 + q * 0.5), U.w * (1 + q), U.h * (1 + q), U.w * (0.31 + q * 0.3));
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      let gulp = 0, down = 0, up = 0;
      if (listens) {
        gulp = bump(-0.05, 0.3, sAge);
        down = bump(0, 0.4, sAge);
        up = stop.kind === "noise" ? bump(0.3, 1.0, sAge) : 0;
      }
      let lx = 0, ly = -0.35, eyes = 1;
      lx = lerp(lx, -0.45, down); ly = lerp(ly, 0.95, down);
      ly = lerp(ly, -0.95, up);
      const newP = stop.kind === "add" ? podFor[stop.ti] : null;
      const look = Tscr ? { x: Tscr.x, y: Tscr.y, k: 1 } : newP && newP.ss ? { x: newP.sx, y: newP.sy, k: bump(0.2, stop.len - 0.1, sAge) } : null;
      if (look) {
        const dx = look.x - U.x, dy = look.y - U.y, dl = Math.hypot(dx, dy) || 1;
        const k = A ? (still ? 1 : smooth(env(B.lock, B.lock + 0.2, u)) * (1 - smooth(env(A.beats.backB - 0.2, A.beats.backB + 0.2, u)))) : FU ? (still ? 1 : smooth(env(0.2, 0.5, sAge))) : smooth(clamp(look.k * 1.6, 0, 1));
        lx = lerp(lx, dx / dl, k);
        ly = lerp(ly, dy / dl, k);
      } else if (!still) {
        const bl = (time + 1.3) % 4.3;
        if (bl < 0.14) eyes = 0.32 + Math.abs(bl - 0.07) * 9;
      }
      const heat = A ? (still ? 0.6 : bump(-0.1, B.zoom[1], u)) : FU ? 0.5 * bump(0, 2, sAge) : 0;
      const gr = Math.min(U.w * 1.2, U.x - 2, W - U.x - 2);
      if (gr > 4 && fin(U.x, U.y)) {
        ctx.globalAlpha = clamp(0.32 + heat * 0.45 + gulp * 0.3, 0, 1);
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
      ctx.save();
      ctx.translate(U.x, U.y + U.h / 2);
      ctx.scale(1 + sq, 1 - sq);
      drawPod(ctx, 0, -U.h / 2, U.w, PAL.ushko.top, PAL.ushko.bot, eyes, lx, ly, false, 1.08);
      ctx.restore();

      // ---- the words on top ----
      renderTicker(time, tau, si, stop, A);
      let acted = 0;
      for (const F of fires) if (F.h != null && tau >= F.h + B.verdict) acted++;
      const nNow = countAt(tau), ck = acted + ":" + nNow;
      if (ck !== countKey) {
        countKey = ck;
        // (woken pods are not acting: until an agent acts, none has)
        countTxt.innerHTML = `<b>${fmt(nNow)}</b> theses · ${acted ? acted + " acted" : "none acted yet"}`;
        tog(countEl, "is-woke", acted > 0);
      }
      // the counter swells a little when it changes: a verdict is in, or a new thesis has landed
      const cb = still ? 0 : A ? bump(B.verdict, B.verdict + 0.5, u) : stop.kind === "add" ? bump(ADD_LAND, ADD_LAND + 0.5, sAge) : 0;
      sty(countEl, "transform", cb > 0.001 ? `scale(${(1 + 0.08 * cb).toFixed(3)})` : "");
      renderCard(A, u);
      renderTags(stop, sAge);
      renderChips(atEnd ? env(tl.E.t0 + 0.2, tl.E.t0 + 0.6, tau) * (1 - reset) : 0);
      renderClimax(FU, sAge, Tscr);
      if (hov && (!hov.vis || e >= 0.05)) setTip(null, true);
      else if (hov) placeTip();
      if (info) info.textContent = `t ${time.toFixed(2)} · τ ${tau.toFixed(2)} / ${L.toFixed(1)} · ${stop.kind} ${si} · fires ${fires.map((F) => F.h.toFixed(2)).join(", ")}${fires.some((F) => F.fh != null) ? " · follow " + fires.filter((F) => F.fh != null).map((F) => F.fh.toFixed(2)).join(", ") : ""} · end ${tl.E.t0.toFixed(2)} · ${W}×${H} · ${pods.length} pods · ${tl.stops.filter((s) => s.kind === "noise").map((s) => dayLabel(s.day)).join(", ")}${FILTER ? "" : " · no filter"}`;
    }

    function feather() {
      ctx.globalCompositeOperation = "destination-out";
      const sw = clamp(W * 0.07, 26, 54);
      edge(0, 0, sw, 0, 0, 0, sw, H);
      edge(W, 0, W - sw, 0, W - sw, 0, sw, H);
      edge(0, 0, 0, 40, 0, 0, W, 40);
      // the bottom: the field sinks into the light behind Ushko and the ticker
      const g = ctx.createLinearGradient(0, tkTop - 46, 0, tkTop + 6);
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,1)");
      ctx.fillStyle = g;
      ctx.fillRect(0, tkTop - 46, W, H - tkTop + 46);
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
      if (!fin(sx, sy, size) || size <= 0 || a <= 0.004) return;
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

    // a thesis written down: its pod arrives on the wall about twice its size, in amber rings, looks at
    // Ushko as its agent subscribes, then falls asleep and settles into its place
    function drawArrival(p, sx, sy, size, age, len, a) {
      const k = env(0.2, 0.62, age), settle = smooth(env(len - 0.5, len - 0.05, age));
      const s = size * lerp(0.6 + 1.3 * backOut(k), 1, settle);
      p.ds = s;
      if (k <= 0) return;
      for (const off of [0.25, 0.75, 1.25]) {
        const q = env(off, off + 1.0, age);
        if (q <= 0 || q >= 1) continue;
        ctx.globalAlpha = (1 - q) * 0.95 * a;
        ctx.strokeStyle = "#ffb04f";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(sx, sy, s * (0.62 + q * 1.3), 0, PI2);
        ctx.stroke();
      }
      const gs = s * 2.4;
      ctx.globalAlpha = 0.75 * smooth(k) * (1 - 0.7 * settle) * a;
      ctx.drawImage(glow("ok"), sx - gs / 2, sy - gs / 2, gs, gs);
      const eyes = 1 - smooth(env(len - 0.75, len - 0.4, age));
      const ux = U.x - sx, uy = U.y - sy, ul = Math.hypot(ux, uy) || 1;
      ctx.globalAlpha = a * smooth(k);
      drawPod(ctx, sx, sy, s, PAL.sleep.top, PAL.sleep.bot, eyes, ux / ul, uy / ul, true);
      ctx.globalAlpha = 1;
    }

    // a thin coral thread from Ushko's head out to a pod it woke
    function drawThread(p, sAge, fade) {
      if (!p.ss || fade <= 0.01) return;
      const g = out3(env(0.02, B.open[0] + p.delay + 0.16, sAge));
      if (g <= 0) return;
      const x0 = U.x, y0 = U.top + 6, x1 = p.sx, y1 = p.sy + p.ss * 0.3;
      const dx = x1 - x0, dy = y1 - y0, dl = Math.hypot(dx, dy) || 1;
      const bend = Math.min(60, dl * 0.16) * (dx > 0 ? -1 : 1);
      const qx = x0 + dx / 2 + (dy / dl) * bend, qy = y0 + dy / 2 - (dx / dl) * bend * 0.4;
      const n = 18, m = Math.max(1, Math.round(n * g));
      ctx.beginPath();
      for (let i = 0; i <= m; i++) {
        const s = i / n, a = (1 - s) * (1 - s), b = 2 * (1 - s) * s, c = s * s;
        const x = a * x0 + b * qx + c * x1, y = a * y0 + b * qy + c * y1;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.globalAlpha = 0.45 * fade;
      ctx.strokeStyle = "#ff5468";
      ctx.lineWidth = 1.3;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.globalAlpha = 1;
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

    // how the pod that acts looks at moment u: colour, eyes, size, hop
    function targetLook(size0, u, F, e) {
      const wk = still ? 1 : smooth(env(B.open[0], B.open[1] + 0.1, u));
      // a filled order: it settles amber as the camera leaves; a rejected one falls back asleep, grey, while we watch
      const fade = still ? (F.rej ? 1 : 0) : F.ok ? smooth(env(F.beats.backB - 0.75, F.beats.backB - 0.05, u)) : smooth(env(B.grey, B.grey + 0.6, u));
      // in the crowd it swells a little so the eye finds it; up close it is exactly its framed size
      const size = still ? size0 : size0 * (1 + 0.6 * wk * (1 - e) * (1 - fade));
      // it hops as the others go back to sleep: this one stays awake
      const dy = still ? 0 : -Math.sin(Math.PI * env(B.wake - 0.05, B.wake + 0.5, u)) * size * 0.42;
      return { wk, fade, size, dy };
    }
    // its light, drawn before the feather and never wider than its distance to the nearest edge
    function drawShine(T, u, F, e) {
      if (!fin(T.x, T.y, T.s)) return;
      const lk = F ? targetLook(T.s, u, F, e) : { wk: 1, fade: 0, size: T.s * (1 + 0.5 * e), dy: 0 };
      const shine = lk.wk * (1 - lk.fade) * (F ? 1 : e);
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

    // the one pod that acts, drawn as vectors so it stays crisp however close the camera gets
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
      const toCard = still ? 1 : smooth(env(B.card[0], B.card[1], u));
      const ux = U.x - sx, uy = U.y - sy, ul = Math.hypot(ux, uy) || 1;
      const lx = lerp(ux / ul, mode === "side" ? 0.95 : 0, toCard), ly = lerp(uy / ul, mode === "side" ? 0.05 : 0.95, toCard);
      ctx.globalAlpha = Math.max(a, e);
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

    // the follow-up: the pod that acted wakes again (eyes open), hops, and rings in amber
    function drawCameTrue(T, F, sAge) {
      const hop = still ? 0 : -Math.sin(Math.PI * env(FB.hop[0], FB.hop[1], sAge)) * T.s * 0.32;
      const size = T.s * (1 + (still ? 0 : 0.12 * bump(FB.hop[0], FB.hop[1], sAge)));
      const open = still ? 1 : smooth(env(B.open[0], B.open[1], sAge));
      if (!still) {
        for (const off of [0.15, 0.6, 1.05, 1.6]) {
          const q = env(off, off + 1.2, sAge);
          if (q <= 0 || q >= 1) continue;
          ctx.globalAlpha = (1 - q) * 0.9;
          ctx.strokeStyle = "#ffb04f";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(T.x, T.y, size * (0.66 + q * 1.4), 0, PI2);
          ctx.stroke();
        }
      }
      const gs = size * 2.6;
      ctx.globalAlpha = 0.8;
      ctx.drawImage(glow("ok"), T.x - gs / 2, T.y + hop - gs / 2, gs, gs);
      ctx.globalAlpha = 1;
      drawPod(ctx, T.x, T.y + hop, size, PAL.awake.top, PAL.awake.bot, open, 0, -0.6, true);
      drawBadge(T.x, T.y + hop, size, F.ok, 1, 1);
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

    // ---- the ticker: the date, the headline, and what happened ----
    function setLine(ln, key, s, inP, outP, v) {
      if (!s || !s.lt) { sty(ln.el, "opacity", "0"); ln.key = null; return; }
      if (v && s.lt.subV) key += ":v";
      if (ln.key !== key) {
        ln.key = key;
        ln.el.className = "w-line" + (s.lt.cls ? " " + s.lt.cls : "");
        ln.el.__ws = {};
        ln.hl.innerHTML = escHy(s.lt.hl);
        ln.sub.innerHTML = v && s.lt.subV ? s.lt.subV : s.lt.sub;
      }
      sty(ln.el, "opacity", (inP * (1 - outP)).toFixed(3));
      sty(ln.el, "transform", `translateY(${((1 - inP) * 14 - outP * 14).toFixed(1)}px)`);
    }
    function renderTicker(time, tau, si, stop, A) {
      const loop = Math.floor(time / tl.L), n = tl.stops.length;
      // the still frame of a fire with a follow-up shows the follow-up's news
      let s = stop, idx = loop * n + si;
      if (still && A && A.follow) { s = tl.stops.find((x) => x.kind === "follow" && x.F === A) || stop; idx = -9; }
      const age = still ? 9 : tau - stop.t0;
      const cur = lines[((idx % 2) + 2) % 2], prev = lines[(((idx - 1) % 2) + 2) % 2];
      const ps = si > 0 ? tl.stops[si - 1] : time >= tl.L ? tl.stops[n - 1] : null;
      // the old line leaves, then the new one comes in; the date pill changes with it, so it always shows the day
      // of the headline on screen. A fire's line adds what came of it at the verdict, with the counter.
      setLine(cur, idx, s, s.kind === "start" && time < tl.L ? 1 : out3(env(SNAP, SNAP + 0.26, age)), 0, s.kind === "fire" && age >= B.verdict);
      setLine(prev, idx - 1, still || age > SNAP + 0.02 ? null : ps, 1, smooth(env(0, SNAP, age)));
      const d = ps && !still && age < SNAP ? ps : s;
      const label = dateText(d);
      if (label !== dateKey) { dateKey = label; dateEl.textContent = label; }
      tog(dateEl, "is-hot", d.kind === "fire" || d.kind === "follow");
    }

    // ---- the labels ----
    // (pw: the width that decides where it sits, the one it ends at; while it changes size it grows from that place)
    function placeTag(g, p, a, lift, pl, size, pw) {
      pl = pl || PLACES[0];
      const ps = size || p.ss, w0 = pw || g.w;
      const x = clamp(p.sx - w0 / 2 + pl.dx * w0, 10, W - 10 - Math.max(w0, g.w));
      let below = pl.below, y = below ? p.sy + ps * 0.56 + 9 : p.sy - ps * 0.56 - g.h - 9;
      if (!below && y < topBand + 6) { below = true; y = p.sy + ps * 0.56 + 9; }
      y = clamp(y, 8, tkTop - 20 - g.h);
      tog(g.el, "is-below", below);
      const tx = clamp(p.sx - x, 14, g.w - 14).toFixed(0) + "px";
      if (g.tx !== tx) { g.tx = tx; g.el.style.setProperty("--w-tx", tx); }
      sty(g.el, "opacity", a.toFixed(3));
      sty(g.el, "transform", `translate(${x.toFixed(1)}px, ${(y + (1 - a) * (lift || 4)).toFixed(1)}px)`);
    }
    // A label's size with only one of its second lines showing ("m-w": wakes on …, "m-k": what it concluded), as wide
    // as its longest line when the words wrap, not the room it was given.
    function tagBox(g, cls) {
      tog(g.el, cls, true);
      sty(g.el, "width", "");
      sty(g.el, "height", "");
      const cs = getComputedStyle(g.el), px = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      let w = g.el.offsetWidth, h = g.el.offsetHeight;
      const parts = [g.txt.querySelector(".w-tg-t"), cls === "m-k" ? g.kl : g.wl].filter(Boolean);
      const rects = (el) => { const r = document.createRange(); r.selectNodeContents(el); return Array.from(r.getClientRects()).filter((x) => x.width > 0); };
      const rows = () => parts.map((el) => new Set(rects(el).map((x) => Math.round(x.top))).size).join();
      if (document.createRange) {
        const left = g.txt.getBoundingClientRect().left;
        const right = Math.max(...parts.map((el) => Math.max(...rects(el).map((x) => x.right))));
        const fit = Math.ceil(right - left + 1 + px);
        if (isFinite(fit) && fit < w - 1) {
          const before = rows();
          sty(g.el, "width", fit + "px");
          if (rows() === before) { w = fit; h = g.el.offsetHeight; } else sty(g.el, "width", "");
        }
      }
      tog(g.el, cls, false);
      return { w, h, px };
    }
    function renderTags(stop, sAge) {
      const list = still ? [] : stop.tags || [];
      tags.forEach((g, i) => {
        const it = list[i];
        let a = 0;
        if (it && it.p.ss) {
          if (stop.kind === "start") a = 1 - env(stop.len - 0.25, stop.len - 0.02, sAge);
          else if (stop.kind === "add") a = env(0.5, 0.75, sAge) * (1 - env(stop.len - 0.3, stop.len - 0.05, sAge));
          else a = env(0.18, 0.4, sAge) * (1 - env(stop.len - 0.16, stop.len - 0.02, sAge));
        }
        if (a <= 0.01) { if (g.key !== null) { g.key = null; hide(g.el); } return; }
        const key = stop.t0 + ":" + it.ti;
        if (g.key !== key) {
          g.key = key;
          const T = theses[it.ti];
          tog(g.el, "is-new", !!it.isNew);
          g.el.style.maxWidth = tagMaxW() + "px";
          sty(g.el, "width", "");
          sty(g.el, "height", "");
          // (a belief, not a headline: the same small "Thesis" tag as on the card of the agent that acts)
          g.txt.innerHTML = it.isNew ? '<span class="w-tg-new">New</span>'
            : `<span class="w-tg-t"><b class="w-tg-b">Thesis</b>${escHy(T.thesis)}</span><span class="w-tg-2"><span class="w-tg-w">wakes on ${escHy(watchOf(it.ti))}</span>` +
              (it.take ? `<span class="w-tg-k">${takeHTML(it.take)}</span>` : "") + "</span>";
          g.wl = g.txt.querySelector(".w-tg-w");
          g.kl = g.txt.querySelector(".w-tg-k");
          sty(g.el, "visibility", "visible");
          g.A = g.B = null;
          if (g.kl) {
            g.A = tagBox(g, "m-w");
            g.B = tagBox(g, "m-k");
            // (what it concluded keeps the lines it ends with while the bubble grows to it)
            g.kl.style.width = Math.max(0, g.B.w - g.B.px) + "px";
          }
          g.w = g.el.offsetWidth;
          g.h = g.el.offsetHeight;
        }
        // an agent that acts later: as it closes its eyes, its label says what it concluded
        let pw = 0;
        if (g.kl) {
          const o = smooth(env(TAKE.out[0], TAKE.out[1], sAge)), k = smooth(env(TAKE.size[0], TAKE.size[1], sAge)), q = smooth(env(TAKE.in[0], TAKE.in[1], sAge));
          sty(g.wl, "opacity", (1 - o).toFixed(3));
          sty(g.kl, "opacity", q.toFixed(3));
          g.w = lerp(g.A.w, g.B.w, k);
          g.h = lerp(g.A.h, g.B.h, k);
          sty(g.el, "width", g.w.toFixed(1) + "px");
          sty(g.el, "height", g.h.toFixed(1) + "px");
          pw = g.B.w;
        }
        sty(g.el, "visibility", "visible");
        placeTag(g, it.p, a, it.isNew ? 8 : 4, it.pl, it.isNew ? it.p.ds : 0, pw);
      });
    }
    // the end of the year: a small label on each pod that acted, under it, or over it when under it would run into
    // the ticker or come near another pod that acted (where it would read as that pod's label). Decided once per
    // layout, from where the pods rest, so a label never flips while the field sways.
    function chipAbove(c) {
      const p = c.F.pod, s = (S * FL) / p.z;
      const box = (y) => { const x0 = clamp(p.bx - c.w / 2, 8, W - 8 - c.w); return { x0, x1: x0 + c.w, y0: y, y1: y + c.h }; };
      const clash = (r) => fires.some((G) => {
        const q = G.pod;
        if (!q || G === c.F) return false;
        const qs = (S * FL) / q.z, br = Math.max(7, qs * 0.21) + 2;
        return overlaps(r, { x0: q.bx - qs * 0.62, x1: q.bx + qs * 0.42 + br, y0: q.by - qs * 0.38 - br, y1: q.by + qs * 0.56 }, 20);
      });
      const yb = p.by + s * 0.62 + 6, ya = p.by - s * 0.62 - 6 - c.h;
      const fitsB = yb + c.h <= tkTop - 16, fitsA = ya >= topBand + 4;
      if (fitsB && !clash(box(yb))) return false;
      if (fitsA && !clash(box(ya))) return true;
      return !fitsB;
    }
    function renderChips(a) {
      chips.forEach((c) => {
        const p = c.F.pod;
        if (!(a > 0.01 && p && p.ss)) { hide(c.el); return; }
        sty(c.el, "visibility", "visible");
        if (!c.w) { c.w = c.el.offsetWidth; c.h = c.el.offsetHeight; c.above = chipAbove(c); }
        const x = clamp(p.sx - c.w / 2, 8, W - 8 - c.w);
        const y = c.above ? p.sy - p.ss * 0.62 - 6 - c.h : p.sy + p.ss * 0.62 + 6;
        sty(c.el, "opacity", a.toFixed(3));
        sty(c.el, "transform", `translate(${x.toFixed(1)}px, ${(y + (1 - a) * 6).toFixed(1)}px)`);
      });
    }
    // the follow-up: "Came true" under the pod, and the stamp over the scene
    function renderClimax(FU, sAge, Tscr) {
      const ca = FU && Tscr ? (still ? 1 : env(FB.chip[0], FB.chip[1], sAge) * (1 - env(FB.out[0], FB.out[0] + 0.3, sAge))) : 0;
      if (ca <= 0.01) hide(trueChip.el);
      else {
        if (trueChip.key !== FU) { trueChip.key = FU; trueChip.el.innerHTML = trueChipHTML(FU); }
        const b = FU.chipBox;
        sty(trueChip.el, "visibility", "visible");
        sty(trueChip.el, "opacity", ca.toFixed(3));
        sty(trueChip.el, "transform", `translate(${b.x.toFixed(1)}px, ${(b.y + (1 - ca) * 8).toFixed(1)}px)`);
      }
      const sa = FU ? (still ? 1 : smooth(env(FB.stamp[0], FB.stamp[1], sAge)) * (1 - smooth(env(FB.out[0], FB.out[0] + 0.3, sAge)))) : 0;
      if (sa <= 0.01) { hide(stampEl); return; }
      if (stampKey !== FU) {
        stampKey = FU;
        stampEl.classList.toggle("is-tight", !!FU.stampTight);
        stampEl.querySelector(".w-stamp-k").textContent = stampKicker(FU);
        stampEl.querySelector(".w-stamp-b").innerHTML = stampBig(FU);
      }
      const b = FU.stampBox, sc = 0.9 + 0.1 * backOut(clamp(sa, 0, 1));
      sty(stampEl, "visibility", "visible");
      sty(stampEl, "opacity", sa.toFixed(3));
      sty(stampEl, "transform", `translate(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px) scale(${sc.toFixed(4)})`);
    }

    // ---- the cards ----
    function verdictText(F) {
      const f = F.f;
      const out = stripMark(f.outcome || (F.rej ? "Nothing sent" : "Filled"));
      const first = out.split(" · ")[0];
      if (F.kind === "no" || F.rej) return `Risk engine: ${stripMark(f.verdict) || "rejected"} · ${lcFirst(first)}`;
      if (F.kind === "warn") {
        const m = /(\d[\d,]*\s*→\s*\d[\d,]*)/.exec(f.verdict || "");
        return `Risk engine resized it${m ? ": " + m[1] : ""} · ${lcFirst(first.split(" ")[0])}`;
      }
      // (every verdict names the risk engine; the stop-loss and take-profit are the page's to explain)
      return `Risk engine: ${stripMark(f.verdict) || "within limits"} · ${lcFirst(first.split(" ")[0])}`;
    }
    // the card: the thesis; the earlier wake-ups, each "not yet" (on phones, just their dates); why it acts
    // now; the order it proposed; the risk engine's verdict. (The ticker under it carries the date and the news.)
    function buildCard(F) {
      const T = theses[F.ti], f = F.f, ws = F.wakes.slice(-3), fu = F.follow;
      const ce = document.createElement("div");
      ce.className = "w-card";
      const row = (w) => `<li><span class="w-ld">${esc(w.date)}</span><span class="w-lh">${escHy(w.short || w.headline)}</span><span class="w-ln">not yet</span></li>`;
      ce.innerHTML =
        `<p class="w-th"><b>Thesis</b>${escHy(T.thesis)}</p>` +
        (ws.length ? `<ol class="w-log">${ws.map(row).join("")}</ol><p class="w-logn">${ws.map((w) => `<span class="w-ld">${esc(w.date)}</span>`).join("\u00a0· ")}: not\u00a0yet</p>` : "") +
        `<p class="w-now"><span class="w-ld">${esc(f.date)}</span><span>${takeHTML(f.take || "Now")}</span></p>` +
        `<p class="w-act"><b>→</b> <span>${esc(orderOf(F))}</span></p>` +
        `<p class="w-vd is-${F.rej ? "no" : F.kind}"><i>${ICON[F.rej ? "no" : F.kind]}</i><span>${verdictHTML(verdictText(F))}</span></p>` +
        (fu ? `<p class="w-true"><i>${ICON.ok}</i><span><b>Came true</b> ${fu.hours ? esc(fu.hours) + " later" : esc(fu.date)}</span></p>` : "");
      return { el: ce, vd: ce.querySelector(".w-vd"), vdi: ce.querySelector(".w-vd i"), on: false };
    }
    function renderCard(A, u) {
      fires.forEach((F) => { if (F !== A && F.card.on) { F.card.on = false; hide(F.card.el); } });
      if (!A) return;
      const c = A.card, ce = c.el, bx = A.box, bt = A.beats;
      if (!still && !(u >= B.card[0] && u < bt.foldB)) { if (c.on) { c.on = false; hide(ce); } return; }
      if (!c.on) {
        c.on = true;
        sty(ce, "visibility", "visible");
        sty(ce, "left", bx.left.toFixed(1) + "px");
        sty(ce, "top", bx.top.toFixed(1) + "px");
        if (mode === "side") {
          ce.style.setProperty("--w-tail", bx.tail.toFixed(1) + "px");
          sty(ce, "transformOrigin", `0 ${bx.tail.toFixed(1)}px`);
        } else {
          ce.style.setProperty("--w-tailx", bx.tailx.toFixed(1) + "px");
          sty(ce, "transformOrigin", `${bx.tailx.toFixed(1)}px 0`);
        }
      }
      // it opens out of the pod and folds back toward it, quickly and whole (never a see-through ghost)
      const open = still ? 1 : backOut(env(B.card[0], B.card[1], u)), close = still ? 0 : smooth(env(bt.fold, bt.foldB, u));
      const s = (0.88 + 0.12 * open) * (1 - 0.06 * close);
      const vis = still ? 1 : env(B.card[0], B.card[0] + 0.2, u) * (1 - close);
      const tx = mode === "side" ? -18 * close : 0, ty = mode === "side" ? 0 : -14 * close;
      sty(ce, "opacity", vis.toFixed(3));
      sty(ce, "transform", `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${s.toFixed(4)})`);
      // the risk engine's verdict lands a beat after the card
      const vq = still ? 1 : smooth(env(B.verdict, B.verdict + 0.3, u));
      sty(c.vd, "opacity", vq.toFixed(3));
      sty(c.vd, "transform", `translateY(${((1 - vq) * 6).toFixed(1)}px)`);
      sty(c.vdi, "transform", `scale(${(still ? 1 : 0.4 + 0.6 * backOut(env(B.verdict + 0.05, B.verdict + 0.4, u))).toFixed(3)})`);
      // a rejected order: the card goes cold, the pod falls back asleep
      tog(ce, "is-dead", A.rej && (still || u >= B.grey + 0.25));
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
        // (what it watches, and what it leans toward if it acts, on two lines: the news is never the trade)
        tip.innerHTML = `<span class="w-tip-tag">${esc(T.tag || "Thesis")}</span>${escHy(T.thesis)}<span class="w-tip-w">wakes on ${escHy(watchOf(p.ti))}</span>` +
          (T.then ? `<span class="w-tip-w">if it acts: <b>${esc(T.then)}</b></span>` : "");
        tipFor = p;
        tipW = tip.offsetWidth;
        tipH = tip.offsetHeight;
        placeTip();
        tip.classList.add("is-on");
      }
      if (!quiet && !raf) render(t);
    }
    let tipX = 0, tipY = 0, tipOff = null, offBox = null;
    function placeTip() {
      if (!tipFor) return;
      const p = tipFor;
      const x = clamp(p.sx - tipW / 2, 8, W - tipW - 8);
      let y = p.sy - p.ss * 0.6 - tipH - 8;
      if (y < 8) y = p.sy + p.ss * 0.6 + 8;
      y = clamp(y, 8, Math.max(8, tkTop - 20 - tipH));
      tipX = x; tipY = y;
      sty(tip, "transform", `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`);
    }
    // The label can be hovered: while the pointer is on it (or crossing the gap to it) it stays, rather than
    // swapping to a pod under it. Escape hides it, and it stays hidden until the pointer leaves that pod and the
    // place where the label was.
    const inBox = (b, x, y) => !!b && x > b.x - 10 && x < b.x + b.w + 10 && y > b.y - 10 && y < b.y + b.h + 10;
    const onMove = (ev) => {
      if (ev.pointerType !== "mouse") return;
      const r = scene.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      if (offBox && !inBox(offBox, x, y)) offBox = null;
      if (!(tipFor && inBox({ x: tipX, y: tipY, w: tipW, h: tipH }, x, y))) {
        const p = pick(ev);
        if (p !== tipOff && !offBox) { tipOff = null; setTip(p); }
        else if (p !== tipOff && offBox) setTip(null);
      }
      par.tx = clamp(((ev.clientX - r.left) / r.width - 0.5) * 2, -1, 1);
      par.ty = clamp(((ev.clientY - r.top) / r.height - 0.5) * 2, -1, 1);
    };
    const onLeave = (ev) => { if (ev.pointerType === "mouse") { tipOff = offBox = null; setTip(null); par.tx = par.ty = 0; } };
    const onDown = (ev) => { if (ev.pointerType !== "mouse") { const p = pick(ev); setTip(p === hov ? null : p); } };
    const onKey = (ev) => {
      if ((ev.key !== "Escape" && ev.key !== "Esc") || !hov) return;
      tipOff = hov;
      offBox = { x: tipX, y: tipY, w: tipW, h: tipH };
      setTip(null);
    };
    scene.addEventListener("pointermove", onMove);
    scene.addEventListener("pointerleave", onLeave);
    scene.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);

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
      // 60 fps while the camera moves; 30 fps for the slow sway, the blinks and the threads
      if (busy || ts - lastDraw > 30) { lastDraw = ts; render(t); }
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
    // the still frame (reduced motion): the fire with a follow-up (its card, and that it came true),
    // or the one asked for; the share image freezes on the follow-up itself
    const stillDefault = () => startFire || fires.find((F) => F.follow) || fires[fires.length - 1] || null;
    function stillTime(F) {
      if (!F) return 0.5;
      if (forceStill === "climax" && F.follow && F.fh != null) return F.fh + 2.6;
      return F.h + STILL_U;
    }
    function setStill() {
      const was = still;
      still = !!forceStill || !!(mq && mq.matches);
      root.classList.toggle("is-still", still);
      if (still) {
        stillF = stillF || (forceStill === "climax" ? fires.find((F) => F.follow) || stillDefault() : stillDefault());
        t = stillTime(stillF);
      }
      if (was !== still) layout(true);
      scene.setAttribute("aria-label", sceneLabel());
      tags.forEach((g) => { g.key = null; });
      sync();
      render(t);
    }
    btn.addEventListener("click", () => { userPaused = !userPaused; setButton(); sync(); });
    const onVis = () => { tabHidden = !!document.hidden; sync(); };
    document.addEventListener("visibilitychange", onVis);
    const io = "IntersectionObserver" in window ? new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; sync(); }) : null;
    if (io) io.observe(root);
    const ro = "ResizeObserver" in window ? new ResizeObserver(() => { if (layout()) render(t); }) : null;
    if (ro) ro.observe(scene);
    const onMq = () => setStill();
    if (mq) { if (mq.addEventListener) mq.addEventListener("change", onMq); else if (mq.addListener) mq.addListener(onMq); }
    // the web fonts have arrived (and any face that arrives later): measure the words again, labels sized to their text included
    const onFonts = () => { if (!root.isConnected) return; layout(true, true); if (tipFor) { tipW = tip.offsetWidth; tipH = tip.offsetHeight; } if (!raf) render(t); };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(onFonts);
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener("loadingdone", onFonts);

    layout();
    setButton();
    if (startFire) t = startFire.h - 0.45;
    if (freezeT != null) t = freezeT;
    setStill();
    if (tipN != null) setTip(pods[tipN % pods.length]);

    return {
      pause() { userPaused = true; setButton(); sync(); },
      play() { userPaused = false; setButton(); sync(); },
      destroy() {
        userPaused = true;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        if (io) io.disconnect();
        if (ro) ro.disconnect();
        document.removeEventListener("visibilitychange", onVis);
        if (mq) { if (mq.removeEventListener) mq.removeEventListener("change", onMq); else if (mq.removeListener) mq.removeListener(onMq); }
        scene.removeEventListener("pointermove", onMove);
        scene.removeEventListener("pointerleave", onLeave);
        scene.removeEventListener("pointerdown", onDown);
        document.removeEventListener("keydown", onKey);
        if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener("loadingdone", onFonts);
        root.remove();
      },
    };
  }

  window.UshkoWall = { mount };

  function auto() {
    document.querySelectorAll("[data-wall-mount]").forEach((el) => {
      if (el.__ushkoWall) return;
      el.__ushkoWall = mount(el, { theses: window.USHKO_THESES, fires: window.USHKO_FIRES, noise: window.USHKO_NOISE, asOf: window.USHKO_ASOF, still: el.getAttribute("data-wall-still") || "" });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", auto);
  else auto();
})();
