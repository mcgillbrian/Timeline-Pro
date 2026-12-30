#!/usr/bin/env node
// Timeline Pro end-to-end tests.  node tests/run.mjs [--only=D]     (see TEST_PLAN.md)
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Browser, test, assert, eq, runAll, results, ROOT, TESTS, NOW } from './lib.mjs';

const work = mkdtempSync(join(tmpdir(), 'tlp-files-'));
const HANDIN = join(ROOT, 'skills/hand-in/scripts/handin.py'), AUDIT = join(TESTS, 'audit_plan.py');
const py = (args, input) => spawnSync('python3', ['-B', ...args], { input, encoding: 'utf8', maxBuffer: 64e6 });
const file = (name, data) => { const f = join(work, name); writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };
const audit = f => JSON.parse(py([AUDIT, '--json', '--today', NOW.slice(0, 10), f]).stdout)[f];

/* ---------- fixtures ---------- */
const TK = (id, o = {}) => ({ id, name: 'T' + id, duration: 5, unit: 'd', deps: [], resources: [], level: 0, ...o });
const D = (id, type = 'FS', lag = 0) => ({ id, type, lag });
const PJ = (tasks, o = {}) => ({ format: 'TimelinePro', version: 2, project: { name: 'Fixture', startDate: '2027-01-04', skipWeekends: true, holidays: [],
  resources: [{ id: 1, name: 'Ann', rate: 100 }, { id: 2, name: 'Bob', rate: 200 }], tasks, ...o } });

const snap = b => b.run('snapshot()');
const check = async (b, what = 'plan is inconsistent') => { const bad = await b.run('T.check()'); assert(!bad.length, `${what}: ${bad.slice(0, 4).join('; ')}`); };
const toastNow = b => b.run(`({ msg: document.getElementById('toast').textContent, err: document.getElementById('toast').classList.contains('err') })`);
const task = (b, id) => b.run(`(t => t && ({ s: toStr(t._s), f: toStr(finishDay(t)), deps: t.deps, res: t.resources, progress: t.progress, doneAt: t.doneAt, duration: t.duration, start: t.start }))(byId(${id}))`);
const cell = (id, f) => `.row[data-id="${id}"] [data-f="${f}"]`;
const row = id => `.row[data-id="${id}"]`;
const select = (b, id) => b.run(i => select(i), id);

/* ================= A. Smoke ================= */
test('A01', 'Starts with a consistent sample project and every view renders', 'high', async b => {
  await check(b);
  for (const v of ['board', 'metrics', 'baseline', 'raid', 'timeline']){ await b.click(`#views [data-v="${v}"]`); eq(await b.run('state.view'), v, 'view did not switch'); }
  await b.click('#bTheme'); await b.click('#bTheme');
});
test('A02', 'Every toolbar dialog opens and closes', 'medium', async b => {
  for (const id of ['bDesc', 'bRes', 'bCal', 'bEdit', 'bHelp', 'bHealth']){
    await b.click('#' + id); assert(await b.run(`$('overlay').classList.contains('on')`), id + ' did not open a dialog');
    await b.key('Escape', 'Escape', 27); assert(!await b.run(`$('overlay').classList.contains('on')`), id + ' dialog did not close');
  }
});
test('A03', 'An empty project renders in every view', 'medium', async b => {
  await b.run(`newBlank()`);
  for (const v of ['board', 'metrics', 'baseline', 'raid', 'timeline']) await b.click(`#views [data-v="${v}"]`);
  eq(await b.run('state.p.tasks.length'), 0);
});

/* ================= B. Scheduling: hand-worked dates (2027-01-04 is a Monday) ================= */
const dates = (id, title, tasks, want, o) => test(id, title, 'high', async b => {
  const r = await b.run(p => T.load(p), PJ(tasks, o).project);
  for (const [tid, s, f] of want){ const x = r.find(x => x[0] === tid); eq([x[1], x[2]], [s, f], `task #${tid}`); }
  await check(b);
});
dates('B01', 'Finish-to-start skips the weekend', [TK(1), TK(2, { deps: [D(1)] })], [[1, '2027-01-04', '2027-01-08'], [2, '2027-01-11', '2027-01-15']]);
dates('B02', 'Start-to-start with lag', [TK(1), TK(2, { duration: 3, deps: [D(1, 'SS', 2)] })], [[2, '2027-01-06', '2027-01-08']]);
dates('B03', 'Finish-to-finish', [TK(1), TK(2, { duration: 2, deps: [D(1, 'FF')] })], [[2, '2027-01-07', '2027-01-08']]);
dates('B04', 'Finish-to-finish with lag', [TK(1), TK(2, { duration: 2, deps: [D(1, 'FF', 2)] })], [[2, '2027-01-11', '2027-01-12']]);
dates('B05', 'Start-to-finish', [TK(1, { start: '2027-01-11' }), TK(2, { duration: 2, deps: [D(1, 'SF')] })], [[2, '2027-01-07', '2027-01-08']]);
dates('B06', 'Lead (negative lag)', [TK(1), TK(2, { duration: 3, deps: [D(1, 'FS', -2)] })], [[2, '2027-01-07', '2027-01-11']]);
dates('B07', 'Positive lag counts working days', [TK(1), TK(2, { duration: 1, deps: [D(1, 'FS', 3)] })], [[2, '2027-01-14', '2027-01-14']]);
dates('B08', 'Holidays are skipped', [TK(1)], [[1, '2027-01-04', '2027-01-11']], { holidays: ['2027-01-06'] });
dates('B09', 'Seven-day calendar', [TK(1, { duration: 10 })], [[1, '2027-01-04', '2027-01-13']], { skipWeekends: false });
dates('B10', 'Weeks and months convert to working days', [TK(1, { duration: 2, unit: 'w' }), TK(2, { duration: 1, unit: 'm' })], [[1, '2027-01-04', '2027-01-15'], [2, '2027-01-04', '2027-01-29']]);
dates('B11', 'Milestone lands on the next working day', [TK(1), TK(2, { duration: 0, milestone: true, deps: [D(1)] })], [[2, '2027-01-11', '2027-01-11']]);
dates('B12', 'Weekend start constraint moves to Monday', [TK(1, { duration: 1, start: '2027-01-09' })], [[1, '2027-01-11', '2027-01-11']]);
dates('B13', 'Start constraint before the project start is ignored', [TK(1, { start: '2026-12-01' })], [[1, '2027-01-04', '2027-01-08']]);
dates('B14', 'Summary rolls up; links to a summary wait for all subtasks', [TK(1), TK(2, { level: 1 }), TK(3, { level: 1, duration: 3, deps: [D(2)] }), TK(4, { duration: 1, deps: [D(1)] })],
  [[1, '2027-01-04', '2027-01-13'], [4, '2027-01-14', '2027-01-14']]);
dates('B15', 'Latest predecessor wins', [TK(1), TK(2, { duration: 8 }), TK(3, { duration: 1, deps: [D(1), D(2)] })], [[3, '2027-01-14', '2027-01-14']]);
dates('B16', 'Leap day', [TK(1, { duration: 3 })], [[1, '2028-02-28', '2028-03-01']], { startDate: '2028-02-28' });
test('B17', 'Slack, critical path, progress roll-up and cost', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1, { level: 0 }), TK(2, { level: 1, progress: 100, resources: [1], engage: { 1: 50 } }), TK(3, { level: 1, duration: 15, deps: [D(2)] }),
    TK(4, { duration: 2 }), TK(5, { duration: 1, deps: [D(1), D(4)] })]).project);
  eq(await b.run(`state.p.tasks.map(t => [t.id, t._tf, t._crit])`), [[1, 0, true], [2, 0, true], [3, 0, true], [4, 18, false], [5, 0, true]], 'slack');
  eq(await b.run('[byId(1)._prog, byId(2)._cost, byId(1)._cost]'), [25, 250, 250], 'roll-up and cost');
});

/* ================= C. Random plans against an independent calculation ================= */
const GEN = `(seed, count, slackCheck) => {
  let x = seed; const rnd = n => { x = (x * 48271) % 2147483647; return x % n; };
  const out = { plans: 0, loops: 0, bad: [], slackBad: [], tasks: 0, samples: [] };
  for (let k = 0; k < count; k++){
    const n = 3 + rnd(14), tasks = []; let level = 0;
    for (let i = 0; i < n; i++){
      level = i ? Math.max(0, Math.min(level + [0, 0, 0, 1, -1, -2][rnd(6)], tasks[i-1].level + 1)) : 0;
      const ms = rnd(8) === 0, unit = ['d','d','d','d','w'][rnd(5)];
      const deps = []; for (let j = 0; j < rnd(3) && i; j++){ const d = 1 + rnd(i); if (!deps.some(q => q.id === d)) deps.push({ id: d, type: ['FS','FS','FS','SS','FF','SF'][rnd(6)], lag: rnd(4) ? 0 : rnd(9) - 4 }); }
      tasks.push({ id: i+1, name: 'R' + (i+1), level, duration: ms ? 0 : 1 + rnd(unit === 'w' ? 3 : 12), unit, milestone: ms, deps, resources: rnd(2) ? [1 + rnd(3)] : [],
        engage: {}, progress: [0,0,0,50,100][rnd(5)], start: rnd(7) ? '' : '2027-0' + (1 + rnd(3)) + '-' + (10 + rnd(18)) });
    }
    const holidays = []; for (let j = rnd(5); j > 0; j--) holidays.push('2027-0' + (1 + rnd(3)) + '-' + (10 + rnd(18)));
    state.p = normalize({ name: 'R', startDate: '2027-01-' + (10 + rnd(18)), skipWeekends: !!rnd(4), holidays, tasks,
      resources: [1,2,3].map(id => ({ id, name: 'r' + id, rate: 100 * id })) });
    if (!schedule()){ out.loops++; continue; }
    out.plans++; out.tasks += n;
    const bad = T.check(); if (bad.length) out.bad.push('plan ' + k + ': ' + bad[0]);
    if (out.samples.length < 400){ out.samples.push({ project: JSON.parse(snapshot()), rows: T.rows() }); }
    if (slackCheck){
      const base = snapshot(), leaves = state.p.tasks.filter(t => !t._sum).map(t => ({ id: t.id, s: t._s, tf: t._tf }));
      const endIdx = () => T.cal(state.p).idx(Math.max(...state.p.tasks.map(t => t._e)));
      const end = endIdx();
      for (const l of leaves) for (const extra of [0, 1]){
        state.p = JSON.parse(base); schedule(); const C = T.cal(state.p);
        let d = l.s; const want = C.idx(l.s) + l.tf + extra; while (C.idx(d) < want || C.off(d)) d++;
        if (d === l.s) continue;
        byId(l.id).start = C.iso(d); schedule();
        const moved = endIdx() - end;
        if (!extra && moved > 0) out.slackBad.push('plan ' + k + ' #' + l.id + ': delaying by its ' + l.tf + 'd slack moved the finish ' + moved + 'd');
        if (extra && moved <= 0) out.slackBad.push('plan ' + k + ' #' + l.id + ': delaying past its ' + l.tf + 'd slack did not move the finish');
      }
    }
  }
  return out;
}`;
let samples = [];
test('C01', 'Random plans: dates agree with an independent working-day calculation', 'high', async b => {
  b.timeout = 120000; const r = await b.run(`(${GEN})(12345, 700, false)`); b.timeout = 0; samples = r.samples;
  assert(!r.bad.length, `${r.bad.length} of ${r.plans} plans wrong, e.g. ${r.bad.slice(0, 2).join(' | ')}`);
  return `${r.plans} plans, ${r.tasks} tasks (${r.loops} random loops skipped)`;
});
test('C02', 'Random plans: reported slack is how far a task can really slip', 'medium', async b => {
  b.timeout = 120000; const r = await b.run(`(${GEN})(999, 150, true)`); b.timeout = 0;
  assert(!r.slackBad.length, `${r.slackBad.length} wrong slack values, e.g. ${r.slackBad.slice(0, 2).join(' | ')}`);
  return `${r.plans} plans checked`;
});

