#!/usr/bin/env python3
"""Audit raw Timeline Pro .json files for broken references and impossible dates.

Reads files only. Looks at the data *before* the app repairs it on load.

  audit_plan.py [--json] [--today YYYY-MM-DD] FILE...

Exit code: 0 no errors, 1 errors found, 2 a file could not be read.
"""
import argparse
import copy
import datetime as dt
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "skills", "hand-in", "scripts"))
sys.dont_write_bytecode = True
import handin  # noqa: E402  (scheduler used to recompute dates)


def is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def audit_tasks(p, out, today, where=""):
    """Reference and date checks for one project (the live plan or a baseline snapshot)."""
    def add(level, code, msg):
        out.append({"level": level, "code": code, "msg": where + msg})

    T = [t for t in p.get("tasks", []) if isinstance(t, dict)]
    R = [r for r in p.get("resources", []) if isinstance(r, dict)]
    for kind, items in (("task", T), ("resource", R)):
        seen = set()
        for x in items:
            i = x.get("id")
            if not is_int(i) or i <= 0:
                add("error", "bad-id", f"{kind} {x.get('name')!r} has an invalid id {i!r}")
            elif i in seen:
                add("error", "duplicate-id", f"{kind} id {i} is used more than once")
            seen.add(i) if is_int(i) else None
    tid = {t["id"]: t for t in T if is_int(t.get("id"))}
    rid = {r["id"] for r in R if is_int(r.get("id"))}

    # outline
    parent, stack, kids = {}, [], {}
    prev = -1
    for t in T:
        lv = t.get("level", 0) or 0
        if lv > prev + 1:
            add("warning", "outline-gap", f"task #{t.get('id')} skips an outline level")
            lv = prev + 1
        prev = lv
        while stack and stack[-1][0] >= lv:
            stack.pop()
        if stack:
            parent[t.get("id")] = stack[-1][1]
            kids.setdefault(stack[-1][1], []).append(t.get("id"))
        stack.append((lv, t.get("id")))

    def ancestors(i):
        while i in parent:
            i = parent[i]
            yield i

    for t in T:
        label = f"task #{t.get('id')} {str(t.get('name', ''))[:40]!r}"
        res = t.get("resources") or []
        for r in res:
            if r not in rid:
                add("error", "missing-resource", f"{label} is assigned resource {r!r}, which does not exist")
        if len(res) != len({str(r) for r in res}):
            add("warning", "duplicate-assignment", f"{label} lists a resource twice")
        for k in (t.get("engage") or {}):
            if str(k) not in {str(r) for r in res}:
                add("warning", "orphan-engagement", f"{label} has engagement for unassigned resource {k}")
        seen = set()
        for d in t.get("deps") or []:
            ref = d.get("id") if isinstance(d, dict) else d
            if ref not in tid:
                add("error", "missing-predecessor", f"{label} depends on task {ref!r}, which does not exist")
                continue
            if ref == t.get("id"):
                add("error", "self-dependency", f"{label} depends on itself")
            elif ref in set(ancestors(t.get("id"))) or t.get("id") in set(ancestors(ref)):
                add("error", "hierarchy-loop", f"{label} depends on its own summary or subtask #{ref}")
            if isinstance(d, dict) and d.get("type", "FS") not in ("FS", "SS", "FF", "SF"):
                add("error", "bad-dependency-type", f"{label}: unknown link type {d.get('type')!r}")
            if ref in seen:
                add("warning", "duplicate-dependency", f"{label} lists predecessor #{ref} twice")
            seen.add(ref)

        for d in t.get("deps") or []:
            lag = d.get("lag") if isinstance(d, dict) else None
            if isinstance(lag, (int, float)) and abs(lag) > handin.MAX_DAYS:
                add("error", "over-limit", f"{label} has a lag of {lag} days")
        length = t.get("duration", 0)
        if isinstance(length, (int, float)) and length * handin.unit_days(t.get("unit", "d"), p.get("skipWeekends", True) is not False) > handin.MAX_DAYS:
            add("error", "over-limit", f"{label} has a duration of {length}")
        summary = t.get("id") in kids or t.get("summary")
        start, finish = t.get("scheduledStart"), t.get("scheduledFinish")
        for k in ("start", "scheduledStart", "scheduledFinish", "doneAt"):
            if t.get(k) and not handin.is_date(t[k]):
                add("error", "bad-date", f"{label}: {k} {t[k]!r} is not a real date between 1900 and 2200")
        if handin.is_date(start) and handin.is_date(finish) and finish < start:
            add("error", "finish-before-start", f"{label} finishes {finish}, before it starts {start}")
        dur = t.get("duration", 0)
        if not isinstance(dur, (int, float)) or dur < 0:
            add("error", "bad-duration", f"{label} has duration {dur!r}")
        elif not summary:
            if t.get("milestone") and dur > 0:
                add("error", "milestone-with-duration", f"{label} is a milestone with duration {dur}")
            if not t.get("milestone") and dur == 0:
                add("warning", "zero-duration", f"{label} has no duration but is not marked as a milestone")
        prog = t.get("progress", 0) or 0
        if not 0 <= prog <= 100:
            add("error", "bad-progress", f"{label} is {prog}% complete")
        if summary:
            continue
        done = t.get("doneAt")
        if handin.is_date(done):
            if prog < 100:
                add("error", "done-date-unfinished", f"{label} has a completion date but is {prog}% complete")
            if handin.is_date(start) and done < start:
                add("error", "done-before-start", f"{label} was completed {done}, before it starts {start}")
            if done > today:
                add("error", "done-in-future", f"{label} has a completion date in the future ({done})")
        elif prog >= 100 and not where:
            add("warning", "done-without-date", f"{label} is 100% complete with no completion date")
        if prog > 0 and handin.is_date(start) and start > today:
            add("warning", "progress-before-start", f"{label} is {prog}% complete but starts in the future ({start})")
        if prog > 0:
            for d in t.get("deps") or []:
                q = tid.get(d.get("id")) if isinstance(d, dict) else None
                if q and d.get("type", "FS") == "FS" and q.get("id") not in kids and (q.get("progress", 0) or 0) < 100 and not q.get("milestone"):
                    add("warning", "started-before-predecessor",
                        f"{label} is {prog}% complete but predecessor #{q['id']} is only {q.get('progress', 0)}%")


