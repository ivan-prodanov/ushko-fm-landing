# ushko.fm — landing page

The landing page of ushko.fm, a design for a trading harness: you write down every thesis you
hold, and each thesis gets an agent that asks Ushko for news on its subject (“Nvidia news”).
Ushko is plain code: when such news arrives it wakes the agents that asked for it, and only
those, with exactly that news. Most times an agent reads it and goes back to sleep. When the
evidence lines up, it proposes an order, and a risk engine with hard limits accepts it, resizes it
or rejects it. A static site: plain HTML, CSS and JavaScript, with no build step and no server
behind it.

| File                  | What it is                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| `index.html`          | The page                                                                                        |
| `landing.css`         | Its styles                                                                                      |
| `landing.js`          | The thesis counts, the “one year” animation, the worked example, the list of theses, the header |
| `wall.js`, `wall.css` | The hero animation                                                                              |
| `theses.js`           | The theses, the three fires and the replayed 2026 headlines: edit this to change them           |
| `og.png`              | The share card (1200 × 630): the hero frozen on its climax, captured by hand (see below)        |
| `.nojekyll`           | Tells GitHub Pages to serve the files as they are                                               |
| `CNAME`               | The custom domain GitHub Pages serves the site at                                               |

`theses.js` is a classic script that defines three lists and a date; the page reads them and
counts the theses itself. Every field below is required unless it says optional:

- `USHKO_THESES`: every thesis, as `{ id, tag, thesis, watch, topics, then }`. `thesis` is the
  belief (“Jensen Huang returns as Nvidia CEO”); `watch` is what its agent asked Ushko for, in
  words (“Nvidia news”); `topics` are the structured tags that stand for it (`["NVDA"]`); `then`
  is what the agent leans toward if it acts (“buy NVDA”). `added` (and `addedTime`) is
  optional: the day it was written down. A `watch` that starts with a generic word (“Tariff
  news”) is lowercased mid-sentence; the list of those words is `softWatch` in both `landing.js`
  and `wall.js`, so a new generic first word goes in both.
- `USHKO_NOISE`: the real 2026 headlines, in date order, as `{ date, time?, headline, topics, pick? }`.
  Each one wakes exactly the theses that share one of its topics, the way Ushko would. `pick: true`
  shows it in the hero’s replay (the hero shows only picked items, plus the ones it must); every
  item counts in the wake-up totals.
- `USHKO_FIRES`: the three times an agent acted, in date order. Each names its thesis by id and
  carries the headline it acted on, its earlier wake-ups (`wakes`, each with the agent's one-line
  “not yet”), the order it proposed, the risk engine's verdict and the outcome. `wakes` must be
  exactly the noise items that share the thesis's topics before the fire.
- `USHKO_ASOF`: the last day the news covers (“Dec 12”). The hero's replay and the “one year”
  lane end there, as “2026 so far”; move it on when you add news.

The header of `theses.js` lists the topic vocabulary and the full rules.

Some things are not read from `theses.js` and need a hand when the fires change: `og.png` (a
still of the hero on the last fire’s follow-up, at 1200 × 630) and its description in
`og:image:alt` in `index.html`, and the static fallback copy in `index.html` that the scripts
replace (the worked example and the year’s numbers), which is what shows without JavaScript.

The page also loads its fonts from Google Fonts. Without JavaScript it still reads in full,
except for the list of theses and the animations (the hero shows a still picture instead).

## Publish on GitHub Pages

1. Push this folder to a GitHub repository, with these files at the repository root.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**, pick the branch
   (for example `main`) and the `/ (root)` folder, and save.

The site appears at `https://<owner>.github.io/<repository>/` a minute or so later. Every path in
the page is relative, so it works there as well as on a custom domain.

## Run it locally

Serve the folder with any static file server, for example:

```powershell
npx serve
```

Then open the address it prints. Opening `index.html` straight from disk mostly works too, but a
static server is closer to how GitHub Pages serves it.