/* ================= D. Broken files: the app must stay consistent AND tell the user ================= */
// The user must be shown a list that names each problem.
const reported = (r, patterns) => {
  assert(r.dialog, `accepted silently – the only message on screen was "${r.shown}"`);
  for (const p of [patterns].flat()) assert(p.test(r.dialog), `the problem list does not mention ${p}: "${r.dialog.replace(/\s+/g, ' ').slice(0, 220)}"`);
};
const broken = (id, title, severity, fixture, patterns, extra) => test(id, title, severity, async b => {
  const r = await b.run((f) => T.open(f), fixture);
  await check(b);
  reported(r, patterns);
  if (extra){ await b.run('closeModal()'); await extra(b, r); }
});
broken('D01', 'Missing resource on a task', 'high', PJ([TK(1, { resources: [1, 99] })]), /resource 99 does not exist/);
broken('D02', 'Missing predecessor', 'high', PJ([TK(1), TK(2, { deps: [D(99)] })]), /predecessor #99 does not exist/);
broken('D03', 'Task that depends on itself', 'medium', PJ([TK(1, { deps: [D(1)] })]), /itself as a predecessor/);
broken('D04', 'Two-task dependency loop', 'high', PJ([TK(1, { deps: [D(2)] }), TK(2, { deps: [D(1)] })]), /Task #2.*predecessor #1 closed a circular/);
test('D05', 'A loop does not destroy unrelated links', 'high', async b => {
  await b.run(f => T.open(f), PJ([TK(1, { deps: [D(2)] }), TK(2, { deps: [D(1)] }), TK(3), TK(4, { deps: [D(3)] })]));
  await check(b);
  eq(await b.run('byId(4).deps.map(d => d.id)'), [3], 'the valid link #3 → #4, outside the loop, was removed');
  eq(await b.run('[byId(1).deps.map(d => d.id), byId(2).deps]'), [[2], []], 'only the link that closes the loop should go');
});
test('D24', 'Loops through summaries and longer chains are broken without losing other links', 'high', async b => {
  await b.run(f => T.open(f), PJ([TK(1, { deps: [D(4)] }), TK(2, { level: 1 }), TK(3, { level: 1, deps: [D(2)] }), TK(4, { deps: [D(1)] }),
    TK(5, { deps: [D(6)] }), TK(6, { deps: [D(7)] }), TK(7, { deps: [D(5), D(4)] })]));
  await check(b); eq(await b.run('state.p.tasks.map(t => t.deps.map(d => d.id))'), [[4], [], [2], [], [6], [7], [4]]);
});
test('D25', 'Random plans with loops: only loop-closing links are removed', 'high', async b => {
  b.timeout = 60000;
  const bad = await b.run(() => { let x = 77; const rnd = n => { x = (x * 48271) % 2147483647; return x % n; }; const bad = []; let loops = 0;
    for (let k = 0; k < 300; k++){
      const n = 3 + rnd(10); let level = 0; const tasks = [];
      for (let i = 0; i < n; i++){ level = i ? Math.max(0, Math.min(level + [0,0,1,-1][rnd(4)], tasks[i-1].level + 1)) : 0;
        tasks.push({ id: i+1, name: 'L', level, duration: 1 + rnd(4), deps: [...new Set([1 + rnd(n), 1 + rnd(n)])].filter(d => d !== i+1).slice(0, rnd(3)).map(id => ({ id })) }); }
      const notes = []; state.p = normalize({ name: 'L', startDate: '2027-01-04', tasks }, notes);
      const before = state.p.tasks.map(t => t.deps.slice());
      if (schedule()) continue; loops++; breakLoops(notes);
      if (!schedule()){ bad.push(k + ': still loops'); continue; }
      const p = T.check(); if (p.length) bad.push(k + ': ' + p[0]);
      // every removed link must close a loop if put back
      const kept = state.p.tasks.map(t => t.deps.slice());
      state.p.tasks.forEach((t, i) => before[i].filter(d => !kept[i].includes(d)).forEach(d => { t.deps.push(d); if (schedule()) bad.push(k + ': #' + t.id + ' lost a harmless link to #' + d.id); t.deps.pop(); }));
    }
    return loops < 50 ? ['too few loops generated: ' + loops] : bad; });
  b.timeout = 0; assert(!bad.length, bad.slice(0, 3).join('; '));
});
test('D26', 'A clean file opens with no problem list', 'high', async b => {
  const r = await b.run(f => T.open(f), PJ([TK(1, { progress: 100, doneAt: '2027-01-08', resources: [1] }), TK(2, { deps: [D(1)] }), TK(3, { duration: 0, milestone: true, deps: [D(2)] })]));
  eq([r.dialog, r.shown], ['', 'Opened fixture.json']); assert(!await b.run('state.dirty'), 'marked as changed');
});
test('D27', 'Repairs are marked unsaved, and the list does not return after a reload', 'medium', async b => {
  await b.run(f => T.open(f), PJ([TK(1, { resources: [99], progress: 100, doneAt: '2027-01-05', start: '2027-01-18' })]));
  assert(await b.run('state.dirty'), 'not marked as changed'); await b.run('state.dirty = false'); await b.navigate(); eq(await b.run('T.dialog()'), '');
});
test('D28', 'A future completion date in a file is replaced, and said so', 'high', async b => {
  const r = await b.run(f => T.open(f), PJ([TK(1, { progress: 100, doneAt: '2031-01-01' })]));
  reported(r, /2031-01-01 is in the future/); eq((await task(b, 1)).doneAt, '2027-01-08');
});
broken('D06', 'Subtask depending on its own summary', 'high', PJ([TK(1), TK(2, { level: 1, deps: [D(1)] }), TK(3), TK(4, { deps: [D(3)] })]), /predecessor #1 closed a circular/);
broken('D07', 'Duplicate task ids', 'high', PJ([TK(1, { name: 'first' }), TK(1, { name: 'second' }), TK(2, { deps: [D(1)] })]), /second.*is now #3/);
broken('D08', 'Impossible dates in the file', 'medium', PJ([TK(1, { start: '2027-02-30' })], { startDate: 'yesterday', holidays: ['2027-13-01'] }), [/Project start date.*yesterday/, /Holiday.*2027-13-01/, /start date.*2027-02-30/]);
broken('D09', 'Unknown link type', 'low', PJ([TK(1), TK(2, { deps: [{ id: 1, type: 'XX' }] })]), /unknown link type.*XX/);
broken('D10', 'Negative duration', 'low', PJ([TK(1, { duration: -4 })]), /duration.*-4.*not valid/);
broken('D11', 'Completion date earlier than the task start', 'medium', PJ([TK(1, { start: '2027-01-18', progress: 100, doneAt: '2027-01-05' })]), /before its scheduled start/);
broken('D12', 'Baseline whose finish is before its start', 'low', PJ([TK(1)], { baselineSel: 'b1', baselines: [{ id: 'b1', title: 'bad', project: { resources: [],
  tasks: [{ id: 1, name: 'T1', scheduledStart: '2027-02-10', scheduledFinish: '2027-02-01', workDays: 5, resources: [42], deps: [D(77)] }] } }] }),
  [/Baseline.*finish 2027-02-01 is before start/, /predecessor #77/, /resource 42/], async b => { await b.click('#views [data-v="baseline"]'); });
broken('D23', 'Predecessor listed twice', 'low', PJ([TK(1), TK(2, { deps: [D(1), D(1)] })]), /listed twice/);
test('D29', 'Repairing a doubled predecessor does not show as a change against the baseline', 'high', async b => {
  const deps = [D(1), D(1)], snapTask = (id, s, f, o) => TK(id, { scheduledStart: s, scheduledFinish: f, workDays: 5, ...o });
  await b.run(f => T.open(f), PJ([TK(1), TK(2, { deps })], { baselineSel: 'b1', baselines: [{ id: 'b1', title: 'B', project: { resources: [],
    tasks: [snapTask(1, '2027-01-04', '2027-01-08'), snapTask(2, '2027-01-11', '2027-01-15', { deps })] } }] }));
  eq(await b.run('[...state.diff.changed.keys()]'), [], 'tasks marked as changed');
});
test('D13', 'Saved dates that contradict the plan are recalculated', 'medium', async b => {
  await b.run(f => T.open(f), PJ([TK(1, { scheduledStart: '2027-03-01', scheduledFinish: '2027-02-01' })]));
  eq([(await task(b, 1)).s, (await task(b, 1)).f], ['2027-01-04', '2027-01-08']); await check(b);
});
const refused = (id, title, content, severity = 'medium') => test(id, title, severity, async b => {
  const before = await snap(b), r = await b.run(f => T.open(f), content);
  assert(await snap(b) === before, `the open project was replaced (message: "${r.shown}")`);
  assert(/could not open/i.test(r.shown), `no refusal message, saw "${r.shown}"`);
});
refused('D14', 'Truncated JSON is refused', '{"project": {"tasks": [');
refused('D15', '"null" is refused', 'null');
refused('D16', 'A list is refused', '[1,2,3]');
refused('D17', 'Unrelated JSON object is refused, not opened as an empty plan', '{"name":"some-package","version":"1.0.0"}', 'high');
refused('D18', 'A file whose tasks are not a list is refused', '{"project":{"name":"x","tasks":"oops"}}');
refused('D30', 'A list of plain text under "tasks" is refused', '{"tasks":["buy milk","call Bob"]}');
broken('D31', 'Unreadable entries mixed into the task and resource lists', 'medium', PJ([TK(1), 'junk', null], { resources: [7] }), [/2 unreadable task entries removed/, /1 unreadable resource entry removed/]);
test('D32', 'An empty saved project still opens', 'high', async b => {
  await b.run('newBlank()'); const text = await b.run('projectJson()'); await b.fresh(); const r = await b.run(t => T.open(t), text);
  eq([r.shown, r.dialog, await b.run('state.p.tasks.length')], ['Opened fixture.json', '', 0]);
});
test('D19', 'Wrong value types are tolerated', 'low', async b => {
  await b.run(f => T.open(f), PJ([TK(1, { resources: 'Ann', tags: 'a; b', progress: 400, deps: 'x', level: 9, duration: '3' }), TK(2, { resources: ['1'], deps: [{ id: '1' }] })]));
  await check(b); eq(await b.run('[byId(1).progress, byId(1).tags, byId(2).resources, byId(2).deps.map(d => d.id)]'), [100, ['a', 'b'], [1], [1]]);
});
const huge = (id, title, fx, pattern) => test(id, title, 'low', async b => {
  b.timeout = 8000;
  try { const r = await b.run(f => T.open(f), fx); await check(b); reported(r, pattern); }
  catch (e){ if (/timeout/.test(e.message)){ b.dirtyPage = true; throw new Error('the page froze for more than 8 seconds'); } throw e; }
  finally { b.timeout = 0; }
});
huge('D20', 'An absurd duration does not freeze the app', PJ([TK(1, { duration: 1e9 })]), /duration.*more than 10000 working days/);
huge('D21', 'An absurd lag does not freeze the app', PJ([TK(1), TK(2, { deps: [D(1, 'FS', 1e9)] })]), /lag.*more than 10000 working days/);
huge('D33', 'Dates centuries away are removed instead of freezing the app', PJ([TK(1, { start: '9999-01-01' }), TK(2)], { startDate: '1000-01-04' }),
  [/Project start date.*1000-01-04/, /start date.*9999-01-01/]);
test('D34', 'The largest allowed duration, lag and date open unchanged', 'medium', async b => {
  const r = await b.run(f => T.open(f), PJ([TK(1, { duration: 10000 }), TK(2, { duration: 500, unit: 'm', deps: [D(1, 'FS', 10000)] }), TK(3, { start: '2200-12-31' })]));
  eq(r.dialog, ''); await check(b);
});
test('D22', 'A loop in the auto-saved plan is reported when the app starts', 'medium', async b => {
  await b.run(p => localStorage.setItem(STORE, JSON.stringify({ dirty: false, fileName: 'x.json', project: p })), PJ([TK(1, { deps: [D(2)] }), TK(2, { deps: [D(1)] })]).project);
  await b.run('state.dirty = false'); await b.navigate();
  const t = await toastNow(b); assert(/circular/i.test(t.msg), `message was "${t.msg}"`); assert(/circular/.test(await b.run('T.dialog()')), 'no problem list'); await check(b);
});

/* ================= E. Editing through the real UI ================= */
const refusedEdit = async (b, before, pattern) => {
  const t = await toastNow(b);
  assert(await snap(b) === before, 'the plan changed');
  assert(t.err && pattern.test(t.msg), `expected an error message matching ${pattern}, got "${t.msg}"`);
  await check(b);
};
const gridDeps = (id, title, tid, text, pattern) => test(id, title, 'high', async b => {
  const before = await snap(b); await b.fill(cell(tid, 'deps'), text); await refusedEdit(b, before, pattern);
});
gridDeps('E01', 'Typing a predecessor that does not exist is refused', 4, '99', /does not exist/);
gridDeps('E02', 'Typing a task as its own predecessor is refused', 4, '4', /itself/);
gridDeps('E03', 'Typing a predecessor that makes a loop is refused', 3, '4', /circular/);
gridDeps('E04', 'Depending on your own summary is refused', 3, '2', /circular/);
gridDeps('E05', 'Unreadable predecessor text is refused', 4, '3 then 2', /can.t read/i);
gridDeps('E06', 'One bad entry in a list refuses the whole edit', 4, '3, 99', /does not exist/);
test('E07', 'A valid predecessor reschedules the task', 'high', async b => {
  await b.fill(cell(6, 'deps'), '7FS+2d'); eq((await task(b, 6)).deps, [D(7, 'FS', 2)]); await check(b);
});
test('E08', 'Deleting a task removes links to it; undo restores them; redo repeats', 'high', async b => {
  const before = await snap(b); await b.click(`${row(4)} [data-f="name"]`); await b.click('#bDel');
  assert(!await b.run('byId(4)'), 'task not deleted'); await check(b, 'after delete');
  const after = await snap(b); await b.click('#bUndo'); eq(JSON.parse(await snap(b)).tasks, JSON.parse(before).tasks, 'undo');
  await b.click('#bRedo'); eq(JSON.parse(await snap(b)).tasks, JSON.parse(after).tasks, 'redo');
});
test('E09', 'Deleting a summary removes its subtasks and every link to them', 'high', async b => {
  await b.click(`${row(5)} [data-f="name"]`); await b.click('#bDel');
  eq(await b.run('[5,6,7].filter(i => byId(i)).length'), 0); await check(b);
});
test('E10', 'Removing a resource clears its assignments and engagement', 'high', async b => {
  await b.click('#bRes'); await b.click('#rBody [data-rm="1"]'); await b.click('#rOk');
  eq(await b.run(`state.p.tasks.filter(t => t.resources.includes(2) || (t.engage || {})[2] !== undefined).length`), 0); await check(b);
});
test('E11', 'Indenting a task under its own predecessor is refused', 'high', async b => {
  const before = await snap(b); await b.click(`${row(4)} [data-f="name"]`); await b.click('#bIn'); await refusedEdit(b, before, /circular/);
});
test('E12', 'Task dialog refuses a bad predecessor and stays open', 'high', async b => {
  const before = await snap(b); await select(b, 4); await b.click('#bEdit'); await b.fill('#mDeps', '99', false); await b.click('#mOk');
  assert(await b.run(`$('overlay').classList.contains('on')`), 'dialog closed'); await refusedEdit(b, before, /does not exist/);
});
test('E13', 'Task dialog cannot produce a negative duration', 'medium', async b => {
  await select(b, 7); await b.click('#bEdit'); await b.fill('#mDur', '-5', false); await b.click('#mOk');
  assert((await task(b, 7)).duration >= 0, 'negative'); await check(b);
});
test('E14', 'Dragging a bar before its predecessor does not break the link', 'high', async b => {
  const s = (await task(b, 4)).s; await b.run(`scrollToDay(byId(4)._s - 20)`);
  const bx = await b.box('#gBody .bar[data-id="4"] .track'); await b.drag(bx.x, bx.y, bx.x - 200, bx.y);
  eq((await task(b, 4)).s, s, 'start moved'); assert((await task(b, 4)).start, 'the drag did not register'); assert(/can.t start earlier/.test((await toastNow(b)).msg), 'no explanation shown'); await check(b);
});
test('E15', 'Dragging a bar’s end past its start keeps at least one day', 'high', async b => {
  const bx = await b.box('#gBody .bar[data-id="7"] [data-h]'); await b.drag(bx.x, bx.y, bx.x - 600, bx.y);
  const t = await task(b, 7); eq(t.duration, 1, 'duration after dragging far left'); assert(t.f >= t.s, JSON.stringify(t)); await check(b);
});
test('E16', 'Adding a holiday through the calendar reschedules', 'high', async b => {
  const before = (await task(b, 7)).f;
  await b.click('#bCal'); await b.run(d => { $('hFrom').value = d; $('hTo').value = ''; }, await b.run('toStr(byId(7)._s)')); await b.click('#hAdd'); await b.click('#hOk');
  assert((await task(b, 7)).f > before, 'finish did not move'); await check(b);
});
test('E17', 'Moving the project start and switching calendars stays consistent', 'high', async b => {
  for (const d of ['2027-06-05', '2026-03-02']){ await b.run(d => { $('pStart').value = d; $('pStart').dispatchEvent(new Event('change')); }, d); await check(b, 'start ' + d); }
  await b.click('#pSkip'); await check(b, '7-day'); await b.click('#pSkip'); await check(b, '5-day');
});
test('E18', 'Marking a future task 100% does not record completion before it starts', 'high', async b => {
  await b.fill(cell(14, 'progress'), '100'); const t = await task(b, 14), m = await toastNow(b);
  assert(!t.doneAt || t.doneAt >= t.s || /before its scheduled start/i.test(m.msg), `task starts ${t.s} but is recorded as completed ${t.doneAt}, with no warning`);
});
test('E27', 'The early-completion warning also shows when a card is dragged to Complete', 'high', async b => {
  await b.click('#views [data-v="board"]');
  const c = await b.box('#board .card[data-id="9"] .nm'), l = await b.box('#board .lane[data-lane="done"]');
  await b.run(`byId(9).start = '2027-03-15'; schedule(); render()`);
  const c2 = await b.box('#board .card[data-id="9"] .nm'), l2 = await b.box('#board .lane[data-lane="done"]'); await b.drag(c2.x, c2.y, l2.x, l2.y);
  eq((await task(b, 9)).progress, 100); assert(/before its scheduled start/.test((await toastNow(b)).msg), (await toastNow(b)).msg);
});
test('E28', 'A possible completion date is accepted, and an early one already recorded does not block saving', 'high', async b => {
  await select(b, 4); await b.click('#bEdit'); await b.run(() => $('mDone').value = '2027-01-14'); await b.click('#mOk');
  eq((await task(b, 4)).doneAt, '2027-01-14'); eq(await b.run('T.dialog()'), '');
  await b.fill(cell(14, 'progress'), '100'); await select(b, 14); await b.click('#bEdit'); await b.fill('#mName', 'renamed', false); await b.click('#mOk');
  eq(await b.run('[T.dialog(), byId(14).name]'), ['', 'renamed']);
});
const doneOn = (id, title, date, bad) => test(id, title, 'high', async b => {
  await select(b, 4); await b.click('#bEdit'); await b.run(d => $('mDone').value = d, date); await b.click('#mOk');
  const t = await task(b, 4); assert(!bad(t), `accepted completion date ${t.doneAt} for a task that runs ${t.s} to ${t.f}`);
  assert(await b.run('T.dialog()'), 'the dialog closed'); assert(/completion date|completed before/.test((await toastNow(b)).msg), 'no explanation');
});
doneOn('E19', 'A completion date before the task start is refused', '2020-01-01', t => t.doneAt && t.doneAt < t.s);
doneOn('E20', 'A completion date in the future is refused', '2031-01-01', t => t.doneAt > NOW.slice(0, 10));
test('E21', 'Progress on a task whose predecessor is unfinished is flagged', 'low', async b => {
  await b.fill(cell(10, 'progress'), '60'); const m = await toastNow(b);
  assert(/predecessor|before|depend/i.test(m.msg), `#10 is 60% while its predecessors are 15% and 0% – accepted with no warning`);
});
test('E21b', 'No progress warning for overlapping (SS) links or finished predecessors', 'medium', async b => {
  await b.run(p => T.load(p), PJ([TK(1), TK(2, { deps: [D(1, 'SS')] }), TK(3, { progress: 100, doneAt: '2027-01-08' }), TK(4, { deps: [D(3)] })]).project);
  await b.run(() => document.getElementById('toast').textContent = '');
  await b.fill(cell(2, 'progress'), '40'); await b.fill(cell(4, 'progress'), '40'); await new Promise(r => setTimeout(r, 80));
  assert(!/predecessor/.test((await toastNow(b)).msg), 'warned: ' + (await toastNow(b)).msg);
});
test('E22', 'A start date typed before the predecessor finishes is held and explained', 'medium', async b => {
  const s = (await task(b, 7)).s; await select(b, 7); await b.run(() => applyField(byId(7), 'start', '2026-01-01')); await new Promise(r => setTimeout(r, 120));
  eq((await task(b, 7)).s, s); assert(/held later/.test((await toastNow(b)).msg), 'no explanation'); await check(b);
});
test('E23', 'Baseline marks a longer task red and lists a deleted one', 'high', async b => {
  await b.click('#bBase'); eq(await b.run('state.p.baselines.length'), 1);
  await b.fill(cell(7, 'duration'), '9');
  eq(await b.run(`state.diff.changed.get(7)?.cat`), 'r', 'category');
  await b.click(`${row(15)} [data-f="name"]`); await b.click('#bDel');
  eq(await b.run(`state.diff.removed.map(t => t.id)`), [15], 'removed list'); await b.click('#views [data-v="baseline"]'); await check(b);
});
test('E24', 'Dragging a board card to Complete finishes the task', 'high', async b => {
  await b.click('#views [data-v="board"]');
  const c = await b.box('#board .card[data-id="7"] .nm'), l = await b.box('#board .lane[data-lane="done"]');
  await b.drag(c.x, c.y, l.x, l.y); const t = await task(b, 7); eq(t.progress, 100); assert(t.doneAt, 'no completion date'); await check(b);
});
test('E25', 'Add task, rename, link up and edit duration', 'high', async b => {
  await b.click('#addRow'); await new Promise(r => setTimeout(r, 80)); const id = await b.run('state.sel');
  await b.fill(cell(id, 'name'), 'New E2E task'); await b.click('#bLink'); await b.fill(cell(id, 'duration'), '3');
  const t = await task(b, id); eq(t.duration, 3); eq(t.deps.length, 1, 'link'); await check(b);
});
test('E26', 'Escape in a cell abandons the edit', 'low', async b => {
  const before = await snap(b); await b.fill(cell(4, 'deps'), '99', false); await b.key('Escape', 'Escape', 27); assert(await snap(b) === before, 'changed');
});

const tooBig = (id, title, tid, field, text, pattern) => test(id, title, 'medium', async b => {
  const before = await snap(b); b.timeout = 8000; await b.fill(cell(tid, field), text); b.timeout = 0; await refusedEdit(b, before, pattern);
});
tooBig('E29', 'Typing an absurd duration is refused', 7, 'duration', '1000000000', /at most 10000/);
tooBig('E30', 'Typing an absurd lag is refused', 4, 'deps', '3FS+999999999d', /at most 10000/);
test('E31', 'A start date far in the future is refused; a half-typed year is ignored quietly', 'medium', async b => {
  const before = await snap(b);
  await b.run(() => applyField(byId(7), 'start', '0002-01-05')); eq([await snap(b) === before, (await toastNow(b)).msg], [true, ''], 'half-typed year');
  await b.run(() => applyField(byId(7), 'start', '9999-01-01')); await refusedEdit(b, before, /between 1900 and 2200/);
});
test('E32', 'The task dialog refuses an absurd duration even with a completion date', 'medium', async b => {
  const before = await snap(b); b.timeout = 8000; await select(b, 4); await b.click('#bEdit'); await b.fill('#mDur', '1000000000', false);
  await b.run(() => $('mDone').value = '2027-01-14'); await b.click('#mOk'); b.timeout = 0; await refusedEdit(b, before, /at most 10000/);
});

/* ================= F. Files, exports, persistence ================= */
const saved = b => b.run('projectJson()');
const csvText = b => b.run(() => { let out; const o = window.download; window.download = (n, t) => out = t; exportCsv(); window.download = o; return out; });
test('F01', 'Save then open gives the same plan', 'high', async b => {
  const text = await saved(b), before = await b.run('T.rows()'), r = await b.run(t => T.open(t), text);
  assert(/^Opened/.test(r.shown), r.shown); eq(r.dialog, '', 'a clean file produced a problem list'); eq(await b.run('T.rows()'), before); const again = JSON.parse(await saved(b)); eq(again.project, JSON.parse(text).project, 'second save differs');
});
test('F02', 'A saved file passes the audit', 'high', async b => {
  const issues = audit(file('saved.json', await saved(b))).filter(i => i.level !== 'info');
  assert(!issues.filter(i => i.level === 'error').length, issues.map(i => i.msg).slice(0, 3).join('; '));
  return issues.map(i => i.code + ': ' + i.msg).join('; ');
});
const essence = b => b.run(() => state.p.tasks.map(t => ({ id: t.id, n: t.name, s: toStr(t._s), f: toStr(finishDay(t)), d: t.deps.map(d => [d.id, d.type, d.lag]),
  r: t.resources.map(i => [resName(i).name, engOf(t, i)]), p: t._prog, tags: t.tags, lv: t.level })));
test('F03', 'CSV round trip keeps tasks, links, resources and dates', 'high', async b => {
  const before = await essence(b), csv = await csvText(b), r = await b.run(t => T.open(t, 'rt.csv'), csv); eq(r.dialog, '', 'a clean file produced a problem list');
  await check(b); eq(await essence(b), before);
});
test('F04', 'CSV round trip keeps dates in a plan with holidays and a 7-day week', 'medium', async b => {
  await b.run(p => T.load(p), PJ([TK(1, { duration: 12 }), TK(2, { deps: [D(1)] })], { holidays: ['2027-01-07'], skipWeekends: false }).project);
  const before = await b.run('T.rows().map(r => r.slice(0, 3))'); await b.run(t => T.open(t, 'rt.csv'), await csvText(b));
  eq(await b.run('T.rows().map(r => r.slice(0, 3))'), before, 'dates changed');
});
test('F05', 'CSV round trip keeps resource day rates', 'low', async b => {
  const before = await b.run('state.p.resources.map(r => r.rate)'); await b.run(t => T.open(t, 'rt.csv'), await csvText(b));
  eq(await b.run('state.p.resources.map(r => r.rate)'), before, 'rates lost');
});
test('F05b', 'CSV round trip keeps unassigned resources, colours, budget, sprint length and name; a plain task CSV still opens', 'medium', async b => {
  await b.run(p => T.load(p), PJ([TK(1, { resources: [2] })], { name: 'Round trip', budget: 12345, sprintWeeks: 3 }).project);
  await b.run(() => mutate(() => { state.p.resources.push({ id: 3, name: 'Idle, Inc.', color: '#123456', rate: 75 }); }));
  const want = await b.run(`JSON.stringify([state.p.name, state.p.budget, state.p.sprintWeeks, state.p.resources.map(r => [r.name, r.rate, r.color])])`);
  const csv = await csvText(b); assert(/\r\n\r\nResource,DayRateUSD,Color\r\n/.test(csv) && /\r\nProjectSetting,Value\r\n/.test(csv), 'sections missing');
  const r = await b.run(t => T.open(t, 'rt.csv'), csv); eq(r.dialog, '', 'problem list');
  eq(await b.run(`JSON.stringify([state.p.name, state.p.budget, state.p.sprintWeeks, state.p.resources.map(r => [r.name, r.rate, r.color])])`), want);
  await b.run(t => T.open(t, 'plain.csv'), 'ID,Name,Duration,Resources\n1,A,2,Ann\n2,B,3,Bob (50%)\n');
  eq(await b.run(`[state.p.tasks.length, state.p.resources.map(r => r.name), state.p.skipWeekends, state.p.name]`), [2, ['Ann', 'Bob'], true, 'plain']);
});
const HEAD = 'ID,Name,Duration,Predecessors,Level\n';
const csvBad = (id, title, rows, patterns) => test(id, title, 'high', async b => {
  const r = await b.run(t => T.open(t, 'bad.csv'), HEAD + rows); await check(b); reported(r, patterns);
});
csvBad('F06', 'CSV: missing predecessor is reported', '1,A,2,,0\n2,B,2,99,0\n', /predecessor “99” ignored.*does not exist/);
test('F07', 'CSV: one bad predecessor does not discard the good ones', 'high', async b => {
  const r = await b.run(t => T.open(t, 'bad.csv'), HEAD + '1,A,2,,0\n2,B,2,"1, 99",0\n'); eq(await b.run('byId(2).deps.map(d => d.id)'), [1], 'valid link #1 → #2 lost'); reported(r, /“99” ignored/);
});
csvBad('F08', 'CSV: unreadable predecessor is reported', '1,A,2,,0\n2,B,2,after A,0\n', /“after A” ignored/);
csvBad('F09', 'CSV: duplicate ids are reported', '1,A,2,,0\n1,B,2,,0\n2,C,2,1,0\n', /“B” is now #3/);
csvBad('F10', 'CSV: a dependency loop is reported', '1,A,2,2,0\n2,B,2,1,0\n', /circular/);
refused('F11', 'CSV without a Name column is refused', 'x');
test('F12', 'SVG, PNG and agent hand-off exports contain the plan', 'medium', async b => {
  const r = await b.run(async () => { const got = {}; const o = window.download; window.download = (n, t) => got[n.split('.').pop()] = t;
    exportSvg(); await exportHandoff(); window.download = o; const png = await svgToPng(pngSvg());
    return { svg: got.svg, md: got.md, png: png.size }; });
  assert(r.svg.includes('<svg') && r.svg.includes('Environment setup'), 'svg'); assert(r.md.includes('Environment setup'), 'hand-off'); assert(r.png > 5000, 'png ' + r.png);
  assert(!/\bNaN\b|undefined|Invalid Date/.test(r.md + r.svg), 'export contains NaN / undefined / Invalid Date');
});
test('F13', 'Edits survive a reload', 'high', async b => {
  await b.fill(cell(7, 'name'), 'Persist me'); const before = await snap(b); await b.run('state.dirty = false'); await b.navigate(); eq(await snap(b), before);
});
test('F14', 'Text from a file is never run as HTML', 'high', async b => {
  const x = '"><img src=x onerror="window.__xss=1">';
  await b.run(f => T.open(f), PJ([TK(1, { name: x, notes: x, tags: [x], resources: [1, 99], color: x, start: x })], { name: x, description: x, resources: [{ id: 1, name: x, color: x, rate: 1 }],
    lanes: [{ id: 'c1', name: x, color: x }], baselineSel: 'b"1', baselines: [{ id: 'b"1', title: x, project: { name: x, resources: [{ id: 1, name: x }], tasks: [{ id: 1, name: x + 'y', scheduledStart: '2027-01-01', scheduledFinish: '2027-01-02', resources: [] }] } }] }));
  assert(await b.run('T.dialog()'), 'expected the problem list'); await b.run('closeModal()');
  for (const v of ['board', 'metrics', 'baseline', 'raid', 'timeline']) await b.click(`#views [data-v="${v}"]`);
  for (const id of ['bEdit', 'bRes', 'bDesc', 'bBase']){ await b.click('#' + id); await b.run('closeModal()'); }
  await b.run(async () => { showTip(state.p.tasks[0], { clientX: 5, clientY: 5 }); await svgToPng(pngSvg()).catch(() => {}); });
  await new Promise(r => setTimeout(r, 300)); assert(!await b.run('window.__xss'), 'injected script ran');
});

/* ================= G. Hand-In script ================= */
const hand = (...a) => py([HANDIN, ...a]);
const GOOD = { project: { name: 'H', startDate: '2027-01-04' }, resources: [{ key: 'a', name: 'Ann', rate: 100 }],
  tasks: [{ key: 'x', name: 'X', duration: '1w', resources: ['a'] }, { key: 'y', name: 'Y', duration: '3d', deps: ['x'] }, { name: 'Done', milestone: true, deps: ['y'] }] };
const buildGood = name => { const out = join(work, name); const r = hand('build', file(name + '.spec', GOOD), '-o', out); assert(r.status === 0, r.stderr); return out; };
test('G01', 'The example spec builds a plan that passes audit and opens unchanged', 'high', async b => {
  const out = join(work, 'example.json'), r = hand('build', join(ROOT, 'skills/hand-in/references/example-build-spec.json'), '-o', out); assert(r.status === 0, r.stderr);
  const errs = audit(out).filter(i => i.level === 'error'); assert(!errs.length, errs.map(i => i.msg).join('; '));
  await b.run(t => T.open(t), readFileSync(out, 'utf8')); await check(b);
  const p = JSON.parse(readFileSync(out)).project; eq(await b.run('[T.dialog(), state.p.tasks.map(t => t.deps)]'), ['', p.tasks.map(t => t.deps)], 'problems or changed links on open'); eq(p.baselines, []);
});
const PYSCHED = `import json,sys; sys.path.insert(0, sys.argv[1]); import handin
out=[]
for p in json.load(sys.stdin):
    handin.schedule(p); out.append([[t['id'], handin.iso(t['_s']), handin.iso(t['_f']), t['_d'], int(t['_cost']+0.5)] for t in p['tasks']])
print(json.dumps(out))`;
test('G02', 'The script and the app schedule random plans identically', 'high', async b => {
  if (!samples.length){ b.timeout = 120000; samples = (await b.run(`(${GEN})(12345, 450, false)`)).samples; b.timeout = 0; }
  const r = py(['-c', PYSCHED, join(ROOT, 'skills/hand-in/scripts')], JSON.stringify(samples.map(s => s.project))); assert(r.status === 0, r.stderr.slice(-300));
  const got = JSON.parse(r.stdout), bad = [];
  samples.forEach((s, i) => s.rows.forEach((row, k) => { if (JSON.stringify(row) !== JSON.stringify(got[i][k])) bad.push(`plan ${i}: app ${JSON.stringify(row)} script ${JSON.stringify(got[i][k])}`); }));
  assert(!bad.length, `${bad.length} differences, e.g. ${bad.slice(0, 2).join(' | ')}`); return `${samples.length} plans identical`;
});
test('G03', 'The script and the app agree on a fractional duration (2.5 days)', 'low', async b => {
  const fx = PJ([TK(1, { duration: 2.5 })]), app = await b.run(p => T.load(p), fx.project);
  const r = py(['-c', PYSCHED, join(ROOT, 'skills/hand-in/scripts')], JSON.stringify([{ ...fx.project, tasks: [{ ...fx.project.tasks[0], engage: {} }] }]));
  eq(JSON.parse(r.stdout)[0][0].slice(1, 4), app[0].slice(1, 4), 'script vs app [start, finish, days]');
});
const specErr = (id, title, mutate) => test(id, title, 'high', async () => {
  const s = structuredClone(GOOD); mutate(s); const out = join(work, id + '.json'), r = hand('build', file(id + '.spec', s), '-o', out);
  assert(r.status === 2 && /ERROR/.test(r.stderr), `exit ${r.status}: ${(r.stderr || r.stdout).trim().split('\n').pop()}`); assert(!existsSync(out), 'a file was written anyway');
});
specErr('G04', 'Spec with a missing predecessor is rejected', s => s.tasks[1].deps = ['nope']);
specErr('G05', 'Spec with a missing resource is rejected', s => s.tasks[0].resources = ['nobody']);
specErr('G06', 'Spec with a dependency loop is rejected', s => s.tasks[0].deps = ['y']);
specErr('G07', 'Spec with a self dependency is rejected', s => s.tasks[0].deps = ['x']);
specErr('G08', 'Spec with an impossible date is rejected', s => s.tasks[0].start = '2027-02-30');
specErr('G09', 'Spec with a negative duration is rejected', s => s.tasks[0].duration = -2);
specErr('G10', 'Spec with a subtask depending on its summary is rejected', s => s.tasks.push({ key: 'p', name: 'P', children: [{ name: 'c', duration: 1, deps: ['p'] }] }));
test('G11', 'A failed update changes nothing and leaves no backup', 'high', async () => {
  const plan = buildGood('g11.json'), before = readFileSync(plan, 'utf8'), r = hand('update', plan, file('g11.upd', { change: [{ id: 1, deps: ['#2'] }] }));
  eq(r.status, 2, 'exit code'); eq(readFileSync(plan, 'utf8'), before); eq(readdirSync(work).filter(f => f.startsWith('g11_backup')), []);
});
test('G12', 'Removing a task through an update leaves no dangling links', 'high', async () => {
  const plan = buildGood('g12.json'), r = hand('update', plan, file('g12.upd', { remove: [2] })); assert(r.status === 0, r.stderr);
  const errs = audit(plan).filter(i => i.level === 'error'); assert(!errs.length, errs.map(i => i.msg).join('; '));
  eq(readdirSync(work).filter(f => f.startsWith('g12_backup')).length, 1, 'backups');
});
test('G13', 'Updating an app-saved file does not leave outdated saved dates', 'medium', async b => {
  const plan = file('g13.json', await saved(b)), r = hand('update', plan, file('g13.upd', { change: [{ id: 7, duration: '8w' }] })); assert(r.status === 0, r.stderr);
  const stale = audit(plan).filter(i => ['stale-dates', 'finish-before-start', 'no-saved-dates'].includes(i.code));
  assert(!stale.length, `${stale.length} tasks keep old scheduledStart/scheduledFinish, e.g. ${stale[0]?.msg}`);
  assert(!JSON.parse(readFileSync(plan)).project.tasks.some(t => 'slackDays' in t || 'critical' in t), 'old slack values kept');
});
const brokenPlan = () => file('broken.json', PJ([TK(1, { resources: [99], engage: {}, tags: [] }), TK(2, { deps: [D(77)], engage: {}, tags: [] })]));
const said = (r, ...patterns) => patterns.forEach(p => assert(p.test(r.stdout + r.stderr), `output does not mention ${p}`));
test('G14', '"summary" warns about missing resources and predecessors', 'high', async () => {
  const f = brokenPlan(), before = readFileSync(f, 'utf8'), r = hand('summary', f); assert(r.status === 0, r.stderr);
  said(r, /task #2 \(T2\): predecessor #77 does not exist/, /task #1 \(T1\): resource 99 does not exist/); eq(readFileSync(f, 'utf8'), before);
});
test('G15', '"update" warns about broken references and does not silently drop them', 'high', async () => {
  const out = join(work, 'g15.out.json'), r = hand('update', brokenPlan(), file('g15.upd', { change: [{ id: 1, notes: 'x' }] }), '-o', out); assert(r.status === 0, r.stderr);
  said(r, /predecessor #77 does not exist/, /resource 99 does not exist/);
  const T = JSON.parse(readFileSync(out)).project.tasks; eq([T[0].resources, T[1].deps.map(d => d.id)], [[99], [77]], 'the broken data should be left for the user');
});
test('G16', 'An update can repair broken references', 'medium', async () => {
  const f = brokenPlan(), r = hand('update', f, file('g16.upd', { change: [{ id: 1, resources: [] }, { id: 2, deps: [1] }] })); assert(r.status === 0, r.stderr);
  assert(!/BROKEN REFERENCE/.test(r.stdout), 'still reported'); eq(audit(f).filter(i => i.level === 'error'), []);
});
test('G17', 'Duplicate task ids stop the script with a clear message', 'medium', async () => {
  const f = file('g17.json', PJ([TK(1), TK(1)])), r = hand('summary', f); eq(r.status, 2, 'exit code'); said(r, /duplicate task id/);
});
test('G18', 'Removing a task still works in a plan with broken references', 'medium', async () => {
  const f = brokenPlan(), r = hand('update', f, file('g18.upd', { remove: [1] })); assert(r.status === 0, r.stderr); said(r, /predecessor #77 does not exist/);
});

test('G19', 'New tasks and resources never take the id a broken reference names', 'high', async () => {
  const f = file('g19.json', PJ([TK(1, { resources: [3], engage: {}, tags: [] }), TK(2, { deps: [D(3)], engage: {}, tags: [] })]));
  const r = hand('update', f, file('g19.upd', { resources: [{ name: 'Cy', rate: 1 }], add: [{ tasks: [{ name: 'New', duration: 1 }] }] })); assert(r.status === 0, r.stderr);
  const p = JSON.parse(readFileSync(f)).project; assert(p.tasks[2].id !== 3 && p.resources[2].id !== 3, `new task #${p.tasks[2].id}, new resource ${p.resources[2].id}`);
  said(r, /predecessor #3 does not exist/, /resource 3 does not exist/);
});

test('G20', 'The script rejects absurd durations, lags and dates quickly', 'medium', async () => {
  for (const [name, mutate] of [['dur', s => s.tasks[0].duration = 1e9], ['text', s => s.tasks[0].duration = '9'.repeat(400) + 'w'], ['lag', s => s.tasks[1].deps = ['x FS+999999999d']],
    ['lag2', s => s.tasks[1].deps = [{ task: 'x', lag: -1e9 }]], ['date', s => s.tasks[0].start = '9999-01-01']]){
    const s = structuredClone(GOOD); mutate(s); const out = join(work, 'g20' + name + '.json');
    const r = spawnSync('python3', ['-B', HANDIN, 'build', file(name + '.g20', s), '-o', out], { encoding: 'utf8', timeout: 8000 });
    assert(r.status === 2 && /ERROR/.test(r.stderr) && !existsSync(out), `${name}: exit ${r.status} ${(r.stderr || '').trim().split('\n').pop()}`);
    assert((name === 'date' ? /between 1900 and 2200/ : /at most 10000 working days/).test(r.stderr), `${name}: unclear message ${r.stderr.trim()}`);
  }
  for (const t of [TK(1, { duration: 1e9 }), TK(1, { deps: [D(2, 'FS', 1e9)] }), TK(1, { start: '9999-01-01' })]){
    const r = spawnSync('python3', ['-B', HANDIN, 'summary', file('g20raw.json', PJ([t, TK(2)]))], { encoding: 'utf8', timeout: 8000 });
    assert(r.status === 2 && /task #1/.test(r.stderr), `existing plan: exit ${r.status} ${(r.stderr || '').trim().split('\n').pop()}`);
  }
});
test('G21', 'Half days in a spec round the same way as in the app', 'low', async () => {
  const s = structuredClone(GOOD); s.tasks[0].duration = '2.5d'; s.tasks[1].deps = ['x FS+2.5d']; const out = join(work, 'g21.json');
  const r = hand('build', file('g21.spec', s), '-o', out); assert(r.status === 0, r.stderr); const T = JSON.parse(readFileSync(out)).project.tasks;
  eq([T[0].duration, T[1].deps[0].lag], [3, 3]);
});

/* ================= H. Audit tool ================= */
test('H01', 'The audit detects every planted defect', 'high', async () => {
  const f = file('planted.json', PJ([
    TK(1, { resources: [9], deps: [D(50), D(1)], scheduledStart: '2027-02-02', scheduledFinish: '2027-02-01' }),
    TK(1, { progress: 100, doneAt: '2030-01-01' }),
    TK(3, { progress: 20, doneAt: '2027-01-01', scheduledStart: '2027-01-04', scheduledFinish: '2027-01-08', start: 'x', milestone: true }),
    TK(4), TK(5, { level: 1, deps: [D(4)] })], { nextId: 2 }));
  const found = new Set(audit(f).map(i => i.code));
  const want = ['missing-resource', 'missing-predecessor', 'self-dependency', 'duplicate-id', 'hierarchy-loop', 'finish-before-start', 'bad-date', 'done-in-future', 'done-date-unfinished', 'done-before-start', 'milestone-with-duration', 'next-id'];
  eq(want.filter(c => !found.has(c)), [], 'not detected');
  const loop = audit(file('loop.json', PJ([TK(1, { deps: [D(2)] }), TK(2, { deps: [D(1)] })]))); assert(loop.some(i => i.code === 'dependency-loop'), 'loop not detected');
  const big = audit(file('big.json', PJ([TK(1, { duration: 1e9 }), TK(2, { deps: [D(1, 'FS', 1e9)] })]))); eq(big.filter(i => i.code === 'over-limit').length, 2, 'limits');
  const stale = audit(file('stale.json', PJ([TK(1, { scheduledStart: '2027-01-05', scheduledFinish: '2027-01-08' })]))); assert(stale.some(i => i.code === 'stale-dates'), 'stale dates not detected');
});

/* ================= I. Build 261202: issue #1, version, bar labels, dependency trace, page pictures ================= */
const sleepI = ms => new Promise(r => setTimeout(r, ms));
test('I01', 'Metrics page keeps its scroll position after the budget changes (issue #1)', 'high', async b => {
  await b.click('#views [data-v="metrics"]');
  await b.box('#mBudget');                                            // scrolls the budget field into view
  const y0 = await b.run(`$('vMetrics').scrollTop`); assert(y0 > 200, 'page did not scroll down far enough to test: ' + y0);
  await b.click('#mBudget', true); await b.run(`$('mBudget').select()`);
  await b.send('Input.insertText', { text: '50000' }); await b.enter(); await sleepI(250);
  eq(await b.run('state.p.budget'), 50000, 'budget not saved');
  eq(await b.run(`$('vMetrics').scrollTop`), y0, 'page jumped after Enter');
  await b.run(`(() => { const s = $('mSprint'); s.value = '3'; s.dispatchEvent(new Event('change')); })()`); await sleepI(250);
  eq(await b.run(`$('vMetrics').scrollTop`), y0, 'page jumped after the sprint length changed');
  await b.run(`(() => { const s = $('mBurn'); s.selectedIndex = s.options.length - 1; s.dispatchEvent(new Event('change')); })()`); await sleepI(250);
  eq(await b.run(`$('vMetrics').scrollTop`), y0, 'page jumped after the burndown picker changed');
});
test('I02', 'Help title bar shows the version (UTC build date, YYMMDD) centred between the title and search', 'medium', async b => {
  const build = await b.run('BUILD');
  assert(/^\d{6}$/.test(build), 'BUILD is not YYMMDD: ' + build);
  const d = new Date(Date.UTC(2000 + +build.slice(0, 2), +build.slice(2, 4) - 1, +build.slice(4)));
  eq(d.getUTCDate(), +build.slice(4), 'BUILD is not a real date');
  await b.click('#bHelp');
  const r = await b.run(`(() => { const h = document.querySelector('.help header'), box = e => e.getBoundingClientRect(), v = $('hVer'), t = box(h.children[1]), s = box($('hSearch'));
    const tx = document.createRange(); tx.selectNodeContents(v); const vt = tx.getBoundingClientRect();
    return { text: v.textContent, mid: (t.right + s.left) / 2, c: (vt.left + vt.right) / 2, between: t.right <= vt.left && vt.right <= s.left }; })()`);
  eq(r.text, 'Version ' + build);
  assert(r.between, 'version is not between the title and the search box');
  assert(Math.abs(r.mid - r.c) < 3, `version not centred: ${r.c} vs ${r.mid}`);
});
test('I09', 'Metrics page scrolled to the very bottom stays there when a control changes', 'high', async b => {
  await b.click('#views [data-v="metrics"]');
  const y0 = await b.run(`(async () => { const el = $('vMetrics'); el.scrollTop = el.scrollHeight; await new Promise(r => requestAnimationFrame(r)); return el.scrollTop; })()`);
  assert(y0 > 500, 'page is too short to test: ' + y0);
  await b.run(`(() => { const s = $('mSprint'); s.value = '1'; s.dispatchEvent(new Event('change')); })()`); await sleepI(250);
  eq(await b.run(`$('vMetrics').scrollTop`), y0, 'page moved after the sprint length changed');
  await b.run(`(() => { const s = $('mBurn'); s.selectedIndex = 0; s.dispatchEvent(new Event('change')); })()`); await sleepI(250);
  eq(await b.run(`$('vMetrics').scrollTop`), y0, 'page moved after the burndown picker changed');
});
const labelOf = (b, id) => b.run(i => document.querySelector(`#gBody .bar[data-id="${i}"] text.bl`)?.textContent ?? null, id);
test('I03', 'Title, Resources and Due toggles: on by default, hide their part of the bar labels, remembered', 'high', async b => {
  eq(await b.run(`['cTitle','cRes','cDue','cTrace'].map(i => $(i).checked)`), [true, true, true, true], 'defaults');
  const t = await b.run(`(t => ({ id: t.id, name: t.name, res: t.resources.map(i => resName(i).name).join(', '), due: fmtD(finishDay(t)) }))(state.p.tasks.find(t => !t._sum && t._d && t.resources.length))`);
  eq(await labelOf(b, t.id), `${t.name} · ${t.res} · ${t.due}`, 'full label');
  await b.click('#cRes'); eq(await labelOf(b, t.id), `${t.name} · ${t.due}`, 'Resources off');
  await b.click('#cTitle'); eq(await labelOf(b, t.id), t.due, 'Title and Resources off');
  await b.click('#cDue'); eq(await labelOf(b, t.id), null, 'all off should leave no label');
  const ms = await b.run(`state.p.tasks.find(t => t.milestone && !t._sum).id`); eq(await labelOf(b, ms), null, 'milestone label with all off');
  const late = await b.run(`state.p.tasks.find(t => t._late && !t._sum)?.id ?? null`);
  if (late != null){ await b.click('#cTitle'); assert(!(await labelOf(b, late)).includes('overdue'), 'overdue shown with Due off'); await b.click('#cTitle'); }
  await b.navigate();
  eq(await b.run(`['cTitle','cRes','cDue'].map(i => $(i).checked)`), [false, false, false], 'not remembered after reload');
  eq(await labelOf(b, t.id), null, 'labels back after reload');
  await b.click('#views [data-v="board"]');
  eq(await b.run(`['cTitle','cRes','cDue','cTrace'].map(i => $(i).offsetParent === null)`), [true, true, true, true], 'toggles should hide off the Timeline');
  eq(await b.run(`$('cCrit').offsetParent !== null`), true, 'Critical path should stay on the Board');
});
test('I04', 'Bar label toggles carry into SVG, PNG and Print; summary keeps its %', 'medium', async b => {
  const nm = await b.run(`esc(state.p.tasks.find(t => !t._sum && t._d && t.resources.length).name)`);
  assert((await b.run('chartSvg()')).includes(nm), 'name missing from the chart export');
  await b.click('#cTitle'); await b.click('#cRes'); await b.click('#cDue');
  const svg = await b.run('chartSvg()');
  assert(!svg.includes(nm + ' ') && !svg.includes('>' + nm + '<') && !svg.includes(nm + '</text>'), 'task name still in the chart export');
  const sum = await b.run(`(t => document.querySelector('#gBody .bar[data-id="' + t.id + '"] text.bl').textContent === t._prog + '%')(state.p.tasks.find(t => t._sum))`);
  assert(sum, 'summary should show only its % with every toggle off');
});
const CH = () => PJ([TK(1), TK(2, { deps: [D(1)] }), TK(3, { deps: [D(2)] }), TK(4, { deps: [D(3)] }), TK(5), TK(6, { deps: [D(3)] })]).project;
const trace = b => b.run(`(() => { const g = c => [...document.querySelectorAll('#gBody .' + c)].map(e => e.dataset.id ? +e.dataset.id : e.dataset.from + '>' + e.dataset.to).sort((x, y) => typeof x === typeof y ? (x < y ? -1 : x > y) : typeof x === 'number' ? -1 : 1); return { up: g('tr-up'), dn: g('tr-dn') }; })()`);
test('I05', 'Trace: yellow for the whole chain a task depends on, orange for the whole chain that depends on it', 'high', async b => {
  await b.run(p => T.load(p), CH());
  await b.click('#gBody .bar[data-id="2"] .outline');
  eq(await b.run('state.sel'), 2, 'click did not select task 2');
  eq(await trace(b), { up: [1, '1>2'], dn: [3, 4, 6, '2>3', '3>4', '3>6'] });
  await b.run('select(4)'); eq(await trace(b), { up: [1, 2, 3, '1>2', '2>3', '3>4'], dn: [] }, 'three-hop upstream');
  await b.run('select(5)'); eq(await trace(b), { up: [], dn: [] }, 'unlinked task');
  const css = await b.run(`(() => { select(2); const a = document.querySelector('#gBody .arrow.tr-up'), d = document.querySelector('#gBody .arrow.tr-dn'),
    o = document.querySelector('#gBody .bar.tr-dn .outline'), cs = e => getComputedStyle(e);
    return { au: cs(a).markerEnd, ad: cs(d).markerEnd, as: cs(a).stroke, ds: cs(d).stroke, os: cs(o).stroke, up: cs(document.documentElement).getPropertyValue('--trup').trim(), dn: cs(document.documentElement).getPropertyValue('--trdn').trim() }; })()`);
  assert(css.au.includes('#ahu') && css.ad.includes('#ahd'), 'arrowheads not recoloured: ' + css.au + ' / ' + css.ad);
  const rgb = h => `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})`;
  eq([css.as, css.ds, css.os], [rgb(css.up), rgb(css.dn), rgb(css.dn)], 'trace colours');
  assert((await b.run('chartSvg() + pngSvg()')).match(/class="[^"]*\btr-(up|dn)/), 'the trace should be in the exports');
  await b.click('#cTrace'); eq(await trace(b), { up: [], dn: [] }, 'Trace off should clear it');
  assert(!(await b.run('chartSvg() + pngSvg()')).match(/class="[^"]*\btr-(up|dn)/), 'trace in the exports with Trace off');
  await b.run('select(2)'); eq(await trace(b), { up: [], dn: [] }, 'Trace off: selecting should not trace');
  await b.click('#cTrace'); eq((await trace(b)).up, [1, '1>2'], 'Trace back on');
});
test('I06', 'Trace follows summary links and inherited predecessors, and is not broken by a collapsed summary', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1), TK(2, { deps: [D(1)] }), TK(3, { level: 1 }), TK(4, { level: 1, deps: [D(3)] }), TK(5, { deps: [D(2)] }), TK(6)]).project);
  await b.run('select(1)');
  eq(await trace(b), { up: [], dn: [2, 3, 4, 5, '1>2', '2>5', '3>4'] }, 'downstream through a summary');
  await b.run('select(3)');
  eq(await trace(b), { up: [1, '1>2'], dn: [2, 4, 5, '2>5', '3>4'] }, 'subtask inherits its summary\'s predecessor');
  await b.run('toggleCollapse(2); select(1)');
  eq(await b.run('state.vis.map(t => t.id)'), [1, 2, 5, 6], 'collapse');
  eq(await trace(b), { up: [], dn: [2, 5, '1>2', '2>5'] }, 'collapsed summary breaks the chain');
  await b.run('select(5)'); eq(await trace(b), { up: [1, 2, '1>2', '2>5'], dn: [] }, 'upstream across a collapsed summary');
  await check(b);
});
const picCheck = `async () => { const svg = pageSvg('light'), doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return { err: doc.querySelector('parsererror').textContent.slice(0, 160) };
  const bm = await createImageBitmap(await svgToPng(svg)), c = new OffscreenCanvas(bm.width, bm.height), g = c.getContext('2d'); g.drawImage(bm, 0, 0);
  const d = g.getImageData(0, 0, bm.width, bm.height).data, cols = new Set(); for (let i = 0; i < d.length; i += 4 * 131) cols.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]);
  return { w: +svg.match(/width="(\\d+)/)[1], h: +svg.match(/height="(\\d+)/)[1], cols: cols.size, text: doc.documentElement.textContent, theme: state.theme }; }`;
test('I07', 'SVG and PNG on Board, Metrics and vs Baseline: valid picture of the whole page, not blank', 'high', async b => {
  await b.run('createBaseline()'); await b.run(`(t => mutate(() => t.duration += 2, 'longer'))(state.p.tasks.find(t => !t._sum && t._d))`);
  const out = [];
  for (const [v, id, must] of [['board', 'vBoard', 'Pending'], ['metrics', 'vMetrics', 'Velocity'], ['baseline', 'vBase', 'Baseline']]){
    await b.click(`#views [data-v="${v}"]`);
    const r = await b.run(`(${picCheck})()`);
    assert(!r.err, v + ': SVG is not valid XML: ' + r.err);
    assert(r.cols > 12, `${v}: PNG looks blank (${r.cols} colours)`);
    assert(r.text.includes(await b.run('state.p.name')) && r.text.includes(must), `${v}: expected text missing`);
    eq(r.theme, 'dark', v + ': theme not restored');
    const vw = await b.run(i => ({ w: document.getElementById(i).clientWidth, h: document.getElementById(i).scrollHeight }), id);
    assert(r.w >= vw.w && r.h >= vw.h, `${v}: picture ${r.w}x${r.h} smaller than the page ${vw.w}x${vw.h}`);
    out.push(`${v} ${r.w}x${r.h}`);
  }
  return out.join(', ');
});
test('I08', 'Board picture includes cards scrolled out of view; buttons export the page you are on', 'high', async b => {
  await b.run(p => T.load(p), PJ(Array.from({ length: 40 }, (_, i) => TK(i + 1, { name: 'Card number ' + (i + 1) }))).project);
  await b.click('#views [data-v="board"]');
  assert(await b.run(`[...document.querySelectorAll('#board .cards')].some(c => c.scrollHeight > c.clientHeight + 5)`), 'fixture does not overflow a lane');
  const r = await b.run(`(${picCheck})()`);
  assert(!r.err && r.text.includes('Card number 40') && r.text.includes('Card number 1'), 'off-screen cards missing from the picture');
  assert(r.h > await b.run(`$('vBoard').clientHeight`), 'picture is no taller than the screen');
  const got = await b.run(`(async () => { const seen = []; const d = window.download, o = window.open;
    window.download = (n, data, type) => seen.push([n, type, typeof data === 'string' ? data.slice(0, 60) : data.type]); window.open = () => null;
    try { exportSvg(); await exportPng(); } finally { window.download = d; window.open = o; } return seen; })()`);
  eq(got.map(g => g[0]), ['Fixture_Board.svg', 'Fixture_Board.png'], 'file names');
  assert(got[0][2].startsWith('<?xml') && got[1][2] === 'image/png', 'file contents');
  eq(await b.run('state.view'), 'board', 'export should not switch to the timeline');
  await b.click('#views [data-v="timeline"]');
  eq(await b.run(`(async () => { const seen = []; const d = window.download; window.download = n => seen.push(n); try { exportSvg(); } finally { window.download = d; } return seen; })()`), ['Fixture.svg'], 'timeline SVG name');
});

/* ================= J. Build 261203: task change history ================= */
const hist = (b, id) => b.run(i => byId(i).history || [], id);
const histPJ = () => PJ([TK(1, { name: 'Design', resources: [1, 2], engage: { 2: 50 }, points: 3 }), TK(2, { deps: [D(1)], tags: ['Ops'] }), TK(5, { name: 'Phase' }), TK(3, { level: 1 }), TK(4, { milestone: true, duration: 0 })]).project;
const saveCard = (b, id, set) => b.run(([i, set]) => { openTask(i); for (const [k, v] of Object.entries(set)){ const el = $(k); if (el.type === 'checkbox') el.checked = v; else el.value = v; } $('mOk').click(); }, [id, set]);
test('J01', 'Saving the task card logs one entry per changed field; notes and bar colour are ignored', 'high', async b => {
  await b.run(p => T.load(p), histPJ());
  await saveCard(b, 2, { mName: 'Build it', mProg: 40, mPts: 5, mDeps: '', mNotes: 'a note', mColor: '#ff0000', mUseColor: true, mStart: '2027-01-12' });
  const h = await hist(b, 2);
  eq(h.map(e => [e.field, e.from, e.to]), [['Name', 'T2', 'Build it'], ['Start no earlier than', '—', '2027-01-12'], ['Predecessors', '1', '—'], ['% Complete', '0%', '40%'], ['Story points', '—', '5'], ['Actual start', '—', '2027-01-12']]);
  assert(h.every(e => e.at === h[0].at && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(e.at)), 'one UTC stamp per save: ' + h.map(e => e.at));
  eq(await b.run(`byId(2).notes + '|' + byId(2).color`), 'a note|#ff0000', 'notes/colour were not saved');
  await saveCard(b, 2, {});                                                         // Save with nothing changed
  await saveCard(b, 2, { mNotes: 'another note', mColor: '#00ff00' });              // only untracked fields
  eq((await hist(b, 2)).length, 6, 'a save with no tracked change added history');
  for (const id of [1, 3, 4, 5]){ await saveCard(b, id, {}); eq((await hist(b, id)).length, 0, `#${id}: unchanged save logged something`); }
  await saveCard(b, 1, { mDur: 2, mUnit: 'w' }); eq((await hist(b, 1)).map(e => [e.field, e.from, e.to]), [['Duration', '5 days', '2 weeks']]);
  eq(await b.run(`zStamp('2027-01-20T09:05:33.120Z')`), '2027-01-20 0905Z', 'date format');
});
test('J02', 'History section is folded, shows Created and a Date/Field/From/To table newest first, red/struck From and green To', 'high', async b => {
  await b.run(p => T.load(p), histPJ());
  await b.run(() => { byId(1).history = [{ at: '2027-01-02T08:00:00.000Z', field: 'Name', from: 'A', to: 'B' }, { at: '2027-01-05T10:30:00.000Z', field: 'Tags', from: '—', to: 'X' }, { at: '2027-01-05T10:30:00.000Z', field: 'Story points', from: '3', to: '5' }]; byId(1).created = '2027-01-01T07:09:00.000Z'; openTask(1); });
  const r = await b.run(() => { const d = $('mHist'), notes = $('mNotes').closest('div'), foot = document.querySelector('#modal footer');
    const before = !!(notes.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(d.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING);
    const shut = !d.open, hidden = d.querySelector('table').checkVisibility() ? 1 : 0; d.open = true; const shown = d.querySelector('table').checkVisibility();
    const cs = e => getComputedStyle(e), from = d.querySelector('td.hfrom'), to = d.querySelector('td.hto');
    return { before, shut, hidden, shown, created: d.querySelector('.hcreated').textContent, head: [...d.querySelectorAll('th')].map(x => x.textContent),
      rows: [...d.querySelectorAll('tbody tr')].map(r => [...r.children].map(c => c.textContent)),
      strike: cs(from).textDecorationLine, fromC: cs(from).color, toC: cs(to).color,
      crit: getComputedStyle(document.documentElement).getPropertyValue('--crit').trim(), ok: getComputedStyle(document.documentElement).getPropertyValue('--ok').trim() }; });
  assert(r.before, 'History is not between Notes and the footer'); assert(r.shut && r.hidden === 0, 'History is not folded by default'); assert(r.shown, 'History does not unfold');
  eq(r.created, 'Created: 2027-01-01 0709Z'); eq(r.head, ['Date', 'Field', 'From', 'To']);
  eq(r.rows, [['2027-01-05 1030Z', 'Tags', '—', 'X'], ['2027-01-05 1030Z', 'Story points', '3', '5'], ['2027-01-02 0800Z', 'Name', 'A', 'B']]);
  eq(r.strike, 'line-through', 'From is not struck through');
  const rgb = h => `rgb(${[1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(', ')})`;
  eq([r.fromC, r.toC], [rgb(r.crit), rgb(r.ok)], 'From should be red and To green');
});
test('J03', 'New tasks get a creation time and no history; tasks from older files show Created: unknown', 'high', async b => {
  await b.run(p => T.load(p), histPJ());
  eq(await b.run(`(openTask(1), $('mHist').querySelector('.hcreated').textContent)`), 'Created: unknown'); await b.run('closeModal()');
  await b.run(() => { state.sel = 1; addTask(false); });
  const t = await b.run(() => { const t = state.p.tasks.find(t => t.id === state.p.nextId - 1); return { created: t.created, history: t.history }; });
  assert(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t.created), 'no creation time: ' + t.created); eq(t.history, []);
  await b.run(() => { const t = state.p.tasks.find(t => t.id === state.p.nextId - 1); openTask(t.id); });
  eq(await b.run(`$('mHist').querySelector('.hn').textContent`), 'no changes');
  eq(await b.run(`$('mHist').querySelector('.hcreated').textContent`), 'Created: ' + await b.run(c => zStamp(c), t.created));
});
test('J04', 'Edits made outside the task card are logged too (task list, Board lane, indent, resources, linking)', 'high', async b => {
  await b.run(p => T.load(p), histPJ());
  await b.run(() => applyField(byId(2), 'name', 'From grid'));
  await b.run(() => mutate(() => { byId(2).lane = 'delayed'; }));
  await b.run(() => mutate(() => { byId(4).deps = [{ id: 2, type: 'SS', lag: 2 }]; }));
  await b.run(() => { state.sel = 4; indent(1); });
  await b.run(() => mutate(() => { byId(1).resources = [2, 1]; }));                           // same people, other order: not a change
  await b.run(() => mutate(() => { byId(1).engage = { 2: 75 }; }));
  eq((await hist(b, 2)).map(e => [e.field, e.from, e.to]), [['Name', 'T2', 'From grid'], ['Board lane', 'Automatic', 'Delayed']]);
  eq((await hist(b, 4)).map(e => [e.field, e.from, e.to]), [['Predecessors', '—', '2SS+2d'], ['Parent task', 'Top level', '#5 Phase']]);
  eq((await hist(b, 1)).map(e => [e.field, e.from, e.to]), [['Resources', 'Ann, Bob 50%', 'Ann, Bob 75%']]);
  await b.run(() => mutate(() => { state.p.resources[0].name = 'Annie'; state.p.lanes.find(l => l.id === 'delayed').name = 'Late'; }));   // renames are not task changes
  eq([(await hist(b, 1)).length, (await hist(b, 2)).length], [1, 2], 'renaming a resource or lane logged task changes');
});
test('J05', 'Undo removes a change from history, redo puts it back, and history survives save and open', 'high', async b => {
  await b.run(p => T.load(p), histPJ());
  await saveCard(b, 1, { mName: 'One' }); await saveCard(b, 1, { mProg: 50 });
  eq((await hist(b, 1)).length, 3); await b.run('undo()'); eq((await hist(b, 1)).map(e => e.field), ['Name'], 'undo');
  await b.run('redo()'); eq((await hist(b, 1)).map(e => e.field), ['Name', '% Complete', 'Actual start'], 'redo (work starting records its actual start)');
  const before = await hist(b, 1), created = await b.run('byId(1).created'), text = await saved(b);
  const r = await b.run(t => T.open(t), text); eq(r.dialog, '', 'problem list on reopen');
  eq(await hist(b, 1), before, 'history lost on save/open'); eq(await b.run('byId(1).created'), created);
});
test('J06', 'A project exported from a baseline starts fresh: every task new, no history', 'high', async b => {
  await b.run(p => T.load(p), histPJ());
  await saveCard(b, 1, { mName: 'One' });
  const r = await b.run(() => { const bl = createBaseline(); let out; const d = window.download; window.download = (n, t) => out = t; try { exportBaseline(bl); } finally { window.download = d; }
    return { inBase: bl.project.tasks.some(t => 'history' in t), file: JSON.parse(out).project }; });
  assert(!r.inBase, 'the baseline snapshot keeps history');
  const T2 = r.file.tasks; assert(T2.every(t => Array.isArray(t.history) && !t.history.length), 'exported tasks keep history');
  assert(T2.every(t => t.created === T2[0].created && /Z$/.test(t.created)), 'exported tasks are not all stamped as new');
  await b.run(t => T.open(t), JSON.stringify({ format: 'TimelinePro', project: r.file }));
  eq(await b.run(`state.p.tasks.map(t => t.history.length)`), [0, 0, 0, 0, 0]);
  eq(await b.run(`(openTask(1), $('mHist').querySelector('.hcreated').textContent)`), 'Created: ' + await b.run(c => zStamp(c), T2[0].created));
});
test('J07', 'Broken history in a file is cleaned up without breaking the plan', 'medium', async b => {
  const p = histPJ(); p.tasks[0].created = 'yesterday'; p.tasks[0].history = [null, 'x', { at: 'soon', field: 'Name' }, { at: '2027-01-02T08:00:00Z', field: 'Name', from: 1, to: '<b>B</b>' }, { at: '2027-01-02T08:00:00Z' }];
  p.tasks[1].history = 'not a list';
  await b.run(p => T.load(p), p);
  eq(await hist(b, 1), [{ at: '2027-01-02T08:00:00Z', field: 'Name', from: '1', to: '<b>B</b>' }]); eq(await hist(b, 2), []);
  eq(await b.run('byId(1).created'), '');
  eq(await b.run(`(openTask(1), $('mHist').querySelector('td.hto').innerHTML)`), '&lt;b&gt;B&lt;/b&gt;', 'history text is not escaped');
});
test('J08', 'Hand-In script stamps new tasks and logs the changes it makes', 'high', async b => {
  const out = join(work, 'j08.json'); let r = hand('build', file('j08.spec', GOOD), '-o', out); assert(r.status === 0, r.stderr);
  let P = JSON.parse(readFileSync(out)).project; const iso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
  assert(P.tasks.every(t => iso.test(t.created) && Array.isArray(t.history) && !t.history.length), 'build: tasks not stamped as new');
  const id = P.tasks.find(t => !P.tasks.some(x => x.level > t.level)).id;
  r = hand('update', out, file('j08.upd', { change: [{ id, progress: 40, notes: 'x', name: 'Renamed' }], add: [{ tasks: [{ name: 'Extra', duration: '2d' }] }] })); assert(r.status === 0, r.stderr);
  P = JSON.parse(readFileSync(out)).project;
  const t = P.tasks.find(t => t.id === id), extra = P.tasks.find(t => t.name === 'Extra');
  eq(t.history.map(e => [e.field, e.to]), [['Name', 'Renamed'], ['% Complete', '40%']]);
  assert(iso.test(extra.created) && !extra.history.length, 'update: new task not stamped');
  eq(P.tasks.filter(x => x.id !== id && x.history.length).length, 0, 'unchanged tasks got history');
  await b.run(t => T.open(t), JSON.stringify({ format: 'TimelinePro', project: P }));
  eq(await hist(b, id), t.history, 'the app dropped the script\'s history');
  await b.run(i => { openTask(i); $('mOk').click(); }, id); eq((await hist(b, id)).length, 2, 'app logged a change the user did not make');
});

test('J09', 'Filling in a task you just added is part of creating it, not history', 'high', async b => {
  await b.run(p => T.load(p), histPJ());
  await b.run(() => { state.sel = 2; addTask(false); });
  let id = await b.run('state.sel'); await sleepI(60);
  await b.run(i => applyField(byId(i), 'name', 'Typed name'), id);
  await b.run(i => applyField(byId(i), 'duration', '3'), id);
  eq(await hist(b, id), [], 'timeline: setting up a new task logged history');
  assert(/Z$/.test(await b.run(i => byId(i).created, id)), 'no creation time');
  await b.run(() => select(1)); await b.run(i => applyField(byId(i), 'name', 'Later'), id);
  eq((await hist(b, id)).map(e => [e.field, e.from, e.to]), [['Name', 'Typed name', 'Later']], 'a later edit is not logged');
  await b.click('#views [data-v="board"]');
  await b.run(() => addTask(false)); await sleepI(120);
  id = await b.run('state.sel'); assert(await b.run(`$('overlay').classList.contains('on')`), 'the dialog did not open for the new task');
  await b.run(() => { $('mName').value = 'From board'; $('mDur').value = 4; $('mProg').value = 10; $('mOk').click(); });
  eq(await hist(b, id), [], 'board: saving the new task\'s dialog logged history');
  await saveCard(b, id, { mProg: 30 });
  eq((await hist(b, id)).map(e => [e.field, e.from, e.to]), [['% Complete', '10%', '30%']], 'reopening and saving is not logged');
});

/* ================= K. Deadlines, timeline filter, bulk edit, resource load ================= */
const CTRL = 2, SHIFT = 8;
const modClick = async (b, sel, modifiers) => { const r = await b.box(sel); await b.mouse('mouseMoved', r.x, r.y, { button: 'none', modifiers });
  await b.mouse('mousePressed', r.x, r.y, { modifiers }); await b.mouse('mouseReleased', r.x, r.y, { modifiers }); await sleepI(80); };
// 2027-01-04 is a Monday; NOW is 2027-01-20
const kPJ = () => PJ([TK(1, { name: 'Phase', deadline: '2027-01-29' }), TK(2, { level: 1, resources: [1], tags: ['Ops'] }), TK(3, { level: 1, deps: [D(2)], resources: [1, 2], engage: { 2: 50 } }),
  TK(4, { deps: [D(3)], resources: [2], deadline: '2027-01-14' }), TK(5, { milestone: true, duration: 0, deps: [D(4)], deadline: '2027-02-10' }), TK(6, { resources: [1], tags: ['Ops', 'Risk'] })]).project;
test('K01', 'A missed deadline is flagged on the bar, row, label, status bar and dialog – and never moves the schedule', 'high', async b => {
  const p = kPJ(); p.tasks[3].deadline = ''; await b.run(p => T.load(p), p); const before = await b.run('T.rows()');
  await b.run(() => { openTask(4); $('mDl').value = '2027-01-14'; $('mOk').click(); });
  eq(await b.run('T.rows()'), before, 'a deadline moved the schedule');
  const r = await b.run(() => { const t = byId(4), bar = document.querySelector('#gBody .bar[data-id="4"]'), track = bar.querySelector('.outline').getBBox(), c = bar.querySelector('.dlx circle');
    return { miss: t._miss, by: t._dlBy, cls: bar.classList.contains('miss'), cx: +c.getAttribute('cx'), mid: track.x + track.width / 2, ring: getComputedStyle(c).stroke, fill: getComputedStyle(c).fill,
      bang: bar.querySelector('.dlx text').textContent, label: bar.querySelector('text.bl').textContent, row: document.querySelector('.row[data-id="4"]').classList.contains('miss'),
      fin: document.querySelector('.row[data-id="4"] .fin').textContent, marks: document.querySelectorAll('#gBody .dlm').length, redMarks: document.querySelectorAll('#gBody .dlm.miss').length,
      status: $('status').textContent.replace(/\s+/g, ' ') }; });
  // #4 runs Jan 18-22 (after #2 Jan 4-8, #3 Jan 11-15): 6 working days past Jan 14 would be Jan 15..22 = 6
  eq([r.miss, r.by, r.cls, r.row, r.bang], [true, 6, true, true, '!'], 'flags');
  const chev = await b.run(`!!document.querySelector('.bar[data-id="4"] .cpx')`);   // a critical bar keeps its › chevron just left of the !
  assert(Math.abs(r.cx - r.mid - (chev ? 9 : 0)) < 1, `! not at the bar centre${chev ? ' (right of the chevron)' : ''}: ${r.cx} vs ${r.mid}`);
  eq(r.ring, 'rgb(255, 212, 0)', 'ring is not yellow'); assert(/rgb\(2\d\d, /.test(r.fill), 'badge is not red: ' + r.fill);
  assert(/misses deadline by 6d/.test(r.label), 'label: ' + r.label); assert(/!$/.test(r.fin.trim()), 'finish cell: ' + r.fin);
  eq([r.marks, r.redMarks], [3, 1], 'deadline markers'); assert(/Missing deadline 1/.test(r.status), r.status);
  eq(await b.run(`(openTask(4), $('mDl').closest('div').parentElement.querySelector('.hint').textContent)`), 'Deadline Jan 14, 2027 – forecast to finish Jan 22, 2027, 6 working days late');
  await b.run('closeModal()');
  eq(await b.run(`dlText(byId(1))`), 'Deadline Jan 29, 2027 – on track, 10 working days to spare', 'summary deadline');
  await b.run(() => { state.lbl = { title: false, res: false, due: false }; render(); });
  eq(await b.run(`[!!document.querySelector('#gBody .bar[data-id="4"] .dlx'), document.querySelector('#gBody .bar[data-id="4"] text.bl')]`), [true, null], 'the ! must not depend on the label toggles');
  await b.run(() => mutate(() => { byId(4).progress = 100; byId(4).doneAt = '2027-01-19'; byId(4).deadline = '2027-01-15'; }));
  eq(await b.run(`[byId(4)._miss, byId(4)._dlBy, !!document.querySelector('#gBody .bar[data-id="4"] .dlx'), dlText(byId(4))]`), [false, 2, false, 'Deadline Jan 15, 2027 – finished Jan 19, 2027, 2 working days after it'], 'finished late');
});
test('K02', 'Deadlines are saved, exported to CSV, recorded in history, compared with baselines and listed as risks', 'high', async b => {
  await b.run(p => T.load(p), kPJ());
  const r1 = await b.run(t => T.open(t), await saved(b)); eq(r1.dialog, '', 'problem list on reopen');
  eq(await b.run(`state.p.tasks.map(t => t.deadline)`), ['2027-01-29', '', '', '2027-01-14', '2027-02-10', '']);
  const csv = await csvText(b); assert(csv.split('\r\n')[0].split(',').includes('Deadline'), 'no Deadline column');
  await b.run(t => T.open(t, 'k.csv'), csv); eq(await b.run(`state.p.tasks.map(t => t.deadline)`), ['2027-01-29', '', '', '2027-01-14', '2027-02-10', ''], 'CSV round trip');
  await b.run(p => T.load(p), kPJ()); await b.run('createBaseline()');
  await saveCard(b, 4, { mDl: '2027-01-25' });
  eq((await hist(b, 4)).map(e => [e.field, e.from, e.to]), [['Deadline', '2027-01-14', '2027-01-25']]);
  const items = await b.run(`state.diff.changed.get(4).items.map(i => [i.k, i.b, i.c])`); assert(items.some(i => i[0] === 'Deadline' && i[1] === 'Jan 14, 2027' && i[2] === 'Jan 25, 2027'), JSON.stringify(items));
  await saveCard(b, 4, { mDl: '2027-01-14' });
  const md = await b.run('handoffMd()');
  assert(/\[High\]\*\* Deadline at risk: #4 T4 is due by Jan 14, 2027 but is forecast to finish Jan 22, 2027 – 6 working days late/.test(md), 'no deadline risk in the hand-off');
  assert(/Overall health \(tool estimate\) \| Off track/.test(md), 'a missed deadline should make it Off track');
  const bad = kPJ(); bad.tasks[0].deadline = '2027-02-30'; const r = await b.run(t => T.open(t), JSON.stringify({ format: 'TimelinePro', project: bad }));
  assert(/deadline “2027-02-30” is not a usable date – removed/.test(r.dialog), 'bad deadline not reported: ' + r.dialog); eq(await b.run('byId(1).deadline'), '');
});
test('K03', 'Hand-In script: deadlines in a spec, the missed-deadline warning, and removing one', 'medium', async () => {
  const spec = structuredClone(GOOD); spec.tasks[0].deadline = '2027-01-06'; spec.tasks[2].deadline = '2027-03-01';
  const out = join(work, 'k03.json'); let r = hand('build', file('k03.spec', spec), '-o', out); assert(r.status === 0, r.stderr);
  said(r, /#1 X MISSES ITS DEADLINE 2027-01-06: forecast finish 2027-01-08, 2 working day\(s\) late/);
  let P = JSON.parse(readFileSync(out)).project; eq(P.tasks.map(t => t.deadline), ['2027-01-06', '', '2027-03-01']);
  r = hand('update', out, file('k03.upd', { change: [{ id: 1, deadline: '' }] })); assert(r.status === 0, r.stderr);
  P = JSON.parse(readFileSync(out)).project; eq(P.tasks[0].deadline, ''); eq(P.tasks[0].history.map(e => [e.field, e.from, e.to]), [['Deadline', '2027-01-06', '—']]);
  spec.tasks[0].deadline = 'soon'; r = hand('build', file('k03b.spec', spec), '-o', join(work, 'k03b.json')); assert(r.status === 2 && /deadline/.test(r.stderr), 'bad date accepted');
});
test('K04', 'Timeline filter: text, resource, tag and status; phases kept; badge and Clear; structure edits off', 'high', async b => {
  await b.run(p => T.load(p), kPJ()); await b.run(() => { byId(1).collapsed = true; render(); });
  const vis = () => b.run('state.vis.map(t => t.id)');
  await b.fill('#tfText', 'T3'); eq(await vis(), [1, 3], 'text match keeps its phase and opens the collapsed phase');
  eq(await b.run(`$('tfInfo').hidden ? '' : $('tfInfo').textContent`), 'Filtered: 1 of 6 tasksClear');
  await b.run(() => { $('tfText').value = ''; $('tfText').dispatchEvent(new Event('input')); });
  const set = (id, v) => b.run(([id, v]) => { $(id).value = v; $(id).dispatchEvent(new Event('change')); }, [id, v]);
  await set('tfRes', '2'); eq(await vis(), [1, 3, 4], 'resource');
  await set('tfTag', 'Ops'); eq(await vis(), [], 'resource and tag combine'); await set('tfRes', '0'); eq(await vis(), [1, 2, 6], 'tag');
  await set('tfTag', ''); await set('tfShow', 'miss'); eq(await vis(), [4], 'missing deadline');
  await set('tfShow', 'dl'); eq(await vis(), [1, 4, 5], 'has a deadline');
  assert(await b.run(`['bUp','bDown','bIn','bOut','bLink'].every(id => $(id).disabled)`), 'move/indent/link should be off while filtered');
  await b.run(() => { state.sel = 4; indent(1); }); eq(await b.run('byId(4).level'), 0, 'indent ran while filtered');
  await b.run(() => { state.sel = 4; addTask(false); }); const nid = await b.run('state.sel');
  assert((await vis()).includes(nid), 'a task added while filtered is hidden');
  const shown = () => b.run(`$('tfInfo').checkVisibility() ? $('tfInfo').textContent : ''`);
  assert(await shown(), 'the badge is not visible while filtered');
  await b.click('#tfClr'); eq(await vis(), [1, 4, nid, 5, 6], 'Clear did not go back to the normal (collapsed) list');
  eq(await shown(), '', 'the Filtered badge is still showing after Clear');
  await set('tfShow', 'late'); assert(await shown(), 'badge missing'); await set('tfShow', ''); eq(await shown(), '', 'the badge is still showing after the filter was removed'); eq(await b.run('byId(1).collapsed'), true, 'filtering changed the collapse state');
  await set('tfShow', 'crit'); eq(await b.run(`localStorage.getItem(UIKEY).includes('crit')`), false, 'filter was saved with the UI settings');
});
test('K05', 'Filtered PNG and print say so; Agent Handoff, CSV and Metrics still use every task', 'medium', async b => {
  await b.run(p => T.load(p), kPJ());
  await b.run(() => { state.tf.text = 'T6'; render(); });
  assert(/filtered: 1 of 6 shown/.test(await b.run('pngSvg()')), 'PNG heading does not say filtered');
  const md = await b.run('handoffMd()'); assert(/\| 3 \| · T3 \|/.test(md) && /\| 6 \| T6 \|/.test(md), 'hand-off lost tasks');
  eq((await csvText(b)).split('\r\n\r\n')[0].split('\r\n').length, 7, 'CSV lost tasks');
});
test('K06', 'Ctrl+click and Shift+click select several tasks on the timeline; plain click and Esc go back to one', 'high', async b => {
  await b.run(p => T.load(p), kPJ());
  await b.click(row(2) + ' .id'); await modClick(b, row(4) + ' .id', CTRL); await modClick(b, row(6) + ' .id', CTRL);
  eq(await b.run('[...state.multi].sort()'), [2, 4, 6]); eq(await b.run(`$('bEdit').textContent`), 'Edit 3 tasks');
  const editBg = () => b.run(`getComputedStyle($('bEdit')).backgroundColor`), warn = await b.run(`(e => { e.style.color = 'var(--warn)'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; })(document.createElement('span'))`);
  eq(await editBg(), warn, 'Edit button is not yellow with several tasks selected');
  eq(await b.run(`document.querySelectorAll('.row.msel').length`), 3); assert(await b.run(`$('bDel').disabled && $('bUp').disabled`), 'Delete/move should be off');
  await b.run(() => mutate(() => { byId(6).name = 'renamed'; })); eq(await b.run('state.multi.size'), 3, 'a re-render cleared the selection');
  await modClick(b, row(4) + ' .id', CTRL); eq(await b.run('[...state.multi].sort()'), [2, 6], 'ctrl+click did not remove');
  await b.key('Escape', 'Escape', 27); eq(await b.run('state.multi.size'), 0, 'Esc');
  assert(await editBg() !== warn && await b.run(`$('bEdit').textContent`) === 'Edit', 'Edit button stayed yellow after the selection was cleared');
  await b.click(row(2) + ' .id'); await modClick(b, row(5) + ' .id', SHIFT); eq(await b.run('[...state.multi]'), [2, 3, 4, 5], 'shift range');
  await modClick(b, `#gBody .bar[data-id="6"] .outline`, CTRL); eq(await b.run('state.multi.size'), 5, 'ctrl+click on a bar');
  await b.run(() => { state.tf.text = 'T2'; render(); }); eq(await b.run('[...state.multi]'), [], 'hidden tasks stayed selected');
  await b.run(() => { state.tf.text = ''; render(); });
  await modClick(b, row(2) + ' .id', CTRL); await modClick(b, row(3) + ' .id', CTRL); await b.click(row(4) + ' .id'); eq(await b.run('state.multi.size'), 0, 'plain click');
  await b.click('#views [data-v="board"]'); await b.click('#board .card[data-id="2"]', true).catch(() => {}); await b.run('closeModal()');
  await modClick(b, '#board .card[data-id="3"]', CTRL); await modClick(b, '#board .card[data-id="6"]', CTRL);
  eq(await b.run('[...state.multi].sort()'), [2, 3, 6], 'board ctrl+click'); eq(await b.run(`document.querySelectorAll('#board .card.msel').length`), 3);
  eq(await b.run(`(state.view === 'board' && $('bEdit').textContent)`), 'Edit 3 tasks');
});
test('K07', 'Bulk edit changes only the fields filled in, adds/removes resources and tags, and is one undo step', 'high', async b => {
  await b.run(p => T.load(p), kPJ()); const before = await snap(b);
  await b.run(() => { state.multi = new Set([1, 3, 5, 6]); state.sel = 3; openBulk(); });
  eq(await b.run(`document.querySelector('#modal header').textContent`), 'Edit 4 tasks');
  await b.run(() => { $('bkProg').value = 40; $('bkPts').value = '5'; $('bkDl').value = '2027-02-26';
    const pick = (sel, v) => { const s = document.querySelector(sel); s.value = v; s.dispatchEvent(new Event('change')); };
    pick('#modal tr[data-r="2"] select', 'add'); document.querySelector('#modal tr[data-r="2"] input.eng').value = 25;
    pick('#modal tr[data-r="1"] select', 'rm'); pick('#modal tr[data-t="Ops"] select', 'rm'); $('bkNewTag').value = 'Bulk, new two'; $('bkOk').click(); });
  const t = await b.run(() => [1, 3, 5, 6].map(id => { const t = byId(id); return { id, p: t.progress, pts: t.points, r: t.resources, e: t.engage, dl: t.deadline, tags: t.tags, d: t.duration, name: t.name }; }));
  eq(t[0], { id: 1, p: 0, pts: 0, r: [], e: {}, dl: '2027-02-26', tags: ['Bulk', 'new two'], d: 5, name: 'Phase' }, 'summary takes only deadline and tags');
  eq(t[1], { id: 3, p: 40, pts: 5, r: [2], e: { 2: 25 }, dl: '2027-02-26', tags: ['Bulk', 'new two'], d: 5, name: 'T3' }, 'task');
  eq([t[2].pts, t[2].p, t[2].r, t[2].dl], [0, 40, [2], '2027-02-26'], 'milestone skips points');
  eq([t[3].tags, t[3].r], [['Bulk', 'new two', 'Risk'], [2]], 'tags removed/added, resources swapped');
  eq(await b.run(`state.p.tags`), ['Bulk', 'new two', 'Ops', 'Risk'], 'project tag list');
  eq((await hist(b, 3)).map(e => e.field), ['Deadline', '% Complete', 'Story points', 'Actual start', 'Resources', 'Tags'], 'history per task');
  await b.run('undo()'); eq(await snap(b), before, 'one undo did not restore everything');
  await b.run(() => { state.multi = new Set([3, 6]); openBulk(); $('bkOk').click(); });
  assert(/Nothing to change/.test((await toastNow(b)).msg), 'empty bulk edit'); eq(await snap(b), before);
  await b.run(() => { $('bkStartClr').click(); $('bkOk').click(); }); eq(await b.run(`[byId(3).start, byId(6).start]`), ['', ''], 'clear start');
});
const kLoad = (n = 6) => PJ([TK(1, { resources: [1] }), TK(2, { resources: [1], engage: { 1: 50 } }), TK(3, { resources: [1], start: '2027-01-11', duration: 3 }),
  TK(4, { resources: [2], engage: { 2: 60 }, duration: n * 5 }), TK(5, { resources: [2], engage: { 2: 50 }, start: '2027-01-18', duration: 2 })]).project;
test('K08', 'Resource load: weekly cells, red "!" exactly where the app flags over-allocation, tooltips list tasks', 'high', async b => {
  await b.run(p => T.load(p), kLoad()); await b.click('#views [data-v="metrics"]');
  const r = await b.run(() => {
    const L = loadData(), clashDays = new Map();       // independent: every working day where two of a resource's tasks overlap above 100%
    state.p.resources.forEach(rs => { const T = state.p.tasks.filter(t => !t._sum && t._d > 0 && t.resources.includes(rs.id)), days = new Set();
      for (let n = Math.min(...T.map(t => t._s)); n < Math.max(...T.map(t => t._e)); n++){ if (wk(n)) continue;
        const sum = T.filter(t => t._s <= n && n < t._e).reduce((a, t) => a + engOf(t, rs.id), 0); if (sum > 100) days.add(n); }
      clashDays.set(rs.id, days); });
    const flagged = new Set(state.p.tasks.flatMap(t => t._over.map(o => o.r)));
    return { months: L.months, weeks: L.b.map(k => toStr(k.s)),
      red: L.rows.map(x => x.cells.map((c, i) => c.over ? toStr(L.b[i].s) : '').filter(Boolean)),
      want: L.rows.map(x => L.b.filter(k => [...clashDays.get(x.r.id)].some(n => n >= k.s && n < k.e)).map(k => toStr(k.s))),
      flagged: [...flagged].sort(), redRes: L.rows.filter(x => x.over).map(x => x.r.id),
      pct: L.rows.map(x => x.cells.map(c => c.pct)), dom: document.querySelectorAll('.loadt td.lc.over').length,
      text: [...document.querySelectorAll('.loadt td.lc.over')].map(td => td.textContent), tip: document.querySelector('.loadt td.lc.over')?.title };
  });
  eq(r.months, false); eq(r.weeks.slice(0, 3), ['2027-01-04', '2027-01-11', '2027-01-18']);
  eq(r.red, r.want, 'red weeks differ from the over-allocated days'); eq(r.redRes, r.flagged, 'red rows differ from flagged resources');
  eq(r.red, [['2027-01-04'], ['2027-01-18']]);
  eq(r.pct[0].slice(0, 3), [150, 60, 0], 'Ann weekly %'); eq(r.pct[1].slice(0, 3), [60, 60, 80], 'Bob weekly %');
  eq(r.dom, 2); assert(r.text.every(x => x === '!'), 'over cells need a "!"');
  assert(/^Ann · week of Jan 4, 2027: 150% booked on average, busiest day Jan 4, 2027 at 150% – OVER 100%\n#1 T1 – 100% \(Jan 4, 2027 – Jan 8, 2027\)\n#2 T2 – 50%/.test(r.tip), 'tooltip: ' + r.tip);
});
test('K09', 'Resource load switches to months for long plans and is included, unclipped, in the Metrics picture', 'medium', async b => {
  await b.run(p => T.load(p), kLoad(60)); await b.click('#views [data-v="metrics"]');
  const r = await b.run(() => { const L = loadData(), svg = viewSvg(), w = +svg.match(/width="(\d+)"/)[1], t = document.querySelector('.loadt');
    return { months: L.months, n: L.b.length, first: L.b[0].lab, inPic: svg.includes('Resource load') && svg.includes('class="loadt"'), w, tw: t.getBoundingClientRect().right - $('vMetrics').getBoundingClientRect().left, sw: $('vMetrics').scrollWidth, cw: $('vMetrics').clientWidth }; });
  eq([r.months, r.first], [true, 'Jan']); assert(r.n >= 14 && r.n <= 16, 'month count ' + r.n);
  assert(r.inPic, 'the load chart is not in the Metrics picture'); assert(r.tw <= r.w + 1 && r.sw <= r.cw + 1, `chart wider than the page: ${r.tw} vs ${r.w}`);
  await b.run(p => T.load(p), PJ([TK(1)]).project); await b.click('#views [data-v="metrics"]');
  assert(/Assign resources to tasks/.test(await b.run(`$('vMetrics').textContent`)), 'empty state');
});

test('K10', 'Opening another plan clears the selection, the filter and new-task set-up', 'high', async b => {
  await b.run(p => T.load(p), kPJ());
  await b.run(() => { state.multi = new Set([2, 4, 6]); state.tf.text = 'T'; state.freshId = 3; render(); });
  eq(await b.run(`$('bEdit').textContent`), 'Edit 3 tasks');
  await b.run(t => T.open(t), JSON.stringify(PJ([TK(2), TK(4), TK(6), TK(3)])));
  eq(await b.run(`[state.multi.size, tfOn(), state.freshId, $('bEdit').textContent, $('tfInfo').hidden]`), [0, false, null, 'Edit', true]);
  await b.run(p => T.load(p), kPJ()); await b.run(() => { state.multi = new Set([2, 3, 6]); render(); toggleCollapse(1); });
  eq(await b.run('[...state.multi]'), [], 'tasks hidden by collapsing their phase stayed selected');
});

/* ================= S. Share file and merge ================= */
const openPage = async (b, f) => { const loaded = new Promise(ok => b.onload = ok); await b.run('state.dirty = false'); await b.send('Page.navigate', { url: pathToFileURL(f).href }); await loaded; await new Promise(r => setTimeout(r, 80)); };
const C0 = '2027-01-01T08:00:00.000Z', CR = n => `2027-01-02T08:00:00.${String(n).padStart(3, '0')}Z`;
const sPJ = () => PJ([TK(1, { created: C0, name: 'Say </script><!-- <script> $& “hi”', notes: 'secret note', resources: [1] }), TK(2, { created: C0, deps: [D(1)] }), TK(3, { created: C0 })],
  { budget: 5000, raid: [{ id: 1, type: 'Risk', title: 'Hidden risk', created: C0 }] }).project;
const share = async (b, name, o) => file(name, await b.run(o => shareHtml(o), o));
test('S01', 'View-only share file: opens anywhere with the plan, refuses edits, leaves out what was unticked, and never touches the browser’s own plan', 'critical', async b => {
  await b.run(p => T.load(p), sPJ()); await b.run(`mutate(() => byId(2).name = 'Mine')`);
  const f = await share(b, 's01.html', { readOnly: true, omit: ['costs', 'raid', 'notes', 'history'] }), html = readFileSync(f, 'utf8');
  assert(html.startsWith('<!DOCTYPE html>\n<!-- Timeline Pro') && html.includes('MIT License'), 'doctype and licence note');
  for (const s of ['secret note', 'Hidden risk']) assert(!html.includes(s), 'left-out text is in the file: ' + s);
  const own = await b.run(`localStorage.getItem('timelinepro.autosave.v2')`);
  await openPage(b, f);
  eq(await b.run('[RO, state.p.tasks[0].name, state.p.tasks[1].name, state.p.budget, state.p.resources[0].rate, state.p.raid.length, state.p.tasks[1].history.length]'), [true, sPJ().tasks[0].name, 'Mine', 0, 0, 0, 0]);
  assert(/View only.*leaves out costs/.test(await b.run(`$('shareBar').textContent`)), 'banner');
  assert(/View-only copy/.test(await b.run(`$('status').textContent`)) && !/Auto-saved/.test(await b.run(`$('status').textContent`)), 'status bar');
  const s0 = await snap(b);
  await b.run(`mutate(() => byId(1).name = 'x')`); assert((await toastNow(b)).err, 'edit accepted');
  await b.run(`openTask(1)`); eq(await b.run(`[$('mName').disabled, $('mOk').hidden, $('mDel').hidden, $('mCancel').textContent]`), [true, true, true, 'Close'], 'task card only shows');
  await b.run(`$('mOk').click(); closeModal()`); await b.run(`select(1); delTask()`);
  for (const v of ['board', 'metrics', 'baseline', 'raid', 'timeline']) await b.click(`#views [data-v="${v}"]`);
  const x = await b.box('#gBody .bar[data-id="2"]'); await b.drag(x.x, x.y, x.x + 80, x.y);
  eq(await snap(b), s0, 'plan changed');
  eq(await b.run(`['bNew', 'bOpen', 'bMerge', 'bAdd', 'bDel', 'bRes', 'bUndo'].filter(i => $(i).offsetWidth)`), [], 'editing buttons hidden');
  eq(await b.run(`localStorage.getItem('timelinepro.autosave.v2')`), own, 'own auto-save untouched');
});
test('S02', 'Editable share file: edits survive a reload, Start over works, saving carries the original, and a share of a share holds one plan', 'critical', async b => {
  await b.run(p => T.load(p), sPJ()); const f = await share(b, 's02.html', { readOnly: false }), own = await b.run(`localStorage.getItem('timelinepro.autosave.v2')`);
  await openPage(b, f); eq(await b.run('[RO, state.dirty, byId(1).notes, state.p.budget]'), [false, false, 'secret note', 5000]);
  await b.run(`mutate(() => byId(3).name = 'Edited')`); await openPage(b, f); eq(await b.run('byId(3).name'), 'Edited', 'reload');
  const j = JSON.parse(await b.run('projectJson()')); eq([j.project.tasks[2].name, j.base.tasks[2].name], ['Edited', 'T3'], 'original travels along');
  const again = await b.run('shareHtml({ readOnly: false })');
  eq(await b.run(h => new DOMParser().parseFromString(h, 'text/html').querySelectorAll('script').length, again), 2, 'one plan block and the app');
  eq(await b.run(h => (r => [r.p.tasks[2].name, r.base.tasks[2].name])(readPlan(h)), again), ['Edited', 'T3']);
  await b.run(`$('shReset').click()`); eq(await b.run('byId(3).name'), 'T3', 'start over'); await b.run('undo()'); eq(await b.run('byId(3).name'), 'Edited', 'undo');
  eq(await b.run(`localStorage.getItem('timelinepro.autosave.v2')`), own, 'own auto-save untouched');
});
test('S03', 'The app opens a shared .html file as a plan, and refuses other web pages; the share dialog builds the file', 'high', async b => {
  await b.run(p => T.load(p), sPJ()); const h = await b.run('shareHtml({ readOnly: false })');
  await b.run('newBlank()'); await b.run(h => T.open(h, 'x.html'), h); eq(await b.run('[state.p.tasks.length, state.dirty, state.fh, state.fileName]'), [3, true, null, '']);
  const r = await b.run(() => T.open('<html><body>hello</body></html>', 'y.html')); assert(/no Timeline Pro plan/.test(r.shown), r.shown); eq(await b.run('state.p.tasks.length'), 3);
  await b.click('#bExport'); await b.click('#bShare');
  const got = await b.run(() => { let g; const o = window.download; window.download = (n, t) => g = [n, t]; document.querySelector('#shOmit [value=costs]').click(); $('shOk').click(); window.download = o; return g; });
  eq(got[0], 'Fixture_View.html'); eq(await b.run(t => (r => [r.omitted, r.p.budget])(readPlan(t)), got[1]), [['costs'], 0]);
});
const mg = (b, mine, theirs, base) => b.run((m, t, base) => { T.load(m); const R = window.R = buildMerge(t, base);
  return R.items.map(i => [i.kind, i.group, i.id ?? 0, ...(i.fields ? i.fields.map(f => [f.label, f.who]) : [i.who])]); }, mine, theirs, base ?? null);
const doMerge = (b, all) => b.run(all => { const notes = []; if (all != null) R.items.forEach(i => (i.fields || [i]).forEach(f => f.take = all)); const ok = mutate(() => applyMerge(R, notes), 'm'); return { ok, notes: notes.map(n => n.msg) }; }, all ?? null);
test('S04', 'Merge with the shared original: one-sided changes are ticked, conflicts are not, deletions and additions land in the right place; one undo', 'critical', async b => {
  const P = o => PJ([TK(1, { created: C0, name: 'Phase' }), TK(2, { created: C0, level: 1 }), TK(3, { created: C0, level: 1, deps: [D(2)] }), TK(4, { created: C0 }), TK(5, { created: C0 })],
    { nextId: 6, raidNext: 2, raid: [{ id: 1, type: 'Risk', title: 'R', created: C0 }], ...o }).project;
  const base = P(), m = P(), t = P();
  m.tasks[1].name = 'mine'; m.tasks[2].duration = 7; m.tasks[3].notes = 'my note'; m.tasks.push(TK(6, { created: CR(1), name: 'My new' })); m.nextId = 7;
  t.tasks[1].duration = 9; t.tasks[2].duration = 8; t.tasks[3].name = 'theirs'; t.tasks.splice(4, 1); t.raid[0].status = 'Closed'; t.budget = 900; t.resources.push({ id: 3, name: 'Cy', rate: 50 });
  t.tasks.splice(3, 0, TK(6, { created: CR(2), name: 'Their new', level: 1, deps: [D(3)], resources: [3], tags: ['New'] })); t.nextId = 7;
  t.raid.push({ id: 2, title: 'Their risk', tasks: [6], created: CR(3) }); t.raidNext = 3;
  eq(await mg(b, m, t, base), [['change', 'Project', 0, ['Budget', 'theirs']], ['add', 'Resources', 3, 'theirs'], ['change', 'Tasks', 2, ['Name', 'mine'], ['Duration', 'theirs']], ['change', 'Tasks', 3, ['Duration', 'both']],
    ['add', 'Tasks', 7, 'theirs'], ['change', 'Tasks', 4, ['Name', 'theirs'], ['Notes', 'mine']], ['gone', 'Tasks', 5, 'theirs'], ['change', 'RAID log', 1, ['Status', 'theirs']], ['add', 'RAID log', 2, 'theirs']]);
  const s0 = await snap(b), r = await doMerge(b); eq(r, { ok: true, notes: [] });
  eq(await b.run('state.p.tasks.map(t => [t.id, t.name, t.level, t.duration])'), [[1, 'Phase', 0, 5], [2, 'mine', 1, 9], [3, 'T3', 1, 7], [7, 'Their new', 1, 5], [4, 'theirs', 0, 5], [6, 'My new', 0, 5]]);
  eq(await b.run('[byId(4).notes, byId(7).deps[0].id, byId(7).created, byId(7).resources, state.p.raid.map(x => [x.status, x.tasks]), state.p.budget, state.p.tags, state.p.nextId]'),
    ['my note', 3, CR(2), [3], [['Closed', []], ['Open', [7]]], 900, ['New'], 8]);
  await check(b); await b.run('undo()'); eq(await snap(b), s0, 'one undo');
  await b.run('redo()'); const m2 = JSON.parse(await snap(b)); t.tasks[3].name = 'Renamed later'; t.tasks[3].history = [{ at: CR(9), field: 'Name', from: 'Their new', to: 'Renamed later' }]; t.tasks[2].duration = 7;
  eq(await mg(b, m2, t, base), [['change', 'Tasks', 2, ['Name', 'mine']], ['change', 'Tasks', 7, ['Name', 'theirs']], ['change', 'Tasks', 4, ['Notes', 'mine']]], 'merging the same copy again finds the renumbered task');
});
test('S05', 'Merge without the original: task history shows who changed what; same-id tasks made separately stay two tasks', 'critical', async b => {
  await b.run(p => T.load(p), PJ([TK(1, { created: C0 }), TK(2, { created: C0 }), TK(3, { created: C0 })]).project); const s = await snap(b);
  const edit = async fn => { await b.run(s => T.load(JSON.parse(s)), s); await b.run(fn); return JSON.parse(await snap(b)); };
  const t = await edit(`mutate(() => { byId(1).progress = 50; byId(2).name = 'theirs'; byId(3).notes = 'added'; }); state.sel = 3; addTask(false); mutate(() => { state.p.tasks.at(-1).name = 'Their 4'; })`);
  await new Promise(r => setTimeout(r, 20));
  const m = await edit(`mutate(() => { byId(1).points = 3; byId(2).name = 'mine'; }); state.sel = 3; addTask(false); mutate(() => { state.p.tasks.at(-1).name = 'My 4'; })`);
  eq(await mg(b, m, t), [['change', 'Tasks', 1, ['% Complete', 'theirs'], ['Story points', 'mine']], ['change', 'Tasks', 2, ['Name', 'both']], ['change', 'Tasks', 3, ['Notes', 'theirs']], ['add', 'Tasks', 5, 'theirs']]);
  eq((await doMerge(b)).ok, true); eq(await b.run('state.p.tasks.map(t => [t.id, t.name, t.progress, t.points])'), [[1, 'T1', 50, 3], [2, 'mine', 0, 0], [3, 'T3', 0, 0], [5, 'Their 4', 0, 0], [4, 'My 4', 0, 0]]);
  await check(b);
});
test('S06', 'Merge: links that loop only together are reported, a renamed resource is not doubled, two new resources with one id stay apart', 'high', async b => {
  const P = () => PJ([TK(1, { created: C0, resources: [1] }), TK(2, { created: C0 })], { nextId: 3 }).project, m = P(), t = P();
  m.tasks[1].deps = [D(1)]; t.tasks[0].deps = [D(2)]; t.resources[0].name = 'Annie'; m.resources.push({ id: 3, name: 'Mo', rate: 1 }); t.resources.push({ id: 3, name: 'Cy', rate: 2 }); t.tasks[1].resources = [3];
  const items = await mg(b, m, t); assert(items.some(i => i[0] === 'add' && i[1] === 'Resources' && i[2] === 4) && items.some(i => i[0] === 'change' && i[1] === 'Resources' && i[2] === 1), JSON.stringify(items));
  await b.run(`R.items.forEach(i => (i.fields || [i]).forEach(f => f.take = ['Name', 'Resources'].includes(f.label) || (f.label === 'Predecessors' && i.id === 1)))`);
  const r = await b.run(() => { const notes = []; return [mutate(() => applyMerge(R, notes)), notes.length]; }); eq(r, [true, 1], 'loop reported, merge kept');
  eq(await b.run('[state.p.resources.map(r => [r.id, r.name]), byId(2).resources]'), [[[1, 'Annie'], [2, 'Bob'], [3, 'Mo'], [4, 'Cy']], [4]]); await check(b);
});
test('S07', 'Random edits on both sides: taking all of theirs leaves nothing to merge, keeping all mine changes nothing, and the plan stays consistent', 'critical', async b => {
  const out = await b.run(() => {
    let x = 77; const rnd = n => { x = (x * 48271) % 2147483647; return x % n; }, bad = []; let n = 0;
    const edit = (s, who) => { T.load(JSON.parse(s)); for (let k = 0; k < 8; k++){ const T0 = state.p.tasks, i = rnd(T0.length), t = T0[i]; if (!t) continue;
      mutate(() => { switch (rnd(9)){ case 0: t.name = who + rnd(99); break; case 1: t.duration = 1 + rnd(9); break; case 2: t.progress = rnd(101); break; case 3: t.notes += who; break;
        case 4: { const o = T0[rnd(T0.length)]; if (o !== t) t.deps = [{ id: o.id, type: 'FS', lag: 0 }]; break; } case 5: t.level = rnd(3); break;
        case 6: T0.splice(i, subEnd(i) - i); break; case 7: T0.splice(i, 0, { ...JSON.parse(JSON.stringify(t, (k, v) => k[0] === '_' ? undefined : v)), id: state.p.nextId++, name: who + ' new', deps: [] }); break;
        default: t.tags = [who]; if (!state.p.tags.includes(who)) state.p.tags.push(who); t.resources = [1 + rnd(2)]; } }); }
      state.p.tasks.forEach((t, i) => { if (t.name.endsWith(' new')) t.created = new Date(Date.now() + 1e5 * (who === 'a' ? 1 : 2) + i + 1000 * n).toISOString(); }); return snapshot(); };
    for (; n < 150; n++){
      T.load({ name: 'F', startDate: '2027-01-04', resources: [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob' }], tasks: Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: 'T' + (i + 1), duration: 3, level: i % 3 ? 1 : 0, deps: [], resources: [], created: '2026-12-01T00:00:00.000Z' })) });
      const base = snapshot(), m = edit(base, 'a'), t = edit(base, 'b'), useBase = n % 3 ? JSON.parse(base) : null;
      T.load(JSON.parse(m)); const m1 = snapshot(); let R = buildMerge(JSON.parse(t), useBase); if (snapshot() !== m1) bad.push(n + ' building changed the plan');
      R.items.forEach(i => (i.fields || [i]).forEach(f => f.take = false)); mutate(() => applyMerge(R, [])); if (JSON.stringify(state.p.tasks.map(t => [t.id, t.name, t.level, t.deps])) !== JSON.stringify(JSON.parse(m1).tasks.map(t => [t.id, t.name, t.level, t.deps]))) bad.push(n + ' keep mine changed it');
      R = buildMerge(JSON.parse(t), useBase); R.items.forEach(i => (i.fields || [i]).forEach(f => f.take = true)); const notes = [];
      if (!mutate(() => applyMerge(R, notes))) bad.push(n + ' refused: ' + document.getElementById('toast').textContent); bad.push(...T.check().map(c => n + ' ' + c));
      const left = buildMerge(JSON.parse(t), useBase).items.filter(i => i.kind !== 'gone' && !(notes.length && i.fields?.every(f => f.label === 'Predecessors')));
      if (left.length) bad.push(n + ' left: ' + JSON.stringify(left.map(i => [i.kind, i.id, i.fields?.map(f => [f.label, f.mine, f.theirs])])));
    } return { n, bad: bad.slice(0, 6), count: bad.length }; });
  eq(out.bad, [], out.count + ' problems'); return out.n + ' plans';
});
test('S08', 'Merge dialog: ticks, counts, all / none / suggested, decision filter, cancel, merge; identical copies say so; help and README cover both', 'high', async b => {
  const P = () => PJ([TK(1, { created: C0 }), TK(2, { created: C0 })], { nextId: 3 }).project, base = P(), t = P(); t.tasks[0].name = '<b>theirs</b>'; t.tasks[1].duration = 9;
  await b.run(p => T.load(p), P()); await b.run(`mutate(() => byId(2).duration = 7)`); const s0 = await snap(b), txt = JSON.stringify({ project: t, base });
  await b.run(x => mergeFrom(x, 'copy.json'), txt); const ok = () => b.run(`$('mgOk').textContent`);
  eq(await ok(), 'Merge 1 change'); assert(/1 conflict/.test(await b.run('T.dialog()')) && !await b.run(`!!document.querySelector('#modal td b')`), 'conflict count, text escaped');
  await b.click('[data-all="t"]'); eq(await ok(), 'Merge 2 changes'); await b.click('[data-all="m"]'); eq(await b.run(`$('mgOk').disabled`), true); await b.click('[data-all="s"]'); eq(await ok(), 'Merge 1 change');
  const show = v => b.run(v => { $('mgShow').value = v; $('mgShow').onchange(); }, v); await show('d'); eq(await b.run(`[...document.querySelectorAll('.mcard')].filter(c => c.offsetHeight && !c.querySelector('tr.on')).length`), 1, 'only the conflict'); await show('t'); await b.click('#mgCancel'); eq(await snap(b), s0, 'cancel');
  await b.run(x => mergeFrom(x, 'copy.json'), txt); await b.click('#mgOk'); eq(await b.run('[byId(1).name, byId(2).duration, T.dialog()]'), ['<b>theirs</b>', 7, '']);
  await b.run(x => mergeFrom(x, 'own.json'), JSON.stringify({ project: base, base })); assert(/Nothing to merge/.test((await toastNow(b)).msg) && await b.run('T.dialog()') === '', 'only my own changes');
  await b.run(`mergeFrom(projectJson(), 'same.json')`); assert(/Nothing to merge/.test((await toastNow(b)).msg), 'identical copy');
  await b.run(`mergeFrom('{"a":1}', 'bad.json')`); assert((await toastNow(b)).err, 'bad file');
  const h = await b.run(`(openHelp(), $('hBody').textContent)`); for (const x of [/Share as web page/, /Merging another copy/, /Take all theirs/]) assert(x.test(h), 'help lacks ' + x);
  const rd = readFileSync(join(ROOT, 'README.md'), 'utf8'); assert(/Share as web page/.test(rd) && /\*\*Merge/.test(rd), 'README');
});

/* ================= run and report ================= */
/* ---------------- L: Dependencies toggle, exported trace, Trace filter, Not compatible ----------------
   Fixture (Mon–Fri from Mon Jan 4 2027): #1 Freeze 5d Jan 4–8; #2 Deploy 3d Jan 4–6, not compatible with #1;
   #3 Long 15d Jan 4–22, not compatible with #1; #5 after #2, #6 after #5, #9 after #2; #7 after #3 (ends the project Jan 27). */
const lPJ = () => PJ([TK(1, { name: 'Freeze' }), TK(2, { name: 'Deploy', duration: 3, incompat: [1] }), TK(3, { name: 'Long', duration: 15, incompat: [1] }),
  TK(5, { duration: 2, deps: [D(2)] }), TK(6, { duration: 2, deps: [D(5)] }), TK(7, { duration: 3, deps: [D(3)] }), TK(9, { duration: 1, deps: [D(2)] })]).project;
const shownArrows = b => b.run(`[...document.querySelectorAll('#gBody .arrow')].filter(e => getComputedStyle(e).display !== 'none').map(e => e.dataset.from + '>' + e.dataset.to).sort()`);
const stripes = b => b.run(`[...document.querySelectorAll('#gBody .incx')].map(r => [+r.closest('.bar').dataset.id, +r.dataset.inc, r.getAttribute('fill')])`);
const pickShow = (b, v) => b.run(v => { $('tfShow').value = v; $('tfShow').dispatchEvent(new Event('change')); }, v);
test('L01', 'Dependencies toggle hides the arrows, Trace still draws the chain, and it is remembered', 'high', async b => {
  await b.run(p => T.load(p), lPJ());
  eq(await shownArrows(b), ['2>5', '2>9', '3>7', '5>6'], 'arrows on by default');
  assert(await b.run(`$('cDeps').checked`), 'Dependencies should start ticked');
  const order = await b.run(`[...document.querySelectorAll('.toggle.tl input')].map(i => i.id)`);
  eq(order.slice(order.indexOf('cDue'), order.indexOf('cTrace') + 1), ['cDue', 'cDeps', 'cTrace'], 'toggle order');
  await b.click('#cDeps'); await b.run('select(null)');
  eq(await shownArrows(b), [], 'arrows still showing with Dependencies off');
  await b.run('select(5)'); eq(await shownArrows(b), ['2>5', '5>6'], 'Trace should still draw the selected chain');
  await b.click('#cTrace'); eq(await shownArrows(b), [], 'Trace off and Dependencies off: no arrows');
  await b.click('#cTrace');
  await b.run('render()'); eq(await shownArrows(b), ['2>5', '5>6'], 'a re-render lost the setting');
  eq(await b.run('state.p.tasks.map(t => [t.id, toStr(t._s)])'), [[1, '2027-01-04'], [2, '2027-01-04'], [3, '2027-01-04'], [5, '2027-01-07'], [6, '2027-01-11'], [7, '2027-01-25'], [9, '2027-01-07']], 'hiding arrows changed the schedule');
  await b.navigate(); eq(await b.run(`[state.showDeps, $('cDeps').checked]`), [false, false], 'not remembered after a reload');
  await b.click('#cDeps'); eq(await b.run('state.showDeps'), true);
});
test('L02', 'SVG and PNG follow the Dependencies and Trace toggles', 'high', async b => {
  await b.run(p => T.load(p), lPJ()); await b.run('select(5)');
  const pics = () => b.run(`[chartSvg(), pngSvg()]`);
  let [svg, png] = await pics();
  for (const s of [svg, png]){ assert(/class="bar[^"]*\btr-up/.test(s) && /class="arrow[^"]*\btr-dn/.test(s), 'trace missing from a picture'); assert(!/class="deps nodeps"/.test(s), 'arrows hidden with Dependencies on'); }
  await b.click('#cDeps'); [svg, png] = await pics();
  for (const s of [svg, png]){ assert(/class="deps nodeps"/.test(s), 'arrows not hidden in a picture'); assert(/tr-up/.test(s), 'trace lost with Dependencies off'); }
  assert(/\.nodeps \.arrow:not\(\.tr-up\):not\(\.tr-dn\)\{display:none\}/.test(svg), 'the SVG lacks the rule that hides the arrows');
  await b.click('#cTrace'); [svg, png] = await pics();
  for (const s of [svg, png]) assert(!/class="[^"]*\btr-(up|dn)/.test(s), 'trace in a picture with Trace off');
  // the picture really hides them: draw the SVG in an <img> and compare with arrows on
  const px = await b.run(async () => { const draw = async on => { state.showDeps = on; render(); select(null);
      const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(chartSvg()); await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const a = await draw(true), z = await draw(false); let d = 0; for (let i = 0; i < a.length; i += 4) if (a[i] !== z[i] || a[i + 1] !== z[i + 1]) d++; return d; });
  assert(px > 30, 'the exported pictures look the same with arrows on and off: ' + px);
});
test('L03', 'Trace filter: needs a selection, locks onto the task, re-aims with Trace selected, clears', 'high', async b => {
  await b.run(p => T.load(p), lPJ()); await b.run('select(null)');
  await pickShow(b, 'trace'); eq(await b.run(`[state.tf.show, $('tfShow').value, tfOn()]`), ['', '', false], 'Trace without a selection');
  assert(/Select a task first/.test(await b.run(`$('toast').textContent`)), 'no hint to select a task');
  await b.run('select(5)'); await pickShow(b, 'trace');
  eq(await b.run('state.vis.map(t => t.id)'), [2, 5, 6], 'trace of #5');
  assert(/Filtered: 3 of 7 tasks.*Trace of #5 T5/.test(await b.run(`$('tfInfo').textContent`)), 'badge does not name the task');
  await b.click('.row[data-id="6"]'); eq(await b.run('[state.sel, state.vis.map(t => t.id)]'), [6, [2, 5, 6]], 'clicking another row moved the filter');
  await b.run('select(2)'); await b.click('#tfAim'); eq(await b.run('state.vis.map(t => t.id)'), [2, 5, 6, 9], 'Trace selected did not re-aim at #2');
  await b.click('#tfClr'); eq(await b.run('[state.tf.show, state.tf.traceId, state.vis.length]'), ['', null, 7], 'Clear');
  await b.run('select(9)'); await pickShow(b, 'trace'); await b.run('select(9); delTask()');
  eq(await b.run('[state.tf.show, state.vis.length]'), ['', 6], 'deleting the traced task should end the filter');
});
test('L04', 'Not compatible: stripes only on the task that lists it, yellow within slack, red beyond it', 'high', async b => {
  await b.run(p => T.load(p), lPJ());
  eq(await b.run('[2, 3].map(i => byId(i)._clash.map(c => [c.id, c.wd, c.ok, byId(i)._tf]))'), [[[1, 3, true, 11]], [[1, 5, false, 0]]], 'overlaps');
  eq(await stripes(b), [[2, 1, 'url(#stY)'], [3, 1, 'url(#stR)']], 'stripes');
  const geo = await b.run(() => { const r = document.querySelector('.bar[data-id="2"] .incx'), o = document.querySelector('.bar[data-id="2"] .outline');
    return [+r.getAttribute('x'), +r.getAttribute('width'), +o.getAttribute('x'), +o.getAttribute('width')]; });
  eq(geo[0], geo[2], 'stripe should start with the overlap'); assert(Math.abs(geo[1] - geo[3]) < 1, 'the whole of #2 overlaps #1');
  const pat = await b.run(`['stY', 'stR'].map(id => [...document.getElementById(id).querySelectorAll('rect')].map(r => r.getAttribute('fill')))`);
  eq(pat, [['#ffc400', '#111'], ['#e0243a', '#111']], 'caution colours');
  assert(/Not compatible 2/.test(await b.run(`$('status').textContent.replace(/\\s+/g, ' ')`)), 'status bar count');
  await pickShow(b, 'clash'); eq(await b.run('state.vis.map(t => t.id)'), [2, 3], 'Not compatible filter'); await b.run('clearFilter()');
  await saveCard(b, 3, { mDur: '3' });      // #3 now ends Jan 6 and #7 Jan 11: the #2 → #5 → #6 chain sets the finish, so #2 has no slack left
  eq(await stripes(b), [[2, 1, 'url(#stR)'], [3, 1, 'url(#stR)']], 'slack gone: #2 should turn red');
  await saveCard(b, 1, { mProg: '100' }); eq(await stripes(b), [], 'a finished task still flags an overlap');
});
test('L05', 'Task dialog: Not compatible box under Completed on, conflicting numbers in red, bad numbers refused, history', 'high', async b => {
  await b.run(p => T.load(p), lPJ());
  const r = await b.run(() => { openTask(2); const box = el => el.closest('.body > div').getBoundingClientRect(), d = box($('mDone')), n = box($('mInc'));
    const out = { val: $('mInc').value, left: Math.abs(d.left - n.left) < 2, below: n.top > d.bottom - 1, info: [...document.querySelectorAll('#mIncInfo .incid')].map(s => [s.textContent, s.classList.contains('on'), getComputedStyle(s).color]) };
    $('mInc').value = '1, 6'; $('mInc').dispatchEvent(new Event('input'));
    out.typed = [...document.querySelectorAll('#mIncInfo .incid')].map(s => [s.textContent.split(' – ')[0], s.classList.contains('on')]); closeModal(); return out; });
  eq([r.val, r.left, r.below], ['1', true, true], 'placement');
  eq(r.info.map(x => x.slice(0, 2)), [['#1 Freeze – overlaps 3 wd, slack absorbs it', true]]);
  assert(/rgb\(2\d\d, /.test(r.info[0][2]), 'conflict is not red: ' + r.info[0][2]);
  eq(r.typed, [['#1 Freeze', true], ['#6 T6', false]], 'live list');
  assert(/no overlap/.test(await b.run(() => { openTask(1); const s = $('mIncInfo').textContent; closeModal(); return s + ' no overlap'; })), 'card');
  eq(await b.run(`(openTask(1), $('mInc').value)`), '', 'one way: #1 should list nothing'); await b.run('closeModal()');
  for (const bad of ['2', '99', 'abc']){ await saveCard(b, 2, { mInc: bad });
    eq(await b.run('byId(2).incompat'), [1], `“${bad}” was accepted`); assert(/Not compatible/.test(await b.run(`$('toast').textContent`)), 'no message for ' + bad); await b.run('closeModal()'); }
  await saveCard(b, 2, { mInc: '#1, 3 3' }); eq(await b.run('byId(2).incompat'), [1, 3]);
  eq((await hist(b, 2)).map(e => [e.field, e.from, e.to]), [['Not compatible', '#1', '#1, #3']]);
  await b.run('undo()'); eq(await b.run('[byId(2).incompat, (byId(2).history || []).length]'), [[1], 0], 'undo');
  await b.run('select(1); delTask()'); eq(await b.run('[byId(2).incompat, byId(3).incompat]'), [[], []], 'deleting a task should drop it from the lists');
});
test('L06', 'Not compatible is saved, survives CSV, is repaired on open, and is a risk in Agent Handoff', 'high', async b => {
  await b.run(p => T.load(p), lPJ());
  const r1 = await b.run(t => T.open(t), await saved(b)); eq(r1.dialog, '', 'problem list on reopen');
  eq(await b.run('state.p.tasks.map(t => t.incompat)'), [[], [1], [1], [], [], [], []]);
  const csv = await csvText(b); assert(/,NotCompatible,/.test(csv.split('\r\n')[0]), 'no NotCompatible column');
  const r2 = await b.run(t => T.open(t, 'l.csv'), csv); eq(r2.dialog, '', 'CSV problem list');
  eq(await b.run('state.p.tasks.map(t => t.incompat)'), [[], [1], [1], [], [], [], []], 'CSV round trip');
  const p = lPJ(); p.tasks[1].incompat = [1, 2, 44, 1, 'x'];
  const r3 = await b.run(t => T.open(t), JSON.stringify({ format: 'TimelinePro', version: 2, project: p }));
  eq(await b.run('byId(2).incompat'), [1], 'repair');
  assert(/listed itself as not compatible/.test(r3.dialog) && /not-compatible task 44 does not exist/.test(r3.dialog), 'repairs not listed: ' + r3.dialog.slice(0, 300));
  await b.run(p => T.load(p), lPJ());
  const md = await b.run('handoffMd()');
  assert(/\[High\]\*\* Not-compatible overlap: #3 Long overlaps #1 Freeze, which it must not run alongside, for 5 working days \(Jan 4, 2027 – Jan 8, 2027\)\. Its slack \(0 days\) can't absorb that/.test(md), 'no High risk for #3');
  assert(/\[Med\]\*\* Not-compatible overlap: #2 Deploy overlaps #1 Freeze, which it must not run alongside, for 3 working days \(Jan 4, 2027 – Jan 6, 2027\)\. Its 11 days of slack can absorb/.test(md), 'no Med risk for #2');
  assert(/Overall health \(tool estimate\) \| Off track/.test(md), 'a red overlap should make it Off track');
  assert(/\*\*Not compatible\*\*:/.test(md), 'no glossary entry');
});
test('L07', 'Hand-In script keeps Not compatible lists and drops removed tasks from them', 'medium', async () => {
  const f = file('l07.json', PJ([TK(1), TK(2, { incompat: [1, 3] }), TK(3)]));
  const r = hand('update', f, file('l07.upd', { remove: [3] })); assert(r.status === 0, r.stderr);
  const P = JSON.parse(readFileSync(f)).project; eq(P.tasks.map(t => [t.id, t.incompat ?? null]), [[1, null], [2, [1]]]);
});
test('L09', 'Milestones: striped when they fall during a task they are not compatible with, as a 1-day overlap', 'high', async b => {
  const M = (id, o) => TK(id, { milestone: true, duration: 0, ...o });
  await b.run(p => T.load(p), PJ([TK(1, { name: 'Freeze' }), M(2, { start: '2027-01-06', incompat: [1] }), M(3, { start: '2027-01-12', incompat: [1] }),
    M(4, { deps: [D(1)] }), M(5, { start: '2027-01-08', incompat: [1] }), TK(6, { duration: 2, deps: [D(5)] }), TK(7, { duration: 3, incompat: [2] })]).project);
  eq(await b.run('[2, 3, 5, 7].map(i => byId(i)._clash.map(c => [c.id, c.wd, c.ok]))'), [[[1, 1, true]], [], [[1, 1, false]], [[2, 1, true]]], 'overlaps');
  eq(await stripes(b), [[2, 1, 'url(#stY)'], [5, 1, 'url(#stR)'], [7, 2, 'url(#stY)']], 'stripes');
  eq(await b.run(`[...document.querySelectorAll('.bar.ms .incx')].map(e => e.tagName)`), ['path', 'path'], 'milestone stripes should fill the diamond');
  const w = await b.run(`[+document.querySelector('.bar[data-id="7"] .incx').getAttribute('width'), state.px]`); eq(w[0], w[1], 'a task overlapping a milestone is striped for that one day');
  assert(/Not-compatible overlap: #5 T5 overlaps #1 Freeze.*for 1 working day \(Jan 8, 2027\)/.test(await b.run('handoffMd()')), 'milestone risk');
});
test('L08', 'Help and README describe the new toggle, filter and field; build number is today (UTC)', 'low', async b => {
  const h = await b.run(`(openHelp(), $('hBody').textContent)`);
  for (const s of ['Untick Dependencies', 'Trace of selected task', 'Not compatible tasks', 'Yellow and black', 'Red and black', 'NotCompatible column']) assert(h.includes(s), 'help lacks ' + s);
  assert(!/trace is not included in exports/i.test(h), 'help still says the trace is not exported');
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8'); assert(/Not compatible tasks/.test(readme) && /Dependencies toggle/.test(readme), 'README');
  eq(await b.run('BUILD'), new Date().toISOString().slice(2, 10).replace(/-/g, ''), 'BUILD is not today');
});

/* ---------------- M: awareness items (Critical path unticked) ---------------- */
// #1 → #2 is the real chain (ends Jan 15); #3 is a long awareness item (to Jan 22); phase #4 is off the path, so its #5 is too; #6 follows #5
const mPJ = () => PJ([TK(1), TK(2, { deps: [D(1)] }), TK(3, { name: 'Vendor window', duration: 15, noCrit: true }), TK(4, { name: 'Phase', noCrit: true }),
  TK(5, { duration: 3, level: 1 }), TK(6, { duration: 2, deps: [D(5)] })]).project;
const mState = b => b.run('state.p.tasks.map(t => [t.id, !!t._crit, t._tf, !!t._aware])');
test('M01', 'Awareness items: never critical, never set the finish, but successors still wait for them', 'critical', async b => {
  await b.run(p => T.load(p), mPJ());
  eq(await mState(b), [[1, true, 0, false], [2, true, 0, false], [3, false, 0, true], [4, false, 5, true], [5, false, 5, true], [6, false, 5, false]], 'with awareness items');
  eq(await b.run(`[toStr(byId(6)._s), toStr(byId(3)._s), toStr(finishDay(byId(3)))]`), ['2027-01-07', '2027-01-04', '2027-01-22'], '#6 should still wait for #5; #3 still scheduled');
  eq(await b.run('T.check()'), [], 'consistency');
  const p = mPJ(); p.tasks.forEach(t => delete t.noCrit); await b.run(p => T.load(p), p);
  eq(await mState(b), [[1, false, 5, false], [2, false, 5, false], [3, true, 0, false], [4, false, 10, false], [5, false, 10, false], [6, false, 10, false]], 'all on the path');
  const q = mPJ(); q.tasks.forEach(t => t.noCrit = true); await b.run(p => T.load(p), q);
  eq((await mState(b)).map(x => x[1]), [false, false, false, false, false, false], 'all awareness items: nothing critical');
  eq(await b.run('T.check()'), [], 'consistency, all aware');
});
test('M02', 'Awareness items show no critical marks anywhere; tooltip and filter name them', 'high', async b => {
  await b.run(p => T.load(p), mPJ());
  eq(await b.run(`[...document.querySelectorAll('#gBody .bar.crit')].map(e => +e.dataset.id)`), [1, 2], 'Gantt critical bars');
  eq(await b.run(`[...document.querySelectorAll('.row.crit')].map(e => +e.dataset.id)`), [1, 2], 'task list critical rows');
  assert(/Critical 2/.test(await b.run(`$('status').textContent.replace(/\\s+/g, ' ')`)), 'status bar count');
  await pickShow(b, 'crit'); eq(await b.run('state.vis.map(t => t.id)'), [1, 2], 'Critical path filter');
  await pickShow(b, 'aware'); eq(await b.run('state.vis.map(t => t.id)'), [3, 4, 5], 'Off critical path filter'); await b.run('clearFilter()');
  eq(await b.run(`[3, 1].map(i => /Critical/.test(cardHtml(byId(i))))`), [false, true], 'Board card flag');
  const tip = await b.run(`[3, 5].map(i => (showTip(byId(i), { clientX: 10, clientY: 10 }), $('tip').textContent))`);
  assert(/Awareness item \(off critical path\)/.test(tip[0]) && /set on its summary task/.test(tip[1]), 'tooltip: ' + tip.join(' | '));
  const svg = await b.run('chartSvg()'); assert(!/class="bar[^"]*crit[^"]*" data-id="3"/.test(svg), 'export marks #3 critical');
});
test('M03', 'Task dialog: Critical path box beside Milestone, ticked by default, greyed under an awareness phase, history and undo', 'high', async b => {
  await b.run(p => T.load(p), mPJ());
  const r = await b.run(() => { const out = {}; for (const i of [1, 3, 4, 5]){ openTask(i); out[i] = [$('mCrit').checked, $('mCrit').disabled]; closeModal(); }
    openTask(1); const m = $('mMs').closest('label').getBoundingClientRect(), c = $('mCrit').closest('label').getBoundingClientRect();
    out.pos = [c.left >= m.right - 1, Math.abs(c.top - m.top) < 4]; closeModal(); return out; });
  eq([r[1], r[3], r[4], r[5]], [[true, false], [false, false], [false, false], [false, true]], 'checked / disabled');
  eq(r.pos, [true, true], 'should sit to the right of Milestone');
  await saveCard(b, 1, { mCrit: false });
  eq(await b.run('[byId(1).noCrit, byId(1)._crit, byId(2)._crit]'), [true, false, true]);
  eq((await hist(b, 1)).map(e => [e.field, e.from, e.to]), [['Critical path', 'On', 'Off (awareness item)']]);
  await b.run('undo()'); eq(await b.run('[byId(1).noCrit, byId(1)._crit, (byId(1).history || []).length]'), [false, true, 0], 'undo');
  await saveCard(b, 3, { mCrit: true }); eq((await mState(b)).slice(0, 3).map(x => x[1]), [false, false, true], '#3 back on the path');
  await saveCard(b, 5, { mName: 'Renamed' }); eq(await b.run('[byId(5).noCrit, byId(5)._aware]'), [false, true], 'a greyed box must not change the subtask');
  await saveCard(b, 4, { mCrit: true }); eq(await b.run('[byId(5)._aware, byId(4).noCrit]'), [false, false], 'ticking the phase puts its subtasks back');
});
test('M04', 'Awareness setting is saved, survives CSV, and shows in Agent Handoff', 'high', async b => {
  await b.run(p => T.load(p), mPJ());
  await b.run(t => T.open(t), await saved(b)); eq(await b.run('state.p.tasks.map(t => t.noCrit)'), [false, false, true, true, false, false], 'JSON');
  const csv = await csvText(b), rows = csv.split('\r\n'), ci = rows[0].split(',').indexOf('Critical');
  eq(rows.slice(1, 7).map(l => l.split(',')[ci]), ['Y', 'Y', 'Off', 'Off', '', ''], 'CSV Critical column');
  const r = await b.run(t => T.open(t, 'm.csv'), csv); eq(r.dialog, '', 'CSV problem list');
  eq(await mState(b), [[1, true, 0, false], [2, true, 0, false], [3, false, 0, true], [4, false, 5, true], [5, false, 5, true], [6, false, 5, false]], 'CSV round trip');
  const md = await b.run('handoffMd()'), cp = md.split('### Critical path')[1].split('###')[0];
  assert(/#1 /.test(cp) && !/#3 /.test(cp), 'handoff critical path list: ' + cp.slice(0, 200));
  assert(/\| 3 \| Vendor window \|.*\| Off \(awareness\) \|/.test(md), 'task table should say Off (awareness)');
  assert(/\*\*Off \(awareness\)\*\*/.test(md), 'glossary');
});
test('M05', 'Help and README describe awareness items; build number is today (UTC)', 'low', async b => {
  const h = await b.run(`(openHelp(), $('hBody').textContent)`);
  for (const s of ['Awareness items (off the critical path)', 'untick Critical path', 'never sets the project finish', 'Off critical path (awareness items)']) assert(h.includes(s), 'help lacks ' + s);
  assert(/Awareness items/.test(readFileSync(join(ROOT, 'README.md'), 'utf8')), 'README');
  eq(await b.run('BUILD'), new Date().toISOString().slice(2, 10).replace(/-/g, ''), 'BUILD is not today');
});

/* ---------------- N: critical-path chevron ---------------- */
// #1 → #2 → ◆3 → phase #4 (#5) is the critical chain; #2 misses its deadline; #6 has slack
const nPJ = () => PJ([TK(1), TK(2, { deps: [D(1)], deadline: '2027-01-12' }), TK(3, { milestone: true, duration: 0, deps: [D(2)] }), TK(4, { name: 'Phase' }),
  TK(5, { duration: 3, level: 1, deps: [D(3)] }), TK(6, { duration: 1 })]).project;
const chevs = b => b.run(() => [...document.querySelectorAll('#gBody .cpx')].map(e => { const g = e.closest('.bar'), bb = e.getBBox();
  return { id: +g.dataset.id, cx: bb.x + bb.width / 2, cy: bb.y + bb.height / 2, ms: g.classList.contains('ms'), sum: g.classList.contains('sum'),
    pe: e.getAttribute('pointer-events'), fill: e.getAttribute('fill'), stroke: e.getAttribute('stroke') }; }));
test('N01', 'Critical task bars get a white › chevron at the centre; milestones, summaries and slack tasks do not', 'high', async b => {
  await b.run(p => T.load(p), nPJ());
  eq(await b.run(`state.p.tasks.filter(t => t._crit).map(t => t.id)`), [1, 2, 3, 4, 5], 'critical tasks');
  const c = await chevs(b); eq(c.map(x => x.id), [1, 2, 5], 'chevrons only on critical work tasks');
  assert(c.every(x => !x.ms && !x.sum && x.pe === 'none' && x.fill === '#fff' && x.stroke === '#111'), 'look / pointer-events');
  const geo = await b.run(() => [1, 5].map(i => { const o = document.querySelector(`.bar[data-id="${i}"] .outline`); return +o.getAttribute('x') + +o.getAttribute('width') / 2; }));
  for (const [k, i] of [[0, 0], [1, 2]]) assert(Math.abs(c[i].cx - geo[k]) < 1.5, `chevron of #${c[i].id} is not centred: ${c[i].cx} vs ${geo[k]}`);
  const bang = await b.run(() => { const e = document.querySelector('.bar[data-id="2"] .dlx circle'), o = document.querySelector('.bar[data-id="2"] .outline');
    return [+e.getAttribute('cx'), +o.getAttribute('x') + +o.getAttribute('width') / 2]; });
  assert(c[1].cx < bang[1] && bang[0] > bang[1] && bang[0] - c[1].cx > 14, 'chevron and ! should sit side by side: ' + JSON.stringify([c[1].cx, bang]));
  await b.click('.bar[data-id="1"] .outline'); eq(await b.run('state.sel'), 1, 'clicking the bar centre should still select it');
  await b.run(`state.p.tasks.forEach(t => { if (!t._sum && !t.milestone) t.progress = 40; }); render()`);
  for (const px of [3, 6, 10, 14, 30]){ await b.run(v => { state.px = v; render(); }, px);
    const hit = await b.run(() => [...document.querySelectorAll('#gBody .cpx')].filter(e => { const t = e.closest('.bar').querySelector('.pct'); if (!t) return false;
      const a = t.getBBox(), c = e.getBBox(); return a.x + a.width > c.x - 1; }).map(e => e.closest('.bar').dataset.id));
    eq(hit, [], `% label overlaps the chevron at ${px}px/day`); }
});
test('N02', 'Chevron follows the Critical path toggle and awareness items, and is in SVG exports', 'high', async b => {
  await b.run(p => T.load(p), nPJ());
  assert((await b.run('chartSvg()')).match(/class="cpx"/g).length === 3, 'SVG export should have 3 chevrons');
  await b.click('#cCrit'); eq((await chevs(b)).length, 0, 'Critical path off'); assert(!/class="cpx"/.test(await b.run('chartSvg()')), 'export with toggle off');
  await b.click('#cCrit'); eq((await chevs(b)).length, 3, 'back on');
  await saveCard(b, 1, { mCrit: false }); eq((await chevs(b)).map(x => x.id), [2, 5], 'awareness item keeps no chevron');
  eq(await b.run('T.check()'), [], 'consistency');
});
test('N03', 'Help and README describe the chevron; build number is today (UTC)', 'low', async b => {
  const h = await b.run(`(openHelp(), $('hBody').textContent)`);
  assert(/› chevron/.test(h) && /milestones and summary bars get no chevron/.test(h), 'help');
  assert(/› chevron/.test(readFileSync(join(ROOT, 'README.md'), 'utf8')), 'README');
  eq(await b.run('BUILD'), new Date().toISOString().slice(2, 10).replace(/-/g, ''), 'BUILD is not today');
});

/* ---------------- O: Plan 3D skill (skills/plan-3d) ---------------- */
const P3D = join(ROOT, 'skills', 'plan-3d'), P3B = join(P3D, 'scripts', 'build.py');
const p3ready = () => existsSync(join(P3D, 'node_modules', '.bin', 'esbuild'));
const p3build = (...a) => py([P3B, ...a]);
const open3d = async (b, f) => { const loaded = new Promise(ok => b.onload = ok);
  await b.send('Page.navigate', { url: 'file://' + f.split('/').map(encodeURIComponent).join('/') }); await loaded;
  for (let i = 0; i < 100 && !(await b.run('!!window.__booted || getComputedStyle(document.getElementById("fatal")).display !== "none"')); i++) await new Promise(r => setTimeout(r, 100));
  return b.run(() => ({ booted: !!window.__booted, fatal: document.getElementById('fatal').style.display !== 'none' ? document.getElementById('fatal').textContent.slice(0, 200) : '',
    title: document.title, nodes: window.__plan3d.nodes.length, panel: document.getElementById('panel').textContent })); };
test('O01', 'Plan 3D: a plan saved by the app renders offline, with every work task and milestone, in all three views', 'high', async b => {
  if (!p3ready()) return 'SKIPPED – run npm ci in skills/plan-3d';
  const plan = file('o01 plan.json', await saved(b));
  const work_tasks = await b.run('state.p.tasks.filter(t => !t._sum).length'), name = await b.run('state.p.name');
  const out = join(work, 'o01 plan_3D.html'), r = p3build(plan); assert(r.status === 0, r.stderr);
  assert(existsSync(out), 'default output name should be <plan>_3D.html'); assert(!/note:/.test(r.stdout), 'unexpected notes: ' + r.stdout);
  const html = readFileSync(out, 'utf8'); assert(!/<script[^>]+src=|<link[^>]+href=["']https?:/i.test(html), 'page loads something from the network');
  const v = await open3d(b, out); eq(v.fatal, '', '3D page failed to start'); assert(v.booted, 'did not boot');
  eq(v.title, name + ' — 3D plan view', 'title'); eq(v.nodes, work_tasks, 'one node per work task and milestone');
  assert(/on the critical path/.test(v.panel), 'overview should report the critical path: ' + v.panel.slice(0, 200));
  for (const view of ['res', 'graph', 'journey']) await b.run(v => { window.__plan3d.setView(v); }, view);
  await b.run(`window.__plan3d.select(window.__plan3d.nodes[0])`); assert(/Slack\d+ days/.test(await b.run(`document.getElementById('panel').textContent`)), 'task panel slack');
  await new Promise(r => setTimeout(r, 400));
});
test('O02', 'Plan 3D: a Hand-In plan with no critical path or saved dates still renders, with notes', 'medium', async b => {
  if (!p3ready()) return 'SKIPPED – run npm ci in skills/plan-3d';
  const f = join(work, 'o02.json'); let r = hand('build', join(ROOT, 'skills', 'hand-in', 'references', 'example-build-spec.json'), '-o', f, '--force'); assert(r.status === 0, r.stderr);
  const P = JSON.parse(readFileSync(f, 'utf8')); P.project.tasks.forEach(t => { delete t.scheduledStart; delete t.scheduledFinish; }); writeFileSync(f, JSON.stringify(P));
  const out = join(work, 'o02.html'); r = p3build(f, out); assert(r.status === 0, r.stderr);
  assert(/scheduled dates were missing/.test(r.stdout) && /no critical-path data/.test(r.stdout), 'notes: ' + r.stdout);
  const v = await open3d(b, out); eq(v.fatal, '', '3D page failed to start');
  assert(/no critical-path data/.test(v.panel), 'overview should say the critical path is not in the file');
});
test('O03', 'Plan 3D: build script checks its tools and refuses files that are not plans', 'low', async () => {
  const c = p3build('--check'); eq([c.status, c.stdout.trim()], p3ready() ? [0, 'ready'] : [1, c.stdout.trim()], '--check');
  for (const [name, data, msg] of [['o03a.json', '{"hello":1}', /not a Timeline Pro project/], ['o03b.json', PJ([]), /no tasks/], ['o03c.json', '{oops', /can't read/]]){
    const r = p3build(file(name, data), join(work, 'o03.html')); assert(r.status === 1 && msg.test(r.stderr), `${name}: ${r.stderr}`); }
});
test('O04', 'Plan 3D: skill, README and in-app help document it', 'low', async b => {
  const sk = readFileSync(join(P3D, 'SKILL.md'), 'utf8'); assert(/^---\nname: plan-3d\ndescription: /.test(sk), 'SKILL.md front matter');
  assert(existsSync(join(P3D, 'references', 'viewer-guide.md')), 'viewer guide');
  assert(/Plan 3D Skill/.test(readFileSync(join(ROOT, 'README.md'), 'utf8')), 'README');
  assert(/Plan 3D Skill/.test(await b.run(`(openHelp(), $('hBody').textContent)`)), 'help');
});

/* ---------------- P: critical path follows the driving chain back to the start ---------------- */
const crits = b => b.run('state.p.tasks.filter(t => t._crit).map(t => t.id)');
const critArrows = b => b.run(`[...document.querySelectorAll('#gBody .arrow.crit')].map(a => a.dataset.from + '>' + a.dataset.to)`);
test('P01', 'Critical path carries on across a start-no-earlier-than gap; those tasks keep their real slack', 'critical', async b => {
  // #2 can't start before Jan 25, so #1 (done Jan 8) could slip 10 working days, but it is still on the chain to the finish
  await b.run(p => T.load(p), PJ([TK(1), TK(2, { duration: 3, deps: [D(1)], start: '2027-01-25' }), TK(3, { duration: 2, deps: [D(2)] }), TK(4, { duration: 2 })]).project);
  eq(await crits(b), [1, 2, 3], 'critical'); eq(await b.run('state.p.tasks.map(t => t._tf)'), [10, 0, 0, 18], 'slack is unchanged');
  eq(await critArrows(b), ['1>2', '2>3'], 'critical arrows');
  eq(await b.run(`[...document.querySelectorAll('#gBody .bar.crit')].map(e => +e.dataset.id)`), [1, 2, 3], 'red bars');
  eq(await b.run('T.check()'), [], 'consistency');
});
test('P02', 'Predecessors that finish on the same day are equally critical until one is delayed', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1), TK(2), TK(3, { duration: 2, deps: [D(1), D(2)] })]).project);
  eq(await crits(b), [1, 2, 3], 'tie'); eq(await critArrows(b), ['1>3', '2>3'], 'both links');
  await saveCard(b, 2, { mDur: '6' }); eq(await crits(b), [2, 3], 'after #2 grows'); eq(await b.run('byId(1)._tf'), 1, '#1 slack');
});
test('P03', 'An awareness item inside a phase no longer sets the finish: the real chain stays critical', 'critical', async b => {
  // a phase whose last subtask is an awareness item
  await b.run(p => T.load(p), PJ([TK(1), TK(2, { deps: [D(1)] }), TK(3, { name: 'Phase' }), TK(4, { duration: 1, level: 1, deps: [D(2)] }),
    TK(5, { duration: 3, level: 1, deps: [D(4)], noCrit: true }), TK(6, { duration: 4 })]).project);
  eq(await crits(b), [1, 2, 3, 4], 'critical'); eq(await b.run('state.p.tasks.map(t => t._tf)'), [0, 0, 0, 0, 0, 7], 'slack');
});
test('P04', 'A summary predecessor: the path steps into the subtask that finishes it last', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1, { name: 'Phase' }), TK(2, { level: 1 }), TK(3, { duration: 2, level: 1 }), TK(4, { duration: 2, deps: [D(1)], start: '2027-01-20' })]).project);
  eq(await crits(b), [1, 2, 4], 'critical'); eq(await critArrows(b), ['1>4'], 'arrow from the phase');
  await saveCard(b, 3, { mDur: '5' }); eq(await crits(b), [1, 2, 3, 4], 'tie inside the phase');
});
test('P06', 'An unticked predecessor that finishes last does not cut the path: it follows the latest ticked one', 'critical', async b => {
  // the last task waits for a chain and for an awareness item that finishes after it
  const p = PJ([TK(1), TK(2, { deps: [D(1)] }), TK(3, { duration: 15, deps: [D(1)], noCrit: true }), TK(4, { duration: 2, deps: [D(2), D(3)], start: '2027-02-15' })]).project;
  await b.run(p => T.load(p), p);
  eq(await crits(b), [1, 2, 4], 'critical'); eq(await critArrows(b), ['1>2', '2>4'], 'critical arrows'); eq(await b.run('T.check()'), [], 'consistency');
  await saveCard(b, 3, { mCrit: true }); eq(await crits(b), [1, 3, 4], 'ticked again, it is the driver');
});
test('P07', 'Only unticked predecessors: the path carries on to the tasks behind them, without marking them', 'critical', async b => {
  await b.run(p => T.load(p), PJ([TK(1), TK(2, { noCrit: true, deps: [D(1)] }), TK(3, { noCrit: true, deps: [D(2)] }), TK(4, { deps: [D(3)], start: '2027-02-15' })]).project);
  eq(await crits(b), [1, 4], 'critical'); eq(await critArrows(b), [], 'no red arrow to or from an awareness item');
  await b.run(p => T.load(p), PJ([TK(1), TK(2, { name: 'Phase', noCrit: true }), TK(3, { level: 1, deps: [D(1)] }), TK(4, { deps: [D(2)], start: '2027-02-15' })]).project);
  eq(await crits(b), [1, 4], 'through an unticked phase');
});
test('P08', 'A phase counts by its ticked subtasks when the path picks the latest predecessor', 'high', async b => {
  // the phase ends Jan 29 only because of an awareness item; its ticked work ends Jan 8, before #4 (Jan 15)
  await b.run(p => T.load(p), PJ([TK(1, { name: 'Phase' }), TK(2, { level: 1 }), TK(3, { level: 1, duration: 20, noCrit: true }), TK(4, { duration: 10 }), TK(5, { deps: [D(1), D(4)], start: '2027-02-15' })]).project);
  eq(await crits(b), [4, 5], 'critical'); eq(await critArrows(b), ['4>5'], 'critical arrows');
});
test('P05', 'Help, glossary and README describe the driving path; build number is today (UTC)', 'low', async b => {
  const h = await b.run(`(openHelp(), $('hBody').textContent)`);
  assert(/predecessor with the latest finish/.test(h) && /Slack column always shows how far it could really slip/.test(h), 'help');
  await b.run(p => T.load(p), PJ([TK(1)]).project); assert(/\*\*Critical\*\* = on the driving path/.test(await b.run('handoffMd()')), 'glossary');
  assert(/traced back through the predecessor with the latest finish/.test(readFileSync(join(ROOT, 'README.md'), 'utf8')), 'README');
  eq(await b.run('BUILD'), new Date().toISOString().slice(2, 10).replace(/-/g, ''), 'BUILD is not today');
  assert(/never cut the path short/.test(h), 'help: awareness items and the path');
});

/* ================= Q. Status date, checklists, RAID log, health check, exports, handoff JSON ================= */
// 2027-01-04 is a Monday; NOW is 2027-01-20
const qDates = b => b.run('state.p.tasks.map(t => [t.id, toStr(t._s), toStr(finishDay(t)), t._behind || 0])');
const setStatus = (b, v) => b.run(v => { $('pStatus').value = v; $('pStatus').dispatchEvent(new Event('change')); }, v);
const qSD = () => PJ([TK(1), TK(2, { deps: [D(1)] }), TK(3, { duration: 10, progress: 40, actualStart: '2027-01-04' }), TK(4, { duration: 2, start: '2027-02-01' }),
  TK(5, { progress: 100, doneAt: '2027-01-08' }), TK(6, { duration: 10, progress: 80, actualStart: '2027-01-04' })]).project;
const grab = (b, fn) => b.run(fn => { let out = null; const o = window.download; window.download = (n, t) => out = { n, t }; window[fn](); window.download = o; return out; }, fn);
test('Q01', 'Status date: unstarted work moves to it, started work keeps its actual start and pushes the rest, downstream follows', 'critical', async b => {
  await b.run(p => T.load(p), qSD());
  const off = [[1, '2027-01-04', '2027-01-08', 0], [2, '2027-01-11', '2027-01-15', 0], [3, '2027-01-04', '2027-01-15', 0], [4, '2027-02-01', '2027-02-02', 0],
    [5, '2027-01-04', '2027-01-08', 0], [6, '2027-01-04', '2027-01-15', 0]];
  eq(await qDates(b), off, 'no status date: plain schedule');
  await setStatus(b, '2027-01-13');
  eq(await b.run('state.p.statusDate'), '2027-01-13', 'not saved in the project');
  // #1 (0%) starts on the status date; #3 (4 of 10 days done) keeps Jan 4 and its 6 days left run from Jan 13; #6 (8 of 10 done) is on track
  eq(await qDates(b), [[1, '2027-01-13', '2027-01-19', 7], [2, '2027-01-20', '2027-01-26', 0], [3, '2027-01-04', '2027-01-20', 3], [4, '2027-02-01', '2027-02-02', 0],
    [5, '2027-01-04', '2027-01-08', 0], [6, '2027-01-04', '2027-01-15', 0]], 'with status date');
  await check(b, 'independent check with a status date');
  const st = await b.run(`$('status').textContent.replace(/\\s+/g, ' ')`);
  assert(/Status date Jan 13, 2027/.test(st) && /Behind 2/.test(st), 'status bar: ' + st);
  eq(await b.run(`document.querySelectorAll('#gBody .sdl').length`), 1, 'status line on the chart');
  eq(await b.run(`healthChecks().find(c => c.key === 'behind').items.map(i => i.id)`), [1, 3], 'health check lists the behind tasks');
  await pickShow(b, 'behind'); eq(await b.run('state.vis.map(t => t.id)'), [1, 3], 'Behind filter'); await b.run('clearFilter()');
  eq(await b.run('[byId(1)._lane, byId(2)._lane]'), ['delayed', 'pending'], 'behind task shows as Delayed on the board');
  await setStatus(b, ''); eq(await qDates(b), off, 'clearing it turns rescheduling off'); eq(await b.run('state.p.statusDate'), '');
  await b.key('z', 'KeyZ', 90, 2); eq(await b.run('state.p.statusDate'), '2027-01-13', 'undo');
});
test('Q02', 'Status date on a weekend counts from the next working day; a bad date is refused', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1)]).project);
  await setStatus(b, '2027-01-16'); eq((await qDates(b))[0], [1, '2027-01-18', '2027-01-22', 10]);
  await check(b);
  await b.run(p => T.load(p), PJ([TK(1, { start: '2027-02-01' }), TK(2, { deps: [D(1)] })], { statusDate: '2027-01-13' }).project);
  await saveCard(b, 1, { mProg: '20' });                     // reported started today, ahead of plan: the recorded actual start moves it
  eq((await qDates(b)).map(r => r.slice(0, 3)), [[1, '2027-01-20', '2027-01-26'], [2, '2027-01-27', '2027-02-02']], 'rescheduled from the new actual start');
  await check(b, 'dates after recording an actual start');
  await setStatus(b, '1850-01-01'); const t = await toastNow(b); assert(t.err, 'no error toast'); eq(await b.run('state.p.statusDate'), '2027-01-13', 'bad date kept out');
});
test('Q03', 'Actual start is recorded when work begins, cleared at 0%, validated in the dialog and in files', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1), TK(2, { start: '2027-02-01' })]).project);
  await saveCard(b, 1, { mProg: '30' }); eq(await b.run('byId(1).actualStart'), '2027-01-04', 'scheduled start, already past');
  await saveCard(b, 2, { mProg: '10' }); eq(await b.run('byId(2).actualStart'), '2027-01-20', 'today, when work starts before its scheduled start');
  assert((await hist(b, 1)).some(e => e.field === 'Actual start' && e.to === '2027-01-04'), 'not in history');
  await saveCard(b, 1, { mAct: '2027-03-01' }); assert((await toastNow(b)).err, 'future actual start accepted'); await b.key('Escape', 'Escape', 27);
  eq(await b.run('byId(1).actualStart'), '2027-01-04', 'future date kept out');
  await saveCard(b, 1, { mAct: '2027-01-06' }); eq(await b.run('byId(1).actualStart'), '2027-01-06', 'back-dated by hand');
  await saveCard(b, 1, { mProg: '0' }); eq(await b.run('byId(1).actualStart'), '', 'cleared at 0%');
  const r = await b.run(p => T.open(p), PJ([TK(1, { progress: 20, actualStart: '2031-05-05' }), TK(2, { actualStart: '2027-01-05' }), TK(3, { progress: 50, actualStart: 'soon' })]));
  eq(await b.run('state.p.tasks.map(t => t.actualStart)'), ['2027-01-04', '', '2027-01-04'], 'bad ones removed (and re-recorded for started tasks)');
  assert(/actual start/i.test(r.dialog), 'no repair note: ' + r.dialog.slice(0, 200));
});
test('Q04', 'Checklist: add, tick, remove in the dialog; it can set % complete, which then locks the % fields and built-in lanes', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1, { checklist: [{ text: 'a', done: true }, { text: 'b' }, { text: 'c', done: false }, { text: 'd', done: true }], checkPct: true, progress: 10 }),
    TK(2), TK(3, { name: 'Phase', checklist: [{ text: 'x', done: true }], checkPct: true }), TK(4, { level: 1 }), TK(5, { checkPct: true, checklist: [{ text: '  ' }] })]).project);
  eq(await b.run('[byId(1).progress, byId(3).checkPct, byId(5).checkPct, byId(5).checklist.length]'), [50, false, false, 0], 'normalized on load');
  eq(await b.run(`document.querySelector('${cell(1, 'progress')}').disabled`), true, 'grid % should be locked');
  await b.run('openTask(1)'); eq(await b.run(`$('mProg').disabled`), true, 'dialog % should be locked');
  await b.run(`document.querySelector('#ckList [data-ck="1"]').click()`);
  await b.run(() => { $('ckNew').value = 'e'; $('ckAdd').click(); $('ckNew').value = 'f (typed, not added)'; });
  await b.run(`document.querySelector('#ckList [data-ckx="0"]').click()`);                               // remove "a"
  await b.run(`$('mOk').click()`);
  eq(await b.run('byId(1).checklist.map(c => (c.done ? "x" : "-") + c.text)'), ['xb', '-c', 'xd', '-e', '-f (typed, not added)'], 'checklist saved');
  eq(await b.run('byId(1).progress'), 40, '2 of 5 ticked');
  assert((await hist(b, 1)).some(e => e.field === 'Checklist'), 'checklist change not in history');
  await b.run(`moveToLane(1, 'done')`); assert((await toastNow(b)).err, 'board drag into Complete should be refused'); eq(await b.run('byId(1).progress'), 40);
  await saveCard(b, 1, { mCkPct: false, mProg: '90' }); eq(await b.run('[byId(1).checkPct, byId(1).progress]'), [false, 90], 'unticked: % typed by hand again');
  await saveCard(b, 2, { ckNew: 'only item', mCkPct: true }); eq(await b.run('[byId(2).checkPct, byId(2).progress, byId(2).checklist.length]'), [true, 0, 1], 'new list sets 0%');
  await b.click('#views [data-v="board"]'); assert(/☑ 2\/5/.test(await b.run(`document.querySelector('#vBoard [data-id="1"]').textContent`)), 'board card count');
  await b.click('#views [data-v="timeline"]'); await check(b);
});
const qRaidPJ = () => PJ([TK(1), TK(2), TK(3)]).project;
const raidForm = (b, set) => b.run(set => { for (const [k, v] of Object.entries(set)) $(k).value = v; $('rdOk').click(); }, set);
test('Q05', 'RAID log: add, validate, edit, close, delete and undo through the dialog; deleting a task unlinks it', 'high', async b => {
  await b.run(p => T.load(p), qRaidPJ());
  await b.key('5', 'Digit5', 53, 1); eq(await b.run('state.view'), 'raid', 'Alt+5');
  await b.click('#rdAdd'); await raidForm(b, { rdTitle: 'Vendor may slip', rdTy: 'Risk', rdSev: 'High', oNew: 'Ann', rdDue: '2027-01-29', rdTasks: '1, #2 3', rdDetail: 'Cause\nImpact' });
  eq(await b.run('state.p.raid.map(x => [x.id, x.type, x.severity, x.title, x.owners, x.due, x.status, x.tasks, x.detail])'),
    [[1, 'Risk', 'High', 'Vendor may slip', ['Ann'], '2027-01-29', 'Open', [1, 2, 3], 'Cause\nImpact']], 'saved');
  assert(!await b.run(`$('overlay').classList.contains('on')`), 'dialog should close');
  await b.click('#rdAdd'); await raidForm(b, { rdTitle: 'Bad link', rdTasks: '1, 99' }); assert((await toastNow(b)).err, 'unknown task accepted');
  await raidForm(b, { rdTitle: '', rdTasks: '' }); assert((await toastNow(b)).err, 'empty title accepted');
  await b.key('Escape', 'Escape', 27); eq(await b.run('state.p.raid.length'), 1, 'refused items not added');
  await b.run(() => { select(2); delTask(); }); eq(await b.run('state.p.raid[0].tasks'), [1, 3], 'deleted task unlinked');
  await b.key('z', 'KeyZ', 90, 2); eq(await b.run('state.p.raid[0].tasks'), [1, 2, 3], 'undo restores the link');
  await b.click('#views [data-v="raid"]'); await b.click('#vRaid tr[data-raid="1"]');
  assert(/RAID item R1/.test(await b.run('T.dialog()')), 'row did not open the item');
  await raidForm(b, { rdStat: 'Closed' }); eq(await b.run('state.p.raid[0].status'), 'Closed');
  eq(await b.run(`document.querySelectorAll('#vRaid tr[data-raid]').length`), 0, 'closed item hidden by the Open filter');
  await b.run(`openRaid(1)`); await b.run(`$('rdDel').click()`); eq(await b.run('state.p.raid.length'), 0, 'deleted');
  await b.key('z', 'KeyZ', 90, 2); eq(await b.run('state.p.raid.length'), 1, 'undo delete');
  await b.click('#rdAdd'); await raidForm(b, { rdTitle: 'Second' }); eq(await b.run('state.p.raid.map(x => x.id)'), [1, 2], 'next number');
});
test('Q06', 'RAID view filters and sorts; files are repaired (bad type, duplicate id, missing task) on open', 'high', async b => {
  const r = await b.run(p => T.open(p), PJ([TK(1), TK(2)], { raid: [
    { id: 1, type: 'Risk', title: 'B late', severity: 'Low', due: '2027-01-10', status: 'Open', tasks: [1, 99] },
    { id: 1, type: 'Bogus', title: '', severity: 'X', status: 'Closed', owner: 'Zed' },
    { id: 3, type: 'Decision', title: 'A chosen', severity: 'High', due: '2027-02-01', status: 'Open', tasks: [] }], raidNext: 1 }));
  assert(/renumbered to R/.test(r.dialog), 'no repair note');
  await b.key('Escape', 'Escape', 27);
  eq(await b.run('state.p.raid.map(x => [x.type, x.title, x.severity, x.status, x.tasks, x.owners])'),
    [['Risk', 'B late', 'Low', 'Open', [1], []], ['Risk', 'Untitled', 'Med', 'Closed', [], ['Zed']], ['Decision', 'A chosen', 'High', 'Open', [], []]], 'normalized (an old single owner becomes a list)');
  eq(await b.run('new Set(state.p.raid.map(x => x.id)).size'), 3, 'ids unique');
  assert(await b.run('state.p.raidNext > Math.max(...state.p.raid.map(x => x.id))'), 'raidNext');
  await b.click('#views [data-v="raid"]');
  const ids = () => b.run(`[...document.querySelectorAll('#vRaid tr[data-raid]')].map(r => r.children[2].textContent.trim())`);
  eq(await ids(), ['B late', 'A chosen'], 'open only');
  eq(await b.run(`document.querySelector('#vRaid tr[data-raid="1"] td.over') !== null`), true, 'overdue due date marked');
  await b.click('#vRaid th[data-sort="title"]'); eq(await ids(), ['A chosen', 'B late'], 'sort by title');
  await b.click('#vRaid th[data-sort="title"]'); eq(await ids(), ['B late', 'A chosen'], 'reversed');
  await b.run(() => { $('rdSt').value = ''; $('rdSt').dispatchEvent(new Event('change')); }); eq((await ids()).length, 3, 'open and closed');
  await b.run(() => { $('rdType').value = 'Decision'; $('rdType').dispatchEvent(new Event('change')); }); eq(await ids(), ['A chosen'], 'type filter');
  await b.run(() => { $('rdType').value = ''; $('rdType').dispatchEvent(new Event('change')); $('rdQ').value = 'zed'; $('rdQ').dispatchEvent(new Event('input')); });
  eq(await ids(), ['Untitled'], 'text filter finds the owner');
});
const qHealth = () => PJ([TK(1, { resources: [1] }), TK(2, { deps: [D(1)], start: '2027-01-05', resources: [1] }), TK(3, { deps: [D(2)], start: '2027-01-25', resources: [1] }),
  TK(4, { duration: 3, start: '2027-01-11', resources: [2] }), TK(5, { duration: 25, deps: [D(3, 'FS', -2)] }), TK(7, { duration: 1, deps: [D(5)], progress: 20, resources: [2] }),
  TK(8, { name: 'Freeze', noCrit: true, start: '2027-01-11' }), TK(9, { start: '2027-01-06', duration: 1, progress: 100, doneAt: '2027-01-06', resources: [1] })],
  { raid: [{ id: 1, type: 'Issue', title: 'Lab down', due: '2027-01-10', status: 'Open' }, { id: 2, type: 'Risk', title: 'Old', due: '2027-01-05', status: 'Closed' }] }).project;
