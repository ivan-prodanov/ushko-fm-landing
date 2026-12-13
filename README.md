# ushko.fm — landing page

The landing page of ushko.fm, a design for a trading harness. You write down every thesis you
hold ("If X, do Y"), and each one gets an agent that sleeps until the news concerns it. Ushko
watches the news for all of them at once and wakes the agent whose moment has come; that agent
decides, and any order it proposes goes through a risk engine with hard limits before it reaches
the broker. The page tells this in one full-screen scene, then one short section under it:

1. An intro, once per visit (about 11 seconds): one agent and its thesis, then a second, then
   hundreds, with the three lines "You already know what you'd do. / You just don't know when. /
   Ushko does." A click, a tap or Escape skips it; "Replay intro" plays it again.
2. Then a replay of 2026's real headlines, on a loop: new theses drop in as they are written down,
   and three times in the year one agent wakes, proposes an order, and the risk engine passes,
   resizes or stops it.
3. Under the scene ("How it stays safe", reached by scrolling or by the cue at the foot of the
   scene): the path a headline takes (News, Ushko, Agent, Risk engine, Broker), the three rules
   tied to the parts they are about (code decides when agents wake; agents never touch the broker;
   everything is recorded and trust is earned), and a footer with the disclaimers again.

A static site: plain HTML, CSS and JavaScript, with no build step and no server behind it.

| File                  | What it is                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------- |
| `index.html`          | The page: the wordmark, the message, the scene, the disclaimer line, the section under it    |
| `how.css`             | The section under the scene ("How it stays safe") and the footer; the scroll cue's style    |
| `wall.js`, `wall.css` | The scene: the intro and the year's replay, drawn on one canvas with text laid over it      |
| `theses.js`           | The theses, the three fires and the replayed 2026 headlines: edit this to change them       |
| `og.png`              | The share card (1200 × 630): the message beside the Nvidia moment, captured by hand          |
| `.nojekyll`           | Tells GitHub Pages to serve the files as they are                                           |
| `CNAME`               | The custom domain GitHub Pages serves the site at                                           |

The header of `theses.js` describes its three lists (`USHKO_THESES`, `USHKO_FIRES`,
`USHKO_NOISE`) and every field. The intro opens on the theses of the first two fires.

The scene can be frozen at any moment for checking: `?debug&t=SECONDS` (counted from the start
of the intro), `?skip` starts right after the intro, and `?fire=N` starts just before the Nth fire.
With reduced motion there is no intro and no movement: the message sits over a still frame.

`og.png` is not drawn from `theses.js`: when the Nvidia fire changes, capture it again (the
scene at 1200 × 630 with reduced motion and `?fire=3`) and update `og:image:alt` in `index.html`.

The page loads its fonts from Google Fonts.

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
