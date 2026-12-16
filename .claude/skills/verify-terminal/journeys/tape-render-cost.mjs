// What the trade tape costs to draw on live BTCUSDT. Two 30 s windows on the
// same page: tape closed, then tape open. Each records Chrome's main-thread
// time (CDP Performance.getMetrics: task, script, style, layout), long tasks
// (> 50 ms), frame intervals, and, with the tape open, how many trade rows were
// drawn. Tape cost = open minus closed. Numbers depend on how busy the market
// is, so the trade rate is reported with them. Headless Chrome paints without
// a GPU, so paint is not part of these numbers.

const WINDOW_MS = Number(process.env.TAPE_WINDOW_MS || 30_000);

export default async function ({ page, ready, shot, check, sleep }) {
  await ready();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));

  const measure = async (label) => {
    await page.evaluate(() => {
      const w = window;
      w.__perf = { frames: [], long: [], rows: 0, commits: 0, stop: false };
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.__perf.long.push(e.duration);
      }).observe({ type: "longtask" });
      const rows = document.querySelector(".tape-rows");
      if (rows) {
        new MutationObserver((ms) => {
          w.__perf.commits += 1;
          for (const m of ms) w.__perf.rows += [...m.addedNodes].filter((n) => n.classList?.contains("tape-row")).length;
        }).observe(rows, { childList: true });
      }
      let last = performance.now();
      const tick = (t) => {
        w.__perf.frames.push(t - last);
        last = t;
        if (!w.__perf.stop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const m0 = await metrics();
    await sleep(WINDOW_MS);
    const m1 = await metrics();
    const p = await page.evaluate(() => {
      window.__perf.stop = true;
      return window.__perf;
    });
    const s = WINDOW_MS / 1000;
    const per = (k) => ((m1[k] - m0[k]) * 1000) / s; // ms of main thread per second
    const f = p.frames.slice(1).sort((a, b) => a - b);
    const q = (x) => f[Math.min(f.length - 1, Math.floor(x * f.length))] ?? NaN;
    return {
      label,
      taskMsPerS: per("TaskDuration"),
      scriptMsPerS: per("ScriptDuration"),
      styleMsPerS: per("RecalcStyleDuration"),
      layoutMsPerS: per("LayoutDuration"),
      longTasks: p.long.length,
      longestTaskMs: p.long.length ? Math.max(...p.long) : 0,
      frames: f.length,
      frameP50: q(0.5),
      frameP95: q(0.95),
      frameMax: f.at(-1) ?? NaN,
      rowsPerS: p.rows / s,
      commitsPerS: p.commits / s,
    };
  };
  const fmt = (r) =>
    `main thread ${r.taskMsPerS.toFixed(1)} ms/s (script ${r.scriptMsPerS.toFixed(1)}, style ${r.styleMsPerS.toFixed(1)}, layout ${r.layoutMsPerS.toFixed(1)}); ` +
    `long tasks ${r.longTasks} (longest ${r.longestTaskMs.toFixed(0)} ms); frames ${r.frames}, p50 ${r.frameP50.toFixed(1)} ms, p95 ${r.frameP95.toFixed(1)} ms, max ${r.frameMax.toFixed(1)} ms` +
    (r.rowsPerS ? `; trades drawn ${r.rowsPerS.toFixed(1)}/s in ${r.commitsPerS.toFixed(1)} redraws/s` : "");

  const closed = await measure("tape closed");
  check(`baseline, ${WINDOW_MS / 1000} s, tape closed`, true, fmt(closed));

  const box = await page.locator(".chart").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 150);
  await page.keyboard.press("Shift+T");
  await page.waitForSelector(".tape-row", { timeout: 15_000 });
  await sleep(3000);
  const open = await measure("tape open");
  await shot("tape-open-measured");
  check(`${WINDOW_MS / 1000} s with the tape open on BTCUSDT`, open.rowsPerS > 0, fmt(open));

  const added = open.taskMsPerS - closed.taskMsPerS;
  const perRedraw = open.commitsPerS ? added / open.commitsPerS : NaN;
  // A loose guard against a regression, not a target: the tape may use at most 10% of the main thread.
  check("the tape adds under 100 ms of main-thread work per second", added < 100, `${added.toFixed(1)} ms/s added, ~${perRedraw.toFixed(1)} ms per redraw; long tasks ${closed.longTasks} → ${open.longTasks}`);
}
