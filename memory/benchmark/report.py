"""Produce a comparison without exporting user names, file paths or hook text."""
import argparse
from collections import Counter
import json
from pathlib import Path
from grade import AXES, MANUAL, grade_word, summarize, validate
from run import BASE, digest, load


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def public(main, delivery):
    cases, words, probes = load("cases.json"), load("wording.json"), load("delivery.json")
    validate(cases, words)
    require(main["protocol"] == 1, "protocol")
    for k in ("build", "binary_sha256"):
        require(main[k] == delivery[k], "binary mismatch")
    for data, files in ((main, ["cases.json","wording.json","grade.py","run.py"]),
                        (delivery, ["delivery.json","delivery.py","grade.py","run.py"])):
        require(data["inputs"] == {f:digest(BASE / f) for f in files}, "input files changed")
    require([r["id"] for r in main["cases"]] == [c["id"] for c in cases], "case list")
    notes = []
    for row in main["cases"]:
        uid = row["id"]
        tests = row["checks"]
        labels = [t["check"] for t in tests if not t["ok"]]
        if uid in MANUAL:
            require(row["status"] == "manual" and not tests, "manual result cannot be automated")
        else:
            require(tests and all(isinstance(t["ok"], bool) for t in tests), "empty or invalid checks")
            expected = "rejected" if "operation rejected" in labels else "fail" if labels else "pass"
            require(row["status"] == expected, "wrong verdict")
        # Never include unfiltered command output. Even 'doctor' includes a local path.
        notes.append([uid, row["status"], labels])
    suite = main["wording"]
    expected = [(g["id"], n, g["topic"]) for g in words["groups"] for n in (1, 2, 3)]
    require([(r["id"], r["level"], r["topic"]) for r in suite] == expected, "incomplete reformulations")
    valid_ids = {prefix + row[0] for prefix in ["rule-", "extra-"] for row in words["subjects"]}
    for item in suite:
        require(len(item["hits"]) == 2 and all(set(row) <= valid_ids for row in item["hits"]), "unknown response")
        require(item["passed"] == grade_word(item["topic"], item["hits"]), "incorrect policy score")
    scores = summarize(main["cases"], suite, cases)
    require(scores == main["summary"], "stale summary")
    items = delivery["probes"]
    require([(p["id"], p["level"]) for p in items] ==
            [(p["id"], level) for p in probes for level in (1, 2, 3)], "incomplete probes")
    for p in items:
        if p["status"] == "unsupported":
            require("hosts" not in p, "unsupported has host results")
        else:
            require(len(p["hosts"]) == 2 and (p["status"] == ("pass" if all(p["hosts"]) else "fail")), "probe verdict")
    matrix = {}
    for axis in AXES:
        cells = []
        for level in (1, 2, 3):
            if axis == "V":
                count = Counter("pass" if x["passed"] else "fail" for x in suite if x["level"] == level)
            else:
                count = Counter(x["status"] for x in items if x["id"].startswith(axis) and x["level"] == level)
            cells.append([count["pass"], sum(count.values()), count["unsupported"]])
        matrix[axis] = cells
    return dict(build=main["build"], binary=main["binary_sha256"], checks=notes, summary=scores, delivery=matrix,
                rules=[[x["id"],x["level"],x["hits"]] for x in suite],
                transfers=[[p["id"],p["level"],p["status"],p.get("hosts"),p.get("chars")] for p in items])


def comparison(folder, builds):
    reports = []
    for version in builds:
        def read(name):
            return json.loads((folder / f"{name}-v1-{version}.json").read_text(encoding="utf-8"))
        result = public(read("measure"), read("delivery"))
        require(result["build"] == version, "incorrect build label")
        reports.append(result)
    inputs = {f:digest(BASE / f) for f in ["cases.json","wording.json","delivery.json","grade.py","run.py","delivery.py"]}
    return dict(protocol=1, inputs=inputs, builds=reports)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("builds", nargs="+")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    report = comparison(args.folder, args.builds)
    with args.out.open("x", encoding="utf-8") as f:
        f.write(json.dumps(report, ensure_ascii=False, separators=(",", ":"))+"\n")
    for result in report["builds"]:
        print(result["build"], result["delivery"])
