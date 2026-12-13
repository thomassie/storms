/* Storms – Stronger & Wetter: tropical cyclones since 1980, what has changed, and what has not.

   <div id="storms"> options:
     data-base        where data/ and tracks/ live (default: this page's folder)
     data-header      "false" hides the page's own title (the host page has one)
     data-layout      "standalone" adds the page's own width and gutters
     data-sticky-top  height in px of a fixed header on the host page
   Every number in the text comes from data/*.json (exported from MotherDuck marts by pipeline/run.py). The map's
   geometry is tracks/tracks.json (pipeline/stm/tracks.py, from IBTrACS) and world-50m.json (Natural Earth).
   Wind is the 1-minute sustained wind of the US agencies. Trend statements are the IPCC's, quoted word for word
   from data/findings.json; the charts show our counts from the track record and draw no trend line. */
(function () {
  'use strict';
  const root = document.getElementById('storms');
  if (!root) return;
  const base = root.dataset.base || '';
  root.classList.add('stm');
  root.style.setProperty('--sticky-top', (parseFloat(root.dataset.stickyTop || '0') || 0) + 'px');

  // A link within the page must land on its target at the first click, also when charts and maps above the target are
  // drawn only while the page scrolls past them and push it down: once scrolling has stopped, the position is corrected.
  root.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#"]'), t = a && document.getElementById(a.getAttribute('href').slice(1));
    if (!t || !root.contains(t)) return;
    let last = null, still = 0, tries = 0, ticks = 0, stop = false;
    const quit = () => { stop = true; };
    ['wheel', 'touchstart', 'keydown'].forEach((ev) => window.addEventListener(ev, quit, { once: true, passive: true }));
    const check = () => {
      if (stop || ++ticks > 600) return;
      const top = t.getBoundingClientRect().top;
      still = top === last ? still + 1 : 0; last = top;
      if (still >= 8) {
        const want = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + (parseFloat(getComputedStyle(t).scrollMarginTop) || 0);
        const atEnd = Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
        if (Math.abs(top - want) <= 2 || (top > want && atEnd) || ++tries > 4) return;
        t.scrollIntoView({ behavior: 'instant', block: 'start' }); still = 0;
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = (v, d = 0) => (v == null || !Number.isFinite(v) ? '–' : d3.format(`,.${d}f`)(v));
  const pct = (v, d = 0) => fmt(v * 100, d) + '%';
  const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Strength classes of the graphics: by the storm's (or the fix's) Saffir-Simpson category. 0 = tropical storm (34-63 kt).
  const CLASSES = [{ k: 0, label: 'Tropical storm' }, { k: 1, label: 'Category 1–2' }, { k: 2, label: 'Category 3' }, { k: 3, label: 'Category 4–5' }];
  const classOf = (cat) => (cat <= 0 ? 0 : cat <= 2 ? 1 : cat === 3 ? 2 : 3);
  const CAT_NAME = (c) => (c <= 0 ? 'Tropical storm' : `Category ${c}`);
  const KMH = 1.852;

  const files = ['dataset', 'basins', 'seasons', 'storms', 'findings', 'pairs', 'references', 'impacts', 'quotes', 'projections', 'attributions', 'attribution_tracks', 'cases', 'case_facts', 'case_tracks', 'case_images', 'loss_facts', 'damage_shares', 'meta'];
  Promise.all(files.map((f) => fetch(`${base}data/${f}.json`).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.json(); })))
    .then((d) => build(...d))
    .catch((e) => { root.innerHTML = `<p class="stm-note">The data could not be loaded (${esc(e.message)}).</p>`; });

  function build(dataset, basins, seasons, storms, findings, pairs, references, impacts, quotes, projections, attributions, attributionTracks, cases, caseFacts, caseTracks, caseImages, lossFacts, damageShares, meta) {
    // ---------- data helpers ----------
    const DS = dataset[0];
    const Y0 = DS.first_season, Y1 = DS.last_full_season;
    const B = new Map(basins.map((b) => [b.basin, b]));
    const SEAS = d3.group(seasons, (r) => r.b);
    SEAS.forEach((a) => a.sort((p, q) => p.y - q.y));
    const world = SEAS.get('ALL');
    const years = world.map((r) => r.y);
    // A smoothed course: local linear regression (loess) with tricube weights over the nearest `share` of the points.
    const SMOOTH = 0.6;
    const loess = (xs, ys, share = SMOOTH) => xs.map((x0) => {
      const k = Math.max(3, Math.ceil(share * xs.length)), dist = xs.map((x) => Math.abs(x - x0)), far = [...dist].sort((a, b) => a - b)[k - 1] || 1;
      let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      xs.forEach((x, i) => { const u = dist[i] / far; if (u >= 1) return; const w = (1 - u ** 3) ** 3; sw += w; sx += w * x; sy += w * ys[i]; sxx += w * x * x; sxy += w * x * ys[i]; });
      const den = sw * sxx - sx * sx, b = den ? (sw * sxy - sx * sy) / den : 0;
      return (sy - b * sx) / sw + b * x0;
    });
    // A trend without a fitted straight line: the median of the slopes between all pairs of seasons (Theil-Sen), and the
    // Mann-Kendall test of whether the values rise or fall more steadily than chance would have it (two-sided, ties corrected).
    const normCdf = (z) => { const u = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), q = d * u * (0.3193815 + u * (-0.3565638 + u * (1.781478 + u * (-1.821256 + u * 1.330274)))); return z > 0 ? 1 - q : q; };
    const trendOf = (xs, ys) => {
      const slopes = []; let S = 0; const n = xs.length;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { slopes.push((ys[j] - ys[i]) / (xs[j] - xs[i])); S += Math.sign(ys[j] - ys[i]); }
      const ties = d3.rollup(ys, (v) => v.length, (v) => v);
      let V = n * (n - 1) * (2 * n + 5); ties.forEach((k) => { V -= k * (k - 1) * (2 * k + 5); }); V /= 18;
      const z = S === 0 ? 0 : (S - Math.sign(S)) / Math.sqrt(V), pv = 2 * (1 - normCdf(Math.abs(z)));
      const fit = loess(xs, ys), iTop = d3.maxIndex(fit), iLow = d3.minIndex(fit);
      return { perDecade: d3.median(slopes) * 10, p: pv, clear: pv < 0.05, fit, xs, first: fit[0], last: fit[n - 1], iTop, iLow, mid: fit[Math.floor(n / 2)] };
    };
    const pText = (pv) => (pv < 0.001 ? 'p < 0.001' : `p = ${pv < 0.01 ? pv.toFixed(3) : pv.toFixed(2)}`);
    const signed = (v, f) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${f(Math.abs(v))}`;
    // The trend in words: how much per decade, whether it stands out from the year-to-year variation, and the course of the smoothed curve.
    const trendWords = (tr, f, fd) => {
      const up = tr.perDecade > 0, n = tr.xs.length, turn = up ? tr.iTop : tr.iLow, range = Math.abs(tr.fit[turn] - (up ? d3.min(tr.fit) : d3.max(tr.fit)));
      const turned = turn > 2 && turn < n - 3 && range > 0 && Math.abs(tr.fit[turn] - tr.last) > 0.15 * range;
      const lateShare = tr.last - tr.first ? (tr.last - tr.mid) / (tr.last - tr.first) : 0;   // how much of the change lies in the second half
      return { up, turned, early: tr.clear && !turned && lateShare < 0.25, html: `<p><strong>${signed(tr.perDecade, fd)} per decade</strong> over ${Y0}–${Y1}.
        ${tr.clear ? `Values that ${up ? 'rise' : 'fall'} this steadily would be unlikely if the seasons varied at random (${pText(tr.p)}).`
          : `The seasons differ so much from one another that this cannot be told apart from chance (${pText(tr.p)}).`}</p>
        <p>The smoothed curve runs from ${f(tr.first)} in ${Y0} to ${f(tr.last)} in ${Y1}${turned ? `, with its ${up ? 'highest' : 'lowest'} point in ${tr.xs[turn]} (${f(tr.fit[turn])})` : ''}.</p>` };
    };
    const ratio = (rows, num, den) => d3.sum(rows, num) / d3.sum(rows, den);
    const full = storms.filter((s) => s.full);
    const byId = new Map(storms.map((s) => [s.id, s]));
    const css = (v) => getComputedStyle(root).getPropertyValue(v).trim();
    const themeHooks = [];
    const onTheme = () => requestAnimationFrame(() => themeHooks.forEach((f) => f()));
    if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', onTheme);
    new MutationObserver(onTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const stormName = (s) => (s.n ? `${s.n} (${s.y})` : `Unnamed storm (${s.y})`);
    const kmh = (kt) => Math.round(kt * KMH / 5) * 5;   // a storm's wind is recorded in steps of 5 kt; km/h rounded to 5
    const NHC_KMH = { 137: 252 };                        // the National Hurricane Center prints 252 km/h for 137 kt (157 mph)
    const lim = (kt) => NHC_KMH[kt] ?? Math.round(kt * KMH);   // thresholds of the scale, to the km/h
    const src = `<a href="${esc(DS.source_url)}">IBTrACS</a>`;

    // figures used in the text
    const meanStorms = d3.mean(world, (r) => r.n);
    const majorAll = ratio(world, (r) => r.fm, (r) => r.fh), majorTr = trendOf(world.map((r) => r.y), world.map((r) => r.fm / r.fh));
    const points = (v) => `${fmt(v * 100, 1)} percentage points`;
    const majorEarly = majorTr.last - majorTr.first ? (majorTr.last - majorTr.mid) / (majorTr.last - majorTr.first) < 0.25 : false;   // the change lies in the first half
    const trendShort = (tr, fd) => (Math.abs(tr.perDecade) < 0.05 ? `none (${pText(tr.p)})` : `${signed(tr.perDecade, fd)} per decade, ${tr.clear ? `a ${tr.perDecade > 0 ? 'rise' : 'fall'} that stands out from the variation between seasons` : 'which cannot be told apart from chance'} (${pText(tr.p)})`);
    const lastSeason = world[world.length - 1];
    const strongestOf = (rows) => rows.reduce((a, s) => (!a || s.w > a.w || (s.w === a.w && (s.p ?? 9999) < (a.p ?? 9999)) ? s : a), null);
    const strongest = strongestOf(full);
    const strongestLast = strongestOf(full.filter((s) => s.y === Y1));
    const busiest = [...basins].sort((a, b) => b.storms - a.storms)[0];
    const n45 = full.filter((s) => s.c >= 4).length;
    const leadFinding = findings.find((f) => f.finding_id === 'major_share');

    // ---------- skeleton ----------
    const header = root.dataset.header === 'false' ? '' : `
      <header class="stm-head">
        <h1>Storms – Stronger &amp; Wetter</h1>
        <p class="stm-dek">Hurricanes, typhoons and cyclones are the same kind of storm. There is no clear trend in how many form.
          But a larger share reach the highest strength, and they bring more rain.</p>
      </header>`;
    root.innerHTML = `${header}
      <nav class="stm-nav" id="stm-nav" aria-label="On this page">
        <a href="#stm-what">What a cyclone is</a><a href="#stm-record">The record</a><a href="#stm-years">Year by year</a><a href="#stm-strength">Wind and pressure</a><a href="#stm-records">Records</a><a href="#stm-changed">What has changed</a><a href="#stm-disaster">What makes a disaster</a><a href="#stm-damage">Damage and deaths</a><a href="#stm-attribution">Climate change in single storms</a><a href="#stm-future">With more warming</a><a href="#stm-cases">Six storms</a><a href="#stm-method">Method and sources</a>
      </nav>
      <section class="stm-lead" aria-label="Key figures">
        <div class="stm-hero">
          <div class="stm-hero__item">
            <span class="stm-hero__label">Tropical cyclones a year, worldwide</span>
            <span class="stm-hero__figure">${fmt(meanStorms)}</span>
            <p class="stm-hero__text">The average of ${Y0}–${Y1}. The number changes from year to year, but shows no clear trend.</p>
          </div>
          <div class="stm-hero__item">
            <span class="stm-hero__label">Share of hurricane-strength readings at Category 3 or above, ${Y0}–${Y1}</span>
            <span class="stm-hero__figure">${fmt(majorAll * 100)}<small>%</small></span>
            <p class="stm-hero__text">Storm strength is recorded every six hours; this is the share of those readings, among all at hurricane strength, that were at Category 3 to 5.
              ${majorTr.clear ? `It has ${majorTr.perDecade > 0 ? 'risen' : 'fallen'}: by ${points(Math.abs(majorTr.perDecade))} per decade in my count, on a smoothed curve from about ${pct(majorTr.first)} around ${Y0} to ${pct(majorTr.last)} now.
                ${majorEarly ? 'Most of that change falls in the earlier years, when storms far from land were observed less well, so part of it may come from the record.' : 'Part of it may come from better observation.'}`
                : `In my count it shows no trend that stands out from the variation between seasons.`}
              ${leadFinding ? `The IPCC's assessment of the share: “${esc(leadFinding.headline.toLowerCase())}” (<a href="#stm-changed">what has changed</a>).` : ''}</p>
          </div>
        </div>
      </section>
      <section class="stm-what" id="stm-what" aria-labelledby="stm-what-h">
        <div class="block">
          <div class="block__rail">
            <h2 id="stm-what-h">What a tropical cyclone is</h2>
            <div class="stm-prose" id="stm-what-text"></div>
          </div>
          <div class="block__body">
            <div class="stm-key" id="stm-what-key" aria-hidden="true"></div>
            <div class="stm-chart stm-wmap" id="stm-what-map"><div class="stm-tip" hidden></div></div>
            <p class="stm-note" id="stm-what-note"></p>
            <div class="stm-what__pair">
              <div class="stm-what__fig"><div class="stm-tip" hidden></div><p class="stm-note stm-what__cap" id="stm-scale-cap"></p><div class="stm-wscroll"><table class="stm-wtable stm-scale" aria-labelledby="stm-scale-cap"></table></div></div>
              <div class="stm-what__fig"><div class="stm-tip" hidden></div><p class="stm-note stm-what__cap" id="stm-months-cap"></p><div class="stm-wscroll"><table class="stm-wtable stm-months" aria-labelledby="stm-months-cap"></table></div></div>
            </div>
          </div>
        </div>
      </section>
      <section class="stm-record" id="stm-record" aria-labelledby="stm-record-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <h2 id="stm-record-h">The record</h2>
        <p class="stm-intro">Every tropical cyclone since ${Y0} that reached storm strength, drawn along its path. Tap or hover over the map to find a storm.</p>
        <div class="story">
          <div class="story__graphic">
            <a class="stm-skip" href="#stm-years">Skip the map: storms per year as a chart and a table</a>
            <div class="stm-key" id="stm-map-key" aria-hidden="true"></div>
            <div class="stm-map" id="stm-map"><canvas role="img"></canvas><div class="stm-tip" hidden></div></div>
            <p class="stm-note" id="stm-map-note"></p>
          </div>
          <div class="story__steps"></div>
        </div>
      </section>
      <section class="stm-years" id="stm-years" aria-labelledby="stm-years-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <div class="block">
          <div class="block__rail">
            <h2 id="stm-years-h">Year by year</h2>
            <div class="stm-prose" id="stm-years-text"></div>
          </div>
          <div class="block__body">
            <div class="stm-tools"><label class="stm-pick"><span>Ocean basin</span><select id="stm-basin"></select></label></div>
            <div class="stm-key" id="stm-years-key" aria-hidden="true"></div>
            <div class="stm-chart" id="stm-years-chart"><div class="stm-tip" hidden></div></div>
            <p class="stm-note" id="stm-years-note"></p>
            <details class="stm-table" id="stm-years-table"><summary>The numbers as a table</summary><div class="stm-table__scroll"><table></table></div></details>
          </div>
        </div>
      </section>
      <section class="stm-strength" id="stm-strength" aria-labelledby="stm-strength-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <div class="block">
          <div class="block__rail">
            <h2 id="stm-strength-h">Wind and pressure</h2>
            <div class="stm-prose" id="stm-pairs-text"></div>
          </div>
          <div class="block__body">
            <div class="stm-chart" id="stm-pairs-chart"><div class="stm-tip" hidden></div></div>
            <p class="stm-note" id="stm-pairs-note"></p>
          </div>
        </div>
      </section>
      <section class="stm-records" id="stm-records" aria-labelledby="stm-records-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <div class="block">
          <div class="block__rail">
            <h2 id="stm-records-h">The strongest, the deepest, the longest</h2>
            <div class="stm-prose" id="stm-ranks-text"></div>
          </div>
          <div class="block__body"><div class="stm-ranks-host"><div class="stm-ranks" id="stm-ranks"></div><div class="stm-tip stm-tip--map" hidden></div></div><p class="stm-note" id="stm-ranks-note"></p></div>
        </div>
      </section>
      <section class="stm-changed" id="stm-changed" aria-labelledby="stm-changed-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <h2 id="stm-changed-h">What has changed, and what has not</h2>
        <p class="stm-intro" id="stm-changed-intro"></p>
        <div class="block" id="stm-peaks">
          <div class="block__rail">
            <h3>The strongest storm of each season</h3>
            <div class="stm-prose" id="stm-peaks-text"></div>
          </div>
          <div class="block__body">
            <div class="stm-chart" id="stm-peaks-chart"><div class="stm-tip" hidden></div></div>
            <p class="stm-note" id="stm-peaks-note"></p>
          </div>
        </div>
      </section>
      <section class="stm-disaster" id="stm-disaster" aria-labelledby="stm-disaster-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <h2 id="stm-disaster-h">What makes a storm a disaster</h2>
        <p class="stm-intro">The category of a storm says how fast its strongest wind blows, and nothing else. The drawing keeps the wind the same and changes one other thing at a time.</p>
        <div class="story" id="stm-scene-story">
          <div class="story__graphic">
            <p class="stm-scene__head"><strong>Category 4</strong> in every step. <span id="stm-scene-count"></span></p>
            <div class="stm-scene" id="stm-scene"></div>
            <p class="stm-note">A drawing, not to scale and not a place. Water in blue; red houses stand in water.</p>
          </div>
          <div class="story__steps" id="stm-scene-steps"></div>
        </div>
      </section>
      <section class="stm-damage" id="stm-damage" aria-labelledby="stm-damage-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <div class="block stm-impact">
          <div class="block__rail">
            <h2 id="stm-damage-h">Damage and deaths</h2>
            <div class="stm-prose" id="stm-impact-text"></div>
          </div>
          <div class="block__body">
            <div class="stm-chart" id="stm-impact-chart"><div class="stm-tip" hidden></div></div>
            <p class="stm-note" id="stm-impact-note"></p>
            <details class="stm-table" id="stm-impact-table"><summary>The storms as a table</summary><div class="stm-table__scroll"><table></table></div></details>
          </div>
        </div>
        <div class="block stm-wealth" id="stm-wealth"></div>
      </section>
      <section class="stm-attribution" id="stm-attribution" aria-labelledby="stm-attribution-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <div class="block">
          <div class="block__rail">
            <h2 id="stm-attribution-h">What climate change contributed</h2>
            <div class="stm-prose" id="stm-attribution-text"></div>
          </div>
          <div class="block__body">
            <div class="stm-alist" id="stm-attribution-list"></div>
            <p class="stm-note" id="stm-attribution-note"></p>
          </div>
        </div>
      </section>
      <section class="stm-future" id="stm-future" aria-labelledby="stm-future-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <div class="block">
          <div class="block__rail">
            <h2 id="stm-future-h">What more warming changes</h2>
            <div class="stm-prose" id="stm-future-text"></div>
          </div>
          <div class="block__body">
            <div class="stm-key" id="stm-future-key"></div>
            <div class="stm-future__rows" id="stm-future-rows"></div>
            <p class="stm-note" id="stm-future-note"></p>
            <details class="stm-table" id="stm-future-table"><summary>The numbers as a table</summary><div class="stm-table__scroll"><table></table></div></details>
          </div>
        </div>
      </section>
      <section class="stm-cases" id="stm-cases" aria-labelledby="stm-cases-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <h2 id="stm-cases-h">Six storms</h2>
        <p class="stm-intro" id="stm-cases-intro"></p>
      </section>
      <section class="stm-method" id="stm-method" aria-labelledby="stm-method-h">
        <a class="stm-top" href="#stm-nav">↑ Top</a>
        <div class="block">
          <div class="block__rail"><h2 id="stm-method-h">Method and sources</h2></div>
          <div class="block__body stm-method__body"></div>
        </div>
      </section>`;

    const keyHtml = (square) => CLASSES.map((c) => `<span><i class="${square ? 'stm-sq' : ''}" data-k="${c.k}"></i>${esc(c.label)}</span>`).join('');
    const tipAt = (tip, host, x, y, html) => {
      tip.innerHTML = html; tip.hidden = false;
      const w = host.clientWidth, tw = tip.offsetWidth, th = tip.offsetHeight;
      tip.style.left = Math.max(0, Math.min(w - tw, x + 14 + tw > w ? x - tw - 14 : x + 14)) + 'px';
      tip.style.top = Math.max(0, y - th - 10 < 0 ? y + 14 : y - th - 10) + 'px';
    };

    // ---------- the map ----------
    const steps = [
      { mode: 'all',
        html: `<p><strong>${fmt(full.length)} storms in ${years.length} years.</strong> A tropical cyclone is a rotating storm that forms over warm ocean water.
          It counts here once its winds reach ${lim(34)} km/h, the strength at which it is given a name.</p>
          <p>They form on both sides of the equator, but not on it, and most drift away from it as they move.</p>`,
        alt: `World map with the paths of ${fmt(full.length)} tropical cyclones, ${Y0} to ${Y1}, in bands north and south of the equator.` },
      { mode: 'basin',
        html: `<p><strong>One kind of storm, three names.</strong> It is a hurricane in the Atlantic and the eastern Pacific, a typhoon in the western North Pacific,
          and a cyclone in the Indian Ocean and the South Pacific.</p>
          <p>The ${esc(busiest.name)} has the most: ${fmt(busiest.storms)} storms since ${Y0}, ${pct(busiest.storms / full.length)} of the world's.</p>`,
        alt: `The same map with the ocean basins named and their number of storms: ${basins.filter((b) => b.storms).map((b) => `${b.name} ${fmt(b.storms)}`).join(', ')}.` },
      { mode: 'major',
        html: `<p><strong>The strongest.</strong> ${fmt(n45)} storms, ${pct(n45 / full.length)} of all, reached Category 4 or 5: sustained winds of ${lim(113)} km/h or more.
          The map now shows only where storms were that strong.</p>
          <p>The strongest in this record is ${esc(strongest.n)} in ${strongest.y}, with ${fmt(kmh(strongest.w))} km/h.</p>`,
        alt: `The map showing only the parts of paths where storms were at Category 4 or 5; most lie in the western North Pacific.` },
      { mode: 'season',
        html: `<p><strong>One year: ${Y1}.</strong> ${fmt(lastSeason.n)} storms, of which ${fmt(lastSeason.h)} reached hurricane strength and ${fmt(lastSeason.m)} Category 3 or above.</p>
          <p>The strongest was ${esc(strongestLast.n)} in the ${esc(B.get(strongestLast.b).name)}, with ${fmt(kmh(strongestLast.w))} km/h.
          South of the equator the season runs across the turn of the year, so a season there starts in July of the year before.</p>`,
        alt: `The map with the ${fmt(lastSeason.n)} storms of the ${Y1} season highlighted; the strongest, ${strongestLast.n}, is labelled.` },
    ];
    const stepsEl = root.querySelector('.story__steps');
    stepsEl.innerHTML = steps.map((s) => `<div class="step"><div class="step__text">${s.html}</div></div>`).join('');
    root.querySelector('#stm-map-key').innerHTML = keyHtml(false);
    root.querySelector('#stm-map-note').innerHTML = `Colour: wind at each six-hourly position (1-minute sustained wind). Source: ${src}.`;

    const mapEl = root.querySelector('#stm-map'), canvas = mapEl.querySelector('canvas'), mapTip = mapEl.querySelector('.stm-tip');
    const LAT = [-58, 64];        // tropical cyclones do not reach further
    const proj = d3.geoMercator().rotate([160, 0]);   // centred on the Pacific, so that no basin is cut
    let geo = null, T = null, mode = 'all', W = 0, H = 0, hover = null, pts = null;
    let drawAmaps = null;   // the small maps on the attribution cards, drawn once paths and land are there
    const BASIN_AT = { WP: [150, 33], EP: [-125, 5], NA: [-48, 40], NI: [78, 3], SI: [72, -36], SP: [-160, -35] };   // label positions (lon, lat), over open water

    function size() {
      W = mapEl.clientWidth;
      const k = W / (2 * Math.PI), y = (lat) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
      H = Math.round(k * (y(LAT[1]) - y(LAT[0])));
      mapEl.style.flex = 'none'; mapEl.style.height = H + 'px';
      proj.scale(k).translate([W / 2, k * y(LAT[1])]);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
      if (T) project();
      draw();
    }
    function project() {
      // screen positions of all fixes, once per size: T.xy[i] = Float32Array [x0, y0, x1, y1, …]
      let n = 0;
      T.forEach((t) => {
        const xy = new Float32Array(t.lon.length * 2);
        for (let i = 0; i < t.lon.length; i++) { const p = proj([t.lon[i], t.lat[i]]); xy[2 * i] = p[0]; xy[2 * i + 1] = p[1]; }
        t.xy = xy; n += t.lon.length;
      });
      pts = n;
    }
    function strokeTracks(ctx, list, pick, colours, width, alpha) {
      // one path per strength class, weakest first, so the strong parts lie on top
      for (let k = 0; k < CLASSES.length; k++) {
        if (!colours[k]) continue;
        ctx.beginPath();
        for (const t of list) {
          const xy = t.xy, c = t.k;
          for (let i = 1; i < c.length; i++) {
            if (c[i] !== k || (pick && !pick(t, i))) continue;
            const x0 = xy[2 * i - 2], x1 = xy[2 * i];
            if (Math.abs(x1 - x0) > W / 2) continue;   // a step across the map's edge
            ctx.moveTo(x0, xy[2 * i - 1]); ctx.lineTo(x1, xy[2 * i + 1]);
          }
        }
        ctx.strokeStyle = colours[k]; ctx.lineWidth = width; ctx.globalAlpha = alpha; ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    function label(ctx, text, x, y, opts = {}) {
      ctx.font = `${opts.weight || 400} ${opts.size || 12}px ${css('--font-support') || 'monospace'}`;
      ctx.textAlign = opts.align || 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = css('--paper'); ctx.lineJoin = 'round';
      ctx.strokeText(text, x, y); ctx.fillStyle = opts.fill || css('--ink'); ctx.fillText(text, x, y);
    }
    function draw() {
      if (!W) return;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, W, H);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
      if (geo) {
        const path = d3.geoPath(proj, ctx);
        ctx.beginPath(); path({ type: 'GeometryCollection', geometries: geo.land }); ctx.fillStyle = css('--land'); ctx.fill();
        ctx.beginPath(); path({ type: 'LineString', coordinates: [[-180, 0], [-90, 0], [0, 0], [90, 0], [180, 0]] });
        ctx.strokeStyle = css('--rule'); ctx.lineWidth = 1; ctx.stroke();
      }
      const col = CLASSES.map((c) => css(['--other', '--seq4-1', '--seq4-3', '--seq4-4'][c.k]));
      const thin = W < 520 ? 0.5 : 0.7;
      if (T) {
        const complete = T.filter((t) => t.s.full);
        if (mode === 'all' || mode === 'basin') strokeTracks(ctx, complete, null, col, thin, 0.55);
        if (mode === 'major') {
          strokeTracks(ctx, complete, null, [col[0], col[0], col[0], null], thin, 0.25);
          strokeTracks(ctx, complete, null, [null, null, null, col[3]], thin * 1.6, 0.8);
        }
        if (mode === 'season') {
          strokeTracks(ctx, complete, null, [col[0], col[0], col[0], col[0]], thin, 0.22);
          strokeTracks(ctx, complete.filter((t) => t.s.y === Y1), null, col, W < 520 ? 1.4 : 2, 1);
        }
        if (mode === 'basin') basins.forEach((b) => {
          const at = BASIN_AT[b.basin]; if (!at || !b.storms) return;
          const [x, y] = proj(at);
          const narrow = W < 520;
          label(ctx, narrow ? b.basin === 'WP' ? 'W. North Pacific' : b.basin === 'EP' ? 'E. North Pacific' : b.name.replace(' Ocean', '') : b.name, x, y, { weight: 500, size: narrow ? 10 : 12 });
          label(ctx, fmt(b.storms), x, y + (narrow ? 12 : 15), { size: narrow ? 10 : 12, fill: css('--muted') });
        });
        if (mode === 'major' || mode === 'season') {
          const s = mode === 'major' ? strongest : strongestLast, t = T.find((q) => q.s.id === s.id);
          if (t) mark(ctx, t, s);
        }
        if (hover) {
          ctx.beginPath();
          for (let i = 0; i < hover.lon.length; i++) { const x = hover.xy[2 * i], y = hover.xy[2 * i + 1]; if (i && Math.abs(x - hover.xy[2 * i - 2]) < W / 2) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
          ctx.strokeStyle = css('--paper'); ctx.lineWidth = 5; ctx.stroke();
          ctx.strokeStyle = css('--ink'); ctx.lineWidth = 2; ctx.stroke();
        }
      }
      ctx.restore();
    }
    function mark(ctx, t, s) {
      // a ring where the storm was strongest, and its name
      let i = 0; for (let j = 1; j < t.k.length; j++) if (t.raw[j] > t.raw[i]) i = j;
      const x = t.xy[2 * i], y = t.xy[2 * i + 1];
      ctx.beginPath(); ctx.arc(x, y, 6, 0, 2 * Math.PI); ctx.strokeStyle = css('--paper'); ctx.lineWidth = 4; ctx.stroke();
      ctx.strokeStyle = css('--ink'); ctx.lineWidth = 1.5; ctx.stroke();
      const right = x < W - 110;
      label(ctx, `${s.n} ${s.y}`, x + (right ? 11 : -11), y - 9, { align: right ? 'left' : 'right', weight: 500 });
    }
    function nearest(mx, my) {
      let best = null, bd = 14 * 14;
      const list = mode === 'season' ? T.filter((t) => t.s.y === Y1) : T;
      for (const t of list) {
        if (!t.s.full) continue;
        const xy = t.xy;
        for (let i = 0; i < xy.length; i += 2) {
          if (mode === 'major' && t.k[i / 2] !== 3) continue;
          const dx = xy[i] - mx, dy = xy[i + 1] - my, d = dx * dx + dy * dy;
          if (d < bd) { bd = d; best = t; }
        }
      }
      return best;
    }
    let moveRaf = 0;
    const onMove = (e) => {
      if (!T) return;
      const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      cancelAnimationFrame(moveRaf);
      moveRaf = requestAnimationFrame(() => {
        const t = nearest(mx, my);
        if (t !== hover) { hover = t; draw(); }
        if (!t) { mapTip.hidden = true; return; }
        const s = t.s;
        tipAt(mapTip, mapEl, mx, my, `<b>${esc(stormName(s))}</b><span class="stm-note">${esc(B.get(s.b).name)}</span>
          ${esc(CAT_NAME(s.c))} at its peak: ${fmt(kmh(s.w))} km/h${s.p ? `, ${fmt(s.p)} hPa` : ''}${s.ri ? '<br>Intensified rapidly at least once' : ''}`);
      });
    };
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerdown', onMove);
    canvas.addEventListener('pointerleave', () => { cancelAnimationFrame(moveRaf); hover = null; mapTip.hidden = true; draw(); });
    const setMode = (i) => {
      mode = steps[i].mode; hover = null; mapTip.hidden = true;
      canvas.setAttribute('aria-label', steps[i].alt);
      stepsEl.querySelectorAll('.step').forEach((el, j) => el.classList.toggle('is-active', j === i));
      draw();
    };
    new ResizeObserver(() => { if (mapEl.clientWidth !== W) size(); }).observe(mapEl);
    themeHooks.push(draw);
    size(); setMode(0);
    if (window.FCC && FCC.scrolly) FCC.scrolly({ root: root.querySelector('.story'), onStep: (i) => setMode(i) });
    const worldP = d3.json(`${base}world-50m.json`);
    worldP.then((g) => { geo = g; draw(); drawWhat(); }).catch(() => {});
    d3.json(`${base}tracks/tracks.json`).then((j) => {
      T = j.storms.filter((r) => byId.has(r[0])).map(([id, st, cats]) => {
        const n = st.length / 2, lon = new Float64Array(n), lat = new Float64Array(n);
        let x = 0, y = 0;
        for (let i = 0; i < n; i++) { x += st[2 * i]; y += st[2 * i + 1]; lon[i] = x / 10; lat[i] = y / 10; }
        const raw = Uint8Array.from(cats, (c) => +c);                       // 0 below storm strength, 1 tropical storm, 2-6 category 1-5
        return { s: byId.get(id), lon, lat, raw, k: raw.map((c) => classOf(c - 1)) };
      });
      project(); draw(); drawWhat(); if (drawAmaps) drawAmaps();
    }).catch((e) => { root.querySelector('#stm-map-note').textContent = `The storm paths could not be loaded (${e.message}).`; });

    // ---------- what a tropical cyclone is ----------
    const WORDS = [...new Set(basins.map((b) => b.storm_word))];                   // hurricane, typhoon, cyclone: one colour each
    const wordOf = new Map(basins.map((b) => [b.basin, b.storm_word]));
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const whatMap = root.querySelector('#stm-what-map');
    {
      const names = references.find((r) => r.ref_id === 'noaa_names'), ingr = references.find((r) => r.ref_id === 'noaa_ingredients');
      const perBasin = basins.map((b) => ({ ...b, rows: full.filter((s) => s.b === b.basin) })).filter((b) => b.rows.length);
      const byWord = WORDS.map((w) => ({ w, where: perBasin.filter((b) => b.storm_word === w).map((b) => b.name) }));
      const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0]);
      const reached = (c) => full.filter((s) => s.c >= c).length / full.length;
      // the three months in a row with the most storms, north and south of the equator
      const SOUTH = new Set(['SI', 'SP', 'SA']);
      const busiest3 = (rows) => {
        const n = d3.rollup(rows, (v) => v.length, (s) => +s.d0.slice(5, 7) - 1);
        const best = d3.greatest(d3.range(12), (m) => d3.sum([0, 1, 2], (i) => n.get((m + i) % 12) || 0));
        return { from: MONTHS_LONG[best], to: MONTHS_LONG[(best + 2) % 12], share: d3.sum([0, 1, 2], (i) => n.get((best + i) % 12) || 0) / rows.length };
      };
      const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      const north = busiest3(full.filter((s) => !SOUTH.has(s.b))), south = busiest3(full.filter((s) => SOUTH.has(s.b)));
      root.querySelector('#stm-what-text').innerHTML = `
        <p>${names ? `“${esc(names.supports)}” (<a href="${esc(names.source_url)}">NOAA</a>). ` : ''}What such a storm is called depends on the ocean:
          ${byWord.map((g) => `<strong>${esc(g.w)}</strong> in the ${esc(list(g.where))}`).join('; ')}. This page calls them all tropical cyclones, or storms.</p>
        <p>A tropical cyclone counts as a tropical storm once its wind reaches ${lim(34)} km/h, and as a hurricane, typhoon or cyclone from ${lim(64)} km/h. Above that, the Saffir-Simpson scale sorts it into
          five categories by wind alone. Of the ${fmt(full.length)} storms of ${Y0}–${Y1}, ${pct(reached(1))} reached at least Category 1 and ${pct(reached(4))} Category 4 or 5.</p>
        <p>${ingr ? `“${esc(ingr.supports)}” ` : ''}They form mostly in the warm months of each half of the globe: north of the equator, ${pct(north.share)} of the storms formed from ${north.from} to ${north.to};
          south of it, ${pct(south.share)} from ${south.from} to ${south.to}.</p>`;
      root.querySelector('#stm-what-key').innerHTML = WORDS.map((w) => `<span><i class="stm-dotkey" data-word="${WORDS.indexOf(w)}"></i>Called a ${esc(w)}</span>`).join('');
      root.querySelector('#stm-what-note').innerHTML = `Each dot is the place where a storm of ${Y0}–${Y1} first reached storm strength (${lim(34)} km/h), coloured by what such a storm is called there. Tap or hover for the storm. Positions: ${src}; the names by ocean follow the basins of that archive.`;

      // the scale
      const STEPS = [{ c: 0, label: 'Tropical storm', kt: 34 }, ...[64, 83, 96, 113, 137].map((kt, i) => ({ c: i + 1, label: `Category ${i + 1}`, kt }))];
      const share = STEPS.map((s) => full.filter((r) => r.c === s.c).length / full.length), top = d3.max(share);
      root.querySelector('#stm-scale-cap').textContent = `The scale, and the share of storms that peaked at each step, ${Y0}–${Y1}`;
      root.querySelector('.stm-scale').innerHTML = `<thead><tr><th scope="col">Strength</th><th scope="col">Wind from, km/h</th><th scope="col">Share, %</th></tr></thead>
        <tbody>${STEPS.map((s, i) => `<tr data-i="${i}"><th scope="row">${s.label}</th><td class="stm-num">${fmt(lim(s.kt))}</td>
          <td class="stm-wbar"><i data-k="${classOf(s.c)}" style="width:${(100 * share[i] / top).toFixed(1)}%"></i><span>${fmt(share[i] * 100)}</span></td></tr>`).join('')}</tbody>`;

      // the season
      root.querySelector('#stm-months-cap').textContent = `When storms form: the darker the month, the more of that ocean's storms reached storm strength in it, ${Y0}–${Y1} (oceans with at least 20 storms)`;
      const inMonth = (rows, m) => rows.filter((s) => +s.d0.slice(5, 7) - 1 === m).length;   // by the day the storm reached storm strength
      const cell = (rows, m) => inMonth(rows, m) / rows.length;
      root.querySelector('.stm-months').innerHTML = `<thead><tr><th scope="col">Ocean</th>${MONTHS.map((m) => `<th scope="col"><abbr title="${MONTHS_LONG[MONTHS.indexOf(m)]}">${m[0]}</abbr></th>`).join('')}</tr></thead>
        <tbody>${perBasin.filter((b) => b.rows.length >= 20).map((b) => `<tr data-b="${esc(b.basin)}"><th scope="row">${esc(b.name)}</th>${d3.range(12).map((m) => { const v = cell(b.rows, m), peak = d3.max(d3.range(12), (k) => cell(b.rows, k));   // each ocean against its own busiest month
          return `<td class="stm-mcell" data-m="${m}" style="--v:${(100 * v / peak).toFixed(0)}%"><span>${fmt(v * 100)}</span></td>`; }).join('')}</tr>`).join('')}</tbody>`;
      // tooltips on the two tables: the count behind each share
      const hover = (table, html) => {
        const host = table.closest('.stm-what__fig'), tip = host.querySelector('.stm-tip');
        const off = () => { tip.hidden = true; table.querySelectorAll('.is-on').forEach((e) => e.classList.remove('is-on')); };
        const on = (e) => {
          const h = html(e.target); off(); if (!h) return;
          h.el.classList.add('is-on');
          const r = host.getBoundingClientRect();
          tipAt(tip, host, e.clientX - r.left, e.clientY - r.top, h.html);
        };
        table.addEventListener('pointermove', on); table.addEventListener('pointerdown', on); table.addEventListener('pointerleave', off);
      };
      hover(root.querySelector('.stm-scale'), (t) => {
        const tr = t.closest('tbody tr'); if (!tr) return null;
        const i = +tr.dataset.i, s = STEPS[i], n = full.filter((r) => r.c === s.c).length;
        const range = i < STEPS.length - 1 ? `${fmt(lim(s.kt))}–${fmt(lim(STEPS[i + 1].kt) - 1)} km/h` : `${fmt(lim(s.kt))} km/h or more`;
        return { el: tr, html: `<b>${s.label}</b>Strongest wind of ${range}<br>${fmt(n)} of ${fmt(full.length)} storms peaked at this step (${pct(share[i])})` };
      });
      hover(root.querySelector('.stm-months'), (t) => {
        const td = t.closest('td.stm-mcell'); if (!td) return null;
        const b = perBasin.find((q) => q.basin === td.parentNode.dataset.b), m = +td.dataset.m, n = inMonth(b.rows, m);
        return { el: td, html: `<b>${esc(b.name)}, ${MONTHS_LONG[m]}</b>${fmt(n)} of ${fmt(b.rows.length)} storms reached storm strength in this month (${pct(n / b.rows.length)})<br>They are called ${esc(wordOf.get(b.basin))}s here.` };
      });
    }
    function drawWhat() {
      const w = whatMap.clientWidth; if (!w) return;
      const h = Math.round(w * 0.4), p2 = d3.geoMercator().rotate([160, 0]).center([0, 8]).scale(w / (2 * Math.PI)).translate([w / 2, h / 2]).clipExtent([[0, 0], [w, h]]);
      d3.select(whatMap).selectAll('svg').remove();
      const svg = d3.select(whatMap).append('svg').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).attr('role', 'img')
        .attr('aria-label', `World map of where tropical cyclones form, coloured by what they are called: ${basins.filter((b) => full.some((s) => s.b === b.basin)).map((b) => `${b.storm_word} in the ${b.name}`).join(', ')}.`);
      svg.append('rect').attr('class', 'stm-csea').attr('width', w).attr('height', h);
      if (geo) svg.append('path').attr('class', 'stm-cland').attr('d', d3.geoPath(p2)({ type: 'GeometryCollection', geometries: geo.land }));
      if (!T) return;
      const pts = [];
      T.forEach((tr) => { if (!tr.s.full) return; const i = tr.raw.findIndex((c) => c >= 1); if (i < 0) return; const xy = p2([tr.lon[i], tr.lat[i]]); if (xy) pts.push({ xy, b: tr.s.b, s: tr.s, lon: tr.lon[i], lat: tr.lat[i] }); });
      svg.append('g').selectAll('circle').data(pts).join('circle').attr('class', 'stm-wdot').attr('data-word', (d) => WORDS.indexOf(wordOf.get(d.b))).attr('cx', (d) => d.xy[0]).attr('cy', (d) => d.xy[1]).attr('r', w < 500 ? 1 : 1.4);
      // pointer: the nearest storm
      const tip = whatMap.querySelector('.stm-tip'), mark = svg.append('circle').attr('class', 'stm-amark').attr('r', 4.5).style('display', 'none');
      const near = d3.Delaunay.from(pts, (d) => d.xy[0], (d) => d.xy[1]), day = d3.utcFormat('%-d %B %Y');
      svg.append('rect').attr('class', 'stm-hit').attr('width', w).attr('height', h)
        .on('pointermove pointerdown', (e) => {
          const [px, py] = d3.pointer(e), d = pts[near.find(px, py)];
          if (!d || (d.xy[0] - px) ** 2 + (d.xy[1] - py) ** 2 > 24 * 24) { mark.style('display', 'none'); tip.hidden = true; return; }
          const s = d.s, word = wordOf.get(s.b);
          mark.style('display', null).attr('cx', d.xy[0]).attr('cy', d.xy[1]).attr('data-word', WORDS.indexOf(word));
          tipAt(tip, whatMap, d.xy[0], d.xy[1], `<b>${esc(stormName(s))}</b>Reached storm strength here on ${day(new Date(s.d0 + 'T00:00Z'))}<br>${esc(B.get(s.b).name)}: called a ${esc(word)}<br>At its peak: ${esc(CAT_NAME(s.c))}, ${fmt(kmh(s.w))} km/h`);
        })
        .on('pointerleave', () => { mark.style('display', 'none'); tip.hidden = true; });
      if (w < 560) return;                                   // on a phone the key and the table below name the oceans
      d3.rollups(pts, (v) => ({ n: v.length, lon: d3.mean(v, (d) => ((d.lon - 20) % 360 + 360) % 360 + 20), lat: d3.mean(v, (d) => d.lat) }), (d) => d.b).forEach(([b, c]) => {
        if (c.n < 20) return;
        const xy = p2([c.lon, c.lat]), south = c.lat < 0;
        svg.append('text').attr('class', 'stm-ilab stm-wlab').attr('x', xy[0]).attr('y', south ? Math.min(h - 6, xy[1] + 34) : Math.max(12, xy[1] - 30)).attr('text-anchor', 'middle')
          .text(wordOf.get(b)[0].toUpperCase() + wordOf.get(b).slice(1));
      });
    }
    new ResizeObserver(() => drawWhat()).observe(whatMap);

    // ---------- year by year ----------
    const sel = root.querySelector('#stm-basin');
    sel.innerHTML = `<option value="ALL">World</option>` + basins.filter((b) => b.storms).map((b) => `<option value="${esc(b.basin)}">${esc(b.name)}</option>`).join('');
    root.querySelector('#stm-years-key').innerHTML = keyHtml(true);
    const yearsChart = root.querySelector('#stm-years-chart'), yearsTip = yearsChart.querySelector('.stm-tip');
    const parts = (r) => [r.n - r.h, r.h - r.m, r.m - r.c45, r.c45];   // storms by the highest class they reached
    function drawYears() {
      const b = sel.value, rows = years.map((y) => (SEAS.get(b) || []).find((r) => r.y === y) || { y, b, n: 0, h: 0, m: 0, c45: 0 });
      const name = b === 'ALL' ? 'the world' : `the ${B.get(b).name}`;
      const w = yearsChart.clientWidth, h = w < 520 ? 240 : 320, m = { t: 8, r: 4, b: 24, l: 30 };
      const x = d3.scaleBand().domain(years).range([m.l, w - m.r]).paddingInner(w < 520 ? 0.15 : 0.2);
      const yS = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.n) || 1]).nice().range([h - m.b, m.t]);
      d3.select(yearsChart).selectAll('svg').remove();
      const svg = d3.select(yearsChart).insert('svg', ':first-child').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).attr('role', 'img')
        .attr('aria-label', `Storms per season in ${name}, ${Y0} to ${Y1}, stacked by the highest strength each storm reached. The table below has the numbers.`);
      svg.append('g').attr('class', 'stm-axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(yS).ticks(5).tickSize(-(w - m.l - m.r)).tickPadding(6));
      svg.append('g').attr('class', 'stm-axis').attr('transform', `translate(0,${h - m.b})`)
        .call(d3.axisBottom(x).tickValues(years.filter((y) => y % (w < 520 ? 10 : 5) === 0)).tickSize(4).tickFormat(d3.format('d')));
      const col = svg.selectAll('.stm-col').data(rows).join('g').attr('class', 'stm-col');
      col.each(function (r) {
        let acc = 0; const g = d3.select(this);
        parts(r).forEach((v, k) => {
          if (!v) { return; }
          const y1 = yS(acc + v), y0 = yS(acc); acc += v;
          g.append('rect').attr('class', 'stm-bar').attr('data-k', k).attr('x', x(r.y)).attr('width', x.bandwidth()).attr('y', y1).attr('height', Math.max(0.5, y0 - y1 - (k < 3 && y0 - y1 > 3 ? 1 : 0)));
        });
        g.insert('rect', ':first-child').attr('class', 'stm-hit').attr('x', x(r.y) - x.step() * x.paddingInner() / 2).attr('width', x.step()).attr('y', m.t).attr('height', h - m.b - m.t);
      });
      svg.append('line').attr('class', 'stm-base').attr('x1', m.l).attr('x2', w - m.r).attr('y1', yS(0)).attr('y2', yS(0));
      const show = (e, r) => {
        col.classed('is-on', (q) => q === r);
        const p = parts(r), box = yearsChart.getBoundingClientRect();
        tipAt(yearsTip, yearsChart, x(r.y) + x.bandwidth() / 2, (e.clientY ?? box.top + 40) - box.top,
          `<b>${r.y}: ${fmt(r.n)} storms</b>${CLASSES.map((c) => `${esc(c.label)}: ${fmt(p[c.k])}`).reverse().join('<br>')}`);
      };
      col.on('pointermove pointerdown', show).on('pointerleave', () => { col.classed('is-on', false); yearsTip.hidden = true; });

      const per = (a, f) => d3.mean(a, f), ys = rows.map((r) => r.y), storms1 = (v) => `${fmt(v, 1)} storms`;
      const trN = trendOf(ys, rows.map((r) => r.n)), tr45 = trendOf(ys, rows.map((r) => r.c45));
      const top = rows.reduce((a, r) => (r.n > a.n ? r : a));
      const total = d3.sum(rows, (r) => r.n), few = total < 10;
      root.querySelector('#stm-years-text').innerHTML = `
        <p>Each bar is one season in ${esc(name)}, split by the highest strength each storm reached.</p>
        ${few ? `<p><strong>${total === 1 ? 'One storm' : `${fmt(total)} storms`}</strong> in this record, in ${rows.filter((r) => r.n).map((r) => r.y).join(', ')}. Too few for averages.</p>` : `
        <p><strong>${fmt(per(rows, (r) => r.n), 1)} storms a year</strong> on average. The most were counted in ${top.y} (${fmt(top.n)}). The trend: ${trendShort(trN, storms1)}.</p>
        <p>Of these, <strong>${fmt(per(rows, (r) => r.c45), 1)} a year reached Category 4 or 5</strong>. The trend: ${trendShort(tr45, storms1)}.</p>
        <p>These are my counts from the track record${b === 'ALL' ? '; in the early years the strength of storms far from land was estimated less well, which alone can add to a rise among the strongest' : '; in a single ocean, a trend also reflects swings that last decades and how well that ocean was watched'}. What can be said about change, and how the trends are worked out: see <a href="#stm-changed">What has changed</a>.</p>`}`;
      root.querySelector('#stm-years-note').innerHTML = `A storm counts in the basin where it first reached storm strength. Early years may miss or underrate storms far from land:
        strength is mostly estimated from satellite images, and these have improved. Source: ${src}.`;
      root.querySelector('#stm-years-table table').innerHTML = `<caption class="stm-skip">Storms per season in ${esc(name)}</caption>
        <thead><tr><th scope="col">Season</th><th scope="col">Storms</th>${CLASSES.map((c) => `<th scope="col">${esc(c.label)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((r) => `<tr><td>${r.y}</td><td>${fmt(r.n)}</td>${parts(r).map((v) => `<td>${fmt(v)}</td>`).join('')}</tr>`).join('')}</tbody>`;
    }
    sel.addEventListener('change', drawYears);
    new ResizeObserver(() => drawYears()).observe(yearsChart);

    // ---------- wind and pressure ----------
    // Readings with both values, in two groups: the North Atlantic, where aircraft fly into storms, and all other oceans.
    const REF = new Map(references.map((r) => [r.ref_id, r]));
    const cite = (id, text) => (REF.has(id) ? `<a href="${esc(REF.get(id).source_url)}">${esc(text)}</a>` : esc(text));
    const GROUPS = [{ id: 'other', label: 'All other oceans', f: (r) => r.b !== 'NA' }, { id: 'na', label: 'North Atlantic', f: (r) => r.b === 'NA' }];
    const cells = GROUPS.map((g) => ({ g, rows: [...d3.rollup(pairs.filter(g.f), (v) => d3.sum(v, (r) => r.n), (r) => r.w, (r) => r.p)]
      .flatMap(([w, m]) => [...m].map(([pr, n]) => ({ w, p: pr, n }))) }));
    const corr = (rows) => {   // linear correlation of wind and pressure, each pair weighted by its number of readings
      const N = d3.sum(rows, (r) => r.n), mw = d3.sum(rows, (r) => r.n * r.w) / N, mp = d3.sum(rows, (r) => r.n * r.p) / N;
      const c = d3.sum(rows, (r) => r.n * (r.w - mw) * (r.p - mp)), vw = d3.sum(rows, (r) => r.n * (r.w - mw) ** 2), vp = d3.sum(rows, (r) => r.n * (r.p - mp) ** 2);
      return c / Math.sqrt(vw * vp);
    };
    const allPairs = pairs.map((r) => ({ w: r.w, p: r.p, n: r.n }));
    const nPairs = d3.sum(pairs, (r) => r.n), rho = corr(allPairs);
    // mean pressure at weak and at strong winds, to show that the relation is not a straight line: hPa per 10 km/h of wind
    const meanP = (lo, hi) => { const a = allPairs.filter((r) => r.w >= lo && r.w < hi); return d3.sum(a, (r) => r.n * r.p) / d3.sum(a, (r) => r.n); };
    const slope = { low: (meanP(35, 40) - meanP(65, 70)) / (30 * KMH) * 10, high: (meanP(100, 105) - meanP(130, 135)) / (30 * KMH) * 10 };
    const lateBasins = basins.filter((b) => b.storms > 10 && b.pressure_from && b.pressure_from > Y0 + 10).sort((a, b) => a.sort - b.sort);
    root.querySelector('#stm-pairs-text').innerHTML = `
      <p>A tropical cyclone is a region of low air pressure. The lower the pressure at its centre, the steeper the drop from the air around it, and the faster the wind.</p>
      <p>Each point is a pair of wind and pressure recorded at the same time; the darker, the more often. There are <strong>${fmt(nPairs)} readings</strong> in all. The two go together closely
        (correlation ${fmt(rho, 2).replace('-', '−')}), but not in a straight line: between ${lim(35)} and ${lim(65)} km/h, the pressure is about ${fmt(slope.low, 1)} hPa lower for every 10 km/h more wind;
        between ${lim(100)} and ${lim(130)} km/h it is about ${fmt(slope.high, 1)} hPa lower.</p>
      <p>The curve has a physical reason. In a rotating storm the wind balances the drop in pressure towards the centre, and in the simplest form of that balance
        the wind grows with the square root of the drop (${cite('knaff2007', 'Knaff & Zehr 2007')}). Latitude, the size of the storm and the pressure around it shift the curve, which is part of why the points scatter.</p>
      <p>The two values are not always measured separately. Aircraft fly into storms routinely only in the North Atlantic and the eastern Pacific; elsewhere the pressure is estimated,
        mostly from satellite images (${cite('ibtracs_tech', 'IBTrACS documentation')}), and forecast centres use fixed formulas to turn one value into the other.</p>`;
    const pairsChart = root.querySelector('#stm-pairs-chart'), pairsTip = pairsChart.querySelector('.stm-tip');
    function drawPairs() {
      // one panel per group, side by side on the same scales (stacked on a phone), so that neither hides the other
      const W = pairsChart.clientWidth, cols = W < 620 ? 1 : 2, gap = 24, w = (W - gap * (cols - 1)) / cols;
      const h = W < 620 ? 280 : 380, m = { t: 30, r: 8, b: 38, l: 40 }, rowsN = Math.ceil(cells.length / cols), H = h * rowsN;
      const x = d3.scaleLinear().domain(d3.extent(pairs, (r) => r.p)).nice().range([m.l, w - m.r]);
      const y = d3.scaleLinear().domain([0, d3.max(pairs, (r) => r.w) * KMH]).nice().range([h - m.b, m.t]);
      const nMax = d3.max(cells, (c) => d3.max(c.rows, (r) => r.n)), op = d3.scaleLog().domain([1, nMax]).range([0.18, 0.95]);
      d3.select(pairsChart).selectAll('svg').remove();
      const svg = d3.select(pairsChart).insert('svg', ':first-child').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H).attr('role', 'img')
        .attr('aria-label', `Wind against central pressure for ${fmt(nPairs)} readings, in two panels: ${[...cells].reverse().map((c) => `${c.g.label}, ${fmt(d3.sum(c.rows, (r) => r.n))} readings`).join('; ')}. The lower the pressure, the stronger the wind, along a curve. Correlation ${fmt(rho, 2)}.`);
      const r = W < 620 ? 1.7 : 2;
      [...cells].reverse().forEach((c, k) => {
        const g = svg.append('g').attr('transform', `translate(${(k % cols) * (w + gap)},${Math.floor(k / cols) * h})`);
        g.append('g').attr('class', 'stm-axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickSize(-(w - m.l - m.r)).tickPadding(6));
        g.append('g').attr('class', 'stm-axis').attr('transform', `translate(0,${h - m.b})`).call(d3.axisBottom(x).ticks(5).tickSize(4).tickFormat(d3.format('d')));
        g.append('text').attr('class', 'stm-axis-lab stm-panel-lab').attr('x', 0).attr('y', 12).text(`${c.g.label}: wind, km/h`);
        g.append('text').attr('class', 'stm-axis-lab').attr('x', w - m.r).attr('y', h - 4).attr('text-anchor', 'end').text('Central pressure, hPa');
        g.append('line').attr('class', 'stm-base').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(0)).attr('y2', y(0));
        g.append('g').attr('class', `stm-g-${c.g.id}`).selectAll('circle').data(c.rows).join('circle').attr('class', 'stm-pair')
          .attr('cx', (q) => x(q.p)).attr('cy', (q) => y(q.w * KMH)).attr('r', r).attr('fill-opacity', (q) => op(q.n));
        g.append('rect').attr('class', 'stm-hit').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b)
          .on('pointermove pointerdown', (e) => {
            const [px, py] = d3.pointer(e), pr = Math.round(x.invert(px) / 2) * 2, wk = Math.round(y.invert(py) / KMH / 5) * 5;
            const hit = c.rows.find((q) => q.p === pr && q.w === wk);
            if (!hit) { pairsTip.hidden = true; return; }
            tipAt(pairsTip, pairsChart, (k % cols) * (w + gap) + x(pr), Math.floor(k / cols) * h + y(wk * KMH),
              `<b>${fmt(pr)} hPa, ${fmt(Math.round(wk * KMH))} km/h</b>${esc(c.g.label)}: ${fmt(hit.n)} readings`);
          })
          .on('pointerleave', () => { pairsTip.hidden = true; });
      });
    }
    new ResizeObserver(() => drawPairs()).observe(pairsChart);
    root.querySelector('#stm-pairs-note').innerHTML = `Six-hourly readings of ${Y0}–${Y1} with both values; wind in steps of 5 knots, pressure in steps of 2 hPa.
      ${lateBasins.length ? `Pressure is in this record for most storms only from ${lateBasins.map((b) => `${b.pressure_from} in the ${esc(b.name)}`).join(', ')}.` : ''} Source: ${src}.`;

    // rankings: strongest wind and longest life worldwide; lowest pressure where it has been recorded throughout
    const TOP = 20;
    const presBasins = basins.filter((b) => b.pressure_from && b.pressure_from <= Y0 + 10).map((b) => b.basin);
    const rank = (rows, key, dir) => [...rows].filter((s) => s[key] != null).sort((a, b) => dir * (a[key] - b[key]) || (a.p ?? 9999) - (b.p ?? 9999) || a.y - b.y).slice(0, TOP);
    const lists = [
      { title: 'Highest wind', unit: 'km/h', rows: rank(full, 'w', -1), v: (s) => kmh(s.w), len: (s) => s.w, zero: 0 },
      { title: 'Lowest central pressure', unit: 'hPa', rows: rank(full.filter((s) => presBasins.includes(s.b)), 'p', 1), v: (s) => s.p, len: (s) => 1013 - s.p, zero: 0 },
      { title: 'Longest at storm strength', unit: 'days', rows: rank(full, 'dur', -1), v: (s) => s.dur, len: (s) => s.dur, zero: 0, d: 1 },
    ];
    root.querySelector('#stm-ranks').innerHTML = lists.map((L) => {
      const max = d3.max(L.rows, L.len);
      return `<div class="stm-rank"><h3>${esc(L.title)}</h3><ol>${L.rows.map((s) => `<li tabindex="0" data-id="${esc(s.id)}"><span>${esc(stormName(s))} <small>${esc(B.get(s.b).name)}</small></span><b>${fmt(L.v(s), L.d || 0)} ${L.unit}</b><i style="--p:${(L.len(s) / max).toFixed(3)}"></i></li>`).join('')}</ol></div>`;
    }).join('');
    // tooltip: the storm's figures and a small map of its path, a dot every six hours, larger and darker where stronger
    const miniMap = (s, w, h) => {
      const tr = T && T.find((q) => q.s === s); if (!tr || !geo) return '';
      const lon = []; tr.lon.forEach((v, i) => { let x = v; if (i) { while (x - lon[i - 1] > 180) x -= 360; while (x - lon[i - 1] < -180) x += 360; } lon.push(x); });   // across the date line
      const fx = lon.map((x, i) => ({ lon: x, lat: tr.lat[i], raw: tr.raw[i], k: tr.k[i] })), strong = fx.filter((f) => f.raw >= 1), frame = strong.length > 1 ? strong : fx;
      const proj = d3.geoMercator().rotate([-d3.mean(d3.extent(frame, (f) => f.lon)), 0]).fitExtent([[16, 16], [w - 16, h - 16]], { type: 'MultiPoint', coordinates: frame.map((f) => [f.lon, f.lat]) });
      const cap = w * 2.3;   // never closer than about 25 degrees of longitude across
      if (proj.scale() > cap) {
        proj.scale(cap);
        const mid = proj([d3.mean(d3.extent(frame, (f) => f.lon)), d3.mean(d3.extent(frame, (f) => f.lat))]), o = proj.translate();
        proj.translate([o[0] + w / 2 - mid[0], o[1] + h / 2 - mid[1]]);
      }
      const xy = fx.map((f) => proj([f.lon, f.lat])), f0 = xy[fx.indexOf(frame[0])], end = f0[0] > w - 60;
      const land = d3.geoPath(proj.clipExtent([[0, 0], [w, h]]))({ type: 'GeometryCollection', geometries: geo.land }) || '';
      return `<svg class="stm-rmap" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><rect class="stm-csea" width="${w}" height="${h}"></rect><path class="stm-cland" d="${land}"></path>
        <path class="stm-cpath" d="${d3.line()(xy)}"></path>${fx.map((f, i) => (f.raw >= 1 ? `<circle class="stm-cfix" data-k="${f.k}" cx="${xy[i][0].toFixed(1)}" cy="${xy[i][1].toFixed(1)}" r="${(2 + f.k * 1.1).toFixed(1)}"></circle>`
          : `<circle class="stm-cfix is-weak" cx="${xy[i][0].toFixed(1)}" cy="${xy[i][1].toFixed(1)}" r="1.8"></circle>`)).join('')}
        <text class="stm-ilab" x="${(f0[0] + (end ? -7 : 7)).toFixed(1)}" y="${(f0[1] + (f0[1] < 22 ? 14 : -7)).toFixed(1)}" text-anchor="${end ? 'end' : 'start'}">${d3.utcFormat('%-d %b')(new Date(s.d0 + 'T00:00Z'))}</text></svg>`;
    };
    {
      const host = root.querySelector('.stm-ranks-host'), tip = host.querySelector('.stm-tip'), box = root.querySelector('#stm-ranks');
      const off = () => { tip.hidden = true; box.querySelectorAll('li.is-on').forEach((e) => e.classList.remove('is-on')); };
      const on = (e) => {
        const li = e.target.closest('li[data-id]'); if (!li) { off(); return; }
        if (li.classList.contains('is-on') && e.type === 'pointermove') return;
        off(); li.classList.add('is-on');
        const s = byId.get(li.dataset.id), r = host.getBoundingClientRect(), q = li.getBoundingClientRect();
        tipAt(tip, host, e.type === 'focusin' ? q.left - r.left + 40 : e.clientX - r.left, q.top - r.top, `<b>${esc(stormName(s))}</b>${esc(B.get(s.b).name)}<br>
          ${esc(CAT_NAME(s.c))} at its peak: ${fmt(kmh(s.w))} km/h${s.p ? `, ${fmt(s.p)} hPa` : ''}<br>At storm strength for ${fmt(s.dur, 1)} days${miniMap(s, 252, 150)}`);
      };
      box.addEventListener('pointermove', on); box.addEventListener('pointerdown', on); box.addEventListener('focusin', on);
      box.addEventListener('pointerleave', off); box.addEventListener('focusout', off);
    }
    const tiedWind = full.filter((s) => s.w === lists[0].rows[TOP - 1].w).length;
    root.querySelector('#stm-ranks-text').innerHTML = `
      <p>The ${TOP} storms at the top of each measure since ${Y0}. The three lists overlap less than one might expect: the longest-lived storms are rarely the strongest. Tap or hover over a storm for its path.</p>
      <p>The longest, ${esc(lists[2].rows[0].n)} in ${lists[2].rows[0].y}, was at storm strength for ${fmt(lists[2].rows[0].dur, 0)} days.</p>`;
    root.querySelector('#stm-ranks-note').innerHTML = `Wind: ${fmt(tiedWind)} storms share the wind of the last one listed (${fmt(kmh(lists[0].rows[TOP - 1].w))} km/h); those with the lower pressure are shown.
      Pressure: only the ${presBasins.map((b) => `${esc(B.get(b).name)} (in this record from ${B.get(b).pressure_from})`).join(' and the ')}; the bar is the distance below 1,013 hPa, the standard pressure at sea level.
      Duration: from the first to the last reading of at least ${lim(34)} km/h. Source: ${src}.`;

    // each storm's peak wind per season, and the season's highest (as in the author's 2018 chart, without a trend line)
    const peaksChart = root.querySelector('#stm-peaks-chart'), peaksTip = peaksChart.querySelector('.stm-tip');
    const tops = years.map((yr) => strongestOf(full.filter((s) => s.y === yr)));
    const topTr = trendOf(tops.map((s) => s.y), tops.map((s) => s.w * KMH)), topWords = trendWords(topTr, (v) => `${fmt(v)} km/h`, (v) => `${fmt(v, 1)} km/h`);
    function drawPeaks() {
      const w = peaksChart.clientWidth, h = w < 520 ? 270 : 350, m = { t: 30, r: 8, b: 24, l: 38 };
      const x = d3.scaleLinear().domain([Y0 - 0.6, Y1 + 0.6]).range([m.l, w - m.r]);
      const y = d3.scaleLinear().domain([0, d3.max(full, (s) => s.w) * KMH]).nice().range([h - m.b, m.t]);
      const band = (x(1) - x(0)) * 0.7;
      d3.select(peaksChart).selectAll('svg').remove();
      const svg = d3.select(peaksChart).insert('svg', ':first-child').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).attr('role', 'img')
        .attr('aria-label', `Peak wind of every storm by season, ${Y0} to ${Y1}, and the highest of each season with its smoothed course, from ${fmt(topTr.first)} km/h to ${fmt(topTr.last)} km/h. Trend: ${signed(topTr.perDecade, (v) => fmt(v, 1))} km/h per decade${topTr.clear ? '' : ', not distinguishable from chance'}.`);
      svg.append('g').attr('class', 'stm-axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(6).tickSize(-(w - m.l - m.r)).tickPadding(6));
      svg.append('g').attr('class', 'stm-axis').attr('transform', `translate(0,${h - m.b})`).call(d3.axisBottom(x).tickValues(years.filter((v) => v % 10 === 0)).tickSize(4).tickFormat(d3.format('d')));
      svg.append('text').attr('class', 'stm-axis-lab').attr('x', 0).attr('y', 12).text('Peak wind, km/h');
      svg.append('line').attr('class', 'stm-base').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(0)).attr('y2', y(0));
      // storms of a season with the same wind lie side by side
      const seen = new Map();
      svg.append('g').selectAll('circle').data(full).join('circle').attr('class', 'stm-peak').attr('r', w < 520 ? 1.3 : 1.8)
        .attr('cx', (s) => { const k = s.y + '|' + s.w, i = seen.get(k) || 0; seen.set(k, i + 1); return x(s.y) + ((i % 9) - 4) / 9 * band; })
        .attr('cy', (s) => y(s.w * KMH));
      svg.append('path').attr('class', 'stm-top-line').attr('d', d3.line().x((s) => x(s.y)).y((s) => y(s.w * KMH))(tops));
      svg.append('path').attr('class', 'stm-smooth').attr('d', d3.line().x((v, i) => x(topTr.xs[i])).y((v) => y(v))(topTr.fit));
      const dots = svg.append('g').selectAll('circle').data(tops).join('circle').attr('class', 'stm-top-dot').attr('r', w < 520 ? 2.5 : 3.5).attr('cx', (s) => x(s.y)).attr('cy', (s) => y(s.w * KMH));
      svg.append('rect').attr('class', 'stm-hit').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b)
        .on('pointermove pointerdown', (e) => {
          const yr = Math.max(Y0, Math.min(Y1, Math.round(x.invert(d3.pointer(e)[0])))), s = tops[yr - Y0];
          dots.attr('r', (q) => (q === s ? 5.5 : w < 520 ? 2.5 : 3.5));
          tipAt(peaksTip, peaksChart, x(s.y), y(s.w * KMH), `<b>${s.y}: ${esc(s.n || 'Unnamed storm')}</b><span class="stm-note">${esc(B.get(s.b).name)}</span>${fmt(kmh(s.w))} km/h${s.p ? `, ${fmt(s.p)} hPa` : ''}`);
        })
        .on('pointerleave', () => { dots.attr('r', w < 520 ? 2.5 : 3.5); peaksTip.hidden = true; });
    }
    new ResizeObserver(() => drawPeaks()).observe(peaksChart);
    root.querySelector('#stm-peaks-text').innerHTML = `
      <p>Each grey point is one storm at its strongest. The black line joins the strongest storm of each season, the red line is its smoothed course.</p>
      ${topWords.html}
      <p>One storm a year says little about all the others, and in early years storms far from land may be underrated${topTr.clear && topWords.up ? ', which alone would produce a rise' : ''}. This is my own look at the record, not an assessment; what can be said about storms as a whole is in the statements above.</p>`;
    root.querySelector('#stm-peaks-note').innerHTML = `Peak 1-minute sustained wind of ${fmt(full.length)} storms. No such chart is shown for pressure: outside the ${presBasins.map((b) => esc(B.get(b).name)).join(' and the ')} it is missing from this record in the earlier years. Source: ${src}.`;

    // ---------- what has changed ----------
    const wp = SEAS.get('WP') || [];
    // what the track record shows for each finding: value per season, and how to print it
    const MEASURE = {
      count: { rows: world, v: (r) => r.n, mean: (a) => d3.mean(a, (r) => r.n), f: (v) => fmt(v, 0), fd: (v) => `${fmt(v, 1)} storms`, unit: 'storms', zero: true,
        read: (tr) => (tr.clear ? `The IPCC nonetheless has low confidence in a long-term trend: how many storms were counted also depended on how well the oceans were watched.`
          : `This fits the IPCC's assessment: no clear trend in the number of storms.`),
        what: `Storms per season, worldwide` },
      major_share: { rows: world, v: (r) => r.fm / r.fh, mean: (a) => ratio(a, (r) => r.fm, (r) => r.fh), f: (v) => pct(v), fd: (v) => `${fmt(v * 100, 1)} percentage points`, unit: '', zero: true,
        read: (tr, w) => (tr.clear && w.up ? `The direction agrees with the IPCC's assessment.${w.early ? ` But almost all of the rise lies in the first half of the record, and the 1980s are the years in which the strength of storms far from land was estimated least well. Part of the rise may come from the record and not from the storms, so its size should not be read off this chart.` : ` How large the rise is should not be read off this chart: in the early years the strength of storms far from land was estimated less well.`}`
          : `In these counts the rise the IPCC assesses as likely does not stand out.`),
        what: `Share of six-hourly readings at hurricane strength that were at Category 3 or above, worldwide` },
      rapid: { rows: world, v: (r) => r.ri / r.n, mean: (a) => ratio(a, (r) => r.ri, (r) => r.n), f: (v) => pct(v), fd: (v) => `${fmt(v * 100, 1)} percentage points`, unit: '', zero: true,
        read: (tr, w) => (tr.clear && w.up ? `The direction agrees with the IPCC's assessment.`
          : `The IPCC assesses a rise as likely; ${w.up ? 'the curve here points the same way, but ' : ''}in this simple count, of storms with at least one such rise, it does not stand out from the variation between seasons.`),
        what: `Share of storms whose wind rose by ${lim(30)} km/h or more within 24 hours at least once, worldwide` },
      latitude: { rows: wp, v: (r) => r.lat, mean: (a) => d3.mean(a, (r) => r.lat), f: (v) => fmt(v, 1) + '°', fd: (v) => `${fmt(v, 2)}° of latitude`, unit: '', zero: false,
        read: (tr, w) => (tr.clear && w.up ? `The direction agrees with the IPCC's statement, which covers a longer time: since the 1940s.`
          : `The IPCC's statement covers a longer time, since the 1940s; in the seasons since ${Y0} alone the shift does not stand out.`),
        what: `Average distance from the equator at which storms reached their peak, ${B.get('WP') ? B.get('WP').name : ''}, in degrees of latitude` },
    };
    const changed = root.querySelector('.stm-changed');
    root.querySelector('#stm-changed-intro').innerHTML = `Whether storms have changed is harder to say than it seems: before satellites, storms far from land were missed,
      and the methods to estimate their strength have improved since. The statements below are the assessment of the Intergovernmental Panel on Climate Change (IPCC),
      quoted word for word, with the confidence it gives. Next to each is what the track record since ${Y0} shows: the points are single seasons, the red line their smoothed course. With each comes the trend per decade, and whether it stands out from the variation between seasons.
      The IPCC names no periods to compare; its statements on the strongest storms and on rapid intensification speak of change over four decades. These trends are my own reading of ${fmt(years.length)} seasons, not an assessment.`;
    const observed = findings.filter((f) => f.kind === 'observed').sort((a, b) => a.sort - b.sort);
    const minis = [];
    observed.forEach((f) => {
      const M = MEASURE[f.finding_id];
      const block = document.createElement('div');
      block.className = 'block'; block.id = `stm-f-${f.finding_id}`;
      let bodyHtml;
      if (M) {
        M.tr = trendOf(M.rows.map((r) => r.y), M.rows.map(M.v)); M.words = trendWords(M.tr, M.f, M.fd);
        bodyHtml = `<p class="stm-finding__head">${esc(M.what)}. <strong>Trend: ${signed(M.tr.perDecade, M.fd)} per decade${M.tr.clear ? '' : ', not distinguishable from chance'}.</strong></p>
          <div class="stm-key" aria-hidden="true"><span><i class="stm-dotkey"></i>One season</span><span><i data-k="smooth"></i>Smoothed course</span></div>
          <div class="stm-chart stm-mini"><div class="stm-tip" hidden></div></div>
          <p class="stm-note">The red line is a local regression (loess) over the nearest ${fmt(SMOOTH * 100)}% of the seasons. Trend and test: see <a href="#stm-method">Method and sources</a>.</p>
          <details class="stm-table"><summary>The numbers as a table</summary><div class="stm-table__scroll"><table>
            <thead><tr><th scope="col">Season</th><th scope="col">${esc(M.what)}</th></tr></thead>
            <tbody>${M.rows.map((r) => `<tr><td>${r.y}</td><td>${M.f(M.v(r))}</td></tr>`).join('')}</tbody></table></div></details>`;
      } else {
        // no rainfall in the track record: show what the statement itself rests on, the studies of single storms
        const rain = attributions.filter((r) => r.aspect === 'Rain').sort((x, y) => x.year - y.year);
        bodyHtml = `<p class="stm-finding__head">What studies of single storms found on rain. <strong>${fmt(rain.length)} findings, ${d3.min(rain, (r) => +r.year)}–${d3.max(rain, (r) => +r.year)}.</strong></p>
          <div class="stm-wscroll"><table class="stm-wtable stm-raintable"><thead><tr><th scope="col">Storm</th><th scope="col">Finding</th><th scope="col">Study</th></tr></thead>
            <tbody>${rain.map((r) => `<tr><th scope="row">${esc(r.storm)}${r.storm_id ? ` ${r.year}` : ''}</th><td>${esc(r.finding)}</td><td><a href="${esc(r.source_url)}">${esc(r.study.split(',')[0])}</a>${r.kind === 'peer-reviewed' ? '' : `, ${esc(r.kind)}`}</td></tr>`).join('')}</tbody></table></div>
          <p class="stm-note">Each study measures something different (totals or rates, the worst-hit area or the whole storm), so the figures cannot be set on one scale. There is no trend chart here:
            the track record holds wind and pressure, but no rainfall. All findings, with the sentences they are taken from: <a href="#stm-attribution">What climate change contributed</a>.</p>`;
      }
      block.innerHTML = `<div class="block__rail">
          <h3>${esc(f.feature)}</h3>
          <p class="stm-conf">${esc(f.headline)}</p>
          <blockquote class="stm-quote"><p>“${esc(f.statement)}”</p>
            <cite><a href="${esc(f.source_url)}">${esc(f.source)}</a>, ${esc(f.location)}</cite></blockquote>
          ${M ? `<div class="stm-prose"><p class="stm-conf">What the track record shows</p>${M.words.html}<p>${M.read(M.tr, M.words)}</p></div>` : ''}
        </div><div class="block__body">${bodyHtml}</div>`;
      changed.insertBefore(block, root.querySelector('#stm-peaks'));   // the findings first, our own look at the extremes last
      if (M) minis.push({ el: block.querySelector('.stm-mini'), M });
    });
    function drawMini({ el, M }) {
      const tip = el.querySelector('.stm-tip');
      const w = el.clientWidth, h = w < 520 ? 180 : 220, m = { t: 12, r: 8, b: 24, l: 38 };
      const vals = M.rows.map(M.v);
      const x = d3.scaleLinear().domain([Y0 - 0.5, Y1 + 0.5]).range([m.l, w - m.r]);
      const y = d3.scaleLinear().domain(M.zero ? [0, d3.max(vals)] : d3.extent(vals)).nice(4).range([h - m.b, m.t]);
      d3.select(el).selectAll('svg').remove();
      const svg = d3.select(el).insert('svg', ':first-child').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).attr('role', 'img')
        .attr('aria-label', `${M.what}, ${Y0} to ${Y1}, per season and as a smoothed curve that runs from ${M.f(M.tr.first)} to ${M.f(M.tr.last)}. Trend: ${signed(M.tr.perDecade, M.fd)} per decade${M.tr.clear ? '' : ', not distinguishable from chance'}.`);
      svg.append('g').attr('class', 'stm-axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(4).tickSize(-(w - m.l - m.r)).tickPadding(6).tickFormat(M.f));
      svg.append('g').attr('class', 'stm-axis').attr('transform', `translate(0,${h - m.b})`).call(d3.axisBottom(x).tickValues(years.filter((v) => v % 10 === 0)).tickSize(4).tickFormat(d3.format('d')));
      if (M.zero) svg.append('line').attr('class', 'stm-base').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(0)).attr('y2', y(0));
      svg.append('path').attr('class', 'stm-line').attr('d', d3.line().x((r) => x(r.y)).y((r) => y(M.v(r)))(M.rows));
      const dots = svg.selectAll('.stm-dot').data(M.rows).join('circle').attr('class', 'stm-dot').attr('r', w < 520 ? 2 : 2.5).attr('cx', (r) => x(r.y)).attr('cy', (r) => y(M.v(r)));
      svg.append('path').attr('class', 'stm-smooth').attr('d', d3.line().x((v, i) => x(M.tr.xs[i])).y((v) => y(v))(M.tr.fit));
      svg.append('rect').attr('class', 'stm-hit').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b)
        .on('pointermove pointerdown', (e) => {
          const [px] = d3.pointer(e), yr = Math.round(x.invert(px));
          const r = M.rows.reduce((b, q) => (Math.abs(q.y - yr) < Math.abs(b.y - yr) ? q : b));
          dots.classed('is-on', (q) => q === r).attr('r', (q) => (q === r ? 4.5 : w < 520 ? 2 : 2.5));
          tipAt(tip, el, x(r.y), y(M.v(r)), `<b>${r.y}</b>${M.f(M.v(r))}${M.unit ? ' ' + M.unit : ''}<br>Smoothed: ${M.f(M.tr.fit[M.rows.indexOf(r)])}`);
        })
        .on('pointerleave', () => { dots.classed('is-on', false).attr('r', w < 520 ? 2 : 2.5); tip.hidden = true; });
    }
    minis.forEach((mi) => new ResizeObserver(() => drawMini(mi)).observe(mi.el));

    // ---------- what makes a storm a disaster: a drawn scene, one change per step ----------
    // Geometry in a 800 x 500 box: the coast from above (top), the same coast from the side (bottom). No data: an explanation.
    const SCENE = [
      { R: 44, speed: 1, tide: 0, houses: 4, prep: 0, title: 'A strong storm reaches a coast.',
        text: 'It is small and moves fast. The wind pushes the sea up against the shore: the storm surge. A few houses stand near the water.',
        alt: 'A small storm seen from above nears a coast with a few houses. Seen from the side, the sea rises a little at the shore.' },
      { R: 112, speed: 1, tide: 0, houses: 4, prep: 0, title: 'The same wind, a wider storm.',
        text: 'A wide storm pushes more water, onto a longer stretch of coast, for longer. The surge is higher and reaches further inland.',
        alt: 'The storm is much wider. The surge is higher and reaches further up the shore.' },
      { R: 112, speed: 0.25, tide: 0, houses: 4, prep: 0, title: 'It slows down.',
        text: 'A storm that crawls or stalls rains on the same land for days. Rivers and low ground fill up far from the shore, where no surge arrives.',
        alt: 'The storm moves slowly and the rain is dense. Low ground inland fills with water.' },
      { R: 112, speed: 0.25, tide: 6, houses: 4, prep: 0, title: 'The sea is higher to begin with.',
        text: 'The surge comes on top of the tide, and on top of sea-level rise. The same push of water now gets further.',
        alt: 'The sea level is higher before the storm arrives, and the surge reaches further.' },
      { R: 112, speed: 0.25, tide: 6, houses: 14, prep: 0, title: 'More people live there.',
        text: 'Nothing about the storm has changed in this step. There is more to destroy: homes, roads, businesses, and more of it insured, so the bill grows even when the storm does not.',
        alt: 'Many more houses now stand on the coast and on the low ground.' },
      { R: 112, speed: 0.25, tide: 6, houses: 14, prep: 1, title: 'A warning, and somewhere to go.',
        text: 'The water is the same and so is the damage. But people were warned in time and have a shelter on higher ground. Whether a storm kills dozens or thousands is decided here.',
        alt: 'The same flood, but the people have moved from the houses to a shelter on high ground.' },
    ];
    const sceneSteps = root.querySelector('#stm-scene-steps');
    sceneSteps.innerHTML = SCENE.map((s, i) => `<div class="step"><div class="step__text"><p><strong>${esc(s.title)}</strong> ${esc(s.text)}</p><p class="stm-ex" data-ex="${i}"></p></div></div>`).join('');
    (function scene() {
      const el = root.querySelector('#stm-scene'), countEl = root.querySelector('#stm-scene-count');
      const VW = 800, VH = 500, COAST = 500, SEA = 400, PLAN_Y = 100;
      const V = 2.4, up = (y) => SEA - (SEA - y) * V;                                       // heights are drawn 2.4 times too tall, to be readable
      const LAND = [[500, 392], [620, 370], [680, 384], [740, 368], [800, 360]].map(([x, y]) => [x, up(y)]);   // the ground from the shore inland, with a low valley
      const landY = (x) => { for (let i = 1; i < LAND.length; i++) if (x <= LAND[i][0]) { const [x0, y0] = LAND[i - 1], [x1, y1] = LAND[i]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); } return LAND[LAND.length - 1][1]; };
      const HX = [508, 522, 540, 556, 574, 592, 612, 640, 662, 684, 704, 726, 756, 782], FIRST = [1, 5, 9, 12], SHELTER = 770;
      const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${VW} ${VH}`).attr('role', 'img').attr('preserveAspectRatio', 'xMidYMid meet');
      // from above
      svg.append('rect').attr('class', 'stm-sc-sea').attr('x', 0).attr('y', 0).attr('width', VW).attr('height', 200);
      svg.append('path').attr('class', 'stm-sc-land').attr('d', `M${COAST},0 Q${COAST - 14},50 ${COAST},100 T${COAST},200 H${VW} V0 Z`);
      const coastHit = svg.append('line').attr('class', 'stm-sc-hit').attr('x1', COAST - 3).attr('x2', COAST - 3);
      const planHouses = svg.append('g').selectAll('rect').data(HX).join('rect').attr('class', 'stm-sc-house').attr('width', 7).attr('height', 7)
        .attr('x', (x) => x + 4).attr('y', (x, i) => 30 + ((i * 53) % 140));
      const storm = svg.append('g');
      const field = storm.append('circle').attr('class', 'stm-sc-field').attr('cy', PLAN_Y);
      const core = storm.append('circle').attr('class', 'stm-sc-core').attr('cy', PLAN_Y);
      const eye = storm.append('circle').attr('class', 'stm-sc-eye').attr('cy', PLAN_Y).attr('r', 5);
      const arrow = svg.append('g').attr('class', 'stm-sc-arrow');
      const arrowLine = arrow.append('line').attr('y1', PLAN_Y).attr('y2', PLAN_Y), arrowHead = arrow.append('path');
      const speedLab = svg.append('text').attr('class', 'stm-sc-lab').attr('y', PLAN_Y - 10);
      svg.append('text').attr('class', 'stm-sc-lab stm-sc-lab--view').attr('x', 8).attr('y', 18).text('From above');
      svg.append('text').attr('class', 'stm-sc-lab stm-sc-lab--view').attr('x', 8).attr('y', 232).text('From the side');
      // from the side
      const rain = svg.append('g').attr('class', 'stm-sc-rain');
      const cloud = svg.append('ellipse').attr('class', 'stm-sc-cloud').attr('cy', 246).attr('ry', 13);
      const seaBody = svg.append('path').attr('class', 'stm-sc-water');
      const pond = svg.append('path').attr('class', 'stm-sc-water');
      svg.append('path').attr('class', 'stm-sc-ground').attr('d', `M0,488 L${COAST},${LAND[0][1]} ${LAND.slice(1).map((p) => `L${p[0]},${p[1]}`).join(' ')} V${VH} H0 Z`);
      const before = svg.append('line').attr('class', 'stm-sc-before').attr('x1', 0).attr('x2', COAST).attr('y1', SEA).attr('y2', SEA);
      const beforeLab = svg.append('text').attr('class', 'stm-sc-lab').attr('x', 8).attr('y', SEA + 16).text('Normal sea level');
      const surgeLab = svg.append('text').attr('class', 'stm-sc-lab stm-sc-lab--strong').attr('text-anchor', 'end');
      const houses = svg.append('g').selectAll('path').data(HX).join('path').attr('class', 'stm-sc-house')
        .attr('d', (x) => { const y = landY(x); return `M${x - 7},${y} V${y - 11} L${x},${y - 19} L${x + 7},${y - 11} V${y} Z`; });
      const shelter = svg.append('g').attr('class', 'stm-sc-shelter');
      { const y = landY(SHELTER); shelter.append('path').attr('d', `M${SHELTER - 16},${y} V${y - 26} L${SHELTER},${y - 38} L${SHELTER + 16},${y - 26} V${y} Z`);
        shelter.append('text').attr('class', 'stm-sc-lab').attr('x', VW - 4).attr('y', y - 44).attr('text-anchor', 'end').text('Shelter'); }
      const people = svg.append('g').selectAll('circle').data(HX).join('circle').attr('class', 'stm-sc-person').attr('r', 2.6);
      let first = true;
      function set(i) {
        const s = SCENE[i], T = (sel) => (reduced || first ? sel : sel.transition().duration(900).ease(d3.easeCubicInOut));
        const sea = SEA - s.tide * V, surge = (6 + s.R * 0.1 + (s.R > 60 ? 4 : 0)) * V, level = sea - surge, rainAmt = s.speed < 0.5 ? 1 : 0.12;
        let reach = COAST; while (reach < VW && landY(reach) > level) reach += 1;
        const pondLevel = up(384 - rainAmt * 12), wetPond = (x) => rainAmt > 0.5 && x > 620 && x < 740 && landY(x) > pondLevel;
        const shown = (k) => s.houses >= HX.length || FIRST.includes(k), wet = (x) => x < reach || wetPond(x);
        const cx = COAST - 30 - s.R * 0.55;
        T(field).attr('cx', cx).attr('r', s.R); T(core).attr('cx', cx).attr('r', s.R * 0.36); T(eye).attr('cx', cx);
        const len = 26 + s.speed * 70, ax = cx + 14;
        T(arrowLine).attr('x1', ax).attr('x2', ax + len); T(arrowHead).attr('d', `M${ax + len + 8},${PLAN_Y} l-9,-5 v10 Z`);
        speedLab.attr('x', ax).text(s.speed < 0.5 ? 'slow' : 'fast');
        const half = Math.min(96, s.R * 0.9);
        T(coastHit).attr('y1', PLAN_Y - half).attr('y2', PLAN_Y + half);
        T(cloud).attr('cx', COAST + 20).attr('rx', 90 + s.R * 1.8);
        const drops = d3.range(Math.round(rainAmt * 60)).map((k) => ({ x: 330 + ((k * 37) % 460), y: 262 + ((k * 61) % 34) }));
        rain.selectAll('line').data(drops).join('line').attr('x1', (d) => d.x).attr('x2', (d) => d.x - 4).attr('y1', (d) => d.y).attr('y2', (d) => d.y + 10);
        // the sea: flat far out, rising to the surge level at the shore, then level inland until it meets the ground
        T(seaBody).attr('d', `M0,${sea} L${COAST - 230},${sea} Q${COAST - 80},${sea} ${COAST},${level} L${reach},${level} L${reach},${landY(reach)} L${COAST},${LAND[0][1]} L0,488 Z`);
        const pl = d3.range(620, 741).filter((x) => landY(x) > pondLevel);
        T(pond).attr('d', rainAmt > 0.5 ? `M${pl[0]},${pondLevel} L${pl[pl.length - 1]},${pondLevel} ${[...pl].reverse().map((x) => `L${x},${landY(x)}`).join(' ')} Z` : `M680,${landY(680)} L680,${landY(680)} Z`).style('opacity', rainAmt > 0.5 ? 1 : 0);
        T(before).style('opacity', 1); beforeLab.text(s.tide ? 'Sea level before: higher' : 'Sea level before the storm');
        T(before).attr('y1', sea).attr('y2', sea); beforeLab.attr('y', sea + 16);
        surgeLab.attr('x', COAST - 8).attr('y', level - 8).text('Storm surge');
        houses.classed('is-wet', (x) => wet(x)); T(houses).style('opacity', (x, k) => (shown(k) ? 1 : 0));
        planHouses.classed('is-wet', (x) => wet(x)); T(planHouses).style('opacity', (x, k) => (shown(k) ? 1 : 0));
        T(shelter).style('opacity', s.prep ? 1 : 0);
        T(people).style('opacity', (x, k) => (shown(k) ? 1 : 0))
          .attr('cx', (x, k) => (s.prep ? SHELTER - 13 + (k % 7) * 4.3 : x)).attr('cy', (x, k) => (s.prep ? landY(SHELTER) - 6 - Math.floor(k / 7) * 7 : landY(x) - 5));
        const nShown = HX.filter((x, k) => shown(k)).length, nWet = HX.filter((x, k) => shown(k) && wet(x)).length;
        countEl.textContent = `${nWet} of ${nShown} houses stand in water${s.prep ? '; everyone is in the shelter' : ''}.`;
        svg.attr('aria-label', `${s.alt} ${countEl.textContent}`);
        el.dataset.count = `${nWet}/${nShown}`;
        sceneSteps.querySelectorAll('.step').forEach((e, j) => e.classList.toggle('is-active', j === i));
        first = false;
      }
      set(0);
      if (window.FCC && FCC.scrolly) FCC.scrolly({ root: root.querySelector('#stm-scene-story'), onStep: (i) => set(i) });
    }());

    // ---------- the storm table: strength at landfall against damage and deaths ----------
    {
      const usd = (v) => (v == null ? '–' : `$${fmt(v, v < 10 ? 1 : 0)} bn`);
      const BASE = impacts[0].damage_base_year;
      const withDmg = impacts.filter((r) => r.damage_base_bn != null), byDmg = [...withDmg].sort((a, b) => b.damage_base_bn - a.damage_base_bn);
      const byDeaths = [...impacts].sort((a, b) => b.deaths_shown - a.deaths_shown);
      const catName = (c) => (c <= 0 ? 'below hurricane strength' : `Category ${c}`);
      const TOPN = 5, weakTop = byDmg.slice(0, TOPN).filter((r) => r.landfall_category <= 3), cat5 = impacts.filter((r) => r.landfall_category === 5);
      root.querySelector('#stm-impact-text').innerHTML = `
        <p>${fmt(impacts.length)} storms of ${d3.min(impacts, (r) => r.year)}–${d3.max(impacts, (r) => r.year)} with an official report, placed by the wind at the landfall that did the damage.</p>
        <p><strong>The costliest, ${esc(byDmg[0].name)} (${byDmg[0].year}), came ashore as ${catName(byDmg[0].landfall_category)}</strong>: ${usd(byDmg[0].damage_base_bn)} in dollars of ${BASE}.
          Of the ${TOPN} costliest, ${fmt(weakTop.length)} ${weakTop.length === 1 ? 'was' : 'were'} at Category 3 or below at landfall${weakTop.length ? ` (${weakTop.map((r) => esc(r.name)).join(', ')})` : ''}.
          The ${fmt(cat5.length)} that struck at Category 5 (${cat5.map((r) => esc(r.name)).join(', ')}) caused ${usd(d3.min(cat5.filter((r) => r.damage_base_bn != null), (r) => r.damage_base_bn))} to ${usd(d3.max(cat5, (r) => r.damage_base_bn))}, where the report gives a figure.</p>
        <p><strong>The deadliest, ${esc(byDeaths[0].name)} (${byDeaths[0].year}), made landfall ${byDeaths[0].landfall_category <= 0 ? 'below hurricane strength' : `at ${catName(byDeaths[0].landfall_category)}`}</strong>,
          with ${byDeaths[0].deaths_qualifier ? esc(byDeaths[0].deaths_qualifier) + ' ' : ''}${fmt(byDeaths[0].deaths_shown)} deaths in ${esc(byDeaths[0].deaths_scope)}.</p>`;
      const chart = root.querySelector('#stm-impact-chart'), tip = chart.querySelector('.stm-tip');
      const eyewitness = (r) => /eyewitness/.test(r.surge_kind || '');
      const water = (r) => `${eyewitness(r) ? 'more than' : 'up to'} ${fmt(r.surge_m, 1)}`;
      const short = (s) => (s || '').split(' (')[0];
      const PANELS = [{ id: 'dmg', title: `Damage, $ bn of ${BASE} (log scale)`, rows: withDmg, v: (r) => r.damage_base_bn, f: usd },
        { id: 'deaths', title: 'Deaths (log scale)', rows: impacts, v: (r) => r.deaths_shown, f: (v) => fmt(v) }];
      const CATS_KT = [64, 83, 96, 113, 137];
      function drawImpact() {
        const W = chart.clientWidth, cols = W < 620 ? 1 : 2, gap = 28, w = (W - gap * (cols - 1)) / cols, h = W < 620 ? 300 : 400, m = { t: 34, r: 14, b: 50, l: 44 };
        const x = d3.scaleLinear().domain([d3.min(impacts, (r) => r.landfall_wind_kt) - 8, d3.max(impacts, (r) => r.landfall_wind_kt) + 8]).range([m.l, w - m.r]);
        d3.select(chart).selectAll('svg').remove();
        const svg = d3.select(chart).insert('svg', ':first-child').attr('viewBox', `0 0 ${W} ${h * Math.ceil(2 / cols)}`).attr('height', h * Math.ceil(2 / cols)).attr('role', 'img')
          .attr('aria-label', `Two charts of ${impacts.length} storms: wind at landfall against damage, and against deaths, both on scales that multiply by ten. The points are widely scattered; the table below has the numbers.`);
        PANELS.forEach((P, k) => {
          const g = svg.append('g').attr('transform', `translate(${(k % cols) * (w + gap)},${Math.floor(k / cols) * h})`);
          const y = d3.scaleLog().domain([d3.min(P.rows, P.v) * 0.7, d3.max(P.rows, P.v) * 1.5]).range([h - m.b, m.t]);
          g.append('g').attr('class', 'stm-axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues(y.ticks().filter((v) => /^[125]/.test(String(v)))).tickSize(-(w - m.l - m.r)).tickPadding(6).tickFormat(d3.format('~s')));
          // category bands along the bottom
          const edges = [x.domain()[0], ...CATS_KT.filter((c) => c > x.domain()[0] && c < x.domain()[1]), x.domain()[1]];
          CATS_KT.filter((c) => c > x.domain()[0] && c < x.domain()[1]).forEach((c) => g.append('line').attr('class', 'stm-catline').attr('x1', x(c)).attr('x2', x(c)).attr('y1', m.t).attr('y2', h - m.b + 16));
          edges.slice(0, -1).forEach((e, j) => { const c = CATS_KT.filter((q) => q <= e + 0.01).length; if (x(edges[j + 1]) - x(e) > 14) g.append('text').attr('class', 'stm-axis-lab').attr('x', (x(e) + x(edges[j + 1])) / 2).attr('y', h - m.b + 14).attr('text-anchor', 'middle').text(c ? c : '<1'); });
          g.append('text').attr('class', 'stm-axis-lab').attr('x', w - m.r).attr('y', h - 16).attr('text-anchor', 'end').text('Category at landfall (by wind)');
          g.append('text').attr('class', 'stm-axis-lab stm-panel-lab').attr('x', 0).attr('y', 12).text(P.title);
          const top = new Set([...P.rows].sort((a, b) => P.v(b) - P.v(a)).slice(0, 4).concat(P.id === 'dmg' ? P.rows.filter((r) => r.landfall_category === 5) : [], [...P.rows].sort((a, b) => a.landfall_wind_kt - b.landfall_wind_kt).slice(0, P.id === 'dmg' ? 2 : 1)));
          const pt = g.selectAll('g.stm-ipt').data(P.rows).join('g').attr('class', 'stm-ipt').attr('transform', (r) => `translate(${x(r.landfall_wind_kt)},${y(P.v(r))})`);
          pt.append('circle').attr('class', (r) => `stm-idot${P.id === 'deaths' && r.deaths_basis === 'direct only' ? ' stm-idot--part' : ''}`).attr('r', 5);
          // labels: to the right, else to the left, else none (the point still answers to the pointer)
          const boxes = P.rows.map((r) => [x(r.landfall_wind_kt) - 7, y(P.v(r)) - 7, x(r.landfall_wind_kt) + 7, y(P.v(r)) + 7]);
          const hits = (q) => boxes.some((o) => q[0] < o[2] && q[2] > o[0] && q[1] < o[3] && q[3] > o[1]);
          const side = new Map();
          [...top].sort((a, b) => P.v(b) - P.v(a)).forEach((r) => {
            const px = x(r.landfall_wind_kt), py = y(P.v(r)), tw = r.name.length * 7.4 + 4;
            const right = [px + 8, py - 8, px + 8 + tw, py + 8], left = [px - 8 - tw, py - 8, px - 8, py + 8];
            const pick = right[2] < w - m.r + 10 && !hits(right) ? 1 : left[0] > m.l && !hits(left) ? -1 : 0;
            if (pick) { side.set(r, pick); boxes.push(pick > 0 ? right : left); }
          });
          pt.filter((r) => side.has(r)).append('text').attr('class', 'stm-ilab').attr('x', (r) => 8 * side.get(r)).attr('y', 4)
            .attr('text-anchor', (r) => (side.get(r) < 0 ? 'end' : 'start')).text((r) => r.name);
          pt.append('circle').attr('class', 'stm-hit').attr('r', 14)
            .on('pointerenter pointerdown', (e, r) => {
              pt.classed('is-on', (q) => q === r);
              tipAt(tip, chart, (k % cols) * (w + gap) + x(r.landfall_wind_kt), Math.floor(k / cols) * h + y(P.v(r)),
                `<b>${esc(r.name)} (${r.year})</b><span class="stm-note">${esc(r.landfall_place)}</span>
                 At landfall: ${fmt(kmh(r.landfall_wind_kt))} km/h, ${catName(r.landfall_category)}${r.peak_category > r.landfall_category ? `; at its peak Category ${r.peak_category}` : ''}<br>
                 ${r.surge_m != null ? `Water ${water(r)} m (${esc(short(r.surge_place))})<br>` : ''}${r.rain_mm != null ? `Rain up to ${fmt(r.rain_mm)} mm (${esc(short(r.rain_place))})` : ''}<br>
                 Deaths: ${r.deaths_qualifier ? esc(r.deaths_qualifier) + ' ' : ''}${fmt(r.deaths_shown)} (${esc(r.deaths_basis)}; ${esc(r.deaths_scope)})<br>
                 Damage: ${r.damage_usd_bn != null ? `${usd(r.damage_usd_bn)} then, ${usd(r.damage_base_bn)} in ${BASE} dollars` : r.damage_low_bn != null ? `$${fmt(r.damage_low_bn)}–${fmt(r.damage_high_bn)} bn` : 'no figure in the report'}${r.damage_scope ? ` (${esc(r.damage_scope)})` : ''}`);
            })
            .on('pointerleave', () => { pt.classed('is-on', false); tip.hidden = true; });
        });
      }
      new ResizeObserver(() => drawImpact()).observe(chart);
      const noDmg = impacts.filter((r) => r.damage_base_bn == null);
      const mitch = impacts.find((r) => r.name === 'Mitch'), mitchMissing = lossFacts.find((f) => f.fact_id === 'mitch_missing'), mitchWmo = lossFacts.find((f) => f.fact_id === 'mitch_deaths_wmo');
      root.querySelector('#stm-impact-note').innerHTML = `These are storms chosen because they were severe, most of them in the United States, where such reports are written; they are not a sample of all storms.
        Deaths and damage are those of the country of the landfall shown, as the report gives them: for some storms a total, for others direct and indirect deaths, for some only direct ones.
        Water and rain are the highest values the report gives for the storm, wherever measured, for some storms in another country than the landfall shown; the table names the places.${impacts.some(eyewitness) ? ` ${impacts.filter(eyewitness).map((r) => esc(r.name)).join(', ')}: the water level is from eyewitness accounts, not a gauge.` : ''}
        Both vertical scales are logarithmic: each step up is a multiple, so distances understate the differences.${impacts.some((r) => r.deaths_basis === 'direct only') ? ' A hollow dot counts direct deaths only.' : ''}
        Damage is converted to dollars of ${BASE} with US consumer prices.${noDmg.length ? ` No single damage figure: ${noDmg.map((r) => `${esc(r.name)} (${r.damage_low_bn != null ? `a range of $${fmt(r.damage_low_bn)}–${fmt(r.damage_high_bn)} bn, not drawn` : 'none in the report'})`).join(', ')}.` : ''}
        ${mitch && mitchMissing && mitchWmo ? `${esc(mitch.name)}: the ${fmt(mitch.deaths_shown)} deaths in Honduras were counted by December 1998. The report adds: “${esc(mitchMissing.quote)}” The World Meteorological Organization lists ${fmt(mitchWmo.value)} deaths in Honduras (<a href="${esc(mitchWmo.source_url)}">WMO 2021</a>, ${esc(mitchWmo.location)}).` : ''}
        Sources: the National Hurricane Center's reports on each storm, linked in the table; consumer prices from the <a href="https://data.bls.gov/timeseries/CUUR0000SA0">US Bureau of Labor Statistics</a>.`;
      const wl = references.find((r) => r.ref_id === 'wgii_losses'), we = references.find((r) => r.ref_id === 'wgii_exposure');
      const exposure = lossFacts.find((f) => f.fact_id === 'ipcc_exposure_major');
      if (wl && we) root.querySelector('#stm-impact-text').insertAdjacentHTML('beforeend', `
        <p><strong>Why losses grow.</strong> Mostly because more people and property stand in the path of storms.${exposure ? ` The IPCC in 2012: “${esc(exposure.quote)}” (<a href="${esc(exposure.source_url)}">SREX</a>, ${esc(exposure.location)}).` : ''} And in 2022: “${esc(we.supports)}” (<a href="${esc(we.source_url)}">${esc(we.citation)}</a>).
          And warming adds to it: “${esc(wl.supports)}” (${esc(wl.citation.split(', ').pop())}).</p>`);
      // Who loses what: dollars in rich countries, lives and a larger part of the economy in poorer ones
      {
        const L = (id) => lossFacts.find((f) => f.fact_id === id), need = ['tc_deaths', 'tc_deaths_top3', 'tc_losses_us', 'ipcc_losses_developed', 'ipcc_losses_gdp', 'ipcc_deaths_developing', 'ipcc_mortality_15', 'insured_world', 'uninsured_emerging_low', 'melissa_insured', 'melissa_economic', 'melissa_gdp_report', 'tc_losses', 'uninsured_emerging_high'];
        const S = (name) => damageShares.find((d) => d.name === name), pct = (v) => fmt(v, v >= 10 ? 0 : v >= 1 ? 1 : 2);
        const cite = (f) => `<a href="${esc(f.source_url)}">${esc(f.source.split(',')[0])}</a>, ${esc(f.location)}`;
        const el = root.querySelector('#stm-wealth');
        if (need.every(L) && damageShares.length && S('Katrina') && S('Matthew') && S('Melissa')) {
          const wmo = L('tc_deaths'), us = L('tc_losses_us'), top = L('tc_deaths_top3'), sig = L('uninsured_emerging_low'), mi = L('melissa_insured'), me = L('melissa_economic');
          const k = S('Katrina'), m = S('Matthew'), j = S('Melissa'), jr = L('melissa_gdp_report');
          const jLow = 100 * me.value / j.gdp_usd_bn;   // Melissa with the lower of the two published estimates of the damage
          const share = (d) => (d === j ? `${pct(jLow)}–${pct(j.damage_pct_gdp)}` : pct(d.damage_pct_gdp));
          const kat = impacts.find((r) => r.name === 'Katrina'), mar = impacts.find((r) => r.name === 'Maria');
          const sd = caseFacts.find((f) => f.case_id === 'sidr' && f.fact_id === 'sidr_deaths'), bh = caseFacts.find((f) => f.case_id === 'sidr' && f.fact_id === 'bhola_deaths');
          const maxD = d3.max(damageShares, (d) => d.damage_usd_bn), maxS = d3.max(damageShares, (d) => d.damage_pct_gdp);
          const multi = damageShares.filter((d) => d.iso3.includes('+')), extra = damageShares.filter((d) => !impacts.some((r) => r.storm_id === d.storm_id));
          el.innerHTML = `<div class="block__rail"><h3>Who loses what</h3><div class="stm-prose">
            <p>Where a storm lands decides what kind of loss it leaves. Counted in dollars, most of the damage is in rich countries: the United States alone accounts for
              ${fmt(us.value)}% of the US$ ${fmt(L('tc_losses').value, 1)} trillion lost to tropical cyclones worldwide in ${esc(us.period)}. Counted in lives, it is the reverse: Bangladesh, Myanmar and India together account for
              ${fmt(top.value)}% of the ${fmt(wmo.value)} deaths (${cite(wmo)}). The IPCC found the same for all natural disasters: “${esc(L('ipcc_losses_developed').quote)}” and
              “${esc(L('ipcc_deaths_developing').quote)}” (${cite(L('ipcc_deaths_developing'))}).</p>
            <p>The dollar figure misleads in one respect. Set against what a country produces in a year, the order turns round: ${esc(k.name)}'s damage came to about ${fmt(k.damage_pct_gdp, k.damage_pct_gdp >= 0.5 ? 0 : 1)}% of the output of the ${esc(k.economy)}
              in ${k.year}, ${esc(m.name)}'s to ${pct(m.damage_pct_gdp)}% of ${esc(m.economy)}'s, ${esc(j.name)}'s to between ${pct(jLow)}% and ${pct(j.damage_pct_gdp)}% of ${esc(j.economy)}'s, depending on whose estimate of the damage is used. The IPCC: “${esc(L('ipcc_losses_gdp').quote)}”</p>
            <p>The loss is also carried differently. Worldwide, about ${fmt(L('insured_world').value)}% of the losses from natural catastrophes in ${esc(L('insured_world').period)} were insured; in emerging economies, ${fmt(sig.value)}–${fmt(L('uninsured_emerging_high').value)}% of losses “are still uninsured” (${cite(sig)}). For ${esc(j.name)} in ${esc(j.economy)}, the same report puts insured losses at up to $${fmt(mi.value, 1)} bn of about $${fmt(me.value, 1)} bn in all,
              an estimate of the total below the $${fmt(j.damage_usd_bn, 1)} bn of the storm report.</p>
            <p>Income is not fate. ${sd && bh ? `Bangladesh cut its toll from an estimated ${fmt(bh.value_low)} to ${fmt(bh.value_high)} deaths in 1970 to ${fmt(sd.value)} in 2007 (the count in ${esc(sd.source.split(',')[0])}), after warning systems and shelters had been built (<a href="#stm-case-sidr">below</a>). ` : ''}
              And wealth does not make safe: ${kat ? `${esc(kat.name)} killed ${fmt(kat.deaths_shown)} people in the United States` : ''}${kat && mar ? `, ${esc(mar.name)} ${fmt(mar.deaths_shown)} in Puerto Rico` : ''}.
              What the IPCC measures is vulnerability: in ${esc(L('ipcc_mortality_15').period)}, “${esc(L('ipcc_mortality_15').quote)}” (${cite(L('ipcc_mortality_15'))}).</p>
          </div></div>
          <div class="block__body">
          <p class="stm-note stm-wcap" id="stm-wcap">Damage of the storms above in dollars, and as a share of the yearly output (GDP) of the economy struck</p>
          <div class="stm-wscroll"><table class="stm-wtable" aria-labelledby="stm-wcap">
            <thead><tr><th scope="col">Storm</th><th scope="col">Economy</th><th scope="col">Damage, $ bn</th><th scope="col">Share of GDP, %</th></tr></thead>
            <tbody>${damageShares.map((d) => `<tr><th scope="row">${esc(d.name)} ${d.year}</th><td>${esc(d.economy)}</td>
              <td class="stm-wbar"><i style="width:${(100 * d.damage_usd_bn / maxD).toFixed(1)}%"></i><span>${fmt(d.damage_usd_bn, 1)}</span></td>
              <td class="stm-wbar"><i style="width:${(100 * (d === j ? jLow : d.damage_pct_gdp) / maxS).toFixed(1)}%"></i><span>${share(d)}</span></td></tr>`).join('')}</tbody></table></div>
          <p class="stm-note">Damage as in the table above${extra.length ? `, and for ${extra.map((d) => `${esc(d.name)} from the <a href="${esc(d.source_url)}">${esc(d.source.split(',').slice(0, 2).join(','))}</a>`).join(', ')}` : ''};
            both damage and GDP in dollars of the year of the storm. The share is my division, not a published figure.
            ${esc(j.name)}: ${pct(j.damage_pct_gdp)}% with the $${fmt(j.damage_usd_bn, 1)} bn of the storm report, ${pct(jLow)}% with the $${fmt(me.value, 1)} bn of Swiss Re (bar). The storm report itself says: “${esc(jr.quote)}” (${cite(jr)}), which does not fit its own dollar figure.${multi.length ? ` ${multi.map((d) => `${esc(d.name)}'s figure covers ${esc(d.economy)}`).join('; ')}, territories of the United States.` : ''}
            The storms were chosen because they were severe; they are not a sample. GDP: <a href="https://data.worldbank.org/indicator/NY.GDP.MKTP.CD">World Bank</a>.</p>
          <details class="stm-table"><summary>The sentences behind the figures</summary><div class="stm-table__scroll"><table>
            <thead><tr><th scope="col">What</th><th scope="col">Source says</th><th scope="col">Source</th></tr></thead>
            <tbody>${lossFacts.map((f) => `<tr><td>${esc(f.label)}</td><td>“${esc(f.quote)}”</td><td><a href="${esc(f.source_url)}">${esc(f.source)}</a>, ${esc(f.location)}</td></tr>`).join('')}</tbody></table></div></details>
          </div>`;
        }
      }
      root.querySelector('#stm-impact-table table').innerHTML = `<thead><tr><th scope="col">Storm</th><th scope="col">Landfall</th><th scope="col">Wind, km/h</th><th scope="col">Category</th><th scope="col">Water, m</th><th scope="col">Rain, mm</th><th scope="col">Water and rain measured at</th><th scope="col">Deaths</th><th scope="col">Damage, $ bn</th><th scope="col">In ${BASE} $</th></tr></thead>
        <tbody>${impacts.map((r) => `<tr><td><a href="${esc(r.source_url)}">${esc(r.name)} ${r.year}</a></td><td>${esc(r.landfall_place)}</td><td>${fmt(kmh(r.landfall_wind_kt))}</td><td>${r.landfall_category || '<1'}</td><td>${r.surge_m != null ? water(r).replace('up to ', '').replace('more than ', '&gt;') : '–'}</td><td>${fmt(r.rain_mm)}</td>
          <td>${[r.surge_m != null && r.surge_place ? `Water: ${esc(r.surge_place)}` : '', r.rain_place ? `Rain: ${esc(r.rain_place)}` : ''].filter(Boolean).join('. ')}</td>
          <td>${fmt(r.deaths_shown)}</td><td>${r.damage_usd_bn != null ? fmt(r.damage_usd_bn, 1) : r.damage_low_bn != null ? `${fmt(r.damage_low_bn)}–${fmt(r.damage_high_bn)}` : '–'}</td><td>${fmt(r.damage_base_bn, 1)}</td></tr>`).join('')}</tbody>`;
      // the reports' own words under the steps of the drawing
      const Q = (name, field) => quotes.find((q) => q.name === name && q.field === field), I = (name) => impacts.find((r) => r.name === name);
      const say = (q) => (q ? `“${esc(q.quote)}” <a href="${esc(q.source_url)}">Report on ${esc(q.name)}, p. ${q.page}</a>` : '');
      const ex = (i, html) => { const e = sceneSteps.querySelector(`[data-ex="${i}"]`); if (e && html) e.innerHTML = html; };
      if (I('Sandy') && Q('Sandy', 'size')) ex(1, `Sandy (${I('Sandy').year}) reached ${esc(I('Sandy').damage_scope === 'United States' ? 'the United States' : I('Sandy').landfall_place)} with ${fmt(kmh(I('Sandy').landfall_wind_kt))} km/h, the wind of a Category ${I('Sandy').landfall_category}, and caused ${usd(I('Sandy').damage_usd_bn)} of damage. ${say(Q('Sandy', 'size'))}`);
      if (I('Harvey') && Q('Harvey', 'water_share')) ex(2, `Harvey (${I('Harvey').year}) left up to ${fmt(I('Harvey').rain_mm)} mm of rain. ${say(Q('Harvey', 'water_share'))}`);
      if (I('Michael') && Q('Michael', 'size')) ex(0, `Michael (${I('Michael').year}) struck Florida at Category ${I('Michael').landfall_category} and caused ${usd(I('Michael').damage_usd_bn)} of damage${I('Sandy') && I('Sandy').damage_usd_bn > I('Michael').damage_usd_bn ? `; Sandy, with the wind of a Category ${I('Sandy').landfall_category}, caused ${usd(I('Sandy').damage_usd_bn)}` : ''}. ${say(Q('Michael', 'size'))}`);
      { const a = attributions.find((r) => r.attribution_id === 'sandy_sea'); if (a) ex(3, `Sandy (${a.year}): ${esc(a.finding)} <a href="${esc(a.source_url)}">${esc(a.study)}</a>`); }
      { const r = references.find((q) => q.ref_id === 'wgii_exposure'); if (r) ex(4, `“${esc(r.supports)}” <a href="${esc(r.source_url)}">${esc(r.citation)}</a>`); }
      { const d = caseFacts.find((f) => f.case_id === 'sidr' && f.fact_id === 'sidr_deaths'), b = caseFacts.find((f) => f.case_id === 'sidr' && f.fact_id === 'bhola_deaths');
        if (d && b) ex(5, `Bangladesh: an estimated ${fmt(b.value_low)} to ${fmt(b.value_high)} people died in the cyclone of 1970, ${fmt(d.value)} in Cyclone Sidr in 2007, after warning systems and shelters had been built. <a href="#stm-case-sidr">More below</a>`); }
    }

    // ---------- attribution: what studies of single storms found, in their own terms ----------
    {
      const order = (r) => (r.aspect === 'Rain' ? 0 : r.aspect === 'Wind' ? 1 : r.attributed_usd_bn == null ? 2 : 3);
      const groups = d3.groups(attributions, (r) => `${r.storm}|${r.year}`).map(([, rows]) => ({ storm: rows[0].storm, year: rows[0].year, single: rows[0].storm_id != null, id: rows[0].storm_id, rows: [...rows].sort((a, b) => order(a) - order(b) || b.attributed_usd_bn - a.attributed_usd_bn) }));
      const nStorms = groups.filter((g) => g.single).length, nStudies = new Set(attributions.map((r) => r.study)).size;
      const rapid = attributions.filter((r) => r.kind === 'rapid study'), nRapid = new Set(rapid.map((r) => r.study)).size;
      const money = attributions.filter((r) => r.attributed_usd_bn != null);
      const rainF = findings.find((f) => f.finding_id === 'rain');
      root.querySelector('#stm-attribution-text').innerHTML = `
        <p>No study says that climate change caused a storm. Attribution studies compare the storm as it happened with the same storm, or storms like it, in a climate without human-caused warming.
          Some ask how much stronger the storm was, others how much more likely such an event has become.</p>
        <p><strong>Rain is what the studies find most often</strong>: ${fmt(attributions.filter((r) => r.aspect === 'Rain').length)} of the ${fmt(attributions.length)} listed here, from ${fmt(nStudies)} studies on ${fmt(nStorms)} storms and one season.
          ${rainF ? `The IPCC sums up: “${esc(rainF.statement)}” (<a href="${esc(rainF.source_url)}">${esc(rainF.source)}</a>, ${esc(rainF.location)}).` : ''}</p>
        ${money.length ? `<p><strong>A sum of money is given for ${fmt(new Set(money.map((r) => r.storm)).size)} storms only</strong> (${[...new Set(money.map((r) => r.storm))].map(esc).join(', ')}), and the studies differ in what they count; the figures cannot be added up or compared.</p>` : ''}
        <p>The list holds studies whose published summary states the finding; it is not complete. ${nRapid ? `${fmt(nRapid)} of the studies are rapid studies, published within weeks of the storm and not peer-reviewed.` : ''}</p>`;
      root.querySelector('#stm-attribution-list').innerHTML = groups.map((g) => `<article class="stm-aitem">
          <h3>${esc(g.storm)}${g.single ? ` <span>${g.year}</span>` : ''}</h3>
          <div class="stm-amap" data-g="${groups.indexOf(g)}"><div class="stm-tip" hidden></div></div>
          ${g.rows.map((r) => `<div class="stm-afind">
            <p><span class="stm-aaspect">${esc(r.aspect)}</span> ${esc(r.finding)}</p>
            <details><summary>${r.kind === 'rapid study' ? 'Rapid study, not peer-reviewed' : 'Peer-reviewed study'}: <a href="${esc(r.source_url)}">${esc(r.study)}</a></summary>
              <blockquote class="stm-quote"><p>“${esc(r.quote)}”</p>${r.quote_more ? `<p>“${esc(r.quote_more)}”</p>` : ''}</blockquote></details>
          </div>`).join('')}
        </article>`).join('');
      root.querySelector('#stm-attribution-note').innerHTML = `Each finding is given in the study's own terms and opens to the sentence it is taken from. Ranges are those of the studies.
        The small maps show the storm's path with a dot every six hours, larger and darker where the storm was stronger, in the colours of the maps above; open dots where it was below storm strength or no longer a tropical cyclone. Tap or hover for time, wind and pressure. Paths: ${src}.`;
      // one small map per card: the path of the storm (or the hurricanes of the season), coloured by strength
      const amaps = [...root.querySelectorAll('.stm-amap')];
      let aland = null;
      const tracksOf = (g) => (!T ? [] : g.single ? T.filter((q) => q.s.id === g.id) : T.filter((q) => q.s.b === 'NA' && q.s.y === g.year && q.s.c >= 1));
      const amapH = (w) => Math.round(Math.min(220, Math.max(150, w * 0.5)));
      const AT = d3.group(attributionTracks.map((r) => ({ ...r, date: new Date(r.t + 'Z') })), (r) => r.s);
      const aWhen = d3.utcFormat('%-d %b %Y, %H:%M UTC'), aDay = d3.utcFormat('%-d %b'), aKlass = (k) => (k <= 0 ? 0 : k <= 2 ? 1 : k === 3 ? 2 : 3);
      // a single storm: a dot at each six-hourly position, larger and darker where stronger, as on the maps of the six storms
      const drawFixes = (el, g, rows) => {
        const w = el.clientWidth; if (!w) return;
        const h = amapH(w);
        const syn = rows.filter((r) => r.syn), core = rows.filter((r) => r.cy && r.k >= 0);
        const strong = core.filter((r) => r.k >= 1), frame = strong.length > 1 ? strong : core;   // the days at hurricane strength fill the frame
        const lon0 = d3.mean(d3.extent(core, (r) => r.lon));
        const proj = d3.geoMercator().rotate([-lon0, 0]).fitExtent([[30, 26], [w - 30, h - 26]], { type: 'MultiPoint', coordinates: frame.map((r) => [r.lon, r.lat]) });
        const cap = w * 2.3;   // never closer than about 25 degrees of longitude across
        if (proj.scale() > cap) {
          proj.scale(cap);
          const mid = proj([d3.mean(d3.extent(frame, (r) => r.lon)), d3.mean(d3.extent(frame, (r) => r.lat))]), o = proj.translate();
          proj.translate([o[0] + w / 2 - mid[0], o[1] + h / 2 - mid[1]]);
        }
        const path = d3.geoPath(proj.clipExtent([[0, 0], [w, h]])), peak = d3.max(core, (r) => r.w), tip = el.querySelector('.stm-tip');
        d3.select(el).selectAll('svg').remove();
        const svg = d3.select(el).insert('svg', ':first-child').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).attr('role', 'img')
          .attr('aria-label', `Map of the path of ${g.storm}, ${aDay(rows[0].date)} to ${aDay(rows[rows.length - 1].date)} ${g.year}, with its strength at each position. It peaked at ${fmt(kmh(peak))} km/h.`);
        svg.append('rect').attr('class', 'stm-csea').attr('width', w).attr('height', h);
        if (aland) svg.append('path').attr('class', 'stm-cland').attr('d', path({ type: 'GeometryCollection', geometries: aland }));
        svg.append('path').attr('class', 'stm-cpath').attr('d', d3.line()(rows.map((r) => proj([r.lon, r.lat]))));
        const dots = svg.selectAll('circle.stm-cfix').data(syn).join('circle').attr('class', (r) => `stm-cfix${r.cy && r.k >= 0 ? '' : ' is-weak'}`).attr('data-k', (r) => aKlass(r.k))
          .attr('cx', (r) => proj([r.lon, r.lat])[0]).attr('cy', (r) => proj([r.lon, r.lat])[1]).attr('r', (r) => (r.cy && r.k >= 0 ? 2.6 + aKlass(r.k) * 1.3 : 2.2));
        const first = frame[0], pf = proj([first.lon, first.lat]);
        svg.append('text').attr('class', 'stm-ilab').attr('x', pf[0] + (pf[0] > w - 70 ? -8 : 8)).attr('y', pf[1] + (pf[1] < 24 ? 14 : -8)).attr('text-anchor', pf[0] > w - 70 ? 'end' : 'start').text(aDay(first.date));
        svg.append('rect').attr('class', 'stm-hit').attr('width', w).attr('height', h)
          .on('pointermove pointerdown', (e) => {
            const [px, py] = d3.pointer(e);
            const r = syn.reduce((b, q) => { const xy = proj([q.lon, q.lat]), d = (xy[0] - px) ** 2 + (xy[1] - py) ** 2; return d < b.d ? { d, q, xy } : b; }, { d: Infinity });
            if (r.d > 40 * 40) { dots.classed('is-on', false); tip.hidden = true; return; }
            const q = r.q;
            dots.classed('is-on', (o) => o === q);
            tipAt(tip, el, r.xy[0], r.xy[1], `<b>${aWhen(q.date)}</b>${fmt(kmh(q.w))} km/h, ${q.k < 0 ? 'below storm strength' : q.k === 0 ? 'tropical storm' : `Category ${q.k}`}${q.cy ? '' : '<br>no longer a tropical cyclone'}${q.p ? `<br>${fmt(q.p)} hPa` : ''}`);
          })
          .on('pointerleave', () => { dots.classed('is-on', false); tip.hidden = true; });
      };
      const drawAmap = (el) => {
        if (groups[+el.dataset.g].single && AT.has(groups[+el.dataset.g].id)) { drawFixes(el, groups[+el.dataset.g], AT.get(groups[+el.dataset.g].id)); return; }
        const g = groups[+el.dataset.g], tr = tracksOf(g), w = el.clientWidth;
        if (!tr.length || !w) return;
        const h = amapH(w);
        const pts = tr.flatMap((q) => Array.from(q.lon, (lon, i) => (q.raw[i] >= 1 ? [lon, q.lat[i]] : null)).filter(Boolean));
        const lons = pts.map((q) => q[0]), wrap = d3.max(lons) - d3.min(lons) > 180;   // a path across the date line
        const lon0 = wrap ? 180 : d3.mean(d3.extent(lons));
        const proj = d3.geoMercator().rotate([-lon0, 0]).fitExtent([[16, 14], [w - 16, h - 14]], { type: 'MultiPoint', coordinates: pts });
        const cap = w * 1.3;   // never closer than about 45 degrees of longitude across
        if (proj.scale() > cap) {
          const mid = [d3.mean(d3.extent(lons)), d3.mean(d3.extent(pts, (q) => q[1]))];
          proj.scale(cap);
          const m = proj(mid), o = proj.translate();
          proj.translate([o[0] + w / 2 - m[0], o[1] + h / 2 - m[1]]);
        }
        const path = d3.geoPath(proj.clipExtent([[0, 0], [w, h]]));
        const peak = d3.max(tr, (q) => q.s.w);
        d3.select(el).selectAll('svg').remove();
        const svg = d3.select(el).insert('svg', ':first-child').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).attr('role', 'img')
          .attr('aria-label', g.single ? `Map of the path of ${g.storm}, ${g.year}, coloured by strength. It peaked at ${fmt(kmh(peak))} km/h, ${CAT_NAME(tr[0].s.c)}.`
            : `Map of the paths of the ${fmt(tr.length)} hurricanes of the ${g.year} season in the North Atlantic, coloured by strength.`);
        svg.append('rect').attr('class', 'stm-csea').attr('width', w).attr('height', h);
        if (aland) svg.append('path').attr('class', 'stm-cland').attr('d', path({ type: 'GeometryCollection', geometries: aland }));
        const fixes = [];   // every position on the map, for the pointer
        tr.forEach((q) => {
          // runs of equal strength as one line each; a run starts at the last position of the run before it
          const xy = Array.from(q.lon, (lon, i) => proj([lon, q.lat[i]]));
          xy.forEach((a, i) => { if (a[0] >= 0 && a[0] <= w && a[1] >= 0 && a[1] <= h) fixes.push({ x: a[0], y: a[1], q, i }); });
          let from = 0;
          for (let i = 1; i <= xy.length; i++) {
            if (i < xy.length && (q.raw[i] >= 1) === (q.raw[from + 1 < xy.length ? from + 1 : from] >= 1) && q.k[i] === q.k[Math.min(from + 1, xy.length - 1)]) continue;
            const run = xy.slice(from, i), strong = q.raw[Math.min(from + 1, xy.length - 1)] >= 1;
            if (run.length > 1 && !run.some((a, j) => j && Math.abs(a[0] - run[j - 1][0]) > w / 2)) {
              svg.append('path').attr('class', `stm-aseg${strong ? '' : ' is-weak'}`).attr('data-k', strong ? q.k[Math.min(from + 1, xy.length - 1)] : null).attr('d', d3.line()(run));
            }
            from = i - 1;
            if (i === xy.length) break;
          }
        });
        // pointer: the nearest six-hourly position, its strength there, and the storm's peak
        const tip = el.querySelector('.stm-tip'), mark = svg.append('circle').attr('class', 'stm-amark').attr('r', 5).style('display', 'none');
        const BOUNDS = [34, 64, 83, 96, 113, 137];   // knots at which storm strength and Category 1 to 5 begin
        const here = (raw) => (raw < 1 ? 'below storm strength' : `${raw === 1 ? 'tropical storm' : `Category ${raw - 1}`}, ${raw < 6 ? `${fmt(lim(BOUNDS[raw - 1]))}–${fmt(lim(BOUNDS[raw]) - 1)} km/h` : `${fmt(lim(BOUNDS[5]))} km/h or more`}`);
        svg.append('rect').attr('class', 'stm-hit').attr('width', w).attr('height', h)
          .on('pointermove pointerdown', (e) => {
            const [px, py] = d3.pointer(e);
            const r = fixes.reduce((b, f) => { const d = (f.x - px) ** 2 + (f.y - py) ** 2; return d < b.d ? { d, f } : b; }, { d: Infinity });
            if (r.d > 36 * 36) { mark.style('display', 'none'); tip.hidden = true; return; }
            const f = r.f, s = f.q.s, raw = f.q.raw[f.i];
            mark.style('display', null).attr('cx', f.x).attr('cy', f.y).attr('data-k', raw >= 1 ? f.q.k[f.i] : null).classed('is-weak', raw < 1);
            tipAt(tip, el, f.x, f.y, `<b>${esc(stormName(s))}</b>At this position: ${here(raw)}<br>At its peak: ${esc(CAT_NAME(s.c))}, ${fmt(kmh(s.w))} km/h`);
          })
          .on('pointerleave', () => { mark.style('display', 'none'); tip.hidden = true; });
      };
      drawAmaps = () => amaps.forEach(drawAmap);
      amaps.forEach((el) => new ResizeObserver(() => drawAmap(el)).observe(el));
      worldP.then((gw) => { aland = gw.land; drawAmaps(); }).catch(() => {});
    }

    // ---------- what more warming changes: assessed projections, no model runs of our own ----------
    {
      const pct = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}%`;
      const LEVELS = [...new Set(projections.map((r) => r.warming_c))].sort(d3.ascending);
      const metrics = d3.groups(projections, (r) => r.metric).map(([id, rows]) => {
        // one median per level: the IPCC's where it gives one, else the assessment it draws on; the range from whichever row has one
        const levels = d3.groups(rows, (r) => r.warming_c).map(([lv, rr]) => ({ lv, main: rr.find((r) => r.source.startsWith('IPCC')) || rr[0], range: rr.find((r) => r.low_pct != null) }));
        return { id, label: rows[0].metric_label, sort: rows[0].sort, levels: levels.sort((a, b) => a.lv - b.lv), finding: findings.find((f) => f.finding_id === `p_${id}`) };
      }).sort((a, b) => a.sort - b.sort);
      const at = (id, lv) => { const m = metrics.find((q) => q.id === id), l = m && m.levels.find((q) => q.lv === lv); return l && l.main; };
      const surge = findings.find((f) => f.finding_id === 'p_surge');
      const rain = metrics.find((q) => q.id === 'rain'), count = metrics.find((q) => q.id === 'count'), cRange = count && count.levels.find((l) => l.range);
      const hi = LEVELS[LEVELS.length - 1], REF = 2;
      root.querySelector('#stm-future-text').innerHTML = `
        <p>The expectation for a warmer world continues what the record shows: not more storms, but a larger share of them among the strongest, and more rain.</p>
        ${rain ? `<p><strong>Rain is the most robust projection.</strong> Storms bring about ${fmt(at('rain', REF).median_pct)}% more rain per hour at ${fmt(REF)} °C of global warming and about ${fmt(at('rain', hi).median_pct)}% more at ${fmt(hi)} °C.</p>` : ''}
        ${cRange ? `<p><strong>The number of storms is less certain.</strong> At ${fmt(REF)} °C the median of the model studies is ${pct(cRange.range.median_pct)}, but they range from ${pct(cRange.range.low_pct)} to ${pct(cRange.range.high_pct)}.</p>` : ''}
        ${surge ? `<p><strong>${esc(surge.feature)}.</strong> “${esc(surge.statement)}” (<a href="${esc(surge.source_url)}">${esc(surge.source)}</a>). How far the sea reaches at higher levels is the subject of <a href="https://thomassie.me/sea-level-cities/">Sea-level Cities</a>.</p>` : ''}
        <p>These are changes in the average over many storms and years. They are not forecasts of single seasons or single storms.</p>`;
      const col = (lv) => `var(--seq4-${[1, 3, 4][Math.min(2, LEVELS.indexOf(lv))]})`;
      root.querySelector('#stm-future-key').innerHTML = LEVELS.map((lv) => `<span><i style="color:${col(lv)}"></i>${fmt(lv, lv % 1 ? 1 : 0)} °C</span>`).join('') + `<span><i class="stm-rangekey"></i>Range of the model studies at ${fmt(REF)} °C</span>`;
      const rowsEl = root.querySelector('#stm-future-rows');
      rowsEl.innerHTML = metrics.map((M) => `<div class="stm-frow" data-m="${M.id}">
          <p class="stm-frow__head"><strong>${esc(M.label)}</strong> ${M.levels.map((l) => `${fmt(l.lv, l.lv % 1 ? 1 : 0)} °C: ${pct(l.main.median_pct)}`).join(' · ')}</p>
          <div class="stm-chart stm-fstrip"><div class="stm-tip" hidden></div></div>
          ${M.finding ? `<p class="stm-note"><span class="stm-conf">${esc(M.finding.headline)}.</span> “${esc(M.finding.statement)}” <a href="${esc(M.finding.source_url)}">${esc(M.finding.source)}</a>, ${esc(M.finding.location)}</p>` : ''}
        </div>`).join('');
      const lo = Math.min(0, d3.min(projections, (r) => r.low_pct ?? r.median_pct)), up = d3.max(projections, (r) => r.high_pct ?? r.median_pct);
      function drawStrip(M, el, last) {
        const tip = el.querySelector('.stm-tip');
        const w = el.clientWidth, h = last ? 58 : 36, m = { l: 14, r: 22 }, cy = 18;
        const x = d3.scaleLinear().domain([Math.floor(lo / 10) * 10, Math.ceil(up / 10) * 10]).range([m.l, w - m.r]);
        d3.select(el).selectAll('svg').remove();
        const svg = d3.select(el).insert('svg', ':first-child').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).attr('role', 'img')
          .attr('aria-label', `${M.label}: projected change ${M.levels.map((l) => `at ${l.lv} °C ${pct(l.main.median_pct)}${l.range ? `, model studies from ${pct(l.range.low_pct)} to ${pct(l.range.high_pct)}` : ''}`).join('; ')}.`);
        x.ticks(w < 520 ? 4 : 6).forEach((v) => svg.append('line').attr('class', v === 0 ? 'stm-base' : 'stm-catline').attr('x1', x(v)).attr('x2', x(v)).attr('y1', 2).attr('y2', 34));
        if (last) svg.append('g').attr('class', 'stm-axis stm-axis--bare').attr('transform', 'translate(0,34)').call(d3.axisBottom(x).ticks(w < 520 ? 4 : 6).tickSize(4).tickFormat((v) => (v === 0 ? 'no change' : pct(v))));
        M.levels.filter((l) => l.range).forEach((l) => svg.append('line').attr('class', 'stm-frange').attr('x1', x(l.range.low_pct)).attr('x2', x(l.range.high_pct)).attr('y1', cy).attr('y2', cy));
        const dots = svg.selectAll('g.stm-fdot').data(M.levels).join('g').attr('class', 'stm-fdot').attr('transform', (l) => `translate(${x(l.main.median_pct)},${cy})`);
        dots.append('circle').attr('r', 7).style('fill', (l) => col(l.lv));
        dots.append('circle').attr('class', 'stm-hit').attr('r', 16)
          .on('pointerenter pointerdown', (e, l) => {
            dots.classed('is-on', (q) => q === l);
            tipAt(tip, el, x(l.main.median_pct), cy, `<b>${esc(M.label)} at ${fmt(l.lv, l.lv % 1 ? 1 : 0)} °C</b>${pct(l.main.median_pct)} (median)${l.range ? `<br>Model studies: ${pct(l.range.low_pct)} to ${pct(l.range.high_pct)}` : ''}
              <span class="stm-note">${esc(l.main.confidence || '')}; ${esc(l.main.source)}, ${esc(l.main.location)}</span>`);
          })
          .on('pointerleave', () => { dots.classed('is-on', false); tip.hidden = true; });
      }
      metrics.forEach((M, i) => { const el = rowsEl.querySelector(`[data-m="${M.id}"] .stm-fstrip`); new ResizeObserver(() => drawStrip(M, el, i === metrics.length - 1)).observe(el); });
      const srcs = [...new Map(projections.map((r) => [r.source, r])).values()];
      root.querySelector('#stm-future-note').innerHTML = `Change in percent, worldwide, medians of many model studies. The IPCC gives its figures “compared to pre-industrial conditions”;
        the ranges are from the assessment it draws on, which scaled each study to ${fmt(REF)} °C of global warming, and run from the lowest to the highest estimate.
        “Share of storms reaching Category 4–5” is the change of that share, not of the number of such storms. TC stands for tropical cyclone. Sources: ${srcs.map((r) => `<a href="${esc(r.source_url)}">${esc(r.source)}</a>`).join('; ')}.`;
      root.querySelector('#stm-future-table table').innerHTML = `<thead><tr><th scope="col">Feature</th><th scope="col">Warming</th><th scope="col">Median</th><th scope="col">Range</th><th scope="col">Confidence</th><th scope="col">Source</th></tr></thead>
        <tbody>${projections.map((r) => `<tr><td>${esc(r.metric_label)}</td><td>${fmt(r.warming_c, r.warming_c % 1 ? 1 : 0)} °C</td><td>${pct(r.median_pct)}</td><td>${r.low_pct != null ? `${pct(r.low_pct)} to ${pct(r.high_pct)}` : '–'}</td><td>${esc(r.confidence || '–')}</td><td><a href="${esc(r.source_url)}">${esc(r.source)}</a>, ${esc(r.location)}</td></tr>`).join('')}</tbody>`;
    }

    // ---------- six storms: track, strength over time, and what the sources say ----------
    {
      const sec = root.querySelector('#stm-cases');
      const F = (c, id) => caseFacts.find((f) => f.case_id === c && f.fact_id === id);
      const I = (name) => impacts.find((r) => r.name === name), Qt = (name, field) => quotes.find((q) => q.name === name && q.field === field);
      const cite = (f) => `<a href="${esc(f.source_url)}">${esc(f.source)}</a>`;
      const num = (f) => `${f.qualifier ? esc(f.qualifier) + ' ' : ''}${f.value != null ? fmt(f.value, f.value % 1 ? (f.value * 10) % 1 ? 2 : 1 : 0) : `${fmt(f.value_low)} to ${fmt(f.value_high)}`}`;
      const said = (q, who) => `“${esc(q.quote)}” (${who})`;
      const rep = (q) => `<a href="${esc(q.source_url)}">report, p. ${q.page}</a>`;
      const usd = (v) => `$${fmt(v, v < 10 ? 1 : 0)} bn`;
      const klass = (k) => (k <= 0 ? 0 : k <= 2 ? 1 : k === 3 ? 2 : 3);
      const catName = (c) => (c <= 0 ? 'a tropical storm' : `Category ${c}`);
      const rank = (c) => 1 + full.filter((s) => s.w > c.max_wind_kt).length;
      const ties = (c) => full.filter((s) => s.w === c.max_wind_kt).length - 1;   // other storms with the same peak wind
      const RI = 30;
      const TEXT = {
        katrina: (c) => { const r = I('Katrina'), q = Qt('Katrina', 'size'); return r ? `
          <p>Katrina was a Category ${c.category} storm over the Gulf of Mexico and had weakened to Category ${r.landfall_category} when it came ashore ${esc(r.landfall_place)}.
            It is still the costliest storm of those listed above: ${usd(r.damage_usd_bn)} then, ${usd(r.damage_base_bn)} in dollars of ${r.damage_base_year}. ${fmt(r.deaths_shown)} people died.</p>
          <p>The storm was large, and it pushed water up to ${fmt(r.surge_m, 1)} m high onto the coast. ${q ? `It ${said(q, rep(q))}.` : ''}</p>` : ''; },
        sidr: (c) => { const d = F('sidr', 'sidr_deaths'), b = F('sidr', 'bhola_deaths'), w = F('sidr', 'why_fewer'), h = F('sidr', 'still_hard'); return `
          <p>Sidr reached ${fmt(kmh(c.max_wind_kt))} km/h, Category ${c.category}, before it struck Bangladesh in November ${c.season}. ${d ? `${num(d)} people died, by the count in ${cite(d)}.` : ''}</p>
          ${b ? `<p>In November 1970 a cyclone on the same coast, known as Bhola, killed an ${num(b)} people (${cite(b)}). It is not on the map: the track record used here starts in ${Y0}.</p>` : ''}
          ${w ? `<p>Far fewer people die now. ${said(w, cite(w))}. ${h ? `And: “${esc(h.quote)}”` : ''}</p>` : ''}`; },
        haiyan: (c) => { const d = F('haiyan', 'deaths'), m = F('haiyan', 'missing'), s = F('haiyan', 'surge_reported'), sm = F('haiyan', 'surge_model'), k = F('haiyan', 'cause'); const n = rank(c); return `
          <p>With ${fmt(kmh(c.max_wind_kt))} km/h at its peak, Haiyan ${n === 1 ? 'is the strongest storm' : `${ties(c) > 0 ? 'shares' : 'ranks'} ${fmt(n)}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}${ties(c) > 0 ? ` place with ${fmt(ties(c))} other storm${ties(c) > 1 ? 's' : ''}` : ''} among the ${fmt(full.length)} storms`} of this record by wind. It crossed the central Philippines in November ${c.season}.</p>
          ${d && m ? `<p>${num(d).replace(/^a/, 'A')} people were reported dead and ${num(m)} missing (${cite(d)}).</p>` : ''}
          ${s && sm && k ? `<p>The sea did much of it: the storm surge reached ${num(s)} m by reports (${cite(s)}) and ${num(sm)} m in a reconstruction of the surge in Leyte Gulf, where the shape of the bay raised the water further (${cite(sm)}).</p>` : ''}`; },
        harvey: (c) => { const r = I('Harvey'), q = Qt('Harvey', 'speed'), q2 = Qt('Harvey', 'water_share'); return r ? `
          <p>Harvey came ashore in Texas as a Category ${r.landfall_category} storm, and then barely moved. ${q ? `The ${said(q, rep(q))}.` : ''} The highest total measured was ${fmt(r.rain_mm)} mm.</p>
          <p>${q2 ? `${said(q2, rep(q2))}. ` : ''}Damage: ${usd(r.damage_usd_bn)} then, ${usd(r.damage_base_bn)} in dollars of ${r.damage_base_year}, ${I('Katrina') && I('Katrina').damage_usd_bn === r.damage_usd_bn ? `the same sum as Katrina's in the dollars of its year` : ''}.</p>`.replace(', .</p>', '.</p>') : ''; },
        idai: (c) => { const d = F('idai', 'deaths'), dm = F('idai', 'damage'), l = F('idai', 'losses'), fl = F('idai', 'flooded'), dp = F('idai', 'displaced'), np = F('idai', 'no_plan'), wn = F('idai', 'warnings'); return `
          <p>Idai reached Category ${c.category} over the Mozambique Channel and came ashore near Beira in March ${c.season}. In Mozambique alone, ${d ? `${num(d)} people died` : ''}${dp ? `, ${num(dp)} were displaced` : ''}${fl ? ` and an ${num(fl)} km² of land were flooded` : ''} (${d ? cite(d) : ''}).</p>
          ${dm && l ? `<p>The damage, ${num(dm)} billion dollars, with another ${num(l)} billion in lost income and production, is small next to the sums of the storms in the United States listed above. The loss of life is not.</p>` : ''}
          ${np && wn ? `<p>The storm was forecast. A mission of the World Meteorological Organization found afterwards: “${esc(wn.quote)}.” Among the gaps it lists: “${esc(np.quote)}” (${cite(np)}).</p>` : ''}`; },
        melissa: (c) => { const r = I('Melissa'); return r ? `
          <p>Melissa's wind rose by ${fmt(kmh(c.max_rise_24h_kt))} km/h within 24 hours; from ${fmt(lim(RI))} km/h in a day, forecasters speak of rapid intensification. It reached ${fmt(kmh(c.max_wind_kt))} km/h and ${fmt(c.min_pressure_hpa)} hPa${rank(c) <= 5 ? `, which puts it ${rank(c) === 1 ? 'first' : `among the ${fmt(rank(c))} strongest`} of this record by wind` : ''}.</p>
          <p>It struck Jamaica at Category ${r.landfall_category}, with ${fmt(kmh(r.landfall_wind_kt))} km/h. ${fmt(r.deaths_shown)} people died there, and the damage is put at ${usd(r.damage_usd_bn)} (<a href="${esc(r.source_url)}">National Hurricane Center</a>).</p>` : ''; },
      };
      root.querySelector('#stm-cases-intro').innerHTML = `Six storms from four oceans, each for one thing it shows. The maps show the path, with the strength at each six-hourly position; the charts show the wind over the storm's life.`;
      const caseKey = keyHtml(false).replace(/<i class=""/g, '<i class="stm-dotkey"') + '<span><i class="stm-dotkey stm-dotkey--weak"></i>Below storm strength, or no longer a tropical cyclone</span>';
      const TR = d3.group(caseTracks, (r) => r.c);
      const CAT_FROM = [64, 83, 96, 113, 137], longDay = d3.utcFormat('%-d %B %Y');   // knots at which Category 1 to 5 begin
      const draws = [];
      cases.forEach((c) => {
        const rows = (TR.get(c.case_id) || []).map((r) => ({ ...r, date: new Date(r.t + 'Z') }));
        const attr = attributions.filter((a) => a.storm_id === c.storm_id);
        const facts = caseFacts.filter((f) => f.case_id === c.case_id);
        const pics = ['satellite', 'impact'].map((kind) => caseImages.find((i) => i.case_id === c.case_id && i.kind === kind)).filter(Boolean).map((i) => {
          const sat = i.kind === 'satellite', k = CAT_FROM.filter((v) => i.wind_that_day_kt >= v).length;
          const head = sat ? `${esc(c.name)} from a satellite, ${longDay(new Date(i.taken))}, ${esc(i.place)}.` : `${esc(i.place)}, ${longDay(new Date(i.taken))}.`;
          const more = sat && i.wind_that_day_kt ? ` Strongest wind that day: ${fmt(kmh(i.wind_that_day_kt))} km/h (Category ${k}).` : '';
          const lic = i.licence_url ? `<a href="${esc(i.licence_url)}">${esc(i.licence)}</a>` : esc(i.licence).toLowerCase();
          return `<figure class="stm-pic stm-pic--${i.kind}">
              <img src="${base}${esc(i.file)}" alt="${esc(i.alt)}" width="${sat ? 900 : 1350}" height="900" loading="lazy" decoding="async">
              <figcaption><b>${head}</b>${i.caption ? ` ${esc(i.caption)}` : ''}${more}
                <span>${sat ? 'Image' : 'Photo'}: ${esc(i.credit)}, ${lic}, ${esc(i.changes)}; via <a href="${esc(i.source_url)}">${esc(i.source)}</a>.</span></figcaption>
            </figure>`;
        }).join('');
        const block = document.createElement('div');
        block.className = 'block stm-case'; block.id = `stm-case-${c.case_id}`;
        block.innerHTML = `<div class="block__rail">
            <h3>${esc(c.title)} <span>${c.season}, ${esc(c.basin_name)}</span></h3>
            <p class="stm-conf">${esc(c.theme)}</p>
            <div class="stm-prose">${TEXT[c.case_id] ? TEXT[c.case_id](c) : ''}
              ${attr.length ? `<p><strong>${c.case_id === 'katrina' ? 'Sea level and sinking land' : 'Climate change'}:</strong> ${attr.map((a) => `${esc(a.finding)} (<a href="${esc(a.source_url)}">${esc(a.study)}</a>${a.kind === 'rapid study' ? ', rapid study' : ''})`).join(' ')}</p>` : ''}
            </div>
          </div>
          <div class="block__body">
            ${pics ? `<div class="stm-case__pics">${pics}</div>` : ''}
            <div class="stm-key" aria-hidden="true">${caseKey}</div>
            <div class="stm-case__fig">
              <div class="stm-chart stm-cmap"><div class="stm-tip" hidden></div></div>
              <div class="stm-chart stm-cwind"><div class="stm-tip" hidden></div></div>
            </div>
            <p class="stm-note">Peak: ${fmt(kmh(c.max_wind_kt))} km/h (Category ${c.category})${c.min_pressure_hpa ? `, ${fmt(c.min_pressure_hpa)} hPa` : ''}. Path and wind: ${src}; 1-minute sustained wind.</p>
            ${facts.length ? `<details class="stm-table"><summary>The sentences behind the figures</summary><div class="stm-table__scroll"><table>
              <thead><tr><th scope="col">What</th><th scope="col">Source says</th><th scope="col">Source</th></tr></thead>
              <tbody>${facts.map((f) => `<tr><td>${esc(f.label)}</td><td>“${esc(f.quote)}”</td><td><a href="${esc(f.source_url)}">${esc(f.source)}</a>, ${esc(f.location)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
          </div>`;
        sec.appendChild(block);
        draws.push({ c, rows, map: block.querySelector('.stm-cmap'), wind: block.querySelector('.stm-cwind') });
      });
      const when = d3.utcFormat('%-d %b %Y, %H:%M UTC'), day = d3.utcFormat('%-d %b');
      const tipHtml = (r) => `<b>${when(r.date)}</b>${fmt(kmh(r.w))} km/h, ${r.k < 0 ? 'below storm strength' : r.k === 0 ? 'tropical storm' : `Category ${r.k}`}${r.cy ? '' : '<br>no longer a tropical cyclone'}${r.p ? `<br>${fmt(r.p)} hPa` : ''}`;
      let land = null;
      function drawCase(D) {
        const { c, rows } = D; if (!rows.length) return;
        const syn = rows.filter((r) => r.syn);
        // map
        {
          const el = D.map, tip = el.querySelector('.stm-tip'), w = el.clientWidth, h = Math.round(Math.min(300, Math.max(200, w * 0.62)));
          const core = rows.filter((r) => r.cy && r.k >= 0);   // frame the time as a storm; the weak start and the remnant may leave the frame
          const lon0 = d3.mean(d3.extent(core, (r) => r.lon));
          const strong = core.filter((r) => r.k >= 1), frame = strong.length > 1 ? strong : core;   // the days at hurricane strength fill the frame
          const proj = d3.geoMercator().rotate([-lon0, 0]).fitExtent([[44, 36], [w - 44, h - 36]], { type: 'MultiPoint', coordinates: frame.map((r) => [r.lon, r.lat]) });
          const cap = w * 2.3;   // never closer than about 25 degrees of longitude across
          if (proj.scale() > cap) {
            proj.scale(cap);
            const mid = proj([d3.mean(d3.extent(frame, (r) => r.lon)), d3.mean(d3.extent(frame, (r) => r.lat))]), tr = proj.translate();
            proj.translate([tr[0] + w / 2 - mid[0], tr[1] + h / 2 - mid[1]]);
          }
          const path = d3.geoPath(proj.clipExtent([[0, 0], [w, h]]));
          d3.select(el).selectAll('svg').remove();
          const svg = d3.select(el).insert('svg', ':first-child').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).attr('role', 'img')
            .attr('aria-label', `Map of the path of ${c.name}, ${day(rows[0].date)} to ${day(rows[rows.length - 1].date)} ${c.season}, with its strength at each position. It peaked at ${fmt(kmh(c.max_wind_kt))} km/h.`);
          svg.append('rect').attr('class', 'stm-csea').attr('width', w).attr('height', h);
          if (land) svg.append('path').attr('class', 'stm-cland').attr('d', path({ type: 'GeometryCollection', geometries: land }));
          svg.append('path').attr('class', 'stm-cpath').attr('d', d3.line()(rows.map((r) => proj([r.lon, r.lat]))));
          const dots = svg.selectAll('circle.stm-cfix').data(syn).join('circle').attr('class', (r) => `stm-cfix${r.cy && r.k >= 0 ? '' : ' is-weak'}`).attr('data-k', (r) => klass(r.k))
            .attr('cx', (r) => proj([r.lon, r.lat])[0]).attr('cy', (r) => proj([r.lon, r.lat])[1]).attr('r', (r) => (r.cy && r.k >= 0 ? 3 + klass(r.k) * 1.4 : 2.5));
          const first = frame[0], pf = proj([first.lon, first.lat]);
          svg.append('text').attr('class', 'stm-ilab').attr('x', pf[0] + (pf[0] > w - 70 ? -8 : 8)).attr('y', pf[1] + (pf[1] < 24 ? 14 : -8)).attr('text-anchor', pf[0] > w - 70 ? 'end' : 'start').text(day(first.date));
          svg.append('rect').attr('class', 'stm-hit').attr('width', w).attr('height', h)
            .on('pointermove pointerdown', (e) => {
              const [px, py] = d3.pointer(e);
              const r = syn.reduce((b, q) => { const p = proj([q.lon, q.lat]), d = (p[0] - px) ** 2 + (p[1] - py) ** 2; return d < b.d ? { d, q, p } : b; }, { d: Infinity });
              if (r.d > 40 * 40) { dots.classed('is-on', false); tip.hidden = true; return; }
              dots.classed('is-on', (q) => q === r.q); tipAt(tip, el, r.p[0], r.p[1], tipHtml(r.q));
            })
            .on('pointerleave', () => { dots.classed('is-on', false); tip.hidden = true; });
        }
        // wind over time
        {
          const el = D.wind, tip = el.querySelector('.stm-tip'), w = el.clientWidth, h = Math.round(Math.min(300, Math.max(200, w * 0.62))), m = { t: 26, r: 12, b: 26, l: 40 };
          const x = d3.scaleUtc().domain(d3.extent(rows, (r) => r.date)).range([m.l, w - m.r]);
          const y = d3.scaleLinear().domain([0, Math.max(300, d3.max(rows, (r) => r.w * KMH))]).range([h - m.b, m.t]);
          d3.select(el).selectAll('svg').remove();
          const svg = d3.select(el).insert('svg', ':first-child').attr('viewBox', `0 0 ${w} ${h}`).attr('height', h).attr('role', 'img')
            .attr('aria-label', `Wind of ${c.name} over time, ${day(rows[0].date)} to ${day(rows[rows.length - 1].date)} ${c.season}. Peak ${fmt(kmh(c.max_wind_kt))} km/h; largest rise within 24 hours ${fmt(kmh(c.max_rise_24h_kt))} km/h.`);
          svg.append('g').attr('class', 'stm-axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).tickValues([0, 100, 200, 300]).tickSize(-(w - m.l - m.r)).tickPadding(6));
          svg.append('g').attr('class', 'stm-axis').attr('transform', `translate(0,${h - m.b})`).call(d3.axisBottom(x).ticks(d3.utcDay.every(Math.max(1, Math.ceil((x.domain()[1] - x.domain()[0]) / 864e5 / ((w - m.l - m.r) / 64))))).tickSize(4).tickFormat(day));
          svg.append('text').attr('class', 'stm-axis-lab').attr('x', 0).attr('y', 12).text('Wind, km/h');
          [[64, 'Category 1'], [96, 'Category 3'], [137, 'Category 5']].forEach(([kt, lab]) => {
            svg.append('line').attr('class', 'stm-catline').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(kt * KMH)).attr('y2', y(kt * KMH));
            svg.append('text').attr('class', 'stm-axis-lab stm-catlab').attr('x', m.l + 4).attr('y', y(kt * KMH) - 3).text(lab);
          });
          svg.append('path').attr('class', 'stm-line stm-cline').attr('d', d3.line().x((r) => x(r.date)).y((r) => y(r.w * KMH))(rows));
          const dot = svg.append('circle').attr('class', 'stm-dot is-on').attr('r', 4.5).style('display', 'none');
          svg.append('rect').attr('class', 'stm-hit').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b)
            .on('pointermove pointerdown', (e) => {
              const t = x.invert(d3.pointer(e)[0]), r = rows.reduce((b, q) => (Math.abs(q.date - t) < Math.abs(b.date - t) ? q : b));
              dot.style('display', null).attr('cx', x(r.date)).attr('cy', y(r.w * KMH)); tipAt(tip, el, x(r.date), y(r.w * KMH), tipHtml(r));
            })
            .on('pointerleave', () => { dot.style('display', 'none'); tip.hidden = true; });
        }
      }
      draws.forEach((D) => new ResizeObserver(() => drawCase(D)).observe(D.map));
      worldP.then((g) => { land = g.land; draws.forEach(drawCase); }).catch(() => {});
    }

    // ---------- method and sources ----------
    const updated = meta[0] && meta[0].generated_at ? d3.utcFormat('%-d %B %Y')(new Date(meta[0].generated_at)) : '';
    const lastFix = d3.utcFormat('%-d %B %Y')(new Date(DS.last_fix));
    root.querySelector('.stm-method__body').innerHTML = `${updated ? `<p class="stm-updated">Data updated ${updated}.</p>` : ''}
      <p><strong>Storm paths and strength.</strong> ${esc(DS.source)}, <a href="${esc(DS.source_url)}">${esc(DS.source_url.replace('https://', ''))}</a>.
        ${esc(DS.licence)}. The file used here ends on ${lastFix}.</p>
      <ul>
        <li><strong>Which storms.</strong> The file holds ${fmt(DS.tracks_in_file)} main tracks since ${DS.first_season}. ${fmt(DS.tracks_in_file - DS.tracks_left_out)} are shown:
          those that reached ${lim(34)} km/h (34 knots) as a tropical or subtropical cyclone. ${fmt(DS.tracks_left_out)} never did, or have no wind estimate from a US agency.</li>
        <li><strong>Wind.</strong> The 1-minute sustained wind estimated by the US agencies (National Hurricane Center, Central Pacific Hurricane Center, Joint Typhoon Warning Center),
          because it covers every ocean in one way. Other agencies average over 3 or 10 minutes, which gives lower values for the same storm. A storm's wind is recorded in steps of 5 knots; its km/h are rounded to 5.</li>
        <li><strong>Categories.</strong> The Saffir-Simpson scale by wind: Category 1 from ${lim(64)} km/h, 2 from ${lim(83)}, 3 from ${lim(96)}, 4 from ${lim(113)}, 5 from ${lim(137)}, as the <a href="https://www.nhc.noaa.gov/aboutsshws.php">National Hurricane Center</a> gives them.
          It is the scale of the Atlantic and eastern Pacific, used here for every basin so that storms can be compared.</li>
        <li><strong>Seasons.</strong> Charts and counts cover ${Y0}–${Y1}, the seasons that are complete on both sides of the equator. The record starts in ${Y0} because
          satellites have watched every ocean since about then. Recent storms are provisional until the agencies have reviewed them.</li>
        <li><strong>Rapid intensification.</strong> A rise of the wind by 30 knots (${lim(30)} km/h) or more within 24 hours, the definition of the US National Hurricane Center, from the six-hourly readings.</li>
        <li><strong>Trends.</strong> The red curves are local regressions (loess): each point is fitted by a straight line through the nearest ${fmt(SMOOTH * 100)}% of the seasons, the nearer ones weighing more.
          The trend per decade is the median of the slopes between all pairs of seasons (Theil-Sen), which single extreme seasons hardly move. Whether it stands out is judged with the Mann-Kendall test:
          p is the chance of values rising or falling at least this steadily if the seasons came in random order, and below 0.05 the trend is called clear here. The test does not allow for
          neighbouring seasons resembling each other, nor for changes in how storms were observed; it says nothing about causes.</li>
        <li><strong>The assessments.</strong> Quoted from the Sixth Assessment Report of the IPCC, Working Group I (2021):
          ${[...new Map(findings.map((f) => [f.source, f])).values()].map((f) => `<a href="${esc(f.source_url)}">${esc(f.source)}</a>`).join('; ')}.
          The charts beside them are my counts, not the studies the IPCC assessed.</li>
        <li><strong>Coastlines.</strong> Natural Earth, public domain.</li>
        <li><strong>Who loses what.</strong> The shares of deaths and losses by country are those of the World Meteorological Organization's atlas for 1970–2019, which rests on the EM-DAT disaster database; they are quoted, not recomputed.
          The share of an economy's output is a storm's damage divided by the gross domestic product of the economy it covers in the year of the storm, both in current US dollars (World Bank, CC BY 4.0).
          How completely damage is recorded may differ between countries; this page does not correct for that.</li>
        <li><strong>Pictures of the six storms.</strong> ${fmt(caseImages.length)} pictures, taken from Wikimedia Commons: ${fmt(caseImages.filter((i) => !i.licence_url).length)} are works of US federal agencies and in the public domain,
          ${fmt(caseImages.filter((i) => i.licence_url).length)} are licensed ${[...new Set(caseImages.filter((i) => i.licence_url).map((i) => `<a href="${esc(i.licence_url)}">${esc(i.licence)}</a>`))].join(', ')}.
          Each is cropped to one format and otherwise unchanged; credit and source stand under each picture. The satellite pictures are not at one scale, and their dates are in universal time (UTC).</li>
      </ul>
      <p class="stm-earlier">An earlier look at storms on this site, from 2018, used the US hurricane database for the Atlantic and the eastern Pacific back to 1851:
        <a href="https://thomassie.me/storms-2018/">Storms (2018)</a>. The charts of wind against pressure, the rankings and the seasons' strongest storms take up what was started there.</p>`;
  }
}());
