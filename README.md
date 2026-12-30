# Timeline Pro

A single-file, browser-based project planner. Build a task list with durations, dependencies and resources, and see it as a Gantt chart with a critical path, slack and overdue highlighting.

The whole app is one self-contained HTML file (`TimelinePro 2.html`). There is no build step, no server and no install: open the file in a modern browser and it runs.

## Getting started

1. Open `TimelinePro 2.html` in Chrome, Edge or another modern browser.
2. Click **New project**, or **Open** to load a saved `.json` or `.csv` project.
3. Set the project name and start date, then add tasks.

## Features

- **Project description and agent prompt.** The **Description** button next to the project name opens an optional plain-text description and the editable prompt used by Agent Handoff, both saved in the project file. A dot on the button shows when a description exists.
- **Task list and Gantt chart** side by side, with a splitter between them.
- **Tasks, subtasks and milestones.** Indent and outdent to build a hierarchy. Parent tasks roll up dates and progress from their subtasks. Milestones are zero-day tasks.
- **Dependencies.** Link a task to the one above it at the same level (Finish-to-Start). Dependency codes such as `3SS+2d` or `5FF-1d` are supported. Circular links are detected on load and removed.
- **Critical path.** Highlight the tasks that drive the finish date (every zero-slack task, traced back through the predecessor with the latest finish to the first task; ties are all critical): a red outline plus a white › chevron at the centre of each critical task bar (milestones and summary bars get no chevron). The chevron follows the Critical path toggle and shows in SVG, PNG and print.
- **Awareness items.** Untick **Critical path** on a task (or a whole phase) to keep it in the plan for tracking without counting it on the critical path. It never gets critical highlighting and never sets the project finish, but tasks linked after it still wait for it, and the critical path is traced past it to the tasks that count. A filter lists these items.
- **Deadlines.** Give a task, phase or milestone a finish-no-later-than date. It never moves the schedule: a deadline marker sits on the Gantt chart, and a task forecast to miss it gets a red **!** in a yellow ring at the centre of its bar, a red finish date and a *misses deadline by N d* label. Missed deadlines also show in the status bar and as High risks in Agent Handoff.
- **Dependency trace.** Select a task to outline everything it depends on in yellow and everything that depends on it in orange, through the whole chain. Turn it off with the **Trace** toggle.
- **Dependencies toggle.** Untick **Dependencies** to hide the dependency arrows; Trace still draws the selected task's chain.
- **Bar label toggles.** **Title**, **Resources** and **Due** show or hide the task name, assigned resources and finish date beside each Gantt bar. SVG, PNG and print follow these toggles and the Dependencies and Trace toggles.
- **Timeline filter.** Narrow a big plan by text, resource, tag or status (critical, overdue, missing deadline, over-allocated, changed vs baseline, not-compatible overlap, off critical path) or by **Trace of selected task**, which locks onto one task's whole dependency chain. Matches keep their phases for context, and a **Filtered: X of Y tasks** badge has a **Clear** button.
- **Select several tasks and bulk edit.** Ctrl+click or Shift+click rows, bars or Board cards, then **Edit N tasks** to set % complete, story points, lane, start or deadline, or add and remove resources and tags, on all of them in one undoable step. Only the fields you fill in change.
- **Not compatible tasks.** List the task numbers a task must not run alongside (for example a deployment and a change freeze). Only that task is flagged: the overlapping part of its bar gets yellow-and-black caution stripes when its slack can absorb the overlap and red-and-black when it can't, and the task dialog shows the conflicting numbers in red. Overlaps are listed as risks in Agent Handoff.
- **Status date and actual start.** Set an optional **Status** (as-of) date and unfinished work that should already be done is rescheduled from it: unstarted tasks start on it, started tasks keep their actual start and push their remaining work past it, and everything downstream moves. A STATUS line marks it on the chart; tasks pushed later are counted as **Behind** and have a filter. Each task records its **actual start** when % complete first goes above 0.
- **Checklists.** Add small to-do items inside a task. Optionally let the checklist set % complete (items ticked ÷ items). Board cards show ☑ done/total.
- **RAID log.** A **⚑ RAID** view (Alt+5) logs risks, assumptions, issues and decisions with type, severity, one or more owners (picked from resources like task assignments, or typed), due date, status, linked tasks, detail and tags (shared with the task tag list) – sortable and filterable by type, status, tag or text, saved in the project file.
- **Plan health check.** The **Health** button (and a **Health N** count in the status bar) lists stale typed start dates, start dates holding tasks back, tasks with no predecessor or nothing depending on them, work behind the status date, RAID items past due, long tasks, leads and long lags, unassigned work and progress reported before the start. Click a finding to jump to the task.
- **Slack.** Shows how many working days each task can slip without delaying the project.
- **Resources.** Assign resources to tasks. The task dialog splits resources into Assigned and Available; ticking one moves it to Assigned. Overlapping bookings of the same resource are flagged, and a **Resource load** chart on Metrics shows each resource's booking week by week, with any week that has a day over 100% in red.
- **Calendar.** Optional Mon–Fri work week, plus a list of holidays and other non-working days.
- **Overdue highlighting.** Tasks that should have finished before today are marked.
- **Kanban board.** A Board view shows tasks as cards in lanes: Pending, In progress, Delayed and Complete, placed automatically from % complete and the start date. Drag cards between lanes; dropping on a built-in lane updates % complete. Add custom lanes, rename, recolour and reorder them, and set work-in-progress limits.
- **Story points.** Size each task at 1, 3, 5, 7, 11 or 13 points (a 2 from an older file opens as 3). Completion dates are recorded automatically when a task reaches 100%.
- **Velocity and burndown.** A Metrics view tracks points per sprint (fixed-length sprints from the project start), average velocity, a forecast finish, and a burndown chart for the whole project or a single sprint.
- **Cost tracking.** Give each resource a cost per working day (USD) and set each resource's engagement % on a task (for example, 50% for half of each day). Planned cost is working days × day rate × engagement; spend to date counts the working days already worked. The Metrics view shows an optional project budget, planned cost, spend to date, budget remaining, forecast at completion, a spend-over-time chart, and cost and spend by resource and by task. Resource clashes are flagged only when a resource's engagement adds up to more than 100% on a day.
- **Baselines.** Save snapshots of the plan (titled by date and time; keep as many as you like, stored in the project file). With a baseline selected, changed tasks get a coloured ▲: red for slipped or grown, green for improved, yellow for other or mixed changes. The Gantt chart shows thin grey baseline bars, and a **vs Baseline** view lists every changed item side by side with the baseline. Baselines can be exported as separate project files.
- **Tags.** Add any number of tags to a task in the task dialog: type to create a new tag or tick an existing one, and untick to remove. New tags become available to every task. Tags show on Board cards, and a **Tasks by tag** table at the bottom of the Metrics view lists each tag thread with its tasks' number, name, % complete and resources, filterable by tag.
- **Task history.** Each task records when it was created and every change after that: date and time (UTC), field, old value and new value. It's in a folded **History** section at the bottom of the task dialog, newest first. Changes made anywhere are recorded (task dialog, task list, Board, indenting and linking); notes and bar colour are not. Undo removes a change from history. A project exported from a baseline starts with no history.
- **Undo and redo** for edits.
- **Zoom** to fit the whole project, or zoom with Ctrl + mouse wheel.
- **Light and dark themes.**
- **Export ▾** menu: CSV (Excel-friendly; it also carries resources with day rates and the project calendar, so it opens again with the same dates and costs), SVG and PNG, plus **Print** (chart and task list) as its own button. SVG and PNG picture the page you're on: the Gantt chart (PNG adds task names and dates), or the whole Board, Metrics, vs Baseline or RAID page. PNG opens in a new tab where you can copy it into an email or download it. **Calendar (.ics)** puts milestones, deadlines and open RAID due dates into Outlook, Google or Apple Calendar. **Mermaid Gantt (.md)** is a Markdown file with a Mermaid chart that renders in GitHub, Notion, Obsidian and AI chats.
- **Share as web page (.html).** **Export ▾** can make one file with the app and the plan inside; the recipient just opens it in a browser. *View only* copies can't be changed and can leave out costs, the RAID log, history, baselines or notes. *Can edit* copies hold the whole plan, so changes can be merged back. A shared copy never touches the plan already in the recipient's browser.
- **Merge.** **Merge…** compares another copy of the plan (`.json` or shared `.html`) with yours, field by field, and shows who changed what. Changes only they made are ticked for you, conflicts are marked, and you choose what to take. Tasks two people added separately are kept apart even when they got the same number. The whole merge is one undo step.
- **Agent Handoff.** One click builds a Markdown status file for an AI agent to turn into a briefing: prompt, description, snapshot and health, in-progress work, budget, burndown, ranked risks, milestones, workload, baseline variance, the RAID log, plan health findings, a full task table, a glossary and a machine-readable JSON appendix (`timeline-pro-handoff/1`) for agents and scripts. It downloads as `<Project>_<date_time>_Agent_Hand-Off.md` and is also copied to the clipboard.
- **Ask AI.** **Ask AI ▾** has ready-made requests for any AI chat: weekly status, find the holes in the plan, get back on schedule, turn notes into updates, chase-up messages, or your own question. Each copies only the plan facts it needs. No account, key or connection is involved.
- **Paste AI changes.** Paste the AI's reply and review every change it proposes: the value now, the proposed value, the reason, and the calculated effect of the ticked changes on finish date, cost and deadlines. Bad or circular changes are listed instead of applied, deletions are never pre-ticked, and applying is one undo step. The format is `timeline-pro-changes/1`, described in every hand-off.
- **Help.** The **? Help** button (or F1) opens a searchable guide to every feature. Its title bar shows the version: the build's UTC date as YYMMDD.

