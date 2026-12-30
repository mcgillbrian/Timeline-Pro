# Findings from the first end-to-end run (2026-11-27, commit 0f01f47)

**First run: 69 of 101 tests passed.** All ten problems below have since been fixed, high severity first, then medium and low; **121 of 124 tests now pass** (23 tests were added for the fixes, and several were made stricter). The three that fail are open decisions. Per-test detail is in `REPORT.md`; this file is hand-written and is not updated by later runs.
Line numbers refer to the files as they were before the fixes, unless another file is named.

## Fixed

| # | Change |
| --- | --- |
| 1 | Only the link that closes a loop is removed. Links are kept in file order, so the later link in the file is the one dropped. |
| 2, 3 | A "Problems found" list shows every repair, plus dates to check. It stays until closed. A file with repairs is marked unsaved; the file on disk is not touched. After a reload, only new repairs are shown. |
| 4 | The task dialog refuses a completion date in the future or before the scheduled start. Marking a task 100% before its scheduled start is allowed, with a warning, because work can finish early. A future completion date in a file is replaced; an early one is only reported. |
| 5 | CSV predecessors are read one at a time; each rejected one is listed. Duplicate ids and loops are listed too. |
| 6 | A file with no task list (or a list with nothing readable in it) is refused, and the open project stays. Unreadable entries mixed into a real plan are listed. |
| 7 | `handin.py summary` and `update` warn about each missing predecessor and resource and leave them in the file instead of dropping them. Duplicate ids stop the script. |
| 8 | Every file the script writes has `scheduledStart` and `scheduledFinish` recalculated. Old `slackDays` and `critical` values are removed; the app adds them when it saves. |
| 9 | The script rounds halves upwards, as the app does. |
| 10 | Durations and lags are limited to 10,000 working days, and dates to 1900–2200. The app refuses larger values when typed and reduces or removes them (and says so) when opening a file; the script rejects them. Many maximum-length tasks chained together are still slow: 100 of them take about 7 seconds to open. |

## What works

- **Scheduling:** hand-worked cases pass, and random plans agree with an independent working-day calculation (all four link types, lag, lead, weekends, holidays, milestones, summaries). No task finished before it started or began before the project. Slack matched how far tasks could slip.
- **Editing:** missing predecessors, self links and loops typed into the grid or task dialog are refused and the plan is left unchanged. Deleting tasks and resources leaves no dangling references.
- **Files:** JSON save and open round-trips, and text from files is not run as HTML.
- **Hand-In script:** rejects bad specs without writing, and schedules random plans the same as the app.
- **Test sensitivity:** a deliberately planted one-day scheduling bug in a copy of the app was caught by suites B, C and G.

## Problems found, most serious first

| # | Problem | Tests | Cause | Suggested fix | Severity |
| --- | --- | --- | --- | --- | --- |
| 1 | One loop in a file removes **every** link in the plan, including unrelated ones. | D05 | `load()` line 831 clears all `deps`. | Remove only the links that form the loop, and list them. | High |
| 2 | The "circular dependencies" warning is never visible when opening a file, so links vanish with only "Opened …". | D04, D06 | `openFile()` shows its success message straight after `load()`'s warning, replacing it (line 2593 area). | Collect load warnings and show them in a dialog. | High |
| 3 | Missing resources, missing predecessors, self links and duplicate ids are silently removed or renumbered. Renumbering a duplicate id can leave links pointing at a different task than intended. Bad dates, link types, durations and completion dates are also accepted without a word. | D01–D03, D07–D12, D23 | `normalize()` (lines 592–660) and `schedule()` (line 685) repair without recording. | Have both return a list of repairs and show it with fix 2. | High |
| 4 | A completion date can be before the task starts or in the future. Marking a future task 100% records it as completed before its start. These dates feed velocity, burndown and spend. | E18–E20 | Task dialog (line 1867) and `syncDone()` (line 796) do not compare with the start date or today. | Refuse or warn in the dialog; ask for the actual date when finishing a future task. | High |
| 5 | CSV import drops **all** of a task's predecessors if any one is bad, and reports nothing. Duplicate ids and loops are also silent. | F06–F10 | `importCsv()` line 2582: `catch` sets `deps = []`. | Parse each predecessor separately and report the rejected ones. | High |
| 6 | Opening an unrelated JSON file, or one whose tasks are not a list, replaces the current plan with an empty one. (A plan with unsaved changes still gets the save prompt first.) | D17, D18 | `openFile()` line 2591 accepts any object. | Require a `tasks` list. | Medium |
| 7 | `handin.py summary` and `update` do not report a missing predecessor, and `update` saves the file with it removed. A missing resource shows only as `?`. | G14, G15 | `schedule()` in `handin.py` (line 530) filters links silently. | Check references when loading a plan and print warnings. | Medium |
| 8 | After `handin.py update`, the saved `scheduledStart` / `scheduledFinish` are out of date. The app recalculates them, so only other readers of the file are affected. | G13 | `write_project()` does not refresh them. | Write the recalculated dates, or remove the fields. | Low |
| 9 | A hand-edited 2.5-day duration is 3 days in the app and 2 in the script. | G03 | Python `round()` rounds halves to even; JavaScript rounds up. | Use `floor(x + 0.5)` in `handin.py`. | Low |
| 10 | An absurdly large duration or lag freezes the tab. 99,999 days opens in half a second, 1,000,000 in about 4 seconds, 1,000,000,000 freezes it. | D20, D21 | Day-by-day loops with no upper limit (`addWork`, `shiftWork`; `durDays` line 531). | Cap duration and lag, for example at 10,000 days. | Low |

## Decisions for you

These tests expect behaviour the app never promised. D09, D10, D12 and D23 now pass, because those defects appear in the problem list. The rest are open and may be fine as they are.

| Test | Question |
| --- | --- |
| E21 | Decided (build 261203): yes, as a warning only, and only for Finish-to-Start links. Overlapping work uses SS. |
| F04, F05 | Decided (build 261203): CSV export now adds a resources table (day rates, colours) and a project-settings table (start, work week, holidays, budget, sprint length) below the tasks, and import reads them. |