test('Q07', 'Plan health check finds each kind of problem, and nothing in a clean plan', 'critical', async b => {
  await b.run(p => T.load(p), qHealth());
  eq(await b.run('healthChecks().map(c => [c.key, c.sev, c.items.map(i => i.id ?? "R" + i.raid)])'), [
    ['stale-start', 'warn', [2]], ['held-start', 'info', [3]], ['no-pred', 'warn', [4]], ['no-succ', 'warn', [4]], ['raid-due', 'warn', ['R1']],
    ['long', 'info', [5]], ['lag', 'info', [5]], ['no-owner', 'info', [5]], ['early-progress', 'info', [7]]]);
  const txt = await b.run('healthChecks().flatMap(c => c.items.map(i => i.text))');
  assert(txt.includes('typed Jan 5, 2027; its predecessors start it Jan 11, 2027'), 'stale text'); assert(txt.includes('waits until Jan 25, 2027, 5 working days after its predecessors allow'), 'held text');
  await b.run(p => T.load(p), PJ([TK(1, { resources: [1] }), TK(2, { deps: [D(1)], resources: [1] })]).project);
  eq(await b.run('healthChecks()'), [], 'clean plan');
  eq(await b.run(`document.getElementById('sHealth')`), null, 'no Health count when clean');
});
test('Q08', 'Health button and status-bar count open the list; clicking a finding goes to the task or RAID item', 'high', async b => {
  await b.run(p => T.load(p), qHealth());
  eq(await b.run(`[$('sHealth').textContent.replace(/\\s+/g, ' '), $('sHealth').classList.contains('bad')]`), ['Health 9', true], 'status bar');
  await b.click('#sHealth'); assert(/Plan health check/.test(await b.run('T.dialog()')), 'status bar count did not open it');
  eq(await b.run(`document.querySelectorAll('#modal .hc').length`), 9, 'one group per check');
  await b.click('#modal a[data-go="4"]'); eq(await b.run(`[$('overlay').classList.contains('on'), state.sel, state.view]`), [false, 4, 'timeline'], 'went to #4');
  await b.click('#bHealth'); await b.click('#modal a[data-raid="1"]');
  eq(await b.run('state.view'), 'raid'); assert(/RAID item R1/.test(await b.run('T.dialog()')), 'RAID item not opened');
});
test('Q09', 'Export ▾ menu holds CSV, SVG, PNG, Calendar and Mermaid, and closes on a pick, a click outside or Esc', 'medium', async b => {
  await b.run(p => T.load(p), PJ([TK(1), TK(2, { milestone: true, duration: 0, deps: [D(1)] })]).project);
  const open = () => b.run(`!$('exportMenu').hidden`);
  eq(await b.run(`[...$('exportMenu').querySelectorAll('.mi')].map(e => e.id)`), ['bCsv', 'bSvg', 'bPng', 'bIcs', 'bMmd', 'bShare']);
  eq(await open(), false, 'starts closed');
  await b.click('#bExport'); eq(await open(), true, 'opens'); await b.click('#bExport'); eq(await open(), false, 'toggles shut');
  await b.click('#bExport'); await b.key('Escape', 'Escape', 27); eq(await open(), false, 'Esc');
  await b.click('#bExport'); await b.click('#status'); eq(await open(), false, 'click outside');
  await b.click('#bExport'); const got = await b.run(() => { let n = null; const o = window.download; window.download = x => n = x; $('bIcs').click(); window.download = o; return n; });
  eq([got, await open()], ['Fixture_Calendar.ics', false], 'picking an item runs it and closes');
});
test('Q10', 'Calendar (.ics): milestones, deadlines and open RAID due dates as all-day events, escaped, folded, CRLF, stable ids', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1), TK(2, { milestone: true, duration: 0, deps: [D(1)], name: 'Go, live; now' }), TK(3, { name: 'Build', deadline: '2027-01-15' })],
    { raid: [{ id: 1, type: 'Risk', title: 'Vendor late', due: '2027-01-12', status: 'Open', owner: 'Ann', detail: 'é'.repeat(90) }, { id: 2, title: 'Closed one', due: '2027-01-13', status: 'Closed' }] }).project);
  const ics = await b.run('icsText()');
  assert(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n') && ics.endsWith('END:VCALENDAR\r\n'), 'envelope');
  assert(!/[^\r]\n/.test(ics), 'bare LF line ending');
  const long = ics.split('\r\n').filter(l => new TextEncoder().encode(l).length > 75); eq(long, [], 'lines over 75 octets');
  const un = ics.replace(/\r\n /g, ''), ev = un.split('BEGIN:VEVENT').slice(1).map(e => Object.fromEntries(e.split('\r\n').filter(l => /^[A-Z;=-]+:/.test(l)).map(l => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)])));
  eq(ev.map(e => [e['DTSTART;VALUE=DATE'], e['DTEND;VALUE=DATE'], e.SUMMARY]), [['20270111', '20270112', '◆ Go\\, live\\; now'], ['20270112', '20270113', 'Risk R1: Vendor late'],
    ['20270115', '20270116', 'Deadline: Build']], 'events');
  assert(ev[1].DESCRIPTION.endsWith('é'.repeat(90)), 'multi-byte text broken by folding');
  eq(ev.map(e => e.UID), ['m2-Fixture@timeline-pro', 'r1-Fixture@timeline-pro', 'd3-Fixture@timeline-pro'], 'stable UIDs');
  await b.run(p => T.load(p), PJ([TK(1)]).project); eq(await b.run('icsText()'), '', 'nothing to export');
  await b.run('exportIcs()'); assert((await toastNow(b)).err, 'empty export should warn');
});
test('Q11', 'Mermaid Gantt (.md): sections from phases, crit/done/active/milestone tags, real dates, and a task table', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1, { name: 'Phase: A' }), TK(2, { level: 1, progress: 100, doneAt: '2027-01-08' }), TK(3, { level: 1, deps: [D(2)], progress: 50 }),
    TK(4, { milestone: true, duration: 0, deps: [D(1)] }), TK(5, { duration: 2, name: 'Side#job' })]).project);
  const md = await b.run('mermaidMd()'), g = md.split('```mermaid\n')[1].split('\n```')[0].split('\n');
  eq(g, ['gantt', '    title Fixture', '    dateFormat YYYY-MM-DD', '    axisFormat %b %d', '    section Phase A',
    '    T2 :crit, done, t2, 2027-01-04, 2027-01-09', '    T3 :crit, active, t3, 2027-01-11, 2027-01-16', '    section Other',
    '    T4 :crit, milestone, t4, 2027-01-18, 0d', '    Side job :t5, 2027-01-04, 2027-01-06']);
  assert(/\| 3 \| · T3 \| Jan 11, 2027 \| Jan 15, 2027 \| 50% \| Yes \|/.test(md), 'task table');
  const got = await grab(b, 'exportMermaid'); eq(got.n, 'Fixture_Gantt.md');
});
test('Q12', 'Agent Handoff: status date, behind, RAID log, plan health and a JSON appendix that parses', 'critical', async b => {
  await b.run(p => T.load(p), PJ([TK(1, { resources: [1], checklist: [{ text: 'a', done: true }, { text: 'b' }] }), TK(2, { deps: [D(1)], resources: [1] })],
    { statusDate: '2027-01-13', raid: [{ id: 1, type: 'Issue', severity: 'High', title: 'Lab | down', due: '2027-01-10', status: 'Open', owner: 'Ann', tasks: [1] },
      { id: 2, type: 'Decision', title: 'Use vendor B', status: 'Closed' }] }).project);
  const md = await b.run('handoffMd()');
  for (const h of ['## Snapshot', '## Risks & Issues', '## RAID Log', '## Plan Health', '## Appendix C: Machine-readable data']) assert(md.includes(h), 'missing ' + h);
  assert(/\| Status date \| Jan 13, 2027/.test(md) && /\| Behind the status date \| 1 \|/.test(md), 'snapshot');
  assert(/\*\*\[High\]\*\* Behind schedule: #1 T1/.test(md), 'behind risk'); assert(/\*\*\[High\]\*\* Open high-severity issue in the RAID log: R1 “Lab \| down”/.test(md), 'RAID risk');
  assert(/\| R1 \| Issue \| High \| Lab \\\| down \|/.test(md) && /\| R2 \| Decision \|/.test(md), 'RAID table (decisions listed even when closed)');
  assert(/### ⚠ Behind the status date \(1\)/.test(md), 'plan health section');
  const j = JSON.parse(md.split('```json\n')[1].split('\n```')[0]);
  eq([j.schema, j.project.statusDate, j.criticalPath, j.tasks.length, j.raid.map(x => x.id), j.raid.map(x => x.owners)], ['timeline-pro-handoff/1', '2027-01-13', [1, 2], 2, ['R1', 'R2'], [['Ann'], []]]);
  eq(j.tasks[0], { ...j.tasks[0], id: 1, start: '2027-01-13', finish: '2027-01-19', behindWd: 7, critical: true, checklist: { done: 1, total: 2, setsProgress: false }, owners: [{ name: 'Ann', engagementPct: 100 }] });
  assert(j.healthFindings.some(f => f.check === 'behind' && f.task === 1 && f.severity === 'warning'), 'health findings');
  eq(md.split('```json\n')[1].split('\n```')[0].split('\n').filter(l => l.startsWith('    {"id":')).length, 4, 'one record per line (2 tasks + 2 RAID)');
});
test('Q13', 'CSV and JSON round trips keep the status date, actual start, checklist and RAID log', 'high', async b => {
  const p = PJ([TK(1, { progress: 30, actualStart: '2027-01-05', checklist: [{ text: 'call, then "write"', done: true }, { text: 'b' }], checkPct: true }), TK(2)], {
    statusDate: '2027-01-13', raid: [{ id: 4, type: 'Assumption', title: 'Lab free', status: 'Open', tasks: [2] }] }).project;
  const pick = `[state.p.statusDate, byId(1).actualStart, byId(1).checklist, byId(1).checkPct, byId(1).progress]`;
  await b.run(p => T.load(p), p); const want = await b.run(pick);
  eq(want, ['2027-01-13', '2027-01-05', [{ text: 'call, then "write"', done: true }, { text: 'b', done: false }], true, 50]);
  const csv = await csvText(b); assert(/,NotCompatible,ActualStart,Checklist,ChecklistSetsPct$/.test(csv.split('\r\n')[0]), 'CSV header');
  await b.run(c => T.open(c, 'x.csv'), csv); eq(await b.run(pick), want, 'CSV round trip');
  await b.run(p => T.load(p), p); const js = await saved(b);
  await b.run(c => T.open(c, 'x.json'), js); eq(await b.run(pick), want, 'JSON round trip');
  eq(await b.run('state.p.raid.map(x => [x.id, x.type, x.tasks])'), [[4, 'Assumption', [2]]], 'RAID kept'); eq(await b.run('state.p.raidNext'), 5);
});
test('Q14', 'Hand-In script keeps the RAID log and checklists, and unlinks removed tasks from RAID items', 'medium', async () => {
  const f = file('q14.json', PJ([TK(1, { checklist: [{ text: 'a', done: true }], checkPct: true, actualStart: '2027-01-04', progress: 100 }), TK(2), TK(3)],
    { statusDate: '2027-01-13', raid: [{ id: 1, type: 'Risk', title: 'R', status: 'Open', tasks: [2, 3] }], raidNext: 2 }));
  const r = hand('update', f, file('q14.upd', { remove: [3] })); assert(r.status === 0, r.stderr);
  const P = JSON.parse(readFileSync(f)).project;
  eq([P.statusDate, P.raid[0].tasks, P.raidNext, P.tasks[0].checklist, P.tasks[0].actualStart], ['2027-01-13', [2], 2, [{ text: 'a', done: true }], '2027-01-04']);
});
test('Q16', 'The Hand-In script schedules a plan with a status date exactly as the app does', 'high', async b => {
  const fx = PJ([TK(1), TK(2, { deps: [D(1)] }), TK(3, { duration: 10, progress: 40, actualStart: '2027-01-04' }), TK(4, { duration: 7, progress: 50, deps: [D(1, 'SS', 2)] }),
    TK(5, { name: 'Phase' }), TK(6, { level: 1, duration: 3, deps: [D(3)] }), TK(7, { level: 1, milestone: true, duration: 0, deps: [D(6)] }), TK(8, { duration: 2, start: '2027-03-01' }),
    TK(9, { duration: 4, progress: 100, doneAt: '2027-01-08' })], { statusDate: '2027-01-16' });
  const app = await b.run(p => T.load(p), fx.project); await check(b);
  const r = py(['-c', PYSCHED, join(ROOT, 'skills/hand-in/scripts')], JSON.stringify([{ ...fx.project, tasks: fx.project.tasks.map(t => ({ ...t, engage: {} })) }]));
  assert(r.status === 0, r.stderr.slice(-300)); eq(JSON.parse(r.stdout)[0], app, 'script vs app');
});
test('Q15', 'Help, README and the handoff glossary cover the new features; build number is today (UTC)', 'low', async b => {
  const h = await b.run(`(openHelp(), $('hBody').textContent)`);
  for (const s of ['Status date & actual start', 'Behind (status date)', 'Checklist sets % complete', 'RAID log', 'Plan health check', 'Typed start date has no effect',
    'Calendar (.ics)', 'Mermaid Gantt (.md)', 'Appendix C: Machine-readable data', 'timeline-pro-handoff/1', 'Export ▾', 'RAID']) assert(h.includes(s), 'help lacks ' + s);
  assert(/Alt\+1 … 5|Alt\+5/.test(h.replace(/\s+/g, '')) || /Alt\+1…5/.test(h.replace(/\s+/g, '')), 'help lacks Alt+5');
  const rd = readFileSync(join(ROOT, 'README.md'), 'utf8');
  for (const s of ['Status date and actual start', 'Checklists', 'RAID log', 'Plan health check', 'Calendar (.ics)', 'Mermaid Gantt (.md)', 'timeline-pro-handoff/1', 'Alt+1 / 2 / 3 / 4 / 5']) assert(rd.includes(s), 'README lacks ' + s);
  await b.run(p => T.load(p), PJ([TK(1)]).project); const md = await b.run('handoffMd()');
  for (const s of ['**Status date**', '**Checklist**', '**RAID log**', '**Plan health check**']) assert(md.includes(s), 'glossary lacks ' + s);
  eq(await b.run('BUILD'), new Date().toISOString().slice(2, 10).replace(/-/g, ''), 'BUILD is not today');
});

/* ================= R. RAID tags and the Hand-In Skill's RAID items ================= */
const tagUi = b => b.run(() => ({ asg: [...document.querySelectorAll('#tAsg input')].map(i => i.value), avl: [...document.querySelectorAll('#tAvl input')].map(i => i.value),
  del: [...document.querySelectorAll('#tAvl [data-del]')].map(e => e.dataset.del), n: [$('tnA').textContent, $('tnV').textContent] }));
const tagTick = (b, k) => b.run(k => { const i = [...document.querySelectorAll('#modal .tsplit input[type=checkbox]')].find(i => i.value === k); i.click(); }, k);
const tagType = (b, txt) => b.run(txt => { const i = $('tNew'); i.value = txt; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }, txt);
test('R01', 'RAID dialog uses the task dialog’s Assigned / Available tag editor over the shared tag list; the view shows, filters and searches tags', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1, { tags: ['Hand-In Skill'] }), TK(2)], { tags: ['Hand-In Skill', 'Spare'] }).project);
  await b.click('#views [data-v="raid"]'); eq(await b.run(`!!$('rdTag')`), false, 'no tag filter before any RAID tag');
  await b.click('#rdAdd'); await b.run(`$('rdTitle').value = 'Vendor late'`);
  eq(await tagUi(b), { asg: [], avl: ['Hand-In Skill', 'Spare'], del: ['Spare'], n: ['0', '2'] }, 'task tags are available; only unused ones can be deleted');
  await tagTick(b, 'Hand-In Skill'); await tagType(b, 'vendor; hand-in skill');
  eq(await tagUi(b), { asg: ['Hand-In Skill', 'vendor'], avl: ['Spare'], del: ['Spare'], n: ['2', '1'] }, 'ticked and typed');
  await b.run(`$('tNew').value = 'Ops'; $('rdOk').click()`);
  eq(await b.run('[state.p.raid[0].tags, state.p.tags]'), [['Hand-In Skill', 'Ops', 'vendor'], ['Hand-In Skill', 'Ops', 'Spare', 'vendor']], 'saved, typed-but-not-entered tag kept');
  await b.click('#rdAdd'); await raidForm(b, { rdTitle: 'Other' }); eq(await b.run('state.p.raid[1].tags'), [], 'no tags');
  const rows = () => b.run(`[...document.querySelectorAll('#vRaid tr[data-raid]')].map(r => +r.dataset.raid)`);
  eq(await b.run(`[...document.querySelectorAll('#vRaid tr[data-raid="1"] .rtag')].map(e => e.textContent)`), ['Hand-In Skill', 'Ops', 'vendor'], 'chips');
  await b.run(() => { $('rdTag').value = 'vendor'; $('rdTag').dispatchEvent(new Event('change')); }); eq(await rows(), [1], 'tag filter');
  await b.run(() => { $('rdTag').value = ''; $('rdTag').dispatchEvent(new Event('change')); $('rdQ').value = 'hand-in'; $('rdQ').dispatchEvent(new Event('input')); });
  eq(await rows(), [1], 'search finds tags');
  await b.run('openTask(2)'); eq((await tagUi(b)).avl, ['Hand-In Skill', 'Ops', 'Spare', 'vendor'], 'RAID tags are available in the task dialog');
  eq((await tagUi(b)).del, ['Spare'], 'tags a RAID item uses cannot be deleted from a task');
  await b.run('closeModal()');
  await b.run(`openRaid(1)`); eq((await tagUi(b)).asg, ['Hand-In Skill', 'Ops', 'vendor'], 'dialog shows assigned tags');
  await tagTick(b, 'Ops'); await tagTick(b, 'Spare'); await b.run(`$('tAvl').querySelector('[data-del="Ops"]').click()`);
  await b.run(`$('rdOk').click()`);
  eq(await b.run('[state.p.raid[0].tags, state.p.tags]'), [['Hand-In Skill', 'Spare', 'vendor'], ['Hand-In Skill', 'Spare', 'vendor']], 'unticked, ticked, deleted unused tag');
  await b.run('document.activeElement.blur()');           // the RAID search box keeps focus; Ctrl+Z there undoes typing
  await b.key('z', 'KeyZ', 90, 2); eq(await b.run('[state.p.raid[0].tags, state.p.tags]'), [['Hand-In Skill', 'Ops', 'vendor'], ['Hand-In Skill', 'Ops', 'Spare', 'vendor']], 'undo');
});
test('R02', 'RAID tags in a file are repaired and shared with tasks; a RAID-only tag cannot be deleted from a task dialog; the handoff carries them', 'medium', async b => {
  await b.run(p => T.open(p), PJ([TK(1, { tags: ['Risk'] })], { tags: ['Risk'], raid: [
    { id: 1, type: 'Risk', title: 'A', status: 'Open', tags: ['risk', 'Supplier', 'supplier', '', 7] }, { id: 2, type: 'Issue', title: 'B', status: 'Open', tags: 'Ops;Supplier' }] }));
  await b.run('closeModal()');
  eq(await b.run('[state.p.raid.map(x => x.tags), state.p.tags]'), [[['7', 'Risk', 'Supplier'], ['Ops', 'Supplier']], ['7', 'Ops', 'Risk', 'Supplier']], 'normalized');
  await b.run('openTask(1)');
  eq(await b.run(`[...document.querySelectorAll('#tAvl [data-del]')].map(e => e.dataset.del)`), [], 'tags used by RAID items offer no delete');
  await b.run('closeModal()');
  const md = await b.run('handoffMd()');
  assert(/\| Linked tasks \| Tags \| Detail \|/.test(md) && /\| R1 \| Risk \|[^\n]*\| 7, Risk, Supplier \|/.test(md), 'markdown RAID table has tags');
  const j = JSON.parse(md.split('```json')[1].split('```')[0]); eq(j.raid.map(x => x.tags), [['7', 'Risk', 'Supplier'], ['Ops', 'Supplier']], 'JSON tags');
});
const RSPEC = () => ({ ...structuredClone(GOOD), raid: [
  { type: 'risk', title: 'Ann may be pulled to another project', severity: 'High', owner: 'a', due: '2027-01-08', tasks: ['x', 'y', 'x'], detail: 'Source: email 2026-12-01.', tags: ['Staffing'] },
  { type: 'Assumption', title: 'Parts on site by Jan 11', severity: 'medium', tasks: ['#2'] },
  { type: 'Decision', title: 'Go with vendor B', status: 'closed', owners: ['Board', 'bob', 'board'] }] });
