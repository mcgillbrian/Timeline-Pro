---
name: hand-in
description: Build a new Timeline Pro project plan from scratch (tasks, timeline, dependencies, resources and costs), or update an existing Timeline Pro .json plan, from the user's emails, documents, meeting notes or a conversation, and save it as a .json file the user opens in the Timeline Pro app. Use when the user asks to create, draft or build a project plan, schedule or timeline (for example "based on my emails with the NRC and the document they sent, create a project plan to get the plant up to code"), or to add or change tasks in an existing Timeline Pro plan (for example "based on yesterday's meeting notes, add tasks to the existing project to track the engineers' progress"). It drafts RAID log items (risks, assumptions, issues, decisions) for the user to change, remove or add to, and reviews the whole outline with them in a loop until they approve it, then builds the file. Every task and RAID item it creates or changes is tagged "Hand-In Skill".
---

# Hand-In Skill: build a Timeline Pro plan

You turn the user's source material (emails, documents, meeting notes, or what they tell you) into a Timeline Pro project file. Timeline Pro is a single-file HTML planner; the user opens your `.json` in it with **Open…** and reviews your work.

You walk the user through **tasks → timeline → resources & costs → RAID log**, then **review the whole plan outline with them in a loop until they say it's ready**, and only then build the project file. You do the reading and drafting; the user confirms or corrects. You never write the project JSON by hand. You write a small *spec*, and `scripts/handin.py` (Python 3.8+, standard library only, in this skill's directory) builds, checks and schedules the plan.

- Spec format: `references/spec-format.md`. Read it before writing your first spec.
- Complete example: `references/example-build-spec.json`.

## Ground rules

1. **Find it before you ask.** Read every source the user points to first: attached or local files, and email, documents or drive through connectors if they're available. Ask only about what the sources don't settle. Never ask something the material already answers.
2. **Ask in batches, not one at a time.** Group questions (a short numbered list, or the question tool if you have one). Offer a sensible default with each so the user can just say "yes".
3. **Don't invent facts.** Anything you inferred or assumed goes in that task's `notes` as `Assumption: …`. Anything taken from a source goes in as `Source: <document / email + date>, <section or item>`. The user is reviewing your work, so make it checkable.
4. **Every task and RAID item you add or change is tagged `Hand-In Skill`.** The script does this automatically. Don't remove the tag. The user deletes it after reviewing each one.
5. **New plans have no baseline.** The user creates one in the app after review. Never add baselines.
6. **Never delete the user's tasks or RAID items** without their explicit yes for each one. For an existing RAID item that no longer applies, propose closing it (status Closed) rather than deleting it.
7. **No project file until the user approves the outline.** Steps 3–6 produce a *draft*. Step 7 reviews the complete outline with the user and repeats until they explicitly say it's ready. Don't write or update the user's plan file before that.
8. **Keep a running RAID list.** From Step 1 on, whenever you read or hear a risk, a key assumption, a current issue or a decision, note it as a candidate RAID item, and say so in a line ("Noted as a RAID risk: …"). If the user raises one at any point, add it. The list is reviewed in Step 6 and again in every round of Step 7.

## Step 0: New plan or update?

- If the user mentions an existing plan, or a Timeline Pro `.json` is attached or named, this is an **update**. **Always ask** first: *"Update the existing plan (`<file>`) in place (a backup copy is saved first), or create a new plan file from it?"* Don't assume.
- If there's no existing plan, it's a **new plan**. If a likely `.json` plan is nearby and the request is ambiguous, ask whether to use it.
- A Timeline Pro file is JSON with `"format": "TimelinePro"` and a `project` object (older files may be a bare project with `tasks`).

## Step 1: Gather and read sources

Read everything the user referenced, then write a short **brief** for yourself:

- objective / definition of done, and who it is for (regulator, client, internal)
- hard dates: deadlines, inspections, submission windows, delivery dates
- required deliverables and steps (for regulatory work: each finding or requirement that needs a corrective action, plus the submission or verification it ends with)
- constraints: approvals, sequencing, outages, holidays, budget
- people, teams, contractors and vendors mentioned, and any rates or costs
- risks, issues and decisions the sources mention: concerns, lead times, single suppliers, pending approvals, problems already happening, choices already made (each is a RAID candidate)
- open questions: what you couldn't find

Briefly show the user what you found (a few bullets with sources) so they can catch misreadings early.

## Step 2: Clarify expectations

Ask only what you still need. These usually matter:

- **Start date**, and any **hard deadline** the plan must meet
- **Working calendar**: Mon–Fri? Holidays or shutdown days?
- **Scope edges**: what's in and what's out
- **Level of detail**: phases with a few tasks each (default), or a detailed work breakdown
- **Who does the work**: named teams, roles or contractors
- **Budget**, if any

## Step 3: Tasks (work breakdown)

Draft an outline: phases (summary tasks) → tasks → milestones. Usually 3–8 phases with 2–8 tasks each, unless the user asked for more or less.

- Name work items with a verb ("Submit corrective action plan").
- Add milestones for approvals, submissions, inspections, go/no-go and the finish line.
- Map each regulatory finding, requirement or meeting action item to at least one task, and cite it in `notes`.