def audit(path, today):
    out = []

    def add(level, code, msg):
        out.append({"level": level, "code": code, "msg": msg})

    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    p = data.get("project", data) if isinstance(data, dict) else None
    if not isinstance(p, dict) or not isinstance(p.get("tasks"), list):
        add("error", "not-a-project", "not a Timeline Pro project file")
        return out
    if not handin.is_date(p.get("startDate")):
        add("error", "bad-date", f"project start date {p.get('startDate')!r} is not a real date between 1900 and 2200")
    for h in p.get("holidays") or []:
        if not handin.is_date(h):
            add("error", "bad-date", f"holiday {h!r} is not a real date between 1900 and 2200")
    audit_tasks(p, out, today)
    ids = [t.get("id") for t in p["tasks"] if is_int(t.get("id"))]
    if ids and is_int(p.get("nextId")) and p["nextId"] <= max(ids):
        add("error", "next-id", f"nextId {p['nextId']} would reuse an existing task id")
    for b in p.get("baselines") or []:
        audit_tasks(b.get("project") or {}, out, today, f"baseline {b.get('title')!r}: ")

    # recompute the schedule and compare it with the dates saved in the file
    if handin.is_date(p.get("startDate")) and not any(i["code"] in ("bad-id", "duplicate-id", "bad-date", "bad-duration") for i in out) and not any(i["code"] == "over-limit" for i in out):
        q = copy.deepcopy(p)
        q.setdefault("resources", [])
        for t in q["tasks"]:
            t.setdefault("resources", [])
            t.setdefault("engage", {})
            t.setdefault("unit", "d")
            t.setdefault("duration", 0)
            t["deps"] = [{"id": d.get("id"), "type": d.get("type", "FS"), "lag": d.get("lag", 0)} for d in t.get("deps") or []]
        try:
            handin.schedule(q)
        except handin.SpecError as e:
            add("error", "dependency-loop", str(e))
        else:
            ps = handin.day(p["startDate"])
            for t, s in zip(p["tasks"], q["tasks"]):
                a, b = handin.iso(s["_s"]), handin.iso(s["_f"])
                if s["_f"] < s["_s"]:
                    add("error", "finish-before-start", f"task #{t['id']} recomputes to finish before it starts")
                if s["_s"] < ps:
                    add("error", "before-project-start", f"task #{t['id']} starts before the project")
                sf, ff = t.get("scheduledStart"), t.get("scheduledFinish")
                if sf is None and ff is None:
                    add("info", "no-saved-dates", f"task #{t['id']} has no saved scheduled dates")
                elif (sf, ff) != (a, b):
                    add("warning", "stale-dates", f"task #{t['id']} saved as {sf} to {ff}, but its links and calendar give {a} to {b}")
    return out


def main():
    ap = argparse.ArgumentParser(description="Audit Timeline Pro plan files (read only).")
    ap.add_argument("files", nargs="+")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--today", default=dt.date.today().isoformat())
    a = ap.parse_args()
    res, code = {}, 0
    for f in a.files:
        try:
            res[f] = audit(f, a.today)
        except Exception as e:  # report unreadable or badly shaped files instead of stopping
            res[f] = [{"level": "error", "code": "unreadable", "msg": f"{type(e).__name__}: {e}"}]
            code = 2
        if code == 0 and any(i["level"] == "error" for i in res[f]):
            code = 1
    if a.json:
        print(json.dumps(res, indent=1))
    else:
        for f, items in res.items():
            n = {k: sum(i["level"] == k for i in items) for k in ("error", "warning", "info")}
            print(f"{f}: {n['error']} error(s), {n['warning']} warning(s), {n['info']} note(s)")
            for i in items:
                print(f"  {i['level'].upper():<7} {i['code']:<26} {i['msg']}")
    return code


if __name__ == "__main__":
    sys.exit(main())
