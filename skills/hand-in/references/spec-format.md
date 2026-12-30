# Plan spec format

`scripts/handin.py` reads a small JSON "spec" that you write, and turns it into a Timeline Pro project file. You never hand-write the project file itself: the script fills in ids, levels, defaults, tags, colours, creation times and change history, checks every reference, detects circular links, and schedules the plan exactly as the app does.

## Build spec (new plan)

```json
{
  "project":   { ... },
  "resources": [ ... ],
  "tasks":     [ ... ],
  "raid":      [ ... ]
}
```

See `example-build-spec.json` for a complete example.

### `project`

| Field | Type | Notes |
| --- | --- | --- |
| `name` | string | Required in practice; shown as the plan title. |
| `startDate` | `"YYYY-MM-DD"` | Project start. Nothing is scheduled earlier. Defaults to today (with a warning). |
| `description` | string | Plain text. Put the goal, scope, and the sources you used (document names, email dates). |
| `skipWeekends` | bool | `true` (default) = Mon–Fri work week. `false` = 7-day week. |
| `holidays` | `["YYYY-MM-DD", ...]` | Non-working days (holidays, shutdowns). |
| `budget` | number (USD) | Optional project budget. `0` = not set. |
| `sprintWeeks` | 1–6 | Sprint length for the Metrics view. Default 2. |

In an **update** spec, `project` may also hold `appendDescription` (text added as a new paragraph to the existing description).

### `resources`

```json
{ "key": "lic", "name": "Licensing Engineer", "rate": 1300 }
```

- `key`: short handle used by tasks in this spec. Defaults to the name.
- `name`: shown in the app. A resource with the same name as an existing one (case-insensitive) is the same resource.
- `rate`: cost per working day in USD. **Use `0` when the user doesn't know it**; the script flags it for follow-up.

Resources are people, teams, contractors or vendors, not individual tools.

### `tasks`

Tasks are listed in plan order. A task with `children` becomes a **summary task** whose dates, cost and progress roll up from its subtasks.

| Field | Type | Notes |
| --- | --- | --- |
| `key` | string | Handle for `deps` in this spec (only needed if something depends on it). Not saved in the file. |
| `name` | string | Required. Start with a verb for work items ("Replace relief valves"). |
| `duration` | `"5d"`, `"2w"`, `"1m"`, `"1.5w"` or a number of days | Working time. 1 w = 5 working days, 1 m = 20 (Mon–Fri week). Required unless `milestone`. Ignored on summary tasks. |
| `milestone` | bool | Zero-duration marker (approvals, submissions, deadlines, go/no-go). |
| `deps` | list | Predecessors; see below. On a summary task they apply to every subtask. |
| `resources` | list | `"key"`, `"key@50"` (50% engagement) or `{ "ref": "key", "engage": 50 }`. Engagement is the share of each working day spent on the task. Default 100. |
| `start` | `"YYYY-MM-DD"` | "Start no earlier than" date. Use only for real external constraints (a delivery date, a permit window). |
| `deadline` | `"YYYY-MM-DD"` | "Finish no later than" date: a regulator, contract or client due date. It never moves the schedule; the app and the summary flag a task forecast to finish after it. Allowed on summaries and milestones too. In an update, `""` removes it. |
| `points` | 1, 3, 5, 7, 11, 13 | Optional story points (other values snap up to the scale). |
| `progress` | 0–100 | % complete. Use when the source says work has already started. |
| `notes` | string | Put the source and any assumptions here: `"Source: NRC letter 2026-10-12, finding 3. Assumption: parts on site by Feb 1."` |
| `tags` | list of strings | Extra tags. `"Hand-In Skill"` is always added for you. |
| `children` | list of tasks | Subtasks. Makes this a summary task. |
| `color` | `"#rrggbb"` | Optional bar colour. Rarely needed. |

#### Dependencies

Each entry is a task reference plus an optional type and lag:

| Form | Meaning |
| --- | --- |
| `"design"` | Finish-to-Start: starts after `design` finishes. |
| `"design SS"` | Start-to-Start: starts when `design` starts. |
| `"design SS+2d"` | …2 working days after `design` starts. |
| `"design FF"` | Finish-to-Finish: finishes when `design` finishes. |
| `"design FS-1w"` | Starts 1 week (5 working days) before `design` finishes. |
| `"#12"` or `12` | An existing task id (update specs, or tasks already in the file). |
| `{ "task": "design", "type": "SS", "lag": 2 }` | Object form; `lag` in working days or `"1w"`. |

The script rejects circular dependencies. Timeline Pro would drop **all** links if it opened a file with a loop.

### `raid`

The RAID log: risks, assumptions, issues and decisions. Optional. Each item:

```json
{ "type": "Risk", "title": "Relief valve delivery may slip past the outage window", "severity": "High",
  "owners": ["mech", "Vendor account manager"], "due": "2027-01-29", "tasks": ["valves"],
  "detail": "Cause: single vendor, 8-week lead time. Impact: remediation moves right. Mitigation: order in week 1.\nSource: NRC email 2026-11-03.",
  "tags": ["Vendor"] }
```