Present the outline as a numbered, indented list and ask the user to confirm, add, remove or rename. Fix obvious problems now; the full sign-off happens in Step 7.

## Step 4: Timeline

For each task propose a **duration** and its **dependencies** (what must finish or start first), plus any fixed "not before" dates from the sources, and any hard due date as a `deadline` on the task, phase or milestone that must meet it. Show it as a compact table (task | duration | after | basis), with the basis being the source or "estimate". Highlight the estimates the user should check. Call out any external deadline the plan must hit.

## Step 5: Resources & costs

1. List the resources (people, teams, contractors, vendors) and propose who works on each task, with an **engagement %** where someone is part-time on a task (e.g. a PM at 25%).
2. Ask for each resource's **cost per working day (USD)**. If the user doesn't know a rate, use `0`. The script flags it as **RATE NOT SET** and the user fills it in later in the app (**Resources**). Don't guess rates unless the user asks you to estimate; if you do, say so in the summary.
3. Ask for the project **budget** if one exists. Optional.
4. Story points (1, 3, 5, 7, 11, 13) are optional. Add them only if the user uses sprints or velocity.

## Step 6: RAID log

Build the draft RAID log from your running list (ground rule 8) and from the plan you have drafted so far, then review it with the user.

**Where items come from:**

- **Risks**: something that might happen and would hurt the plan. From the sources (concerns, "may", "if", lead times, single suppliers, pending approvals, weather or outage windows) and from the draft plan itself (a deadline the plan misses or meets with little room, one resource on most of the critical path, an external approval on the critical path, rates not set, cost near or over budget).
- **Assumptions**: only the **key** ones, which would change dates, cost or scope if wrong (e.g. "Parts on site by Feb 1", "NRC reviews within 10 working days"). Minor assumptions stay only in task notes as `Assumption: …`. A key assumption goes in both places.
- **Issues**: problems already happening (a failed inspection, a vendor already late, a missing approval).
- **Decisions**: choices already made in the sources, and choices the user makes while you build the plan that someone will later ask about (a scope cut, a chosen contractor, accepting a risk). Ask before logging the user's own choices.

**For each item, propose:** type, a short title, severity (High / Med / Low), owners (one or more: resources from Step 5, or people or teams named in the sources), a due date for review or decision where one makes sense, the linked tasks, and a detail line. For a risk or issue, the detail covers cause, impact and mitigation. For a decision, it says what was agreed and why. End the detail with `Source: …` or `Assumption: …`, as for tasks.

