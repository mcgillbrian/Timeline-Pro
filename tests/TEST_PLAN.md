# Timeline Pro: end-to-end test plan

Automated tests for `TimelinePro 2.html` and the Hand-In Skill script (`skills/hand-in/scripts/handin.py`).
An AI agent (or anyone) runs them with one command; no packages to install.

```bash
node tests/run.mjs
```

Requirements: Node 22+, Python 3.8+, Google Chrome or Chromium (`CHROME=/path/to/chrome` to override).

## Goals

1. **Broken dependencies** are caught: missing resources, missing predecessors, self links, loops, duplicate ids.
2. **Logical fallacies** are impossible or reported: end before start, work done before it started, stale saved dates.
3. Core flows (edit, schedule, save, open, import, export) work end to end.

## Safety

- Headless Chrome with a throw-away profile in the system temp folder. Your browser and its auto-saved project are never touched.
- Your plan files are only read. The audit never changes them.
- "Today" is pinned to 2027-01-20 inside the test browser, so results do not change from day to day.

## Two layers

The app repairs bad data as it loads it (unknown resource ids and predecessor ids are removed; a loop removes every link).
A test that only looks at the loaded app would therefore pass on broken files. So:

| Layer | What it looks at | Tool |
| --- | --- | --- |
| Static audit | the raw `.json`, before the app repairs it | `tests/audit_plan.py` |
| End to end | the real app in headless Chrome, driven by mouse, keyboard and file open | `tests/run.mjs` |

## Test suites

