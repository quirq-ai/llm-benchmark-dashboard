// A small stand-in for the `dash` API the chart page is written against, so the same page
// runs as a plain static site. It loads data/<model>/<source>.csv for every model, runs each
// drawing when data arrives and when the page width changes, and works out calculated values.
//
// Dataset ids: "users" means the selected model's users.csv; "users@gpt-oss-120b" names a model.
// The selected model is kept in the URL (#model=<id>) so a link opens the same view.
(function () {
  const SOURCES = ['users', 'context', 'longdocs', 'timeline'];
  const models = [];        // [{ id, ... }] in display order, set by dash.models()
  const rows = {};          // "source@model" -> parsed rows
  const state = {};         // "source@model" -> loading | ok | error
  const calcs = {};
  const draws = [];
  const listeners = [];
  let current = null;
  let started = false;

  const key = (id) => (id.includes('@') ? id : `${id}@${current}`);

  function data(id) {
    const [name, model] = id.split('@');
    const c = calcs[name];
    if (c) {
      const ins = c.inputs.map((i) => key(model ? `${i}@${model}` : i));
      const st = ins.map((i) => state[i] || 'loading');
      if (st.includes('error')) return { status: 'error', data: null };
      if (st.some((s) => s !== 'ok')) return { status: 'loading', data: null };
      try { return { status: 'ok', data: c.fn(...ins.map((i) => rows[i])) }; }
      catch (e) { console.error(`calc ${id}:`, e); return { status: 'error', data: null }; }
    }
    const k = key(id);
    const s = state[k] || 'loading';
    return { status: s, data: s === 'ok' ? rows[k] : [], columns: rows[k] ? rows[k].columns : [] };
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

  function fromHash() {
    const m = /(?:^|[#&])model=([\w.-]+)/.exec(location.hash);
    return m && models.some((x) => x.id === m[1]) ? m[1] : models[0] && models[0].id;
  }

  window.dash = {
    colors: ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'],
    data,
    calc(id, spec) { calcs[id] = spec; },
    draw(name, fn) { draws.push([name, fn]); },
    // the page declares its models once, before start()
    models(list) { models.splice(0, models.length, ...list); current = fromHash(); },
    model: () => models.find((m) => m.id === current),
    allModels: () => models.slice(),
    setModel(id) {
      if (id === current || !models.some((m) => m.id === id)) return;
      current = id;
      history.replaceState(null, '', `#model=${id}`);
      listeners.forEach((fn) => fn(current));
      schedule();
    },
    onModel(fn) { listeners.push(fn); },
    onData(fn) { fn(); },
    params: () => ({}),
    setParams() {},
    resetParams() {},
    setLink() {},
    refresh() {},
    // called once, after the page's own scripts have registered their drawings
    start() {
      started = true;
      listeners.forEach((fn) => fn(current));
      runDraws();
      for (const m of models) {
        for (const id of SOURCES) {
          const k = `${id}@${m.id}`;
          fetch(`data/${m.id}/${id}.csv`)
            .then((r) => { if (!r.ok) throw new Error(`${r.status} ${m.id}/${id}.csv`); return r.text(); })
            .then((t) => { rows[k] = d3.csvParse(t); state[k] = 'ok'; })
            .catch((e) => { console.error(e); state[k] = 'error'; })
            .finally(schedule);
        }
      }
      addEventListener('hashchange', () => dash.setModel(fromHash()));
      let lastW = 0;
      new ResizeObserver((entries) => {
        const w = Math.round(entries[0].contentRect.width);
        if (w !== lastW) { lastW = w; schedule(); }
      }).observe(document.getElementById('dash-root'));
    },
  };
})();
