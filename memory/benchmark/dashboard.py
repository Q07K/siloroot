"""Build an offline viewer from a sanitized comparison. No remote resources."""
import argparse
import json
from pathlib import Path
from grade import grade_word
from run import BASE, digest, load


def dataset(report):
    for path, value in report["inputs"].items():
        if digest(BASE / path) != value:
            raise ValueError("Benchmark inputs differ from this report")
    if len(report["builds"]) != 2:
        raise ValueError("Expected two builds")
    cases = load("cases.json")
    words = load("wording.json")
    extra = load("delivery.json")
    rules = {name: f"{rule} · {exception}" for name, rule, exception in words["subjects"]}
    rows = {}
    for item in cases:
        rows[item["id"]] = dict(item, axis=item["id"][0], tab="check", observations=[])
    for item in words["groups"] + extra:
        key = item["id"]
        axis = "V" if key.startswith("L") else key[0]
        topic = item["topic"]
        if axis == "V":
            context = "6개 업무의 승인된 기본 규칙과 예외"
            expect = rules.get(topic, "시험 정책을 주입하지 않음")
        else:
            context = topic + " · " + item["observation"]
            need = [item["owner"], "대조 일지"] if axis == "T" else [item["observation"]]
            expect = " · ".join(need + [item["next"]])
        for level, q in enumerate(item["questions"], 1):
            rows[key, level] = dict(id=key, level=level, axis=axis, tab="request", channel="hook",
                                    context=context, question=q, expect=expect, topic=topic, observations=[])
    for build in report["builds"]:
        for uid, status, labels in build["checks"]:
            rows[uid]["observations"].append([status, ", ".join(labels)])
        for uid, level, hits in build["rules"]:
            row = rows[uid, level]
            status = "pass" if grade_word(row["topic"], hits) else "fail"
            names = [", ".join(host) or "정책 ID 없음" for host in hits]
            row["observations"].append([status, " / ".join(names)])
        for uid, level, status, hosts, chars in build["transfers"]:
            detail = ""
            if hosts is not None:
                detail = " / ".join(f"{'충족' if passed else '미달'} ({size}자)"
                                    for passed, size in zip(hosts, chars))
            rows[uid, level]["observations"].append([status, detail])
    if len(rows) != 156 or any(len(r["observations"]) != 2 for r in rows.values()):
        raise ValueError("Incomplete comparison")
    return dict(builds=[b["build"] for b in report["builds"]], rows=list(rows.values()))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--results", type=Path, default=BASE / "results.json")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    data = dataset(json.loads(args.results.read_bytes()))
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    template = (BASE / "view.html").read_text(encoding="utf-8")
    with args.out.open("x", encoding="utf-8") as f:
        f.write(template.replace("/*BENCHMARK*/null", payload))
