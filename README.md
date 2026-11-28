# Storms – Stronger & Wetter: published files

To be published to `thomassie/storms` (GitHub Pages) by `.github/scripts/publish-pages.sh`. Embed: see
`HANDOVER-storms.md` in the repository root.

| File | What it is |
|---|---|
| `index.html` | Standalone page |
| `embed-example.html` | The page inside a stand-in host page with hostile styles and a fixed header (test only, noindex) |
| `stm.js`, `stm.css` | The page: lead, what a tropical cyclone is, the record (world map of tracks), year by year, wind and pressure, what has changed, what makes a storm a disaster (drawing, storm table, who loses what), climate change in single storms, with more warming, six storms, sources and method |
| `scrolly.js`, `theme.css`, `block3d.js`, `locator.js`, `world-50m.json` | Shared code, copied from `site/_shared/` by `tools/sync_shared.py` (`block3d.js` and `locator.js` are not used by this page) |
| `tracks/tracks.json` | Six-hourly positions and strength of every storm since 1980 (IBTrACS; `pipeline/stm/tracks.py`). An asset, not a database export: too large |
| `img/<case>_satellite.jpg`, `img/<case>_impact.jpg` | Two pictures per storm case, cropped to one format (`pipeline/stm/images.py`); credit and licence in `data/case_images.json` |
| `data/dataset.json`, `basins.json`, `seasons.json`, `storms.json`, `pairs.json` | The track archive's citation and coverage; ocean basins and what storms are called there; counts per season and basin; one row per storm; wind against pressure |
| `data/findings.json`, `references.json` | What has changed and what is projected, each with the assessment's sentence (IPCC AR6, Knutson et al.); quoted reference sentences |
| `data/impacts.json`, `quotes.json` | 18 storms from official reports: landfall, wind, water, rain, deaths, damage (also in dollars of a base year); sentences from the reports |
| `data/loss_facts.json`, `damage_shares.json` | Published findings on losses and deaths by the wealth of the country (WMO, IPCC, Swiss Re), each with its sentence; damage of each storm as a share of the GDP of the economy struck (World Bank) |
| `data/attributions.json`, `attribution_tracks.json`, `projections.json` | Attribution findings per storm with the study's own sentence; every fix of the track of those storms; projected changes per level of warming |
| `data/cases.json`, `case_facts.json`, `case_tracks.json`, `case_images.json` | The six storm cases: titles, sourced facts, every fix of the track, the pictures |
| `data/meta.json` | Export time (`generated_at`) |
| `og.png`, `figure-light.png`, `figure-dark.png` | Link preview and series figures (`tools/og/storms.mjs`) |

Every number in the page's text is computed from these files. No tracking, no cookies, no storage; nothing the reader
does is sent anywhere.