## Hand-In Skill (AI agents)

[`skills/hand-in/`](skills/hand-in/) is an AI-agent skill that builds a new Timeline Pro plan, or updates an existing one, from your emails, documents or meeting notes. For example:

> Based on my emails with the NRC and the document they sent over, create a project plan to get the power plant up to code.

> Based on the meeting notes from yesterday's meeting with the engineers, add tasks to the existing project to track their progress.

The agent reads the sources, asks about anything it can't find, and walks you through tasks, timeline, resources and costs. Along the way it notes risks, key assumptions, issues and decisions, then drafts a **RAID log** for you to review: you can change, remove or add items. It then reviews the whole plan outline with you, RAID log included, showing which source items map to which tasks and RAID items, and repeats that review until you say the outline is ready. Only then does it write a `.json` file you open in the app. Every task and RAID item it creates or changes is tagged **Hand-In Skill** for review. Each task's history records when the agent created it and what it changed. New plans have no baseline, so you create one after review. For an update, the agent asks whether to change the existing file (a timestamped backup is saved first) or write a new plan.

- **Install (Claude Code):** link or copy the folder to `~/.claude/skills/hand-in` (all projects) or `.claude/skills/hand-in` in a project. For claude.ai, zip the `hand-in` folder and upload it as a skill.
- **Requires:** Python 3.8+ (standard library only) for `scripts/handin.py`, which builds, checks and schedules the plan the same way the app does. Run `python3 skills/hand-in/scripts/handin.py --help` for its commands.
- **Spec format:** [`references/spec-format.md`](skills/hand-in/references/spec-format.md).