| ID | Suite | What passes |
| --- | --- | --- |
| A | Smoke | App starts, every view renders, no script errors |
| B | Scheduling | Hand-worked dates for FS/SS/FF/SF, lag, lead, weekends, holidays, milestones, summaries, units |
| C | Random plans | Hundreds of generated plans: an independent working-day calculation agrees with every start; no finish before start; summaries cover their subtasks; slack is truthful |
| D | Broken files | Each defective file is opened: the app stays consistent **and tells the user** what it changed or refused |
| E | Editing | Real clicks and typing: bad predecessors and loops are refused; deleting tasks and resources leaves no dangling links; undo/redo; baselines; board |
| F | Files | JSON and CSV round trips, CSV with bad references, exports, reload persistence, HTML injection |
| G | Hand-In script | Builds and updates plans, rejects bad specs without writing, agrees with the app's scheduler |
| H | Audit | The audit tool detects each planted defect, then audits the plan files in the project folder |
| I | Build 261202 | Metrics keeps its scroll position (issue #1); Help shows the YYMMDD version; Title / Resources / Due label toggles and their exports; the yellow / orange dependency trace through chains, summaries and collapsed rows; SVG and PNG pictures of the Board, Metrics and vs Baseline pages |
| J | Task history | The task dialog's folded History section (Created stamp, Date/Field/From/To newest first, red struck From and green To); one UTC-stamped entry per changed field on Save; notes, bar colour and no-change saves and filling in a just-added task are ignored; edits from the task list, Board, indenting, linking and resources are logged; undo/redo and save/open keep history in step; baseline exports start fresh; broken history in files is cleaned; the Hand-In script stamps and logs its own changes |
| K | Deadlines, filter, bulk edit, load | Deadlines never move the schedule; a forecast miss gets the red ! at the bar centre, red row, label, status count and dialog note, finished tasks are judged by their completion date; deadlines survive save/open and CSV, appear in history, baselines, Agent Handoff risks and the Hand-In script; the timeline filter by text, resource, tag and status keeps phases, shows the badge, clears, isn't saved, turns off structure edits and is noted in PNG/print; Ctrl/Shift+click selection on rows, bars and cards; bulk edit changes only filled-in fields in one undo step; resource load cells turn red exactly on over-allocated days, switch to months for long plans and fit the Metrics picture |
| L | Dependencies, trace filter, not compatible | The Dependencies toggle (between Due and Trace, on by default, remembered) hides every arrow but the selected task's trace and never moves the schedule; SVG and PNG follow the Dependencies and Trace toggles; the Trace filter needs a selection, locks onto that task, re-aims with Trace selected, clears, and ends when the task is deleted; Not compatible stripes only the listing task's overlap, yellow/black within its slack and red/black beyond it, not once either task is done; a milestone during an incompatible task is striped inside its diamond as a 1-day overlap; the dialog box sits under Completed on, lists conflicting numbers in red, refuses bad numbers, logs history, undoes; it survives save/open and CSV, is repaired on open, becomes a Med/High Agent Handoff risk, and the Hand-In script keeps it; help, README and BUILD |
| M | Awareness items (off critical path) | Unticking Critical path on a task or phase keeps it scheduled (successors still wait) but never critical and never the finish, so slack is measured to the real chain; no red bar, row, Board flag, status count, Critical filter entry or export mark; the Off critical path filter and tooltip name them; the dialog box sits right of Milestone, is ticked by default, greyed under an awareness phase, logs history and undoes; it survives save/open and CSV (Off in Critical) and shows in Agent Handoff; help, README and BUILD |
| N | Critical-path chevron | Critical work-task bars get a white › with a dark edge at the bar centre (not milestones, summaries or tasks with slack), beside the deadline ! when both apply, without blocking clicks; it follows the Critical path toggle and awareness items and is in the SVG export; help, README and BUILD |
| P | Critical path driving chain | Every zero-slack task plus the chain back from it through the predecessor(s) with the latest finish (ties all critical, until one is delayed), across start-no-earlier-than gaps, into the subtask that finishes a summary predecessor; awareness items never cut the path short (the latest ticked predecessor is followed, or the tasks behind when all are unticked); slack keeps its real value; critical arrows follow the chain; an awareness item inside a phase no longer sets the finish; help, glossary, README and BUILD |
| O | Plan 3D skill | A plan saved by the app builds into one offline HTML page (no network loads, default `<plan>_3D.html` name, page title) that boots in headless Chrome with WebGL, shows one node per work task and milestone, reports the critical path, switches through Journey, Resources and Network and shows slack for a selected task; a Hand-In plan with no saved dates or critical path still builds (dates worked out with the Hand-In scheduler) with notes and an on-page explanation; `--check` and bad or empty files are reported; SKILL.md, viewer guide, README and in-app help. Skipped when `npm ci` hasn't been run in the skill folder |
| Q | Status date, checklists, RAID, health, exports | Status date reschedules unfinished work (unstarted tasks start on it, started ones keep their actual start and push the rest, downstream follows), weekend status dates, Behind count, filter, chart line and undo, checked by the independent checker; actual start recorded, cleared, validated and repaired; checklist add/tick/remove, % from the checklist locking the % fields and built-in lanes, summaries refused; RAID add, validate, edit, close, delete, undo, task unlinking, view filters and sorting, file repair; plan health check finds each kind of problem and nothing in a clean plan, its dialog and status-bar count jump to tasks and RAID items; Export ▾ menu; calendar file (events, escaping, folding, CRLF, stable ids); Mermaid Gantt; Agent Handoff sections and JSON appendix; CSV and JSON round trips; Hand-In script parity (RAID links, and the same dates as the app with a status date); help, README, glossary and BUILD |
| R | RAID tags and Hand-In RAID items | RAID dialog tags (project spelling, new tags join the shared list, undo), RAID view tag chips, tag filter and tag search; tags repaired on open, a RAID-only tag cannot be deleted from a task dialog, handoff Markdown and JSON carry tags; RAID owners (Assigned / Available resource picker, several owners, typed names, old single owner repaired, renamed resources follow, Hand-In owners / addOwners / removeOwners); Hand-In build with RAID items (ids, linked task keys, owner names, Hand-In Skill tag, opens unchanged in the app); Hand-In update RAID add / change / close / remove, task removal unlinking and re-tagging, bad RAID specs rejected with nothing written; summary lists RAID items and flags links to missing tasks; skill and spec docs, help |
| S | Share file and merge | View-only share file opens with the plan, refuses edits, holds nothing that was left out, keeps the licence note and leaves the browser's own auto-save alone; editable share survives a reload, starts over, carries the original when saved, re-shares with one plan inside; the app opens a shared .html and refuses other pages; merge with the original (one-sided, conflicting, added, deleted, renumbered, one undo, merging twice), merge from task history alone, loops and resources, 150 random two-sided edits, the merge dialog, help and README |
| T | Ask AI and AI changes | Each request sends only its sections and data (no costs where it says so); view-only copies offer no changes; replies are read from fenced, bare, curly-quoted and trailing-comma JSON, the last of several blocks wins, and cut-off, broken, foreign, newer-format and pasted-back requests each get their own message; every field, new tasks by ref, moves and RAID items apply correctly; bad fields, phases, checklist %, unknown tasks and loops are reported while the rest is kept; deletions, name mismatches and fields edited since the hand-off start unticked; the effect preview matches the applied result and leaves the plan alone; hostile text is escaped; random replies keep the plan consistent with one undo |

## Rules for a pass

- A broken reference or impossible date that is **silently** changed or accepted is a **failure**, even if the app does not crash.
- A refused edit must leave the plan exactly as it was.
- Findings in your own plan files (suite H) are listed in the report but do not fail the run: they are data, not product defects.

## Running parts

```bash
node tests/run.mjs --only=D
```

```bash
python3 tests/audit_plan.py "My Plan.json"
```

A full run writes `tests/REPORT.md` and exits 1 if any test fails. The report is not committed, because it quotes the audit of whatever plan files are in the project folder. Analysis of the first run is in `tests/FINDINGS.md`.

To test another copy of the app (no report is written), set `APP=/path/to/copy.html`.

## Judgement calls

E21 (progress ahead of an unfinished Finish-to-Start predecessor is flagged) and F04 and F05 (CSV carries the calendar and day rates) began as proposals; the app now does all three (build 261203).

## Not covered

Native file pickers, the print dialog, clipboard contents, touch gestures, browsers other than Chrome, and visual appearance.