| Field | Type | Notes |
| --- | --- | --- |
| `title` | string | Required. Short and specific. |
| `type` | `"Risk"`, `"Assumption"`, `"Issue"`, `"Decision"` | Default `Risk`. Risk = might happen; Assumption = taken as true; Issue = happening now; Decision = agreed. |
| `severity` | `"High"`, `"Med"`, `"Low"` | Default `Med` (`"Medium"` is accepted). |
| `owners` | list of strings | One or more owners. Each is a resource key from this spec or an existing resource's name (saved as that resource's name), or any other person or team name. A single `"owner": "…"` string is also accepted. |
| `due` | `"YYYY-MM-DD"` | Review or decision date. Optional; open items past it are flagged. |
| `status` | `"Open"`, `"Closed"` | Default `Open`. |
| `tasks` | list | Linked tasks: task keys from this spec, or existing ids (`12` or `"#12"`). |
| `detail` | string | Cause, impact and mitigation, or what was decided and why. End with `Source: …` or `Assumption: …`. |
| `tags` | list of strings | Extra tags, shared with the task tag list. `"Hand-In Skill"` is always added for you. |

Items are numbered `R1`, `R2`… in order, after any already in the plan. Numbers are never reused.

## Update spec (change an existing plan)

Run `handin.py summary PLAN.json` first. Existing tasks and resources are referenced by their **id** (shown in the `#` column), or by `"#id"`. Resources can also be referenced by their exact name.

```json
{
  "project":   { "appendDescription": "Update 2027-01-21: added engineering action items from the 2027-01-20 meeting." },
  "resources": [
    { "key": "eng", "name": "Plant Engineering", "rate": 1200 },
    { "id": "Mechanical Contractor", "rate": 1450 }
  ],
  "add": [
    { "under": 5, "tasks": [
      { "key": "pump", "name": "Pump seal retrofit", "duration": "6d", "deps": ["#6"], "resources": ["eng", "Mechanical Contractor"], "progress": 20,
        "notes": "Source: engineering meeting notes 2027-01-20, item 3." }
    ]},
    { "after": 8, "tasks": [ { "name": "Engineering sign-off", "milestone": true, "deps": ["pump", 8] } ] },
    { "tasks": [ { "name": "Close-out review", "duration": "2d", "deps": [9] } ] }
  ],
  "change": [
    { "id": 9, "deps": ["#10", "#11"], "appendNotes": "Wait for engineering sign-off (meeting 2027-01-20)." },
    { "id": 6, "progress": 40, "duration": "4w" }
  ],
  "remove": [12],
  "raid": {
    "add":    [ { "type": "Issue", "title": "Pump seal parts back-ordered", "severity": "High", "owners": ["eng"], "tasks": ["pump"],
                  "detail": "Source: engineering meeting notes 2027-01-20, item 3." } ],
    "change": [ { "id": "R2", "type": "Issue", "severity": "High", "addOwners": ["Mechanical Contractor"], "appendDetail": "2027-01-20: the vendor confirmed a 3-week delay." },
                { "id": "R4", "status": "Closed", "appendDetail": "Closed 2027-01-20: approval received." } ],
    "remove": ["R5"]
  }
}
```

| Section | What it does |
| --- | --- |
| `resources` | Entries with `name` add a resource (or match an existing one by name). Entries with `id` (an id or exact name) change `name` / `rate` of an existing resource. |
| `add` | Each block inserts `tasks` (same format as a build spec, `children` allowed). `"under": id` adds them as the last subtasks of that task. `"after": id` inserts them right after that task (and its subtasks) at the same level. Neither = appended at the end, top level. |
| `change` | Edits an existing task by `id`. Any task field except `key`/`children`. Plus `appendNotes` (add a line to the notes), `addTags`, `removeTags`. Fields you leave out are unchanged. Setting `deps` replaces the whole predecessor list. |
| `remove` | Deletes tasks (and their subtasks) by id, and removes links to them, including RAID items' linked tasks. **Only after the user explicitly confirms each removal.** |
| `raid` | `add`: new RAID items (same fields as in a build spec). `change`: edits an existing item by `id` (`"R3"` or `3`): any field, plus `appendDetail` (adds a line to the detail), `addTags`, `removeTags`, `addOwners`, `removeOwners`; setting `tasks` or `owners` replaces the whole list. `remove`: deletes items by id. **Only after the user explicitly confirms each one**; prefer `"status": "Closed"` for items that are resolved. A plain list is treated as `add`. |

Every task and RAID item you add or change gets the **Hand-In Skill** tag. Tasks and RAID items whose links were cut by a task removal are tagged too.

### In place vs new file

- `handin.py update PLAN.json SPEC.json`: updates the file in place. A copy of the original is saved first as `PLAN_backup_YYYY-MM-DD_HHMMSS.json` (only if the update succeeds). Existing baselines are kept, so the user can see what you changed on the **vs Baseline** page.
- `handin.py update PLAN.json SPEC.json -o NEW.json`: writes a separate new plan and leaves the original untouched. Baselines are not carried over (a new plan starts without one).

## Limits and saved dates

Durations and lags can be at most 10000 working days, and dates must fall between 1900 and 2200. Every file the script writes has each task's `scheduledStart` and `scheduledFinish` recalculated. `slackDays` and `critical` are left out; the app adds them when it saves.

## Output

All commands print the scheduled plan: ids, outline, start and finish dates, working days, cost per task, resources (with any **RATE NOT SET**), the RAID log (R-number, type, severity, status, title, owners, due date, linked tasks), and a list of warnings and follow-ups (including open RAID items past due or without an owner). Show the important parts of it to the user. `summary` and `update` also warn about **BROKEN REFERENCE** items in an existing plan (missing predecessors or resources, or RAID items linked to missing tasks). They are ignored in the scheduling and kept in the file. Duplicate ids stop the script. On an error the script prints `ERROR: …` with the exact spec location and writes nothing.
