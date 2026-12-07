// A small stand-in for the `dash` API the chart page is written against, so the same page
// runs as a plain static site. It loads the CSVs in data/, runs each drawing when data
// arrives and when the page width changes, and works out the page's calculated values.
(function () {
  const SOURCES = ['users', 'context', 'longdocs', 'timeline'];
  const rows = {};
  const state = {};
  const calcs = {};
  const draws = [];
  let started = false;

  function data(id) {
    const c = calcs[id];
    if (c) {
      const st = c.inputs.map((i) => state[i] || 'loading');
      if (st.includes('error')) return { status: 'error', data: null };
      if (st.some((s) => s !== 'ok')) return { status: 'loading', data: null };
      try { return { status: 'ok', data: c.fn(...c.inputs.map((i) => rows[i])) }; }
      catch (e) { console.error(`calc ${id}:`, e); return { status: 'error', data: null }; }
    }
    const s = state[id] || 'loading';
    return { status: s, data: s === 'ok' ? rows[id] : [], columns: rows[id] ? rows[id].columns : [] };
  }

  function runDraws() {
    if (!started) return;
    for (const [name, fn] of draws) {
      for (const el of document.querySelectorAll(`[data-draw="${name}"]`)) {
        try { fn(el); } catch (e) { console.error(`drawing ${name}:`, e); }
      }
    }
  }

  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; runDraws(); });
  }

  window.dash = {
    colors: ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'],
    data,
    calc(id, spec) { calcs[id] = spec; },
    draw(name, fn) { draws.push([name, fn]); },
    onData(fn) { fn(); },
    params: () => ({}),
    setParams() {},
    resetParams() {},
    setLink() {},
    refresh() {},
    // called once, after the page's own scripts have registered their drawings
    start() {
      started = true;
      runDraws();
      for (const id of SOURCES) {
        fetch(`data/${id}.csv`)
          .then((r) => { if (!r.ok) throw new Error(`${r.status} ${id}.csv`); return r.text(); })
          .then((t) => { rows[id] = d3.csvParse(t); state[id] = 'ok'; })
          .catch((e) => { console.error(e); state[id] = 'error'; })
          .finally(schedule);
      }
      let lastW = 0;
      new ResizeObserver((entries) => {
        const w = Math.round(entries[0].contentRect.width);
        if (w !== lastW) { lastW = w; schedule(); }
      }).observe(document.getElementById('dash-root'));
    },
  };
})();