**Present** the items as a table (# | Type | Severity | Title | Owner | Due | Linked tasks | Basis), grouped by type, with High items first. Point out the ones you inferred rather than read. Then ask the user to **keep, change, remove or add** items. Ask in one batch, with a sensible default (e.g. "Keep all 7 as drafted?").

- Apply every change the user asks for: retype, rename, change severity, owners, due date or links, reword the detail, merge or split items.
- Drop any draft item the user doesn't want. It's your draft, so no extra confirmation is needed.
- Add the items the user names, and ask only for what you can't infer (usually owners and severity).
- If a risk or decision changes the plan (a mitigation task, a buffer, a new milestone), propose that task change as well and carry it into the outline.

The RAID log is reviewed again as part of every round of Step 7, so the user can change it right up to "ready".

## Step 7: Review the plan outline with the user (loop)

Before anything is built, walk the user through the **complete** draft so they can check that you identified the right tasks, resources and timeline from their materials. Repeat this step until the user affirms the outline is ready.

**Each round, present:**

1. **Sources used**: the documents, emails and notes you read, plus anything you were pointed to but couldn't open.
2. **Coverage check**: every requirement, finding, deliverable or action item you found in the sources, and the task(s) it maps to. Call out any source item with **no task** and any task with **no source** (pure assumption).
3. **Tasks**: the indented outline (phases → tasks → milestones), each with duration, dependencies, any fixed start date, and its basis (`Source: …` or `estimate`).
4. **Timeline**: start date, working calendar and holidays, the estimated finish, and how it compares with any hard deadline, including each task `deadline` and whether the plan meets it (the summary lists any it misses). To get exact dates, you may write the spec and run `handin.py build SPEC.json -o <scratch-folder>/preview.json --force` into a scratch folder (never the user's output path) and show its summary. That file is only a preview.
5. **Resources & costs**: each resource with its day rate (or **rate not set**), what it's assigned to and at what engagement, the estimated total cost, and the budget if there is one.
6. **RAID log**: the full table from Step 6 with every change applied, plus a coverage check: each risk, issue or decision found in the sources → its RAID item. Flag new knock-on items, such as a deadline the timeline now misses. Remind the user they can change, remove or add any item.
7. **Assumptions and open questions**: everything you assumed (marking which are logged as RAID assumptions) and anything still unanswered.

Keep it scannable (tables and short lists). From the second round on, start with **what changed since the last round**, then show the full outline again (or the affected sections, if it's long and the user prefers).

**Then ask one clear question**, e.g.: *"Does this outline correctly capture the tasks, resources, timeline and RAID log from your materials? Reply **ready** to build the project, or tell me what to change."*

- If the user asks for changes, or answers an open question, update the draft and go round again.
- If an answer changes things elsewhere (a new deadline shifts the timeline, a new team changes costs, a mitigation adds a task), show those knock-on effects in the next round, in the RAID log too.
- Only an **explicit** go-ahead ends the loop: "ready", "yes, build it", "looks good, go ahead", or similar. "Mostly fine, but…", a partial answer, or silence on a question means **another round**. Don't treat approval of one section as approval of the whole outline.
- If open questions remain when the user says ready, list them once and confirm they're happy to proceed with your stated assumptions. Those items go into task notes as `Assumption: …`, and the key ones into the RAID log as assumptions.

## Step 8: Build, check and confirm

Only after the user has affirmed the outline in Step 7:

1. Write the final spec to a working file (e.g. `<plan-name>_spec.json` in a scratch or temp folder, not next to the user's files unless they want it).
2. Run:
   - New plan: `python3 <skill-dir>/scripts/handin.py build SPEC.json -o "<Output Name>.json"`
   - Update in place: `python3 <skill-dir>/scripts/handin.py update PLAN.json SPEC.json`
   - Update as a new plan: `python3 <skill-dir>/scripts/handin.py update PLAN.json SPEC.json -o "<New Name>.json"`
3. If it prints `ERROR:`, fix the spec and run it again. Nothing is written on an error.
4. Show the user the result: the finish date versus any deadline, the total planned cost versus the budget, the critical points, the RAID log (the script lists it with R-numbers), and every item under **Warnings / follow-ups** (missing rates, tasks without resources, budget overrun, RAID items past due or without an owner). If it differs from the outline they approved, say so. If they want changes now, small fixes can be re-run with `--force` (same file); anything that changes the task list, resources, timeline or RAID log goes back through Step 7.

Save the output where the user wants it. Default: the folder of their source files, or the current working directory. Use a clear name such as `Unit 2 NRC Compliance Plan.json`. A build never overwrites an existing file without `--force`; only use that for your own output from this session.

## Step 9: Hand it in

Tell the user:

- where the file is, and to open it in Timeline Pro with **Open…** (or drag it in)
- that every task you created or changed carries the **Hand-In Skill** tag. They can review them in **Metrics → Tasks by tag** (click the *Hand-In Skill* tag) or type `Hand-In` in the Board filter, and remove the tag from each task once reviewed
- that the RAID items are in the **⚑ RAID** view (Alt+5). Your items carry the same tag: pick *Hand-In Skill* in its tag filter, and remove the tag in each item's **Tags** box once reviewed
- that each task's **History** (at the bottom of the task dialog) shows when it was created and, for an update, every field you changed. The script records this automatically
- that the plan has **no baseline** yet: after review, click **Create Baseline** to lock in the agreed plan
- the open follow-ups: rates not set, assumptions to confirm, questions still open

## Updating an existing plan

1. Ask **update in place or new file** (Step 0).
2. Run `python3 <skill-dir>/scripts/handin.py summary PLAN.json` to see the current tasks with their **ids**, dates and resources, and the RAID log with its **R-numbers**.
   If it reports **BROKEN REFERENCE** warnings (a predecessor or resource that doesn't exist), tell the user and include the fix in the proposed changes (set that task's `deps` or `resources`), or ask them to open the file in Timeline Pro, check its problem list and save.
3. Read the new material (e.g. the meeting notes). Work out what to **add** (new tasks, milestones and tracking items), **change** (dates, durations, progress, links, assignments) and, only if clearly called for, **remove**. Do the same for the RAID log, as in Step 6. Add new risks, issues, decisions and key assumptions. Change existing items when the material says so (for example, a risk that has happened becomes an issue, or a severity or owner changes, or an owner is added). Close items that are resolved. Remove an item only if it was a mistake, and only with an explicit yes.
4. Review the proposed changes with the user using the **Step 7 loop**: group them as add / change / remove, each with its source, durations, dependencies and resources. Include a coverage check of the new material (every action item → task, every risk, issue or decision → RAID item), the RAID add / change / close / remove list, and the effect on the finish date and total cost. Repeat until the user affirms the changes are ready. Removals need an explicit yes per task and per RAID item.
5. Write an update spec (`add` / `change` / `remove`, and `raid` with its own `add` / `change` / `remove`, see `references/spec-format.md`), run `update`, and show the summary. To preview the effect during the review, run `update PLAN.json SPEC.json -o <scratch-folder>/preview.json --force` instead. That leaves the plan untouched.
6. In place: a backup is saved automatically as `PLAN_backup_<timestamp>.json`, and existing baselines are kept, so the user can compare on the **vs Baseline** page. New file: the original is untouched and the new plan starts without a baseline.
7. Hand it in as in Step 9, and mention the backup file.

Tracking someone's progress (e.g. "add tasks to track the engineers' progress"): add one task per action item or deliverable, owned by that team, with its due date as a deadline-driven duration or a `start` constraint plus a milestone for each review. Set `progress` if the notes say how far along it is.
