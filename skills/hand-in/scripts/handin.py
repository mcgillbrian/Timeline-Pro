#!/usr/bin/env python3
"""Hand-In Skill helper for Timeline Pro.

Builds or updates a Timeline Pro project file (.json) from a simple "plan spec"
written by an AI agent, then schedules it the same way the app does and prints a
summary the agent can show the user.

Python 3.8+, standard library only.

  handin.py build   SPEC.json -o PLAN.json [--force]   new plan (no baselines)
  handin.py update  PLAN.json SPEC.json                 update in place (timestamped backup first)
  handin.py update  PLAN.json SPEC.json -o NEW.json     write the updated plan as a new file (baselines dropped)
  handin.py summary PLAN.json                           print tasks (with ids), resources, costs, RAID items and warnings

Every task and RAID item the skill adds or changes gets the "Hand-In Skill" tag so the user can
find what needs review. See references/spec-format.md for the spec format.
"""
import argparse
import copy
import datetime as dt
import json
import math
import os
import re
import shutil
import sys

TAG = "Hand-In Skill"
MAX_DAYS, MIN_YEAR, MAX_YEAR = 10000, 1900, 2200        # the same limits as the app
REPAIR = " - open the file in Timeline Pro, which repairs it, and save it"
POINTS = [1, 3, 5, 7, 11, 13]
PALETTE = ['#5b8cff', '#2ecc9a', '#ff9f43', '#a66bff', '#ff5d8f', '#22c3e6', '#f5c542', '#7bd389', '#ff7a59', '#6c7cff']
LANES = [{"id": "pending", "name": "Pending", "color": "#8792ab", "wip": 0},
         {"id": "progress", "name": "In progress", "color": "#5b8cff", "wip": 0},
         {"id": "delayed", "name": "Delayed", "color": "#ff9f43", "wip": 0},
         {"id": "done", "name": "Complete", "color": "#2ecc9a", "wip": 0}]
TASK_FIELDS = {"key", "name", "duration", "milestone", "start", "deps", "resources", "points", "progress",
               "notes", "tags", "children", "color", "deadline"}
RAID_TYPES, RAID_SEV = ["Risk", "Assumption", "Issue", "Decision"], ["High", "Med", "Low"]
RAID_FIELDS = {"type", "title", "severity", "owners", "owner", "due", "status", "tasks", "detail", "tags"}


def raid_owners(x):
    """A RAID item's owner names. Files from older app builds hold a single "owner" string."""
    o = x.get("owners")
    if isinstance(o, list):
        return [str(n) for n in o if str(n).strip()]
    return [str(x["owner"]).strip()] if str(x.get("owner") or "").strip() else []


class SpecError(Exception):
    pass


