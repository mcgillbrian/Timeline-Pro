/* Helpers injected into the app page. They use only the app's data, not its scheduling code, to judge results. */
window.T = {
  /* open a file through the app's real file reader; reports every message and the one left on screen */
  open(content, name = 'fixture.json'){
    const el = document.getElementById('toast'), seen = [];
    const mo = new MutationObserver(() => seen.push(el.textContent));
    el.textContent = ''; mo.observe(el, { childList: true });
    const orig = window.toast; window.toast = (m, e) => { seen.push(m); orig(m, e); };
    openFile(new File([typeof content === 'string' ? content : JSON.stringify(content)], name));
    return new Promise(ok => { const t0 = performance.now(); (function poll(){
      if (el.textContent || performance.now() - t0 > 5000) setTimeout(() => { mo.disconnect(); window.toast = orig; ok({ seen: [...new Set(seen)], shown: el.textContent, dialog: T.dialog() }); }, 60);
      else setTimeout(poll, 20); })(); });
  },
  /* text of the dialog on screen, or '' when none is open */
  dialog(){ return document.getElementById('overlay').classList.contains('on') ? document.getElementById('modal').textContent : ''; },
  /* independent working-day calendar */
  cal(p){
    const hol = new Set(p.holidays), DAY = 864e5;
    const iso = n => new Date(n * DAY).toISOString().slice(0, 10), num = s => Date.parse(s + 'T00:00:00Z') / DAY;
    const off = n => hol.has(iso(n)) || (p.skipWeekends && [0, 6].includes(new Date(n * DAY).getUTCDay()));
    const base = num(p.startDate) - 3000, memo = [0];
    const idx = n => { while (memo.length <= n - base){ const k = base + memo.length - 1; memo.push(memo[memo.length - 1] + (off(k) ? 0 : 1)); } return memo[n - base]; };
    return { iso, num, off, idx };
  },
  /* every way a scheduled plan can be inconsistent; returns a list of problems */
  check(){
    const P = state.p, bad = [], C = this.cal(P), ids = new Set(P.tasks.map(t => t.id)), rids = new Set(P.resources.map(r => r.id));
    const map = new Map(P.tasks.map(t => [t.id, t])), ps = C.num(P.startDate);
    const sdI = /^\d{4}-\d\d-\d\d$/.test(P.statusDate || '') ? C.idx(C.num(P.statusDate)) : null;   // status date, as a working-day index
    if (ids.size !== P.tasks.length) bad.push('duplicate task ids');
    if (rids.size !== P.resources.length) bad.push('duplicate resource ids');
    P.tasks.forEach(t => {
      const id = '#' + t.id;
      if (!(Number.isFinite(t._s) && Number.isFinite(t._e))) return bad.push(id + ' has no dates');
      if (t._e < t._s) bad.push(id + ' ends before it starts');
      if (finishDay(t) < t._s) bad.push(id + ' finish day before start day');
      if (t._s < ps) bad.push(id + ' starts before the project');
      t.resources.forEach(r => { if (!rids.has(r)) bad.push(`${id} uses missing resource ${r}`); });
      Object.keys(t.engage || {}).forEach(r => { if (!t.resources.includes(+r)) bad.push(`${id} engagement for unassigned resource ${r}`); });
      t.deps.forEach(d => { if (!ids.has(d.id)) bad.push(`${id} depends on missing task ${d.id}`); if (d.id === t.id) bad.push(id + ' depends on itself'); });
      (t.tags || []).forEach(k => { if (!P.tags.includes(k)) bad.push(`${id} tag ${k} not in project list`); });
      if (t._tf < 0) bad.push(id + ' has negative slack');
      if (t._sum){
        if (t._s !== Math.min(...t._kids.map(k => k._s)) || t._e !== Math.max(...t._kids.map(k => k._e))) bad.push(id + ' summary does not cover its subtasks');
        return;
      }
      if (C.off(t._s)) bad.push(id + ' starts on a non-working day');
      const unit = t.unit === 'w' ? (P.skipWeekends ? 5 : 7) : t.unit === 'm' ? (P.skipWeekends ? 20 : 30) : 1;
      const d = t.milestone ? 0 : Math.round(t.duration * unit);
      let low = C.idx(ps);
      if (t.start) low = Math.max(low, C.idx(C.num(t.start)));
      for (let a = t; a; a = a._parent) a.deps.forEach(x => { const q = map.get(x.id); if (!q) return;
        const from = C.idx(x.type[0] === 'S' ? q._s : q._e) + x.lag;
        low = Math.max(low, x.type[1] === 'S' ? from : from - d); });
      // status date: an unstarted task can't start before it; a started one keeps its actual start and its unfinished work follows it
      let s0 = low, e0 = low + d;
      if (sdI != null && t.progress < 100){
        if (t.progress > 0){ if (t.actualStart) s0 = C.idx(C.num(t.actualStart));
          const done = Math.round(d * t.progress / 100); e0 = s0 + d; if (d - done > 0 && s0 + done < sdI) e0 = Math.max(e0, sdI + d - done); }
        else { s0 = Math.max(low, sdI); e0 = s0 + d; }
      } else e0 = s0 + d;
      if (C.idx(t._s) !== s0) bad.push(`${id} starts at working day ${C.idx(t._s)}, links, constraints and the status date require ${s0}`);
      if (C.idx(t._e) !== e0) bad.push(`${id} ends at working day ${C.idx(t._e)}, expected ${e0} (duration ${d})`);
    });
    return bad;
  },
  rows(){ return state.p.tasks.map(t => [t.id, toStr(t._s), toStr(finishDay(t)), t._d, Math.round(t._cost)]); },
  load(p){ load(JSON.parse(JSON.stringify(p))); return this.rows(); },
};