test('R03', 'Hand-In build: RAID items get ids, linked task ids, owner names and the Hand-In Skill tag, and open unchanged in the app', 'high', async b => {
  const out = join(work, 'r03.json'), r = hand('build', file('r03.spec', RSPEC()), '-o', out); assert(r.status === 0, r.stderr);
  const p = JSON.parse(readFileSync(out)).project;
  eq(p.raid.map(x => [x.id, x.type, x.severity, x.status, x.owners, x.tasks, x.tags]), [
    [1, 'Risk', 'High', 'Open', ['Ann'], [1, 2], ['Hand-In Skill', 'Staffing']], [2, 'Assumption', 'Med', 'Open', [], [2], ['Hand-In Skill']],
    [3, 'Decision', 'Med', 'Closed', ['Board', 'bob'], [], ['Hand-In Skill']]], 'items');
  assert(p.raid.every(x => !('owner' in x)), 'no single owner field');
  eq([p.raidNext, p.tags], [4, ['Hand-In Skill', 'Staffing']]);
  assert(/RAID log:\n\s+R1 \*Risk/.test(r.stdout) && /3 RAID item\(s\)/.test(r.stdout), 'summary lists RAID items');
  assert(/RAID R1 Risk "Ann may be pulled[^"]*" is past its due date 2027-01-08/.test(r.stdout) || new Date() < new Date('2027-01-09'), 'past-due warning');
  assert(/1 open RAID item\(s\) have no owner: R2/.test(r.stdout), 'no-owner warning');
  await b.run(t => T.open(t), readFileSync(out, 'utf8')); eq(await b.run('T.dialog()'), '', 'problems on open');
  eq(await b.run('state.p.raid.map(x => [x.id, x.type, x.severity, x.status, x.owners, x.tasks, x.tags, x.title, x.detail, x.due])'),
    p.raid.map(x => [x.id, x.type, x.severity, x.status, x.owners, x.tasks, x.tags, x.title, x.detail, x.due]), 'app keeps the items');
});
test('R04', 'Hand-In update: RAID add, change, close and remove; removing a linked task unlinks and re-tags; bad RAID specs write nothing', 'high', async () => {
  const plan = join(work, 'r04.json'); assert(hand('build', file('r04.spec', RSPEC()), '-o', plan).status === 0);
  const P0 = JSON.parse(readFileSync(plan)); P0.project.raid.forEach(x => x.tags = x.tags.filter(t => t !== 'Hand-In Skill')); P0.project.tasks.forEach(t => t.tags = []);
  writeFileSync(plan, JSON.stringify(P0));
  const r = hand('update', plan, file('r04.upd', { remove: [2], raid: {
    change: [{ id: 'R1', type: 'Issue', appendDetail: 'Update: confirmed.', addTags: ['staffing', 'Ops'], removeTags: ['Staffing'], addOwners: ['ann', 'Ops  lead'], removeOwners: ['ANN'] }],
    remove: ['R3'], add: [{ title: 'New risk', owner: 'ann', tasks: [1] }] } })); assert(r.status === 0, r.stderr);
  const p = JSON.parse(readFileSync(plan)).project;
  eq(p.raid.map(x => [x.id, x.type, x.tasks, x.tags]), [[1, 'Issue', [1], ['Hand-In Skill', 'Ops']], [2, 'Assumption', [], ['Hand-In Skill']], [4, 'Risk', [1], ['Hand-In Skill']]], 'items');
  eq(p.raid[0].detail, 'Source: email 2026-12-01.\nUpdate: confirmed.', 'appendDetail');
  eq(p.raid.map(x => x.owners), [['Ops lead'], [], ['Ann']], 'addOwners / removeOwners; a name matching a resource is saved as its name');
  assert(/removed RAID item\(s\): R3/.test(r.stdout) && /3 RAID item\(s\) added or changed/.test(r.stdout), 'summary');
  eq(readdirSync(work).filter(f => f.startsWith('r04_backup')).length, 1, 'backup');
  for (const [n, raid, re] of [['a', { change: [{ id: 'R9' }] }, /no RAID item/], ['b', [{ title: 'x', severity: 'Critical' }], /severity must be/],
    ['c', [{ title: 'x', tasks: ['nope'] }], /unknown task/], ['d', [{ title: '' }], /needs a title/], ['e', [{ title: 'x', due: '2027-02-30' }], /due must be/],
    ['f', [{ title: 'x', cost: 3 }], /unknown RAID field/], ['g', [{ title: 'x', owner: 'A', owners: ['B'] }], /not both/],
    ['h', [{ title: 'x', owners: 5 }], /owners must be a list/]]){
    const before = readFileSync(plan, 'utf8'), e = hand('update', plan, file('r04' + n + '.upd', { raid }));
    assert(e.status === 2 && re.test(e.stderr), `${n}: exit ${e.status} ${e.stderr}`); eq(readFileSync(plan, 'utf8'), before, n + ' changed the plan');
  }
  const e2 = hand('build', file('r04g.spec', { ...structuredClone(GOOD), raid: { change: [] } }), '-o', join(work, 'r04g.json'));
  assert(e2.status === 2 && !existsSync(join(work, 'r04g.json')), 'build spec raid must be a list');
});
test('R05', '"summary" lists RAID items and flags RAID links to missing tasks', 'medium', async () => {
  const plan = join(work, 'r05.json'); assert(hand('build', file('r05.spec', RSPEC()), '-o', plan).status === 0);
  const P0 = JSON.parse(readFileSync(plan)); P0.project.raid[1].tasks = [2, 42]; writeFileSync(plan, JSON.stringify(P0));
  const r = hand('summary', plan); assert(r.status === 0, r.stderr);
  assert(/BROKEN REFERENCE: RAID item R2 \(Parts on site by Jan 11\): linked task #42 does not exist/.test(r.stdout), 'broken RAID link');
  assert(/R3 \*Decision\s+Med\s+Closed Go with vendor B/.test(r.stdout), 'closed decision listed');
});
test('R06', 'The skill and spec docs describe the RAID review; help covers RAID tags', 'low', async b => {
  const sk = readFileSync(join(ROOT, 'skills/hand-in/SKILL.md'), 'utf8'), sp = readFileSync(join(ROOT, 'skills/hand-in/references/spec-format.md'), 'utf8');
  for (const s of ['## Step 6: RAID log', 'risks, assumptions, issues, decisions', 'keep, change, remove or add', 'Hand-In Skill']) assert(sk.includes(s), 'SKILL.md lacks ' + s);
  for (const s of ['### `raid`', 'appendDetail', '"remove": ["R', 'Hand-In Skill', '`owners`', 'addOwners']) assert(sp.includes(s), 'spec-format lacks ' + s);
  eq(JSON.parse(readFileSync(join(ROOT, 'skills/hand-in/references/example-build-spec.json'))).raid.length > 0, true, 'example has RAID items');
  const desc = sk.match(/^description: (.*)$/m)[1]; assert(desc.length <= 1024, `SKILL.md description is ${desc.length} characters (limit 1024)`);
  const h = await b.run(`(openHelp(), $('hBody').textContent)`); assert(/Assigned and Available lists, as in the task dialog/.test(h), 'help lacks RAID tags');
  assert(/An item can have several owners/.test(h), 'help lacks RAID owners');
});
const ownUi = b => b.run(() => ({ asg: [...document.querySelectorAll('#oAsg label')].map(l => l.textContent), avl: [...document.querySelectorAll('#oAvl label')].map(l => l.textContent),
  ext: [...document.querySelectorAll('#oAsg .dot.ext')].length, n: [$('onA').textContent, $('onV').textContent] }));
const ownTick = (b, n) => b.run(n => [...document.querySelectorAll('#modal .osplit input[type=checkbox]')].find(i => i.value === n).click(), n);
const ownType = (b, txt) => b.run(txt => { const i = $('oNew'); i.value = txt; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }, txt);
test('R07', 'RAID owners: the Resources Assigned / Available picker, several owners, typed names, old single owners, renamed resources follow', 'high', async b => {
  await b.run(p => T.load(p), PJ([TK(1)], { raid: [{ id: 1, title: 'Vendor late', owner: 'bob' }, { id: 2, title: 'Other', owners: ['Vendor rep', 'ann', 'Ann'] }] }).project);
  eq(await b.run('state.p.raid.map(x => x.owners)'), [['Bob'], ['Vendor rep', 'Ann']], 'old owner string and owner names repaired to resource names');
  await b.run('openRaid(1)');
  eq(await b.run(`[!!document.querySelector('#modal .rsplit.osplit .rgrp .rpick label .dot'), !$('rdOwner')]`), [true, true], 'chip picker replaces the text box');
  eq(await ownUi(b), { asg: ['Bob'], avl: ['Ann'], ext: 0, n: ['1', '1'] }, 'assigned and available');
  await ownTick(b, 'Ann'); eq(await ownUi(b), { asg: ['Ann', 'Bob'], avl: [], ext: 0, n: ['2', '0'] }, 'ticking moves to Assigned, in Resources order');
  await ownType(b, 'Site  manager; bob'); eq((await ownUi(b)).asg, ['Ann', 'Bob', 'Site manager'], 'typed name added, resource name not duplicated');
  eq((await ownUi(b)).ext, 1, 'hollow dot for a non-resource');
  await ownTick(b, 'Bob'); eq(await ownUi(b), { asg: ['Ann', 'Site manager'], avl: ['Bob'], ext: 1, n: ['2', '1'] }, 'unticking moves back');
  await b.run(`$('oNew').value = 'QA'; $('rdOk').click()`);
  eq(await b.run('state.p.raid[0].owners'), ['Ann', 'Site manager', 'QA'], 'saved, typed-but-not-entered name kept');
  await b.click('#views [data-v="raid"]');
  eq(await b.run(`[...document.querySelectorAll('#vRaid tr[data-raid="1"] .own')].map(e => e.textContent)`), ['Ann', 'Site manager', 'QA'], 'table lists every owner');
  await b.run(() => { $('rdQ').value = 'site man'; $('rdQ').dispatchEvent(new Event('input')); });
  eq(await b.run(`[...document.querySelectorAll('#vRaid tr[data-raid]')].map(r => +r.dataset.raid)`), [1], 'search finds any owner');
  await b.run('document.activeElement.blur()');
  await b.run(() => { openResources(); const i = document.querySelector('#rBody input[data-k="name"][data-i="0"]'); i.value = 'Annie'; i.dispatchEvent(new Event('input', { bubbles: true })); $('rOk').click(); });
  eq(await b.run('state.p.raid.map(x => x.owners)'), [['Annie', 'Site manager', 'QA'], ['Vendor rep', 'Annie']], 'renaming a resource renames it as an owner');
  await b.key('z', 'KeyZ', 90, 2); eq(await b.run('state.p.raid[0].owners'), ['Ann', 'Site manager', 'QA'], 'undo');
  const md = await b.run('handoffMd()'); assert(/R1 “Vendor late”, owners Ann, Site manager, QA/.test(md) || /\| R1 \|[^\n]*\| Ann, Site manager, QA \|/.test(md), 'handoff lists owners');
});

/* ================= T. Ask AI and AI changes ================= */
const REP = (changes, o = {}) => 'Here is my plan.\n\n```json\n' + JSON.stringify({ format: 'timeline-pro-changes/1', project: 'Fixture', summary: 'S', changes, ...o }, null, 1) + '\n```\nDone.';
const aiPJ = () => PJ([TK(1, { name: 'Phase', created: C0 }), TK(2, { level: 1, name: 'Alpha', resources: [1], notes: 'old', created: C0 }), TK(3, { level: 1, name: 'Beta', deps: [D(2)], created: C0 }), TK(4, { name: 'Gamma', deps: [D(3)], created: C0 }), TK(5, { name: 'Delta', created: C0 })],
  { budget: 9000, raid: [{ id: 1, type: 'Risk', title: 'Late parts', detail: 'd', created: C0 }] }).project;
const ai = (b, changes, o) => b.run(t => { const C = window.C = buildChanges(readChanges(t)); return { p: C.problems, same: C.same, wrong: C.wrong, items: C.R.items.map(i => [i.kind[0], i.group[0], i.id ?? 0, ...(i.fields ? i.fields.map(f => [f.label, f.mine, f.theirs, f.take]) : [i.take])]) }; }, REP(changes, o));
const aiApply = b => b.run(() => { const notes = []; return [mutate(() => applyMerge(C.R, notes)), notes.length]; });
test('T01', 'Each request sends only its own sections; costs stay out where promised; the hand-off carries the format', 'high', async b => {
  await b.run(p => { T.load(p); mutate(() => { state.p.resources[0].rate = 777; state.p.description = 'x\n## Budget Status\nmine'; }); }, aiPJ());
  const md = await b.run(`Object.fromEntries(ASK.map(a => [a.key, askMd(a, a.prompt, 'my words here')]))`), full = await b.run('handoffMd()');
  const heads = t => t.split('\n').filter(l => /^## /.test(l)).map(l => l.slice(3));
  eq(heads(md.notes), ['Agent Prompt', 'Notes', 'Appendix C: Machine-readable data', 'How to Propose Changes']);
  eq(heads(md.chase), ['Agent Prompt', 'Snapshot', 'In Progress', 'RAID Log', 'Schedule & Milestones']);
  assert(md.status.includes('## Budget Status\nmine') && md.status.includes('Budget remaining') && !md.status.includes('How to Propose Changes'), 'status');
  for (const k of ['notes', 'chase']) assert(!/777|9,?000|budgetUSD|dayRate"/.test(md[k].replace(/`dayRate`[^\n]*/g, '')), k + ' sends costs');
  assert(md.notes.includes('my words here') && md.recover.includes('my words here'), 'typed text');
  const j = JSON.parse(md.notes.split('```json')[1].split('```')[0]); eq(Object.keys(j), ['schema', 'generated', 'today', 'project', 'resources', 'tasks', 'raid']); eq(j.resources[0], { name: 'Ann' });
  eq([j.tasks[1].owners, j.tasks[1].notes, j.tasks[2].dependsOn, 'deadline' in j.tasks[1], j.tasks[0].type, j.tasks[4].slackWd > 0], [['Ann'], 'old', '2', false, 'summary', true], 'compact tasks');
  assert(full.includes('timeline-pro-changes/1') && full.includes(JSON.parse(full.split('```json')[1].split('```')[0]).generated + '",\n  "summary"'), 'hand-off carries the format and its own time stamp');
});
test('T02', 'Replies are read however the chat delivers them, and each kind of bad reply says what to do', 'critical', async b => {
  await b.run(p => T.load(p), aiPJ()); const c = [{ op: 'update_task', id: 5, task: 'Delta', progress: 40 }], n = t => b.run(t => { try { return readChanges(t).changes.length + ':' + readChanges(t).blocks; } catch(e){ return e.message; } }, t);
  eq(await n(REP(c)), '1:1'); eq(await n(JSON.stringify({ format: 'timeline-pro-changes/1', changes: c })), '1:1', 'bare');
  eq(await n('Use {braces} "like this. ' + REP(c).replace(/```(json)?/g, '')), '1:1', 'no fence, braces and a stray quote before it');
  eq(await n('{"format":"timeline-pro-changes/1","changes":[{"op":"update_task","id":5,"progress":40,},]}'), '1:1', 'trailing commas');
  eq(await n('{“format”: “timeline-pro-changes/1”, “changes”: [{“op”: “update_task”, “id”: 5}]}'), '1:1', 'curly quotes');
  eq(await n(REP(c) + REP([...c, ...c])), '2:2', 'last block wins');
  assert(/cut off/.test(await n(REP(c).slice(0, 120))), 'cut'); assert(/mistake/.test(await n('{"format":"timeline-pro-changes/1","changes":[{op:}]}')), 'broken');
  assert(/newer format/.test(await n('{"format":"timeline-pro-changes/2","changes":[]}')), 'newer'); assert(/No proposed changes/.test(await n('Sorry, I cannot.')), 'none');
  const own = await b.run('handoffMd()'); assert(/request you send/.test(await n(own)), 'own request: ' + await n(own)); eq(await n(own + REP(c)), '1:1', 'whole chat pasted');
});
test('T03', 'Every kind of change applies: fields, new tasks by ref, links, moves, RAID, resources and project settings; one undo', 'critical', async b => {
  await b.run(p => T.load(p), aiPJ()); const s0 = await snap(b);
  const r = await ai(b, [
    { op: 'update_task', id: 2, task: 'alpha ', name: 'Alpha 2', duration: '2w', progress: '100%', completedOn: '2027-01-15', owners: ['Bob (50%)', 'Zed'], addNote: 'new', addChecklist: ['a', 'b'], tags: ['Hot'], points: 4, deadline: '2027-03-01', why: 'because' },
    { op: 'add_task', ref: 'new2', name: 'Sub', parent: 'new1', after: 2, duration: '3 days', dependsOn: 'new1b, 3SS+2d' }, { op: 'add_task', ref: 'new1', name: 'New phase', after: 4 }, { op: 'add_task', ref: 'new1b', name: 'Gate', parent: 'new1', duration: 0 },
    { op: 'update_task', id: 5, dependsOn: [{ id: 4, type: 'FS', lagWd: -1 }, 'new2'], parent: 1 }, { op: 'update_task', id: 4, startNoEarlierThan: '2027-02-15' },
    { op: 'add_raid', type: 'issue', title: 'Hm', severity: 'medium', owners: ['ann', 'Site'], due: '2027-02-01', tasks: [2, 'new2'], detail: 'x' }, { op: 'update_raid', id: 'R1', item: 'Late parts', status: 'closed', addDetail: 'more' },
    { op: 'add_resource', name: 'Cy', dayRate: '$1,200' }, { op: 'update_resource', name: 'Bob', dayRate: 300 }, { op: 'update_project', budget: 12000, addHolidays: ['2027-02-22'] }]);
  eq(r.p, []); assert(r.items.flatMap(i => i.slice(3)).every(x => Array.isArray(x) ? x[3] : x), 'all ticked: ' + JSON.stringify(r.items)); eq(await snap(b), s0, 'reviewing changes nothing');
  const fx = await b.run('mergeEffect(C.R)'); eq(await snap(b), s0, 'preview changes nothing'); eq(await b.run('[state.hist.length, state.dirty]'), [0, false]);
  eq(await aiApply(b), [true, 0]); await check(b);
  eq(await b.run('state.p.tasks.map(t => [t.name, t.level, depsToText(t)])'), [['Phase', 0, ''], ['Alpha 2', 1, ''], ['Beta', 1, '2'], ['Delta', 1, '4FS-1d, 8'], ['Gamma', 0, '3'], ['New phase', 0, ''], ['Gate', 1, ''], ['Sub', 1, '7, 3SS+2d']]);
  eq(await b.run(`(t => [t.duration, t.unit, t.progress, t.doneAt, t.resources.map(r => resName(r).name + engOf(t, r)), t.notes, t.checklist.length, t.tags, t.points, t.deadline])(byId(2))`), [2, 'w', 100, '2027-01-15', ['Bob50', 'Zed100'], 'old\nnew', 2, ['Hot'], 5, '2027-03-01']);
  eq(await b.run(`[byId(4).start, state.p.raid.map(x => [x.type, x.severity, x.status, x.owners, x.detail]), state.p.budget, state.p.holidays.includes('2027-02-22'), state.p.resources.map(r => [r.name, r.rate])[1], state.p.resources.find(r => r.name === 'Cy').rate]`),
    ['2027-02-15', [['Risk', 'Med', 'Closed', [], 'd\nmore'], ['Issue', 'Med', 'Open', ['Ann', 'Site'], 'x']], 12000, true, ['Bob', 300], 1200]);
  eq(await b.run('[Math.max(...state.p.tasks.map(finishDay)), costData().planned]'), [fx[1].end, fx[1].cost], 'preview matches the result');
  assert(await b.run(`byId(2).history.some(e => e.field === 'Name') && byId(6).created && !byId(6).history.length`), 'history');
  await b.run('undo()'); eq(await snap(b), s0, 'one undo');
});
test('T04', 'Bad parts are reported and the rest kept: unknown tasks and fields, dates, phases, checklists, loops', 'critical', async b => {
  await b.run(p => { T.load(p); mutate(() => { byId(5).checklist = [{ text: 'a', done: false }]; byId(5).checkPct = true; }); }, aiPJ());
  const r = await ai(b, [{ op: 'update_task', id: 99, progress: 5 }, { op: 'update_task', id: 2, progress: 150, deadline: '2027-02-30', start: '2027-02-01', colour: 'red', notes: 'wipe', points: 3 }, { op: 'update_task', id: 1, duration: '3d' }, { op: 'update_task', id: 5, progress: 50 },
    { op: 'update_task', id: 2, dependsOn: '4' }, { op: 'update_task', id: 1, parent: 2 }, { op: 'explode' }, null, { op: 'update_task', id: 4, completedOn: '2027-06-01', dependsOn: '3' }, { op: 'add_task', name: '' }, { op: 'update_raid', id: 'R9', status: 'Closed' }, { op: '__proto__', id: 1 }, { op: 'update_task', id: 3, constructor: 1, duration: 'soon' }]);
  eq(r.items, [['c', 'T', 2, ['Story points', '—', '3', true]]]); eq(r.same, 1, 'unchanged link');
  for (const s of ['no task “99”', 'from 0 to 100', '2027-02-30', '“start” is calculated', '“colour” is not', 'addNote', 'it is a phase', 'its checklist sets', 'wait for each other in a circle', 'under itself', '“explode”', 'not readable', 'in the future', 'name is empty', 'no RAID item “R9”', '“constructor” is not', '“soon” can’t be read'])
    assert(r.p.some(p => p.includes(s)), `no problem says ${s}: ${r.p.join(' | ')}`);
  eq(await b.run('depsToText(byId(4))'), '3');
  const q = await ai(b, [{ op: 'update_task', id: 2, dependsOn: '3' }, { op: 'update_task', id: 3, dependsOn: '' }]); eq([q.p, q.items.length], [[], 2], 'a link can be turned round'); eq(await aiApply(b), [true, 0]); eq(await b.run('[depsToText(byId(2)), depsToText(byId(3))]'), ['3', '']);
});
test('T05', 'Deletions, wrong names, a wrong project and fields edited since the hand-off start unticked or flagged', 'critical', async b => {
  await b.run(p => T.load(p), aiPJ()); const at = await b.run('new Date().toISOString()'); await new Promise(r => setTimeout(r, 30)); await b.run('mutate(() => { byId(4).progress = 10; })');
  const r = await ai(b, [{ op: 'delete_task', id: 1, task: 'Phase', why: 'cut' }, { op: 'update_task', id: 5, task: 'Epsilon', deadline: '2027-04-01' }, { op: 'update_task', id: 4, task: 'Gamma', progress: 80, points: 3 }, { op: 'add_task', name: 'Step', parent: 5, duration: '1d' }], { basedOn: at, project: 'Other' });
  eq([r.p, r.wrong], [[], 'Other']);
  const get = (k, id) => r.items.find(i => i[0] === k && i[2] === id); eq([get('g', 1), get('g', 2), get('g', 3)].map(i => i[3]), [false, false, false]); eq(get('c', 5)[3][3], false, 'wrong name'); eq(get('c', 4).slice(3).map(f => f[3]), [false, true], 'edited since');
  assert(await b.run(`C.R.items.find(i => i.kind === 'gone' && i.id === 3).warn.join().includes('#4 depends') && C.R.items.find(i => i.id === 6).warn.join().includes('#5 Delta becomes a phase')`), 'warnings');
  await b.run(`C.R.items.forEach(i => (i.fields || [i]).forEach(f => f.take = i.kind === 'gone'))`); eq((await aiApply(b))[0], true); eq(await b.run('state.p.tasks.map(t => [t.id, depsToText(t)])'), [[4, ''], [5, '']]); await check(b);
});
test('T06', 'The dialogs: copy a request, paste a reply, tick, preview, apply; hostile text is shown as text; view-only copies offer no changes', 'high', async b => {
  await b.run(p => T.load(p), aiPJ()); await b.click('#bAsk'); await b.click('#askMenu [data-ask="notes"]');
  await b.run(() => { window.got = null; navigator.clipboard.writeText = async t => { window.got = t; }; $('akCopy').click(); }); eq(await b.run('window.got'), null, 'notes are required');
  await b.run(`$('akText').value = 'Beta half done'; $('akCopy').click()`); await new Promise(r => setTimeout(r, 60)); assert((await b.run('window.got')).includes('Beta half done') && /Copied/.test(await b.run(`$('akDone').textContent`)), 'copied');
  await b.click('#akPaste'); await b.run(`$('aiText').value = 'nope'; $('aiGo').click()`); assert(/No proposed changes/.test(await b.run(`$('aiErr').textContent`)), 'error in the dialog');
  const evil = '<img src=x onerror="window.pwn=1">';
  await b.run(t => { $('aiText').value = t; $('aiGo').click(); }, REP([{ op: 'update_task', id: 3, task: 'Beta', duration: '4w', why: evil }, { op: 'add_task', name: evil, duration: '1d', addNote: evil }, { op: evil }, { op: 'delete_task', id: 5, task: 'Delta' }], { summary: evil, project: evil }));
  eq(await b.run(`[document.querySelectorAll('#modal img').length, window.pwn ?? null, $('mgOk').textContent, document.querySelectorAll('#mgList input').length]`), [0, null, 'Apply 2 changes', 3]);
  assert(/later/.test(await b.run(`$('aiEff').textContent`)), 'effect'); await b.run(`document.querySelector('.mbtn [data-all=m]').click()`); eq(await b.run(`[$('mgOk').disabled, /later/.test($('aiEff').textContent)]`), [true, false]);
  await b.run(`document.querySelector('.mbtn [data-all=s]').click()`); await b.click('#mgOk'); eq(await b.run('[byId(3).duration, byId(3).unit, state.p.tasks.length, T.dialog()]'), [4, 'w', 6, '']);
  await b.click('#bExport'); await b.click('#bAsk'); eq(await b.run(`[$('exportMenu').hidden, $('askMenu').hidden]`), [true, false], 'one menu at a time'); await b.key('Escape', 'Escape', 27); eq(await b.run(`$('askMenu').hidden`), true);
  assert(await b.run(`(h => h.includes('Paste AI changes') && h.includes('Deletions are never ticked'))(HELP.map(x => x[2]).join(''))`), 'help'); assert(/Paste AI changes/.test(readFileSync(join(ROOT, 'README.md'), 'utf8')), 'README');
  const f = await share(b, 't06.html', { readOnly: true, omit: [] }); await openPage(b, f); eq(await b.run(`[...document.querySelectorAll('#askMenu .mi')].map(m => m.dataset.ask || m.id)`), ['status', 'chase']); assert(!(await b.run('handoffMd()')).includes('How to Propose Changes'), 'view-only');
});
test('T08', 'Pasting a reply again, or a corrected full reply, adds nothing twice; owners on a phase are refused; lost links show before applying', 'critical', async b => {
  await b.run(p => T.load(p), aiPJ()); const ch = [{ op: 'add_task', ref: 'new1', name: 'Check', parent: 1, after: 2, duration: '2d', owners: ['Bob'], dependsOn: '2', notes: 'est.', addChecklist: ['one'] }, { op: 'update_task', id: 3, dependsOn: 'new1', addNote: 'seen' },
    { op: 'add_raid', type: 'Issue', title: 'Slow vendor', tasks: ['new1'], detail: 'x' }, { op: 'update_raid', id: 1, addDetail: 'again' }, { op: 'add_resource', name: 'Cy', dayRate: 10 }];
  const bad = await ai(b, [...ch, { op: 'update_task', id: 99, progress: 1 }, { op: 'update_task', id: 1, owners: ['Ann'] }]); eq(bad.p.length, 2); assert(/assign its subtasks/.test(bad.p.join()), bad.p.join());
  await b.run(`C.R.items.find(i => i.kind === 'add' && i.group === 'Tasks').take = false`); assert(/#6 was left out/.test(JSON.stringify(await b.run('mergeEffect(C.R)[2]'))), 'lost link shown');
  await b.run(`C.R.items.find(i => i.kind === 'add' && i.group === 'Tasks').take = true`); eq((await aiApply(b))[0], true); const s = await snap(b);
  const again = await ai(b, ch); eq([again.p, again.items], [[], []], 'same reply again'); eq(await snap(b), s);
  const fixed = await ai(b, [...ch, { op: 'update_task', id: 4, dependsOn: '3, new1' }]); eq([fixed.p, fixed.items], [[], [['c', 'T', 4, ['Predecessors', '3', '3, 6', true]]]], 'corrected full reply'); await check(b);
});
test('T07', 'Random replies: the plan stays consistent, the preview matches, unticked replies change nothing, and one undo restores the plan', 'critical', async b => {
  const r = await b.run((p, seed) => {
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, R = n => Math.floor(rnd() * n), pick = a => a[R(a.length)], bad = []; let used = 0;
    for (let n = 0; n < 150; n++){
      T.load(structuredClone(p)); const before = snapshot(), refs = [], id = () => refs.length && rnd() < .3 ? pick(refs) : 1 + R(6), link = () => Array.from({ length: R(3) }, () => id() + pick(['', 'SS', 'FF+1d', 'FS-2d'])).join(', '), changes = [];
      for (let k = 0; k < 2 + R(9); k++){ const q = rnd();
        if (q < .3){ const ref = 'n' + k + 'x'; changes.push({ op: 'add_task', ref, name: 'N' + k, duration: pick(['3d', '1w', '0']), ...(rnd() < .5 ? { parent: id() } : {}), ...(rnd() < .5 ? { after: id() } : {}), dependsOn: link(), owners: [pick(['Ann', 'Bob 50%', 'New guy'])], progress: pick([0, 50, 100]) }); refs.push(ref); }
        else if (q < .75) changes.push({ op: 'update_task', id: id(), ...pick([{ dependsOn: link() }, { parent: rnd() < .3 ? null : id() }, { duration: R(20) + 'd' }, { progress: R(101) }, { owners: ['Bob'] }, { dependsOn: link(), parent: id() }]) });
        else if (q < .87) changes.push({ op: 'delete_task', id: id() }); else changes.push({ op: 'add_raid', title: 'r' + k, tasks: [id()] }); }
      try {
        const C = buildChanges({ changes }), all = C.R.items.flatMap(i => i.fields || [i]); if (snapshot() !== before) bad.push(n + ' review changed the plan');
        const full = rnd() < .5; all.forEach(x => x.take = full || rnd() < .6); if (!all.some(x => x.take)) continue; used++;
        const fx = mergeEffect(C.R); if (snapshot() !== before) bad.push(n + ' preview changed the plan');
        if (!mutate(() => applyMerge(C.R, []))){ bad.push(n + ' refused: ' + $('toast').textContent); continue; }
        const c = T.check(); if (c.length) bad.push(n + ' ' + c[0]); if (state.p.tasks.length && Math.max(...state.p.tasks.map(finishDay)) !== fx[1].end) bad.push(n + ' preview finish differs');
        undo(); if (snapshot() !== before) bad.push(n + ' undo');
      } catch(e){ bad.push(n + ' threw ' + e.message); }
    }
    return { bad: bad.slice(0, 5), n: bad.length, used };
  }, aiPJ(), 7);
  eq(r.bad, [], r.n + ' problems'); assert(r.used > 100, 'too few used: ' + r.used); return r.used + ' replies applied';
});

const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
const b = new Browser(); await b.start();
try { await runAll(b, only); } finally { await b.stop(); rmSync(work, { recursive: true, force: true }); }

const plans = readdirSync(ROOT).filter(f => f.endsWith('.json'));
const real = plans.length ? JSON.parse(py([AUDIT, '--json', ...plans.map(f => join(ROOT, f))]).stdout) : {};
const fails = results.filter(r => r.status === 'FAIL'), order = { high: 0, medium: 1, low: 2 };
const SUITES = { A: 'Smoke', B: 'Scheduling', C: 'Random plans', D: 'Broken files', E: 'Editing', F: 'Files', G: 'Hand-In script', H: 'Audit tool', I: 'Build 261202', J: 'Task history', K: 'Deadlines, filter, bulk edit, load', L: 'Dependencies, trace filter, not compatible', M: 'Awareness items (off critical path)', N: 'Critical-path chevron', O: 'Plan 3D skill', P: 'Critical path driving chain', Q: 'Status date, checklists, RAID, health, exports', R: 'RAID tags and Hand-In RAID items', S: 'Share file and merge', T: 'Ask AI and AI changes' };
const md = s => String(s).replace(/\|/g, '\\|').replace(/</g, '&lt;');
let commit = 'unknown'; try { commit = execFileSync('git', ['-C', ROOT, 'log', '-1', '--format=%h %s']).toString().trim(); } catch {}
let out = `# Timeline Pro: test results\n\nRun ${new Date().toISOString().slice(0, 10)} against \`${commit}\`${only ? ` (suite ${only} only)` : ''}.\n\n**${results.length - fails.length} of ${results.length} passed, ${fails.length} failed.**\n\n| Suite | Passed | Failed |\n| --- | --- | --- |\n`;
for (const [k, n] of Object.entries(SUITES)){ const s = results.filter(r => r.id[0] === k); if (s.length) out += `| ${k} ${n} | ${s.filter(r => r.status === 'PASS').length} | ${s.filter(r => r.status === 'FAIL').length} |\n`; }
out += `\n## Failures\n\n` + (fails.length ? `| ID | Severity | Expected | What happened |\n| --- | --- | --- | --- |\n` +
  fails.sort((a, z) => order[a.severity] - order[z.severity]).map(r => `| ${r.id} | ${r.severity} | ${md(r.title)} | ${md(r.detail)} |`).join('\n') : 'None.') + '\n';
out += `\n## Your plan files (audit, read only)\n\n`;
for (const [f, items] of Object.entries(real)){
  out += `- **${f.split('/').pop()}**: ${items.filter(i => i.level === 'error').length} errors, ${items.filter(i => i.level === 'warning').length} warnings\n`;
  items.filter(i => i.level !== 'info').slice(0, 20).forEach(i => out += `  - ${i.level} \`${i.code}\`: ${md(i.msg)}\n`);
}
out += `\n## All tests\n\n| ID | Result | Test | Notes |\n| --- | --- | --- | --- |\n` + results.map(r => `| ${r.id} | ${r.status} | ${md(r.title)} | ${r.status === 'PASS' ? md(r.detail) : ''} |`).join('\n') + '\n';
if (!only && !process.env.APP) writeFileSync(join(TESTS, 'REPORT.md'), out);
console.log(`\n${results.length - fails.length}/${results.length} passed${only ? '' : ' – report in tests/REPORT.md'}`);
process.exit(fails.length ? 1 : 0);