# --------------------------------------------------------------------------- helpers
def is_date(s):
    if not isinstance(s, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return False
    try:
        return MIN_YEAR <= dt.date.fromisoformat(s).year <= MAX_YEAR
    except ValueError:
        return False


def js_round(x):
    """Round halves upwards, as the app (JavaScript) does; Python's round() rounds them to even."""
    return int(math.floor(x + 0.5))


def check_size(days, where, what, hint=""):
    if not abs(days) <= MAX_DAYS:
        raise SpecError(f"{where}: {what} can be at most {MAX_DAYS} working days{hint}")


def day(s):
    return dt.date.fromisoformat(s).toordinal()


def iso(n):
    return dt.date.fromordinal(n).isoformat()


def fmt(n):
    d = dt.date.fromordinal(n)
    return d.strftime("%a %b ") + str(d.day) + d.strftime(", %Y")


def usd(v):
    return ("-$" if v < -0.5 else "$") + f"{round(abs(v)):,}"


def clean_tag(s):
    return re.sub(r"[\s,;]+", " ", str(s or "")).strip()[:40]


def sort_tags(a):
    return sorted(a, key=lambda x: x.lower())


def snap_points(v, where, warn):
    try:
        v = float(v or 0)
    except (TypeError, ValueError):
        raise SpecError(f"{where}: points must be a number")
    if v <= 0:
        return 0
    p = next((p for p in POINTS if p >= v), POINTS[-1])
    if p != v:
        warn.append(f"{where}: story points {v:g} snapped to {p} (scale is 1, 3, 5, 7, 11, 13)")
    return p


def unit_days(u, skip):
    return (5 if skip else 7) if u == "w" else (20 if skip else 30) if u == "m" else 1


def parse_duration(v, where):
    """'3d' / '2w' / '1m' / '1.5w' / 4 -> (duration, unit). 0 means milestone."""
    if v is None or v == "":
        raise SpecError(f"{where}: duration is required (e.g. \"5d\", \"2w\", \"1m\"), or set \"milestone\": true")
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        n, u = float(v), "d"
    else:
        m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(d|days?|w|wks?|weeks?|m|mos?|months?)?\s*", str(v), re.I)
        if not m:
            raise SpecError(f"{where}: can't read duration {v!r} - use e.g. \"5d\", \"2w\", \"1m\"")
        n, u = float(m.group(1)), (m.group(2) or "d")[0].lower()
    if n < 0:
        raise SpecError(f"{where}: duration can't be negative")
    return n, u


def fit_duration(n, u, skip):
    """The app schedules whole days; a fractional total is stored as rounded days."""
    if n == 0:
        return 0, "d"
    days = n * unit_days(u, skip)
    if abs(days - round(days)) < 1e-9:
        return (int(n) if float(n).is_integer() else n), u
    return max(1, js_round(days)), "d"


DEP_RE = re.compile(r"^\s*(#?[\w.\-]+)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*(d|days?|w|wks?|weeks?)?)?\s*$", re.I)


def parse_dep(s, where, skip):
    if isinstance(s, int) and not isinstance(s, bool):
        return s, "FS", 0
    if isinstance(s, dict):
        ref = s.get("task", s.get("ref", s.get("id")))
        typ = str(s.get("type", "FS")).upper()
        lag = s.get("lag", 0)
        if typ not in ("FS", "SS", "FF", "SF"):
            raise SpecError(f"{where}: dependency type must be FS, SS, FF or SF")
        if isinstance(lag, str):
            m = re.fullmatch(r"\s*([+-]?\d+(?:\.\d+)?)\s*(d|w)?\s*", lag, re.I)
            if not m:
                raise SpecError(f"{where}: can't read lag {lag!r}")
            lag = float(m.group(1)) * (unit_days("w", skip) if (m.group(2) or "d").lower() == "w" else 1)
        check_size(float(lag), where, "lag")
        return ref, typ, js_round(float(lag))
    m = DEP_RE.match(str(s))
    if not m:
        raise SpecError(f"{where}: can't read dependency {s!r} - use e.g. \"design\", \"design SS+2d\", \"#12 FF-1w\"")
    lag = float(m.group(4) or 0)
    if m.group(5) and m.group(5)[0].lower() == "w":
        lag *= unit_days("w", skip)
    if m.group(3) == "-":
        lag = -lag
    check_size(lag, where, "lag")
    return m.group(1), (m.group(2) or "FS").upper(), js_round(lag)


def load_project(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    env = data if isinstance(data, dict) and "project" in data else None
    p = env["project"] if env else data
    if not isinstance(p, dict) or not isinstance(p.get("tasks"), list):
        raise SpecError(f"{path} is not a Timeline Pro project file")
    return p


def refresh_saved_dates(p):
    """The app saves each task's scheduled dates for other readers of the file; bring them up to date.
    Slack and the critical flag are not calculated here, so old values are removed rather than left wrong."""
    q = copy.deepcopy(p)
    schedule(q)
    for t, s in zip(p["tasks"], q["tasks"]):
        t["scheduledStart"], t["scheduledFinish"] = iso(s["_s"]), iso(s["_f"])
        t.pop("slackDays", None)
        t.pop("critical", None)


def write_project(p, path):
    refresh_saved_dates(p)
    out = {"format": "TimelinePro", "version": 2, "savedAt": dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
           "project": p}
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


def blank_project():
    return {"name": "New Project", "startDate": dt.date.today().isoformat(), "skipWeekends": True, "holidays": [],
            "sprintWeeks": 2, "lanes": copy.deepcopy(LANES), "budget": 0, "description": "", "agentPrompt": "",
            "statusDate": "", "raid": [], "raidNext": 1,
            "nextId": 1, "resources": [], "tasks": [], "tags": [], "baselines": [], "baselineSel": ""}


# --------------------------------------------------------------------------- task change history (same rules as the app)
HIST_MAX = 500
UNIT_WORD = {"d": "day", "w": "week", "m": "month"}


def utc_now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def num_text(v):
    v = float(v or 0)
    return str(int(v)) if v == int(v) else str(v)


def deps_text(t):
    out = []
    for d in t.get("deps") or []:
        if not valid_dep(d):
            continue
        typ, lag = str(d.get("type") or "FS"), js_round(float(d.get("lag") or 0))
        out.append(f"{d['id']}" + (typ if typ != "FS" or lag else "") + ((("+" if lag > 0 else "") + f"{lag}d") if lag else ""))
    return ", ".join(out)


def eng_of(t, rid):
    e = t.get("engage") or {}
    return e.get(str(rid), e.get(rid, 100))


def parent_ids(tasks):
    m, stack = {}, []
    for t in tasks:
        while stack and stack[-1].get("level", 0) >= t.get("level", 0):
            stack.pop()
        m[t["id"]] = stack[-1]["id"] if stack else 0
        stack.append(t)
    return m


def hist_fields(p, t, par, names):
    """[field, raw value to compare, text to show] - mirrors histFields() in the app."""
    dash = lambda v: str(v) if v else "\u2014"
    res = {r["id"]: r.get("name", "") for r in p.get("resources", [])}
    lanes = {l["id"]: l.get("name", l["id"]) for l in p.get("lanes", [])}
    eng = [(rid, num_text(eng_of(t, rid))) for rid in sorted(t.get("resources") or [])]
    tags, deps, dur, unit = list(t.get("tags") or []), deps_text(t), num_text(t.get("duration")), t.get("unit") or "d"
    lane, pts, prog = t.get("lane") or "", t.get("points") or 0, num_text(t.get("progress"))
    inc = t.get("incompat") if isinstance(t.get("incompat"), list) else []
    ck = [{"text": c.get("text", ""), "done": bool(c.get("done"))} for c in (t.get("checklist") or []) if isinstance(c, dict)]
    return [
        ["Name", t.get("name", ""), t.get("name") or "\u2014"],
        ["Milestone", bool(t.get("milestone")), "Yes" if t.get("milestone") else "No"],
        ["Critical path", not t.get("noCrit"), "Off (awareness item)" if t.get("noCrit") else "On"],
        ["Duration", dur + unit, f"{dur} {UNIT_WORD.get(unit, 'day')}{'' if dur == '1' else 's'}"],
        ["Start no earlier than", t.get("start") or "", dash(t.get("start"))],
        ["Deadline", t.get("deadline") or "", dash(t.get("deadline"))],
        ["Predecessors", deps, dash(deps)],
        ["% Complete", prog, prog + "%"],
        ["Story points", pts, dash(pts)],
        ["Board lane", lane, lanes.get(lane, lane) if lane else "Automatic"],
        ["Actual start", t.get("actualStart") or "", dash(t.get("actualStart"))],
        ["Completed on", t.get("doneAt") or "", dash(t.get("doneAt"))],
        ["Checklist", json.dumps(ck, separators=(",", ":"), ensure_ascii=False),
         "\n".join(("\u2611 " if c["done"] else "\u2610 ") + c["text"] for c in ck) or "\u2014"],
        ["Checklist sets %", bool(t.get("checkPct")), "Yes" if t.get("checkPct") else "No"],
        ["Not compatible", ", ".join(str(i) for i in inc), ", ".join(f"#{i}" for i in inc) or "\u2014"],
        ["Resources", json.dumps(eng), ", ".join(res.get(rid, f"Resource #{rid}") + ("" if e == "100" else f" {e}%") for rid, e in eng) or "\u2014"],
        ["Tags", "\n".join(tags), ", ".join(tags) or "\u2014"],
        ["Parent task", par, f"#{par} {names.get(par, '')}".strip() if par else "Top level"],
    ]


def hist_state(p):
    T = p.get("tasks", [])
    par, names = parent_ids(T), {t["id"]: t.get("name", "") for t in T}
    return {t["id"]: hist_fields(p, t, par.get(t["id"], 0), names) for t in T}


def log_history(p, before):
    """New tasks get a creation time; changed tasks get one history entry per changed field."""
    at, after = utc_now(), hist_state(p)
    for t in p.get("tasks", []):
        b = before.get(t["id"])
        if b is None:
            t["created"], t["history"] = at, []
            continue
        add = [{"at": at, "field": f, "from": b[i][2], "to": show} for i, (f, raw, show) in enumerate(after[t["id"]]) if raw != b[i][1]]
        if add:
            t["history"] = (list(t.get("history") or []) + add)[-HIST_MAX:]


# --------------------------------------------------------------------------- spec -> project
class Builder:
    def __init__(self, p, warn):
        self.p = p
        self.warn = warn
        self.key_to_id = {}          # task keys from the spec
        self.res_key = {}            # resource keys from the spec
        self.pending_deps = []       # (task, raw deps, where)
        self.touched = set()         # ids of tasks added or changed
        self.raid_touched = set()    # ids of RAID items added or changed
        self.pending_raid = []       # (item, raw spec, where, new) - filled once every task key is known
        self.hist_before = hist_state(p)   # to log what this run changes in each task's history

    @property
    def skip(self):
        return self.p.get("skipWeekends", True) is not False

    # ---- project settings
    def apply_project(self, spec):
        if spec is None:
            return
        if not isinstance(spec, dict):
            raise SpecError("\"project\" must be an object")
        p = self.p
        for k, v in spec.items():
            if k == "name":
                p["name"] = str(v).strip() or "Untitled Project"
            elif k == "startDate":
                if not is_date(v):
                    raise SpecError(f"project.startDate must be a real date between {MIN_YEAR} and {MAX_YEAR}, written YYYY-MM-DD, got {v!r}")
                p["startDate"] = v
            elif k == "description":
                p["description"] = str(v).replace("\r\n", "\n").rstrip()
            elif k == "appendDescription":
                add = str(v).replace("\r\n", "\n").strip()
                if add:
                    p["description"] = (p.get("description", "").rstrip() + "\n\n" + add).strip()
            elif k == "skipWeekends":
                p["skipWeekends"] = bool(v)
            elif k == "holidays":
                bad = [h for h in v if not is_date(h)]
                if bad:
                    raise SpecError(f"project.holidays: each must be a real date between {MIN_YEAR} and {MAX_YEAR}, written YYYY-MM-DD, got {bad}")
                p["holidays"] = sorted(set(p.get("holidays", []) + list(v)))
            elif k == "budget":
                p["budget"] = max(0, round(float(v or 0), 2))
            elif k == "sprintWeeks":
                p["sprintWeeks"] = min(6, max(1, int(v)))
            else:
                raise SpecError(f"project: unknown field {k!r}")

    # ---- resources
    def find_resource(self, ref, where):
        R = self.p["resources"]
        if isinstance(ref, int) and not isinstance(ref, bool):
            if any(r["id"] == ref for r in R):
                return ref
            raise SpecError(f"{where}: no resource with id {ref}")
        s = str(ref).strip()
        if s in self.res_key:
            return self.res_key[s]
        if s.startswith("#") and s[1:].isdigit():
            return self.find_resource(int(s[1:]), where)
        hits = [r["id"] for r in R if r["name"].lower() == s.lower()]
        if len(hits) == 1:
            return hits[0]
        raise SpecError(f"{where}: unknown resource {ref!r} (use a key from \"resources\", an existing resource id, or its exact name)")

    def apply_resources(self, specs):
        R = self.p["resources"]
        for i, r in enumerate(specs or []):
            where = f"resources[{i}]"
            if not isinstance(r, dict):
                raise SpecError(f"{where} must be an object")
            if "id" in r:                                   # change an existing resource
                rid = self.find_resource(r["id"], where)
                cur = next(x for x in R if x["id"] == rid)
                if "name" in r:
                    cur["name"] = str(r["name"]).strip() or cur["name"]
                if "rate" in r:
                    cur["rate"] = max(0, round(float(r["rate"] or 0), 2))
                if r.get("key"):
                    self.res_key[str(r["key"])] = rid
                continue
            name = str(r.get("name", "")).strip()
            if not name:
                raise SpecError(f"{where}: name is required")
            ex = [x for x in R if x["name"].lower() == name.lower()]
            if ex:                                          # same name = same resource
                rid = ex[0]["id"]
                if "rate" in r:
                    ex[0]["rate"] = max(0, round(float(r["rate"] or 0), 2))
            else:
                named = [x for t in self.p["tasks"] for x in t.get("resources") or [] if is_id(x)]      # same for missing resources
                rid = max([x["id"] for x in R] + named, default=0) + 1
                R.append({"id": rid, "name": name, "color": r.get("color") if re.fullmatch(r"#[0-9a-fA-F]{6}", str(r.get("color", ""))) else PALETTE[len(R) % len(PALETTE)],
                          "rate": max(0, round(float(r.get("rate") or 0), 2))})
            key = str(r.get("key") or name)
            if key in self.res_key and self.res_key[key] != rid:
                raise SpecError(f"{where}: resource key {key!r} is used twice")
            self.res_key[key] = rid

    def parse_assign(self, items, where):
        res, eng = [], {}
        for j, a in enumerate(items or []):
            w = f"{where}.resources[{j}]"
            if isinstance(a, dict):
                ref, e = a.get("ref", a.get("resource", a.get("key", a.get("id")))), a.get("engage", 100)
            else:
                m = re.fullmatch(r"\s*(.+?)\s*@\s*(\d+)\s*%?\s*", str(a)) if isinstance(a, str) else None
                ref, e = (m.group(1), int(m.group(2))) if m else (a, 100)
            rid = self.find_resource(ref, w)
            e = js_round(float(e))
            if not 0 <= e <= 100:
                raise SpecError(f"{w}: engagement must be 0-100")
            if rid not in res:
                res.append(rid)
                if e != 100:
                    eng[str(rid)] = e
        return res, eng

    # ---- tasks
    def next_id(self):
        T = self.p["tasks"]
        # never hand out an id that a broken link still names, or the link would silently attach to the new task
        named = [d["id"] + 1 for t in T for d in t.get("deps") or [] if valid_dep(d)]
        n = max([self.p.get("nextId", 1)] + [t["id"] + 1 for t in T] + named)
        self.p["nextId"] = n + 1
        return n

    def make_task(self, spec, level, where):
        if not isinstance(spec, dict):
            raise SpecError(f"{where} must be an object")
        bad = set(spec) - TASK_FIELDS
        if bad:
            raise SpecError(f"{where}: unknown field(s) {sorted(bad)}")
        name = str(spec.get("name", "")).strip()
        if not name:
            raise SpecError(f"{where}: name is required")
        where = f"{where} ({name})"
        kids = spec.get("children") or []
        t = {"id": self.next_id(), "name": name, "duration": 1, "unit": "d", "start": "", "deps": [], "resources": [],
             "progress": 0, "points": 0, "lane": "", "doneAt": "", "notes": "", "color": "", "milestone": False, "deadline": "",
             "level": level, "collapsed": False, "tags": [], "engage": {}}
        if spec.get("key"):
            k = str(spec["key"])
            if k in self.key_to_id:
                raise SpecError(f"{where}: task key {k!r} is used twice")
            self.key_to_id[k] = t["id"]
        self.fill(t, spec, where, new=True, has_kids=bool(kids))
        out = [t]
        for i, c in enumerate(kids):
            out += self.make_task(c, level + 1, f"{where}.children[{i}]")
        return out

    def fill(self, t, spec, where, new=False, has_kids=False):
        """Copy spec fields onto a task. Summary tasks (with children) take name, deps, notes and tags only."""
        if "name" in spec and not new:
            t["name"] = str(spec["name"]).strip() or t["name"]
        if has_kids:
            for k in ("duration", "milestone", "resources", "points", "progress", "start"):
                if k in spec:
                    self.warn.append(f"{where}: \"{k}\" ignored - a task with children is a summary that rolls up from its subtasks")
        else:
            if spec.get("milestone"):
                t["milestone"], t["duration"], t["unit"] = True, 0, "d"
            elif "duration" in spec or new:
                n, u = parse_duration(spec.get("duration"), where)
                check_size(n * unit_days(u, self.skip), where, "duration")
                n, u = fit_duration(n, u, self.skip)
                t["duration"], t["unit"], t["milestone"] = n, u, n == 0
            if "start" in spec:
                if spec["start"] and not is_date(spec["start"]):
                    raise SpecError(f"{where}: start (a 'start no earlier than' date) must be a real date between {MIN_YEAR} and {MAX_YEAR}, written YYYY-MM-DD, got {spec['start']!r}")
                t["start"] = spec["start"] or ""
            if "resources" in spec:
                t["resources"], t["engage"] = self.parse_assign(spec["resources"], where)
            if "points" in spec:
                t["points"] = 0 if t["milestone"] else snap_points(spec["points"], where, self.warn)
            if "progress" in spec:
                t["progress"] = max(0, min(100, js_round(float(spec["progress"] or 0))))
        if "deadline" in spec:              # summaries and milestones can have one too
            if spec["deadline"] and not is_date(spec["deadline"]):
                raise SpecError(f"{where}: deadline (a 'finish no later than' date) must be a real date between {MIN_YEAR} and {MAX_YEAR}, written YYYY-MM-DD, got {spec['deadline']!r}")
            t["deadline"] = spec["deadline"] or ""
        if "notes" in spec:
            t["notes"] = str(spec["notes"])
        if "color" in spec:
            t["color"] = spec["color"] if re.fullmatch(r"#[0-9a-fA-F]{6}", str(spec["color"] or "")) else ""
        if "tags" in spec:
            t["tags"] = [clean_tag(x) for x in spec["tags"] if clean_tag(x)]
        if "deps" in spec:
            self.pending_deps.append((t, spec["deps"], where))
        self.touched.add(t["id"])

    def find_task(self, ref, where):
        if isinstance(ref, int) and not isinstance(ref, bool):
            if any(t["id"] == ref for t in self.p["tasks"]):
                return ref
            raise SpecError(f"{where}: no task #{ref}")
        s = str(ref).strip()
        if s in self.key_to_id:
            return self.key_to_id[s]
        if re.fullmatch(r"#?\d+", s):
            return self.find_task(int(s.lstrip("#")), where)
        raise SpecError(f"{where}: unknown task {ref!r} (use a task key from this spec or an existing task id like 12 or \"#12\")")

    def resolve_deps(self):
        for t, raw, where in self.pending_deps:
            out = []
            for d in raw or []:
                ref, typ, lag = parse_dep(d, where, self.skip)
                tid = self.find_task(ref, where)
                if tid == t["id"]:
                    raise SpecError(f"{where}: a task can't depend on itself")
                if all(x["id"] != tid for x in out):
                    out.append({"id": tid, "type": typ, "lag": lag})
            t["deps"] = out
        self.pending_deps = []

    def subtree_end(self, i):
        T = self.p["tasks"]
        j = i + 1
        while j < len(T) and T[j]["level"] > T[i]["level"]:
            j += 1
        return j

    def index_of(self, tid):
        return next(i for i, t in enumerate(self.p["tasks"]) if t["id"] == tid)

    def add_block(self, blk, where):
        T = self.p["tasks"]
        if not isinstance(blk, dict) or not isinstance(blk.get("tasks"), list):
            raise SpecError(f"{where}: each \"add\" entry needs a \"tasks\" list")
        if blk.get("under") is not None and blk.get("after") is not None:
            raise SpecError(f"{where}: use \"under\" or \"after\", not both")
        if blk.get("under") is not None:
            i = self.index_of(self.find_task(blk["under"], where))
            pos, level = self.subtree_end(i), T[i]["level"] + 1
            parent = T[i]
            if not any(T[k]["level"] > parent["level"] for k in range(i + 1, pos)):
                if parent.get("resources") or parent.get("duration"):
                    self.warn.append(f"{where}: task #{parent['id']} ({parent['name']}) becomes a summary task - its own duration, resources and points no longer count")
        elif blk.get("after") is not None:
            i = self.index_of(self.find_task(blk["after"], where))
            pos, level = self.subtree_end(i), T[i]["level"]
        else:
            pos, level = len(T), 0
        new = []
        for k, s in enumerate(blk["tasks"]):
            new += self.make_task(s, level, f"{where}.tasks[{k}]")
        T[pos:pos] = new

    def change(self, ch, where):
        if not isinstance(ch, dict) or "id" not in ch:
            raise SpecError(f"{where}: each \"change\" entry needs the task \"id\"")
        tid = self.find_task(ch["id"], where)
        T = self.p["tasks"]
        i = self.index_of(tid)
        t = T[i]
        spec = {k: v for k, v in ch.items() if k not in ("id", "appendNotes", "addTags", "removeTags")}
        bad = set(spec) - (TASK_FIELDS - {"children", "key"})
        if bad:
            raise SpecError(f"{where}: unknown field(s) {sorted(bad)}")
        has_kids = self.subtree_end(i) > i + 1
        self.fill(t, spec, f"{where} (#{tid} {t['name']})", has_kids=has_kids)
        if ch.get("appendNotes"):
            t["notes"] = (t.get("notes", "").rstrip() + "\n" + str(ch["appendNotes"]).strip()).strip()
        if ch.get("addTags"):
            t["tags"] = list(t.get("tags", [])) + [clean_tag(x) for x in ch["addTags"] if clean_tag(x)]
        if ch.get("removeTags"):
            rm = {clean_tag(x).lower() for x in ch["removeTags"]}
            t["tags"] = [x for x in t.get("tags", []) if x.lower() not in rm]

    def remove(self, ref, where):
        T = self.p["tasks"]
        tid = self.find_task(ref, where)
        i = self.index_of(tid)
        j = self.subtree_end(i)
        gone = {t["id"] for t in T[i:j]}
        del T[i:j]
        for t in T:
            before = len(t["deps"])
            t["deps"] = [d for d in t["deps"] if not (valid_dep(d) and d["id"] in gone)]
            if len(t["deps"]) != before:
                self.touched.add(t["id"])
            if isinstance(t.get("incompat"), list) and any(i in gone for i in t["incompat"]):
                t["incompat"] = [i for i in t["incompat"] if i not in gone]
                self.touched.add(t["id"])
        for x in self.p.get("raid") or []:             # RAID items lose their links to removed tasks, as in the app
            if isinstance(x, dict) and isinstance(x.get("tasks"), list) and any(i in gone for i in x["tasks"]):
                x["tasks"] = [i for i in x["tasks"] if i not in gone]
                if is_id(x.get("id")):
                    self.raid_touched.add(x["id"])
        self.touched -= gone
        return gone

    # ---- RAID log (risks, assumptions, issues, decisions)
    def raid_list(self):
        if not isinstance(self.p.get("raid"), list):
            self.p["raid"] = []
        return self.p["raid"]

    def find_raid(self, ref, where):
        s = str(ref).strip().upper().lstrip("R#")
        if s.isdigit():
            for x in self.raid_list():
                if isinstance(x, dict) and x.get("id") == int(s):
                    return x
        raise SpecError(f"{where}: no RAID item {ref!r} (use its number, like \"R3\" or 3)")

    def raid_fill(self, x, spec, where):
        bad = set(spec) - RAID_FIELDS
        if bad:
            raise SpecError(f"{where}: unknown RAID field(s) {sorted(bad)} - allowed: {sorted(RAID_FIELDS)}")
        if "title" in spec:
            x["title"] = str(spec["title"]).strip()
            if not x["title"]:
                raise SpecError(f"{where}: a RAID item needs a title")
        for k, allowed in (("type", RAID_TYPES), ("severity", RAID_SEV), ("status", ["Open", "Closed"])):
            if k in spec:
                v = next((a for a in allowed if a.lower() == str(spec[k]).strip().lower()), None)
                if k == "severity" and v is None and str(spec[k]).strip().lower() in ("medium", "m"):
                    v = "Med"
                if v is None:
                    raise SpecError(f"{where}: {k} must be one of {allowed}, got {spec[k]!r}")
                x[k] = v
        if "owners" in spec and "owner" in spec:
            raise SpecError(f"{where}: give either \"owners\" (a list) or \"owner\", not both")
        if "owners" in spec or "owner" in spec:
            x["owners"] = self.owner_names(spec["owners"] if "owners" in spec else spec["owner"], where)
            x.pop("owner", None)
        if "due" in spec:
            d = spec["due"] or ""
            if d and not is_date(d):
                raise SpecError(f"{where}: due must be a real date between {MIN_YEAR} and {MAX_YEAR}, written YYYY-MM-DD, got {d!r}")
            x["due"] = d
        if "detail" in spec:
            x["detail"] = str(spec["detail"] or "").replace("\r\n", "\n").rstrip()
        if "tags" in spec:
            x["tags"] = [clean_tag(t) for t in spec["tags"] if clean_tag(t)]

    def owner_names(self, v, where):
        """Owners as names: a spec resource key or a resource name (any case) -> that resource's name; anyone else as written."""
        if v is None:
            v = []
        if isinstance(v, str):
            v = [v] if v.strip() else []
        if not isinstance(v, list):
            raise SpecError(f"{where}: owners must be a list of names or resource keys")
        out = []
        for o in v:
            o = " ".join(str(o or "").split())[:80]
            if not o:
                continue
            if o in self.res_key:                                   # a resource key from the spec -> that resource's name
                o = next(r["name"] for r in self.p["resources"] if r["id"] == self.res_key[o])
            else:
                o = next((r["name"] for r in self.p["resources"] if str(r.get("name", "")).lower() == o.lower()), o)
            if o.lower() not in (y.lower() for y in out):
                out.append(o)
        return out

    def raid_add(self, spec, where):
        if not isinstance(spec, dict):
            raise SpecError(f"{where} must be an object")
        if not str(spec.get("title", "")).strip():
            raise SpecError(f"{where}: a RAID item needs a title")
        R = self.raid_list()
        nid = max([self.p.get("raidNext") or 1] + [x["id"] + 1 for x in R if isinstance(x, dict) and is_id(x.get("id"))])
        self.p["raidNext"] = nid + 1
        x = {"id": nid, "type": "Risk", "title": "", "detail": "", "owners": [], "due": "", "status": "Open", "severity": "Med",
             "tasks": [], "created": utc_now(), "tags": []}
        self.raid_fill(x, spec, where)
        R.append(x)
        self.raid_touched.add(nid)
        self.pending_raid.append((x, spec.get("tasks"), where))

    def raid_change(self, ch, where):
        if not isinstance(ch, dict) or "id" not in ch:
            raise SpecError(f"{where}: each RAID change needs the item \"id\" (like \"R3\")")
        x = self.find_raid(ch["id"], where)
        spec = {k: v for k, v in ch.items() if k not in ("id", "appendDetail", "addTags", "removeTags", "addOwners", "removeOwners")}
        if "owner" in x and "owners" not in x:                       # an item from an older file: move its owner into the list
            x["owners"] = self.owner_names(x.pop("owner"), where)
        self.raid_fill(x, spec, f"{where} (R{x['id']})")
        if ch.get("addOwners"):
            x["owners"] = self.owner_names(list(x.get("owners") or []) + list(self.owner_names(ch["addOwners"], where)), where)
        if ch.get("removeOwners"):
            rm = {n.lower() for n in self.owner_names(ch["removeOwners"], where)}
            x["owners"] = [n for n in x.get("owners") or [] if n.lower() not in rm]
        if ch.get("appendDetail"):
            x["detail"] = (str(x.get("detail") or "").rstrip() + "\n" + str(ch["appendDetail"]).strip()).strip()
        if ch.get("addTags"):
            x["tags"] = list(x.get("tags") or []) + [clean_tag(t) for t in ch["addTags"] if clean_tag(t)]
        if ch.get("removeTags"):
            rm = {clean_tag(t).lower() for t in ch["removeTags"]}
            x["tags"] = [t for t in x.get("tags") or [] if t.lower() not in rm]
        self.raid_touched.add(x["id"])
        if "tasks" in spec:
            self.pending_raid.append((x, spec["tasks"], where))

    def raid_remove(self, ref, where):
        x = self.find_raid(ref, where)
        self.p["raid"] = [y for y in self.raid_list() if y is not x]
        self.raid_touched.discard(x["id"])
        return x["id"]

    def apply_raid(self, spec, update):
        """Build spec: a list of items to add. Update spec: {"add": [...], "change": [...], "remove": [...]} (a list = add)."""
        if spec is None:
            return set()
        if isinstance(spec, list):
            spec = {"add": spec}
        if not isinstance(spec, dict) or (not update and set(spec) != {"add"}):
            raise SpecError("\"raid\" must be a list of RAID items" + (" or an object with add / change / remove" if update else ""))
        bad = set(spec) - {"add", "change", "remove"}
        if bad:
            raise SpecError(f"raid: unknown field(s) {sorted(bad)} - use add, change, remove")
        gone = set()
        for i, ref in enumerate(spec.get("remove") or []):
            gone.add(self.raid_remove(ref, f"raid.remove[{i}]"))
        for i, it in enumerate(spec.get("add") or []):
            self.raid_add(it, f"raid.add[{i}]" if update else f"raid[{i}]")
        for i, ch in enumerate(spec.get("change") or []):
            self.raid_change(ch, f"raid.change[{i}]")
        return gone

    def resolve_raid(self):
        for x, raw, where in self.pending_raid:
            if raw is None:
                continue
            if not isinstance(raw, list):
                raw = [raw]
            out = []
            for r in raw:
                tid = self.find_task(r, f"{where}.tasks")
                if tid not in out:
                    out.append(tid)
            x["tasks"] = out
        self.pending_raid = []

    def finish(self):
        """Tag every added/changed task and RAID item, and rebuild the project tag list."""
        T = self.p["tasks"]
        canon = {}
        for x in self.p.get("tags", []) + [TAG]:
            canon.setdefault(x.lower(), x)
        for x in self.p.get("raid") or []:                  # RAID items share the project's tag list with tasks
            if not isinstance(x, dict):
                continue
            tags = list(x.get("tags") or []) + ([TAG] if x.get("id") in self.raid_touched else [])
            seen, out = set(), []
            for g in tags:
                g = canon.setdefault(str(g).lower(), str(g))
                if g.lower() not in seen:
                    seen.add(g.lower())
                    out.append(g)
            x["tags"] = sort_tags(out)
        for t in T:
            if t["id"] in self.touched:
                t["tags"] = list(t.get("tags", [])) + [TAG]
            seen, tags = set(), []
            for x in t.get("tags", []):
                x = canon.setdefault(x.lower(), x)
                if x.lower() not in seen:
                    seen.add(x.lower())
                    tags.append(x)
            t["tags"] = sort_tags(tags)
        self.p["tags"] = sort_tags(canon.values())
        self.p["nextId"] = max([t["id"] for t in T], default=0) + 1
        log_history(self.p, self.hist_before)


# --------------------------------------------------------------------------- reference checks
def is_id(v):
    return isinstance(v, int) and not isinstance(v, bool)


def valid_dep(d):
    return isinstance(d, dict) and is_id(d.get("id"))


def check_references(p):
    """Warnings for links and assignments in an existing plan that point at nothing. Duplicate ids are an error."""
    T, R = p["tasks"], p.get("resources", [])
    for kind, items in (("task", T), ("resource", R)):
        ids = [x.get("id") for x in items]
        dup = sorted({i for i in ids if ids.count(i) > 1}, key=str)
        if dup:
            raise SpecError(f"duplicate {kind} id(s) {', '.join(map(str, dup))} - open the file in Timeline Pro, which repairs them, and save it")
    tids, rids = {t["id"] for t in T}, {r["id"] for r in R}
    out = []
    for t in T:
        at = f"BROKEN REFERENCE: task #{t['id']} ({t.get('name', '')})"
        for d in t.get("deps") or []:
            if not valid_dep(d):
                out.append(f"{at} has an unreadable predecessor {d!r}")
            elif d["id"] not in tids:
                out.append(f"{at}: predecessor #{d['id']} does not exist")
            elif d["id"] == t["id"]:
                out.append(f"{at} lists itself as a predecessor")
        out += [f"{at}: resource {r!r} does not exist" for r in t.get("resources") or [] if r not in rids]
    raid = p.get("raid") if isinstance(p.get("raid"), list) else []
    rids_ = [x.get("id") for x in raid if isinstance(x, dict)]
    dup = sorted({i for i in rids_ if rids_.count(i) > 1}, key=str)
    if dup:
        raise SpecError(f"duplicate RAID item id(s) {', '.join(map(str, dup))}" + REPAIR)
    for x in raid:
        if isinstance(x, dict):
            out += [f"BROKEN REFERENCE: RAID item R{x.get('id')} ({x.get('title', '')}): linked task #{i} does not exist"
                    for i in x.get("tasks") or [] if i not in tids]
    if out:
        out.append("broken references are ignored in the dates and costs above and left in the file; Timeline Pro removes them "
                   "(and lists them) when the file is opened, or fix them with an update that sets that task's \"deps\" or \"resources\"")
    return out


# --------------------------------------------------------------------------- scheduling (mirrors the app)
def schedule(p):
    T = p["tasks"]
    byid = {t["id"]: t for t in T}
    skip = p.get("skipWeekends", True) is not False
    hol = {day(h) for h in p.get("holidays", []) if is_date(h)}

    def wk(n):
        return (skip and dt.date.fromordinal(n).weekday() >= 5) or n in hol

    def next_work(n):
        while wk(n):
            n += 1
        return n

    def add_work(s, d):
        e, c = s, 0
        while c < d:
            if not wk(e):
                c += 1
            e += 1
        return e

    def shift_work(n, k):
        while k > 0:
            if not wk(n):
                k -= 1
            n += 1
        while k < 0:
            n -= 1
            if not wk(n):
                k += 1
        return n

    def start_from_end(e, d):
        s, c = e, 0
        while c < d:
            s -= 1
            if not wk(s):
                c += 1
        return s

    def count_work(a, b):
        return sum(1 for n in range(a, b) if not wk(n))

    stack = []
    for i, t in enumerate(T):
        t["level"] = max(0, min(int(t.get("level", 0)), T[i - 1]["level"] + 1 if i else 0))
        while stack and stack[-1]["level"] >= t["level"]:
            stack.pop()
        t["_parent"] = stack[-1] if stack else None
        t["_kids"], t["_sum"] = [], False
        if t["_parent"]:
            t["_parent"]["_sum"] = True
            t["_parent"]["_kids"].append(t)
        stack.append(t)
        # usable links only; the task's own list is left as it is so that nothing is lost on save
        at = f"task #{t['id']} ({t.get('name', '')})"
        t["_deps"] = []
        for d in t.get("deps") or []:
            if valid_dep(d) and d["id"] in byid and d["id"] != t["id"]:
                lag = float(d.get("lag") or 0)
                check_size(lag, at, "a lag", REPAIR)
                t["_deps"].append({"id": d["id"], "type": d.get("type", "FS"), "lag": js_round(lag)})
        if not t.get("milestone"):
            check_size(t.get("duration", 0) * unit_days(t.get("unit", "d"), skip), at, "a duration", REPAIR)
        if t.get("start") and not is_date(t["start"]):
            raise SpecError(f"{at}: start date {t['start']!r} must be a real date between {MIN_YEAR} and {MAX_YEAR}{REPAIR}")

    indeg = {t["id"]: 0 for t in T}
    succ = {t["id"]: [] for t in T}

    def edge(a, b):
        indeg[b] += 1
        succ[a].append(b)

    for t in T:
        t["_eff"] = []
        if t["_sum"]:
            for k in t["_kids"]:
                edge(k["id"], t["id"])
        else:
            a = t
            while a:
                for d in a["_deps"]:
                    t["_eff"].append(d)
                    edge(d["id"], t["id"])
                a = a["_parent"]
    q = [t["id"] for t in T if indeg[t["id"]] == 0]
    order = []
    while q:
        i = q.pop(0)
        order.append(i)
        for s in succ[i]:
            indeg[s] -= 1
            if not indeg[s]:
                q.append(s)
    if len(order) != len(T):
        stuck = [f"#{t['id']} {t['name']}" for t in T if t["id"] not in order]
        raise SpecError("circular dependency among: " + ", ".join(stuck[:12]) + (" …" if len(stuck) > 12 else "") +
                        " (Timeline Pro would drop ALL links when opening this file)")

    ps = day(p["startDate"])
    # status date, as in the app: unfinished work that should already be done by then moves to start from it
    sd = next_work(day(p["statusDate"])) if is_date(p.get("statusDate") or "") else None
    for i in order:
        t = byid[i]
        if t["_sum"]:
            t["_s"] = min(k["_s"] for k in t["_kids"])
            t["_e"] = max(k["_e"] for k in t["_kids"])
            t["_d"] = count_work(t["_s"], t["_e"])
            continue
        d = 0 if t.get("milestone") else max(1 if t["duration"] > 0 else 0, js_round(t["duration"] * unit_days(t["unit"], skip)))
        s = ps
        if t.get("start"):
            s = max(s, day(t["start"]))
        for dep in t["_eff"]:
            pr = byid[dep["id"]]
            typ, lag = dep["type"], dep["lag"]
            if typ == "SS":
                c = shift_work(pr["_s"], lag)
            elif typ == "FF":
                c = start_from_end(shift_work(pr["_e"], lag), d)
            elif typ == "SF":
                c = start_from_end(shift_work(pr["_s"], lag), d)
            else:
                c = shift_work(pr["_e"], lag)
            s = max(s, c)
        s = next_work(s)
        e, prog = add_work(s, d), float(t.get("progress") or 0)
        if sd is not None and prog < 100:
            if prog > 0:                                  # started: keeps its (actual) start; the unfinished work follows the status date
                if is_date(t.get("actualStart") or ""):
                    s = next_work(day(t["actualStart"]))
                done, e0 = js_round(d * prog / 100), add_work(s, d)
                e = max(e0, add_work(sd, d - done)) if d - done > 0 and add_work(s, done) < sd else e0
            elif s < sd:                                  # not started: starts on the status date
                s, e = sd, add_work(sd, d)
        t["_s"], t["_d"], t["_e"] = s, d, e

    for t in T:
        e = t["_e"]
        if e <= t["_s"]:
            t["_f"] = t["_s"]
        else:
            f = e - 1
            while f > t["_s"] and wk(f):
                f -= 1
            t["_f"] = f

    rate = {r["id"]: r.get("rate", 0) or 0 for r in p["resources"]}
    for t in T:
        t["_cost"] = 0.0
    for t in T:
        if t["_sum"] or t["_d"] == 0:
            continue
        daily = sum(rate.get(r, 0) * (t.get("engage", {}).get(str(r), 100)) / 100 for r in t["resources"])
        t["_cost"] = daily * t["_d"]
        a = t["_parent"]
        while a:
            a["_cost"] += t["_cost"]
            a = a["_parent"]
    return {"start": min((t["_s"] for t in T), default=ps), "end": max((t["_f"] for t in T), default=ps),
            "end_x": max((t["_e"] for t in T), default=ps),
            "cost": sum(t["_cost"] for t in T if not t["_sum"]), "count_work": count_work}


def strip_private(p):
    for t in p["tasks"]:
        for k in [k for k in t if k.startswith("_")]:
            del t[k]


# --------------------------------------------------------------------------- summary
def summary(p, warn=(), title=None):
    broken = check_references(p)
    info = schedule(p)
    T, R = p["tasks"], p["resources"]
    rname = {r["id"]: r["name"] for r in R}
    by_id = {t["id"] for t in T}
    out = []
    out.append(title or f"Project: {p['name']}")
    out.append(f"Start {fmt(day(p['startDate']))} · Finish {fmt(info['end'])} · "
               f"{info['count_work'](info['start'], info['end_x'])} working days · "
               f"{sum(1 for t in T if not t['_sum'])} tasks ({sum(1 for t in T if t.get('milestone') and not t['_sum'])} milestones) · "
               f"planned cost {usd(info['cost'])}" + (f" of {usd(p['budget'])} budget" if p.get("budget") else ""))
    out.append(f"Calendar: {'Mon-Fri' if p.get('skipWeekends', True) else '7-day'} week"
               + (f", {len(p.get('holidays', []))} non-working day(s)" if p.get("holidays") else "")
               + f" · Baselines: {len(p.get('baselines', []))}")
    out.append("")
    out.append(f"{'#':>4}  {'Task':<46} {'Start':<12} {'Finish':<12} {'Days':>4}  {'Cost':>10}  Resources / deps")
    for t in T:
        tag = " *" if TAG in t.get("tags", []) else "  "
        nm = ("  " * t["level"] + ("◆ " if t.get("milestone") and not t["_sum"] else "") + t["name"])
        nm = nm if len(nm) <= 44 else nm[:43] + "…"
        res = ", ".join(rname.get(r, f"MISSING RESOURCE {r}") + (f" {t['engage'][str(r)]}%" if str(r) in t.get("engage", {}) else "") for r in t["resources"]) if not t["_sum"] else "(summary)"
        deps = ", ".join(f"{d['id']}{'' if d.get('type', 'FS') == 'FS' else d['type']}{'' if not d.get('lag') else ('+' if d['lag'] > 0 else '') + str(d['lag']) + 'd'}"
                         + ("" if d["id"] in by_id else " (MISSING)") for d in t.get("deps") or [] if valid_dep(d))
        out.append(f"{t['id']:>4}{tag}{nm:<46} {iso(t['_s']):<12} {iso(t['_f']):<12} {t['_d']:>4}  {usd(t['_cost']):>10}  {res}{' | after ' + deps if deps else ''}")
    out.append("")
    out.append("Resources:")
    for r in R:
        n = sum(1 for t in T if not t["_sum"] and r["id"] in t["resources"])
        out.append(f"  {r['id']:>3}  {r['name']:<30} {usd(r.get('rate', 0)) + '/day' if r.get('rate') else 'RATE NOT SET':<14} on {n} task(s)")
    if not R:
        out.append("  (none)")
    raid = [x for x in (p.get("raid") or []) if isinstance(x, dict)]
    out.append("")
    out.append("RAID log:")
    for x in raid:
        mark = " *" if TAG in (x.get("tags") or []) else "  "
        bits = [", ".join(raid_owners(x)) or "no owner", f"due {x['due']}" if x.get("due") else "no due date"]
        if x.get("tasks"):
            bits.append("tasks " + ", ".join(f"#{i}" for i in x["tasks"]))
        out.append(f"  {'R' + str(x.get('id')):>4}{mark}{x.get('type', 'Risk'):<11} {x.get('severity', 'Med'):<4} {x.get('status', 'Open'):<6} "
                   f"{x.get('title', '')}  ({'; '.join(bits)})")
    if not raid:
        out.append("  (empty)")
    tagged = sum(1 for t in T if TAG in t.get("tags", []))
    rtagged = sum(1 for x in raid if TAG in (x.get("tags") or []))
    out.append("")
    out.append(f"* = tagged \"{TAG}\" for review ({tagged} task(s), {rtagged} RAID item(s)). Tags in project: {', '.join(p.get('tags', [])) or 'none'}")

    w = broken + list(warn)
    zero = [r["name"] for r in R if not r.get("rate")]
    if zero:
        w.append("day rate not set (0) for: " + ", ".join(zero) + " - costs for their work show as $0 until the rate is entered in Resources")
    idle = [f"#{t['id']} {t['name']}" for t in T if not t["_sum"] and not t.get("milestone") and not t["resources"]]
    if idle:
        w.append(f"{len(idle)} task(s) have no resources: " + ", ".join(idle[:10]) + (" …" if len(idle) > 10 else ""))
    nopts = sum(1 for t in T if not t["_sum"] and not t.get("milestone") and not t.get("points"))
    if nopts:
        w.append(f"{nopts} task(s) have no story points (optional - only needed for velocity/burndown)")
    for t in T:
        if t.get("deadline") and is_date(t["deadline"]) and t["_f"] > day(t["deadline"]):
            if t["_sum"] or (t.get("progress") or 0) < 100:
                late = max(1, info["count_work"](day(t["deadline"]) + 1, t["_f"] + 1))
                w.append(f"#{t['id']} {t['name']} MISSES ITS DEADLINE {t['deadline']}: forecast finish {iso(t['_f'])}, {late} working day(s) late")
    if p.get("budget") and info["cost"] > p["budget"]:
        w.append(f"planned cost {usd(info['cost'])} is over the {usd(p['budget'])} budget")
    today = dt.date.today().isoformat()
    for x in raid:
        if x.get("status", "Open") == "Open" and x.get("due") and is_date(x["due"]) and x["due"] < today:
            w.append(f"RAID R{x.get('id')} {x.get('type', 'Risk')} \"{x.get('title', '')}\" is past its due date {x['due']}")
    noown = [f"R{x.get('id')}" for x in raid if x.get("status", "Open") == "Open" and x.get("type") != "Decision" and not raid_owners(x)]
    if noown:
        w.append(f"{len(noown)} open RAID item(s) have no owner: {', '.join(noown)}")
    if w:
        out.append("")
        out.append("Warnings / follow-ups:")
        out += [f"  - {x}" for x in w]
    strip_private(p)
    return "\n".join(out)


# --------------------------------------------------------------------------- commands
def read_spec(path):
    with open(path, encoding="utf-8") as f:
        s = json.load(f)
    if not isinstance(s, dict):
        raise SpecError("the spec must be a JSON object")
    return s


def cmd_build(a):
    spec = read_spec(a.spec)
    bad = set(spec) - {"project", "resources", "tasks", "raid"}
    if bad:
        raise SpecError(f"unknown top-level field(s) {sorted(bad)} - a build spec has project, resources, tasks, raid")
    if os.path.exists(a.out) and not a.force:
        raise SpecError(f"{a.out} already exists - pick another name, use 'update', or pass --force")
    warn = []
    p = blank_project()
    b = Builder(p, warn)
    b.apply_project(spec.get("project") or {})
    if not (spec.get("project") or {}).get("startDate"):
        warn.append(f"no project.startDate given - using today ({p['startDate']})")
    b.apply_resources(spec.get("resources"))
    if not spec.get("tasks"):
        raise SpecError("the spec has no tasks")
    for i, s in enumerate(spec["tasks"]):
        p["tasks"] += b.make_task(s, 0, f"tasks[{i}]")
    b.resolve_deps()
    b.apply_raid(spec.get("raid"), update=False)
    b.resolve_raid()
    b.finish()
    p["baselines"], p["baselineSel"] = [], ""
    text = summary(p, warn, f"NEW PLAN: {p['name']}  ->  {a.out}")
    write_project(p, a.out)
    print(text)


def cmd_update(a):
    spec = read_spec(a.spec)
    bad = set(spec) - {"project", "resources", "add", "change", "remove", "raid"}
    if bad:
        raise SpecError(f"unknown top-level field(s) {sorted(bad)} - an update spec has project, resources, add, change, remove, raid")
    p = load_project(a.plan)
    p.setdefault("tags", [])
    p.setdefault("resources", [])
    for t in p["tasks"]:
        t.setdefault("tags", [])
        t.setdefault("engage", {})
        t.setdefault("deps", [])
        t.setdefault("level", 0)
    warn = []
    b = Builder(p, warn)
    b.apply_project(spec.get("project"))
    b.apply_resources(spec.get("resources"))
    removed = set()
    for i, ref in enumerate(spec.get("remove") or []):
        removed |= b.remove(ref, f"remove[{i}]")
    for i, blk in enumerate(spec.get("add") or []):
        b.add_block(blk, f"add[{i}]")
    for i, ch in enumerate(spec.get("change") or []):
        b.change(ch, f"change[{i}]")
    b.resolve_deps()
    raid_gone = b.apply_raid(spec.get("raid"), update=True)
    b.resolve_raid()
    b.finish()
    if removed:
        warn.append(f"removed task(s): {', '.join('#' + str(x) for x in sorted(removed))}")
    if raid_gone:
        warn.append(f"removed RAID item(s): {', '.join('R' + str(x) for x in sorted(raid_gone))}")
    if a.out:
        if os.path.exists(a.out) and not a.force and os.path.abspath(a.out) != os.path.abspath(a.plan):
            raise SpecError(f"{a.out} already exists - pick another name or pass --force")
        if os.path.abspath(a.out) == os.path.abspath(a.plan):
            raise SpecError("to update in place, leave out -o")
        if p.get("baselines"):
            warn.append(f"the new file starts without baselines ({len(p['baselines'])} dropped) - create one in the app after review")
        p["baselines"], p["baselineSel"] = [], ""
        dest, note, bak = a.out, "NEW PLAN (copy of " + os.path.basename(a.plan) + " with changes)", None
    else:
        stem, ext = os.path.splitext(a.plan)
        bak = f"{stem}_backup_{dt.datetime.now().strftime('%Y-%m-%d_%H%M%S')}{ext or '.json'}"
        dest, note = a.plan, f"UPDATED IN PLACE (backup: {bak})"
    n_new = sum(1 for t in p["tasks"] if t["id"] in b.touched)
    n_raid = len(b.raid_touched)
    text = summary(p, warn, f"{note}: {p['name']}  ->  {dest}\n{n_new} task(s) and {n_raid} RAID item(s) added or changed and tagged \"{TAG}\"")   # validates (cycles) first
    if bak:
        shutil.copy2(a.plan, bak)
    write_project(p, dest)
    print(text)


def cmd_summary(a):
    p = load_project(a.plan)
    for t in p["tasks"]:
        t.setdefault("tags", [])
        t.setdefault("engage", {})
        t.setdefault("deps", [])
    p.setdefault("resources", [])
    p.setdefault("skipWeekends", True)
    print(summary(p))


def main(argv=None):
    ap = argparse.ArgumentParser(description="Build or update Timeline Pro plans for the Hand-In Skill.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build", help="create a new plan from a spec")
    b.add_argument("spec")
    b.add_argument("-o", "--out", required=True)
    b.add_argument("--force", action="store_true", help="overwrite OUT if it exists")
    u = sub.add_parser("update", help="apply an update spec to an existing plan")
    u.add_argument("plan")
    u.add_argument("spec")
    u.add_argument("-o", "--out", help="write a new plan file instead of updating in place")
    u.add_argument("--force", action="store_true")
    s = sub.add_parser("summary", help="print a plan's tasks, ids, dates, costs and warnings")
    s.add_argument("plan")
    a = ap.parse_args(argv)
    try:
        {"build": cmd_build, "update": cmd_update, "summary": cmd_summary}[a.cmd](a)
    except SpecError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 2
    except (OSError, json.JSONDecodeError) as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
