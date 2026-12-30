# Plan 3D viewer guide

The page built by `scripts/build.py` shows one Timeline Pro plan in 3D. Time runs left to right along the floor. Everything is drawn from the plan as saved when the page was built.

## Layout

- **Top left (HUD):** plan name, counts, % complete by effort, days to the plan finish, and a status bar with the count of steps that are complete, in progress, delayed and pending.
- **Right (panel):** the plan overview, or the details of the step you clicked.
- **Bottom (timeline bar):** play/pause, the date scrubber, and the view, camera and progress switches. The **Guided tour** button is on the right.

## Views

| View | What it shows |
| --- | --- |
| **Journey** (default) | Each work task is a bar and each milestone a diamond, grouped into coloured phases. Phases are the plan's top-level summary tasks, or stages split at milestones when it has none. A sequential plan gets one band per phase; a plan with parallel work is packed into Gantt-style rows. Dependency lines link the steps. |
| **Resources** | One lane per person or team. Overlapping work stacks into sub-rows, so a tall lane means someone is doing several things at once. |
| **Network** | A force-directed graph. Large orbs are people, sized by assigned days; small shapes are steps (diamonds are milestones), coloured by status. Bright lines are dependencies. |

## Time and progress

- **Scrubber and ▶ Play:** move the gold "now" plane (with its spinning ring) through the plan. Steps change colour as they start and finish.
- **Planned pace** (default): what the plan says should be done by the date on the scrubber, as if everything ran on schedule.
- **As in file:** the % complete saved in the plan. Anything whose planned finish has passed and is not complete shows as **Delayed** (orange).
- Status colours: pending grey, in progress blue, delayed orange, complete green. Board lane colours from the plan replace these when it has them.

## Exploring

- **Mouse:** drag to orbit, scroll to zoom, right-drag to pan.
- **Click** a bar, diamond or orb for its dates, duration, slack, critical-path flag, resources, recorded progress, predecessors, successors and notes. Its neighbours light up. **Esc** clears the selection.
- **Click a name** in the panel's *Who carries the load* list to spotlight that person's work in any view.
- **Camera:** *Overview* frames the whole plan; *Top-down* looks straight down like a Gantt chart.
- **Guided tour:** an intro, one step per phase (milestones, dates, effort, teams), then the finish. Use **→ / Space** for next, **←** for back, **Esc** to leave.

## Plan overview insights

The overview panel picks out:
- how many steps are on the critical path and how much slack the rest have (or says the file has no critical-path data);
- the most double-booked resource, if any;
- how many steps run in parallel at the busiest point;
- who carries the most work, and the milestone list (up to 24).
