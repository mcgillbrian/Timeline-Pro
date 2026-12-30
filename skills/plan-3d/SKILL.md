---
name: plan-3d
description: Render a Timeline Pro project plan (.json) as an interactive 3D view, a single self-contained HTML page that opens offline in any WebGL browser. It shows the plan as a journey through its phases, per-person resource lanes and a dependency network, with a time scrubber, play-through and guided tour. Use when the user asks to see, present, show off or explore a Timeline Pro plan in 3D, make a 3D or interactive view or visualization of a plan, or turn a plan into something to share in a meeting (for example "make a 3D view of Nuclear_Submarine_Build_Program.json" or "render the Quest plan in 3D for the steering committee").
---

# Plan 3D Skill: a Timeline Pro plan in 3D

You turn a Timeline Pro project file into **one HTML file** that shows the plan in 3D with three.js. The page holds the plan data and a bundled copy of three.js, so it works from disk, by email or on a share, with no server and no internet. `scripts/build.py` does the work. You don't write or edit the page yourself.

- What the viewer shows and how to use it: `references/viewer-guide.md`. Read it before you describe the page to the user.
- The viewer source: `viewer/main.js` (three.js scene) and `viewer/template.html` (page, styles, HUD). Change these only when the user asks for a change to the viewer itself.

## Requirements

- Python 3.8+ (standard library only).
- Node.js 18+ and npm, to bundle three.js with esbuild. Install the skill's packages **once**:

  ```bash
  cd <this skill folder> && npm ci
  ```

  `python3 scripts/build.py --check` prints `ready` when the tools are installed. `npm ci` downloads three.js and esbuild from the npm registry, so ask the user before running it the first time.
- The user opens the result in a browser with WebGL2: Chrome, Edge, Firefox or Safari. Brave may block WebGL; the page explains the fix if it can't start.

## Steps

1. **Find the plan.** It is a `.json` with `"format": "TimelinePro"` and a `project` object (older files are a bare project with `tasks`). If the user names no file and there are several, ask which one.
2. **Check the tools:** `python3 scripts/build.py --check`. If it doesn't print `ready`, ask the user before running `npm ci` in the skill folder.
3. **Build:**

   ```bash
   python3 scripts/build.py <plan.json> [out.html]
   ```

   The output defaults to `<plan>_3D.html` next to the plan. Don't overwrite a file the user didn't name without asking.
4. **Relay the script's notes.** It prints a `note:` line when:
   - *scheduled dates were missing*: it scheduled the plan with the Hand-In Skill's scheduler (`../hand-in/scripts/handin.py`, the same rules as the app). If that skill isn't installed beside this one, it stops and asks for the plan to be opened and saved in Timeline Pro first.
   - *the file has no critical-path data*: plans written by the Hand-In Skill don't carry slack or the critical path until they are opened and saved in Timeline Pro. The page still works, but says the critical path isn't in the file. Suggest the user opens and saves the plan in the app, then rebuild.
5. **Tell the user** where the file is, that it opens offline by double-clicking it, and the two or three things worth trying first (the guided tour, scrubbing or playing the timeline, the Resources view). Mention its size (typically 0.6–0.8 MB).

## Good to know

- **Read-only snapshot.** The page is a picture of the plan when it was built. After the plan changes, build again.
- **What carries over:** task names, hierarchy, dates, dependencies, resources (names and colours), % complete, notes, milestones, slack and critical path, and board lane colours. It leaves out costs, history, baselines, tags and deadlines.
- **Phases:** top-level summary tasks become the phases. A plan without them is split into stages at its milestones (or into eight equal periods if it has fewer than two).
- **Big plans** (over 80 steps) switch to a lighter drawing style automatically.
- **Privacy:** the page contains the plan's names, notes and resources. Treat it like the plan file itself when sharing.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `the build tools aren't installed` | Run `npm ci` in the skill folder (needs Node.js and npm). |
| `is not a Timeline Pro project file` | The file isn't a plan; ask the user for the right one. |
| `has no tasks to show` | The plan is empty. |
| The page says it couldn't start its 3D view | WebGL is off or blocked in that browser; the page lists the fixes. Try another browser. |
