#!/usr/bin/env python3
"""Render a Timeline Pro plan (.json) as one self-contained, offline 3D HTML page.

The page holds the plan data and a bundled copy of three.js, so it opens straight from disk
with no server and no network.

usage:
  build.py <plan.json> [out.html]      out defaults to <plan>_3D.html next to the plan
  build.py --check                     report whether the build tools are installed

Needs Node.js 18+ with this skill's packages installed once: run `npm ci` in the skill folder.
Python 3.8+, standard library only.
"""
import argparse, html, json, os, pathlib, shutil, subprocess, sys, tempfile

SKILL = pathlib.Path(__file__).resolve().parent.parent
VIEWER = SKILL / "viewer"
NM = SKILL / "node_modules"
HANDIN = SKILL.parent / "hand-in" / "scripts"
TASK_KEYS = ("id", "name", "duration", "deps", "resources", "progress", "notes", "milestone",
             "level", "scheduledStart", "scheduledFinish", "slackDays", "critical", "lane")


class BuildError(Exception):
    pass


def esbuild_path():
    exe = NM / ".bin" / ("esbuild.cmd" if os.name == "nt" else "esbuild")
    return exe if exe.exists() and (NM / "three").is_dir() else None


def load_plan(path):
    try:
        with open(path, encoding="utf-8") as f:
            raw = json.load(f)
    except (OSError, ValueError) as e:
        raise BuildError(f"can't read {path}: {e}")
    p = raw.get("project") if isinstance(raw, dict) and "project" in raw else raw
    if not isinstance(p, dict) or not isinstance(p.get("tasks"), list):
        raise BuildError(f"{path} is not a Timeline Pro project file")
    if not p["tasks"]:
        raise BuildError(f"{path} has no tasks to show")
    return p


def fill_dates(p):
    """Files saved by the app carry each task's scheduled dates. If any are missing, schedule the plan
    with the Hand-In Skill's scheduler (the same rules as the app). Returns a note for the user, or ''."""
    if all(t.get("scheduledStart") and t.get("scheduledFinish") for t in p["tasks"]):
        return ""
    if not (HANDIN / "handin.py").exists():
        raise BuildError("this plan has no scheduled dates. Open it in Timeline Pro and save it, then try again.")
    sys.path.insert(0, str(HANDIN))
    import copy, handin  # noqa: E402
    q = copy.deepcopy(p)
    handin.schedule(q)
    for t, s in zip(p["tasks"], q["tasks"]):
        t["scheduledStart"], t["scheduledFinish"] = handin.iso(s["_s"]), handin.iso(s["_f"])
    return "scheduled dates were missing, so they were worked out from the plan"


def slim(p):
    tasks = [{k: t.get(k) for k in TASK_KEYS} for t in p["tasks"]]
    known = any("critical" in t for t in p["tasks"])
    return {
        "name": p.get("name") or "Untitled Project",
        "startDate": p.get("startDate") or min(t["scheduledStart"] for t in tasks),
        "description": p.get("description", ""),
        "lanes": p.get("lanes", []),
        "resources": [{"id": r["id"], "name": r.get("name", f"Resource {r['id']}"), "color": r.get("color") or "#8d97b5"}
                      for r in p.get("resources", [])],
        "tasks": tasks,
        "critKnown": known,
    }


def build(plan_path, out_path):
    exe = esbuild_path()
    if not exe:
        raise BuildError(f"the build tools aren't installed. Run this once:\n  cd {SKILL} && npm ci")
    p = load_plan(plan_path)
    note = fill_dates(p)
    data = slim(p)
    # '</' would end the inline <script>; escape it
    plan_js = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
    with tempfile.TemporaryDirectory() as tmp:
        bundle = pathlib.Path(tmp) / "bundle.js"
        r = subprocess.run([str(exe), str(VIEWER / "main.js"), "--bundle", "--minify", "--format=iife",
                            f"--outfile={bundle}", "--log-level=warning"],
                           env=dict(os.environ, NODE_PATH=str(NM)), capture_output=True, text=True)
        if r.returncode:
            raise BuildError("esbuild failed:\n" + (r.stderr or r.stdout))
        js = bundle.read_text(encoding="utf-8").replace("</script", "<\\/script")
    page = (VIEWER / "template.html").read_text(encoding="utf-8")
    page = page.replace("/*TITLE*/", html.escape(data["name"]) + " — 3D plan view", 1)
    page = page.replace("/*PLAN*/", plan_js, 1)
    page = page.replace("/*BUNDLE*/", js, 1)
    pathlib.Path(out_path).write_text(page, encoding="utf-8")
    notes = [note] if note else []
    if not data["critKnown"]:
        notes.append("the file has no critical-path data (open and save it in Timeline Pro to include it)")
    return len(page), notes


def main(argv=None):
    ap = argparse.ArgumentParser(description="Render a Timeline Pro plan as a self-contained 3D HTML page.")
    ap.add_argument("plan", nargs="?", help="Timeline Pro project file (.json)")
    ap.add_argument("out", nargs="?", help="output .html (default: <plan>_3D.html next to the plan)")
    ap.add_argument("--check", action="store_true", help="report whether the build tools are installed")
    a = ap.parse_args(argv)
    if a.check:
        ok = bool(esbuild_path())
        print("ready" if ok else f"not installed: run `npm ci` in {SKILL}"
              + ("" if shutil.which("npm") else " (Node.js/npm not found on PATH)"))
        return 0 if ok else 1
    if not a.plan:
        ap.error("give a plan file")
    out = a.out or str(pathlib.Path(a.plan).with_name(pathlib.Path(a.plan).stem + "_3D.html"))
    try:
        size, notes = build(a.plan, out)
    except BuildError as e:
        print("error: " + str(e), file=sys.stderr)
        return 1
    print(f"wrote {out} ({size // 1024} KB)")
    for n in notes:
        print("note: " + n)
    return 0


if __name__ == "__main__":
    sys.exit(main())