Neither skill is part of the app itself: `TimelinePro 2.html` stays a standalone file.

## Plan 3D Skill (AI agents)

[`skills/plan-3d/`](skills/plan-3d/) is an AI-agent skill that turns a Timeline Pro plan into an interactive **3D view**: one self-contained HTML file (three.js bundled in) that opens offline in any browser with WebGL. For example:

> Make a 3D view of Nuclear_Submarine_Build_Program.json for the steering committee.

- **Journey** view: tasks as bars and milestones as diamonds, grouped into coloured phases, with dependency lines.
- **Resources** view: one lane per person, stacking up where they're double-booked.
- **Network** view: a force-directed graph of people and tasks.
- A time scrubber and **Play** button, *Planned pace* or *As in file* progress, click-for-details, and a **Guided tour** through each phase.

- **Install (Claude Code):** link or copy the folder to `~/.claude/skills/plan-3d`, or `.claude/skills/plan-3d` in a project, then run `npm ci` in it once.
- **Requires:** Python 3.8+ and Node.js 18+ (npm installs three.js and esbuild, pinned in `package-lock.json`). Run `python3 skills/plan-3d/scripts/build.py --help` for its options.
- **Save the plan in the app first.** The view uses the dates, slack and critical path the app writes when saving. A plan from the Hand-In Skill renders too, but shows no critical path until it has been saved in the app. If the Hand-In Skill sits beside it, missing dates are worked out with the same scheduler.
- **Viewer guide:** [`references/viewer-guide.md`](skills/plan-3d/references/viewer-guide.md).

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| Help | F1 or ? |
| Switch view (Timeline / Board / Metrics / vs Baseline / RAID) | Alt+1 / 2 / 3 / 4 / 5 |
| Save project | Ctrl+S |
| Save as | Ctrl+Shift+S |
| Undo / Redo | Ctrl+Z / Ctrl+Y |
| Print | Ctrl+P |
| Insert task below selection | Insert |
| Delete selected task | Del |
| Add / remove a task from the selection | Ctrl+click |
| Select a range of tasks | Shift+click |
| Bulk edit the selected tasks | Enter |
| Back to one task / clear the filter box | Esc |
| Move task up / down | Alt+↑ / Alt+↓ |
| Indent / outdent | Alt+Shift+→ / Alt+Shift+← |

## Saving and data

- **Save / Save as** write the project to a `.json` file. Where the browser supports the File System Access API, the app saves to the file you chose; otherwise it downloads it.
- **Open** loads a `.json` project, a `.csv` task list or the plan inside a shared `.html` file.
- The app also keeps a copy of the current project and UI settings in the browser's `localStorage`, so work survives a reload. The "unsaved changes" indicator shows when the in-browser copy differs from the file on disk. Save to a file to keep a durable copy.

## Development

No dependencies. Replace `TimelinePro 2.html` directly and reload the browser to see changes.

## License

Released under the [MIT License](LICENSE).
