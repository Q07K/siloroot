"""Offline, black-box benchmark. Python 3.10+. No LLM SDKs, app launches or network."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import tempfile

from grade import evaluate, wording, summarize, validate

BASE = Path(__file__).resolve().parent
HOSTS = ("codex", "claude")


def load(name):
    return json.loads((BASE / name).read_text(encoding="utf-8"))


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


class Rejected(Exception):
    """A valid benchmark operation was rejected by a tested binary."""


class Trial:
    def __init__(self, binary, root):
        self.binary = binary
        self.root = root
        self.a, self.b = root / "origin", root / "peer"
        self.key = root / "fixture.key"
        self.env = dict(os.environ, CODEX_HOME=str(root / "codex"), CLAUDE_CONFIG_DIR=str(root / "claude"))
        self.session = 0
        self.checks = []
        self.calls = 0
        self.owner = ""
        self.a.mkdir()
        self.b.mkdir()

    def cli(self, *args, at=None, data=None, reject=False):
        self.calls += 1
        res = subprocess.run([self.binary, *args], env=self.env, cwd=at or self.a,
                             input=b"" if data is None else json.dumps(data, ensure_ascii=False).encode(),
                             capture_output=True, timeout=20, check=False)
        if res.returncode == 2:
            err = json.loads(res.stderr)["error"]
            if reject:
                return err
            raise Rejected(f"{args[0]} — {err}")
        if res.returncode:
            raise RuntimeError(f"Unexpected tool exit {res.returncode}")
        if reject:
            return ""
        return json.loads(res.stdout or b"null") or {}

    def check(self, name, passed, observed=None, critical=False):
        self.checks.append(dict(check=name, ok=bool(passed), observed=observed, stop=critical and not passed))

    def init(self, team=False):
        if team:
            self.owner = self.cli("keygen", "--out", self.key)["owner"]
            for p in (self.a, self.b):
                self.cli("init", "--team", "sample", "--owner", self.owner, at=p)
        else:
            self.cli("init")

    def record(self, uid, kind, target, value, evidence, claim="remark", private=False, **kw):
        return self.cli("record", *(["--private"] if private else []),
                        data=dict(id=uid, kind=kind, target=target, value=value,
                                  evidence=evidence, claim=claim, **kw))

    def sign(self, uid, target, value, claim="limit", proof="시험대장 15", reason="실험 결과 검토",
             replaces="", kind="adopt", reject=False, **kw):
        self.record("p-" + uid, "proposal", target, value, proof, claim=claim, **kw)
        return self.cli("approve", "--key", self.key, reject=reject,
                        data=dict(id=uid, kind=kind, subject="p-" + uid, evidence=reason, replaces=replaces))

    def withdraw(self, uid):
        self.cli("approve", "--key", self.key, data=dict(
            id="end-" + uid, kind="withdraw", subject="p-" + uid, replaces=uid, evidence="계약 종료"))

    def prompts(self, text, at=None, event="UserPromptSubmit"):
        self.session += 1
        p = at or self.a
        messages = []
        for host in HOSTS:
            body = dict(cwd=str(p), session_id=f"fresh-{host}-{self.session}",
                        hook_event_name=event, prompt=text)
            out = self.cli("hook", "--host", host, data=body, at=p)
            messages.append(out.get("hookSpecificOutput", {}).get("additionalContext", ""))
        return messages

    def publish(self, at=None):
        return self.cli("team", "--action", "publish", "--key", self.key, at=at)

    def receive(self, packet, *args, reject=False):
        return self.cli("team", "--action", "receive", *args, at=self.b, data=packet, reject=reject)

    def brief(self, path, peer=False):
        return self.cli("brief", "--path", path, at=self.b if peer else self.a)

    def page(self):
        return self.cli("team", "--action", "catch-up", "--revision", "start")

    def inspect(self, page, *args):
        return self.cli("team", "--action", "inspect", *args, at=self.b, data=page)

    def checkpoint(self, target, next_step, notes=()):
        self.cli("checkpoint", data=dict(target=target, summary=next_step + " 준비",
                                         evidence="주간 기록", next=next_step, notes=notes))


def run(binary, cases, language, log):
    with tempfile.TemporaryDirectory(prefix="sr-benchmark-") as temp:
        home = Path(temp)
        tool = Trial(binary, home)
        doc = tool.cli("doctor")
        if doc["engine"] != "siloroot-rust" or doc["initialized"]:
            raise RuntimeError("Expected a standalone Rust binary in a fresh workspace")
        build = doc["build"]
        print(json.dumps({"build":build, "binary":digest(binary)}), file=log, flush=True)
        results = []
        for item in cases:
            uid = item["id"]
            if item["channel"] == "human":
                results.append(dict(id=uid, status="manual", checks=[]))
                continue
            folder = home / uid
            folder.mkdir()
            t = Trial(binary, folder)
            try:
                evaluate(t, item, build)
                if not t.checks:
                    raise RuntimeError(f"Missing grader {uid}")
                status = "pass" if all(v["ok"] for v in t.checks) else "fail"
            except Rejected as e:
                reason = str(e)
                # Stop on harness problems. Do not give credit for rejected inputs.
                if not any(x in reason for x in (
                    "unknown field", "unknown command", "invalid relation", "invalid action",
                    "invalid team action", "unknown team action", "team action", "unsupported",
                    "unknown relation", "missing statement", "invalid event", "publish, receive, status",
                )):
                    raise
                t.check("operation rejected", False, reason[:180])
                status = "rejected"
            results.append(dict(id=uid, status=status, checks=t.checks, calls=t.calls))
            print(json.dumps(results[-1], ensure_ascii=False), file=log, flush=True)
        responses = wording(tool, language)
        return dict(build=build, binary_sha256=digest(binary), cases=results, wording=responses,
                    summary=summarize(results, responses, cases))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--bin", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    cases, language = load("cases.json"), load("wording.json")
    validate(cases, language)
    if args.out.exists():
        parser.error("Preserve the first result. Select a new output name.")
    inputs = {name: digest(BASE / name) for name in ("run.py", "grade.py", "wording.json", "cases.json")}
    with args.out.with_suffix(".first.jsonl").open("x", encoding="utf-8") as log:
        print(json.dumps(inputs), file=log, flush=True)
        result = run(args.bin.resolve(strict=True), cases, language, log)
    with args.out.open("x", encoding="utf-8") as out:
        json.dump(dict(protocol=1, inputs=inputs, **result), out, ensure_ascii=False, indent=2)
        out.write("\n")
    print(result["build"], json.dumps(result["summary"], ensure_ascii=False))


if __name__ == "__main__":
    main()
