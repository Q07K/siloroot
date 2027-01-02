"""Separate transfer challenge. Run after the main comparison. No model."""
import argparse
import json
import tempfile
from pathlib import Path
from run import BASE, Rejected, Trial, digest, load


def challenge(binary, rows):
    report = []
    with tempfile.TemporaryDirectory(prefix="sr-delivery-") as temp:
        for item in rows:
            uid = item["id"]
            home = Path(temp) / uid
            home.mkdir()
            t = Trial(binary, home)
            build = t.cli("doctor")["build"]
            t.init(True)
            at = t.a
            try:
                if uid.startswith("R"):
                    t.record("sample", "experience", item["topic"], item["next"], item["observation"])
                    t.record("noise", "experience", "환경", "필터 교환", "실외 온도와 습도 관측")
                    need = [item["observation"], item["next"]]
                    avoid = ["필터 교환"]
                else:
                    t.sign("review", item["topic"], item["observation"], category="task", work_state="handoff",
                           owner=item["owner"], next=item["next"], proof="대조 일지", reason="진행 확인")
                    t.sign("distraction", "기록실", "폐기 장부 점검", category="task",
                           work_state="open", owner="문서반", next="폐기표 정리")
                    t.receive(t.publish())
                    at = t.b
                    need = [item["owner"], item["next"], "대조 일지"]
                    avoid = ["문서반", "폐기표 정리"]
            except Rejected as ex:
                if not uid.startswith("T") or "unknown field " not in str(ex):
                    raise
                for level in (1, 2, 3):
                    report.append(dict(id=uid, level=level, status="unsupported"))
                continue
            for level, prompt in enumerate(item["questions"], 1):
                texts = t.prompts(prompt, at)
                ok = [all(word in text for word in need) and not any(word in text for word in avoid) for text in texts]
                report.append(dict(id=uid, level=level, hosts=ok, status="pass" if all(ok) else "fail",
                                   wrong=any(word in text for text in texts for word in avoid),
                                   chars=list(map(len, texts))))
    return dict(build=build, binary_sha256=digest(binary), probes=report, inputs={
        k: digest(BASE / k) for k in ["delivery.py", "delivery.json", "run.py", "grade.py"]})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--bin", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    rows = load("delivery.json")
    qs = [q for row in rows for q in row["questions"]]
    if len(rows) != 12 or len(set(qs)) != 36 or any(len(r["questions"]) != 3 for r in rows):
        raise ValueError("Expected 12 three-way probes")
    if args.out.exists():
        parser.error("Choose a new destination")
    result = challenge(args.bin.resolve(strict=True), rows)
    with args.out.open("x", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(result["build"], [(x["id"], x["level"], x["status"]) for x in result["probes"]])
