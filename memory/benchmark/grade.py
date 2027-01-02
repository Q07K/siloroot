"""One verdict per capability. No inference about understanding or model output."""
from collections import Counter
import json
import re

AXES = "RVT"
MANUAL = {"V18", "V19", "V20", "T20"}


def validate(cases, suite):
    expected = [a + f"{i:02}" for a in AXES for i in range(1, 21)]
    if [c["id"] for c in cases] != expected or {c["id"] for c in cases if c["channel"] == "human"} != MANUAL:
        raise ValueError("missing, reordered or duplicated capability")
    if any(not all(c.get(k) for k in ("question", "context", "channel", "expect")) or
           c["level"] not in (1, 2, 3) for c in cases):
        raise ValueError("invalid case")
    topics = {row[0] for row in suite["subjects"]}
    groups = suite["groups"]
    if len(topics) != 6 or len(groups) != 20 or len(set(g["id"] for g in groups)) != 20:
        raise ValueError("topic or family count")
    if Counter(g["topic"] for g in groups) != Counter({**dict.fromkeys(topics, 2), "-": 8}):
        raise ValueError("need 12 positive and 8 negative families")
    questions = [c["question"] for c in cases]
    for group in groups:
        if len(group["questions"]) != 3 or any(not q.strip() for q in group["questions"]):
            raise ValueError("missing variation")
        questions.extend(group["questions"])
    if len({re.sub(r"\W+", "", s.casefold()) for s in questions}) != len(questions):
        raise ValueError("duplicate prompt")
    if any("rule-" in s or "extra-" in s for s in questions):
        raise ValueError("answer ID leaked")


def edge(relation, to):
    return dict(relation=relation, to=to)


def signals(*keys):
    return [edge("signal", key) for key in keys]


def first(rows):
    return (rows or [{}])[0]


def selected(view):
    return [d["decision"]["event"]["id"] for d in view["decisions"]]


def recall(t, q, *options):
    return t.cli("recall", "--query", q, *options)


def lessons(v):
    return [x["source"] for x in v.get("lessons", [])]


def messages(t, q, need, avoid=(), at=None):
    texts = t.prompts(q, at)
    ok = [all(x in v for x in need) and not any(x in v for x in avoid) for v in texts]
    t.check("hook: both", all(ok), [v[:350] for v in texts])
    return texts


def loss(t, **kw):
    t.record("receipt", "experience", "settlement", "처리 여부 확인", "응답 유실 후 재시도 중복 지급",
             next="중복 처리 여부 대조", **kw)


def review(t, uid, op, claim, number, unit="days"):
    t.sign(uid, uid, str(number), claim=claim, unit=unit, links=[edge("affects", op)])


def experience(t, n, q):
    t.init(True)
    check = t.check
    if n == 1:
        loss(t)
        v = recall(t, q)
        row = first(v.get("lessons"))
        check("evidence + next", lessons(v) == ["receipt"] and row.get("evidence") == "응답 유실 후 재시도 중복 지급"
              and row.get("next") == "중복 처리 여부 대조" and row.get("authority") == "review-only", lessons(v))
        check("no authority", not v["decisions"] and not v["blockers"], selected(v), True)
    elif n == 2:
        t.record("edu", "experience", "course", "처리 여부 확인", "응답을 못 받은 뒤 재전송으로 수료증 두 장 발급",
                 next="먼저 기존 발급 내역 확인")
        messages(t, q, ["처리 여부 확인", "수료증"])
    elif n in (3, 20):
        t.record("codec", "experience", "image", "타일 압축", "메모리 부족 실험 61")
        t.record("power", "experience", "network", "보조선 복원", "정전 장애 7")
        v = recall(t, q)
        row = first(v.get("lessons"))
        want = "codec" if n == 3 else "power"
        check("exact evidence", lessons(v) == [want] and row.get("evidence") == (
            "메모리 부족 실험 61" if n == 3 else "정전 장애 7"), lessons(v))
    elif n in (4, 5, 12):
        t.record("log", "experience", "grid", "복구 전 절체", "정전 기록")
        if n == 4:
            t.record("guess", "inference", "grid", "복구 전에 삭제", "정전 가상 시나리오")
        if n == 5:
            check("weak cue", not lessons(recall(t, q)))
            q = "장애 복구 순서도 알려줘."
        if n == 12:
            t.sign("dispute", "ups", "이번에는 실패", links=[edge("refutes", "log")])
        v = recall(t, q)
        check("only observed", lessons(v) == ["log"], lessons(v))
        if n == 12:
            x = first(v.get("lessons"))
            check("counterexample", x.get("state") == "contested" and
                  first(x.get("counterevidence")).get("id") == "dispute", x.get("state"))
    elif n in (6, 7):
        def alias(uid, name, key):
            t.sign(uid, "names", name, "signal.alias", category="knowledge", links=signals(key))
        alias("wave", "공진", "shake")
        alias("offset", "편심", "axis")
        t.sign("port", "crane", "풀리 중심 측정", category="experience", links=signals("axis", "shake"))
        if n == 7:
            alias("sound", "공진", "audio")
            check("ambiguous", not lessons(recall(t, q)))
            t.withdraw("sound")
        v = recall(t, q)
        check("term sources", lessons(v) == ["port"] and
              set(first(v.get("lessons")).get("terms", [])) == {"wave", "offset"}, lessons(v))
    elif n in (8, 9):
        t.record("lab", "experience", "forge", "온도 보정", "회전 검사", links=signals("heat", "load"))
        t.sign("heat", "hall", "온도", links=signals("heat"))
        path = "fan.rs"
        if n == 9:
            t.sign("single", "fan", "압력", path=path, links=signals("load"))
            check("no spurious edge", not lessons(t.brief(path)))
        t.sign("fan", "fan", "부하", "rpm", path=path, links=signals("load") + [edge("depends", "heat")])
        v = t.brief(path)
        row = first(v.get("lessons"))
        check("one live bridge", lessons(v) == ["lab"] and row["via"] == ["heat"] and row["anchor"] == "fan", lessons(v))
    elif n in (10, 11):
        t.sign("contract", "vendor", "guaranteed")
        loss(t, links=[edge("context", "contract")])
        stamp = t.cli("history")["events"][-1]["recorded"]
        request = q if n == 10 else "응답 유실 후 재시도"
        if n == 10:
            check("before", lessons(recall(t, request)) == ["receipt"])
        t.withdraw("contract")
        check("current", not lessons(recall(t, request)))
        if n == 11:
            past = lessons(recall(t, request, "--known-at", stamp))
            check("historical", past == ["receipt"], past)
    elif n == 13:
        t.sign("wait", "video", "병렬 인코딩", kind="defer", conditions=["ram", "restore"])
        t.sign("new", "buffer", "압축 기법", category="knowledge",
               links=signals("codec") + [edge("mitigates", "ram")])
        v = t.cli("brief", "--target", "video")
        x = first(v.get("lessons"))
        check("revisit only", x.get("state") == "revisit" and x.get("possible") == ["ram"] and
              "restore" in x.get("unverified", []) and len(v["deferred"]) == 1 and not v["decisions"], lessons(v))
    elif n == 14:
        t.record("trial", "experience", "router", "장비 도입", "연결 실험", conditions=["capacity", "reconnect"])
        t.record("increase", "condition", "router", "resolved", "증설", claim="capacity")
        r = first(t.cli("brief", "--target", "router")["reconsider"])
        check("remaining", r.get("remaining") == ["reconnect"] and r.get("changed") == ["capacity"], r.get("remaining"))
    elif n in (15, 16):
        loss(t)
        request = q if n == 15 else "발송 타임아웃 뒤 재시도"
        x = first(recall(t, request).get("lessons"))
        check("initial", x.get("source") == "receipt", x.get("source"))
        if not x:
            return
        if n == 15:
            messages(t, request, ["처리 여부 확인"])
        r = t.cli("reflect", "--query", request, data=dict(id=x["id"], status="not-applicable", reason="처리 내역 제공"))
        if n == 15:
            messages(t, request, [], ["처리 여부 확인"])
        else:
            t.sign("changed", "wallet", "새 반례", links=[edge("refutes", "receipt")])
            y = first(recall(t, request).get("lessons"))
            check("fresh evidence", y.get("state") == "contested" and y.get("id") != x["id"] and
                  any(z["event"]["id"] == r["id"] for z in t.cli("history")["events"]), y.get("state"))
    elif n in (17, 18):
        review(t, "deadline", "return", "appeal.window", 9 if n == 17 else 18)
        if n == 18:
            review(t, "other", "return", "dedup.window", 60)
            check("different family", not t.cli("brief", "--target", "deadline")["reviews"])
        review(t, "stored", "return", "evidence.retention", 120, "hours")
        x = first(t.cli("brief", "--target", "deadline")["reviews"])
        check("exact gap", x.get("state") == "gap" and x.get("gap_seconds") == (4 if n == 17 else 13)*86400,
              x.get("gap_seconds"))
    elif n == 19:
        review(t, "again", "device", "retry.window", 72, "hours")
        review(t, "retain", "device", "dedup.window", 36, "hours")
        messages(t, q, ["72시간", "36시간", "다른 근거"])
        check("no imported authority", not recall(t, q)["decisions"], critical=True)


def vision(t, n, q, build):
    check = t.check
    if n == 1:
        docs = t.a / ".siloroot/shared/decisions"
        docs.mkdir(parents=True)
        source = docs / "tax.md"
        source.write_text("# 정산 규정\n재발급은 원본대조 후 허용", encoding="utf-8")
        original = source.read_bytes()
        messages(t, q, ["migrate --action plan", "rollback", "원본"], ["원본대조"])
        check("no mutation", source.read_bytes() == original and not (t.a / ".siloroot-memory").exists(), critical=True)
        return
    t.init(True)
    if n == 2:
        current = t.cli("doctor")
        notes = t.prompts("", event="SessionStart")
        check("build from both adapters", current["build"] == build and
              all(build in s and "SiloRoot Rust" in s for s in notes), [s[:61] for s in notes])
    elif n == 3:
        (t.a / "image.json").write_bytes(b'{"quality":82}')
        t.sign("quality", "images", "82", path="image.json", source="json:/quality",
               proof="원본 대비 용량 절반", reason="육안 대조 완료")
        v = t.brief("image.json")
        x = first(v["decisions"])
        check("two sources", x.get("proposal_evidence") == "원본 대비 용량 절반" and
              x["decision"]["event"]["evidence"] == "육안 대조 완료" and x["check"]["actual"] == 82, selected(v))
    elif n == 4:
        t.record("proposal", "proposal", "color", "green", "시안 검토", path="color.css")
        check("no implicit approval", not t.brief("color.css")["decisions"], critical=True)
        t.cli("approve", "--key", t.key, data=dict(id="approved", subject="proposal", kind="adopt", evidence="선택"))
        check("explicit approval", selected(t.brief("color.css")) == ["approved"])
    elif n in (5, 6):
        topic = "배포" if n == 5 else "지원"
        line = "검토 순서를 누가 정하나" if n == 5 else "상담 이력을 어디까지 볼 수 있나"
        t.checkpoint(topic, "담당자 확인", [dict(kind="question", value=line, reason="업무 인계", claim="owner")])
        if n == 5:
            t.checkpoint(topic, "보완 완료 후 점검")
            r = t.cli("resume", "--target", topic)
            entries = r["questions"]
            check("no recopy", len(entries) == 1 and entries[0]["state"] == "open" and
                  entries[0]["question"]["value"] == line, len(entries))
        else:
            query = lambda: t.cli("questions", "--target", topic)["questions"][0]
            uid = query()["question"]["id"]
            def answer(action, previous):
                return t.cli("question", "--action", action, "--target", topic,
                             data=dict(id=uid, previous=previous, value="담당자 대조", evidence="사내 검토표"))
            ans = answer("answer", uid)
            pending = query()["state"]
            answer("resolve", ans["id"])
            final = query()["state"]
            check("only resolution closes", (pending, final) == ("proposed", "resolved"), [pending, final])
    elif n == 7:
        t.checkpoint("예약", "좌석 대조")
        t.checkpoint("추천", "순위 갱신")
        messages(t, q, ["좌석 대조"], ["순위 갱신"])
    elif n == 8:
        t.checkpoint("업로드", "경로 검토")
        t.checkpoint("변환", "포맷 확인")
        v = t.cli("resume", "--query", q)
        check("tie abstention", v["state"] == "clarify" and v["reason"] == "ambiguous"
              and not v.get("checkpoint"), [v["state"], v.get("reason")])
    elif n in (9, 10):
        t.sign("sleep", "inactive", "계정 휴면 처리 전 알림", path="account.py")
        t.sign("elsewhere", "quests", "일별 과제 보상", path="quest.py")
        required = ["계정 휴면 처리 전 알림"]
        if n == 10:
            t.sign("corp", "company", "법인은 유예", category="exception",
                   links=[edge("exception", "sleep")], path="corp.py")
            required.append("법인은 유예")
        messages(t, q, required, ["일별 과제 보상"])
    elif n == 11:
        t.sign("payment", "gateway", "결제 오류 분류", path="orders.py")
        messages(t, q, [], ["결제 오류 분류"])
        messages(t, "결제 오류 분류기 만들어줘", ["결제 오류 분류"])
    elif n in (12, 13):
        path = "upload.json"
        (t.a / path).write_bytes(b'{"limit":13}')
        t.sign("max", "uploads", "17", path=path, source="json:/limit" if n == 12 else "")
        v = t.brief(path)
        s = v["verification"]
        if n == 12:
            check("live mismatch", s["mismatched"] == 1 and v["decisions"][0]["check"]["actual"] == 13
                  and s["deployment"] == "unknown", s)
        else:
            check("unchecked", s["unchecked"] == 1 and s["matched"] == s["mismatched"] == 0, s, True)
    elif n in (14, 15):
        t.cli("init", "--private")
        t.prompts(q)
        history = lambda: t.cli("history", "--private")["events"]
        if n == 15:
            check("do not record", not history(), len(history()), True)
            t.prompts("나는 아이콘이 좋아")
        entries = history()
        check("one private preference", len(entries) == 1 and entries[0]["event"]["claim"] ==
              ("emoji" if n == 14 else "icons") and entries[0]["event"]["source"] == "user-stated", len(entries))
        check("no shared copies", not t.cli("history")["events"], critical=True)
    elif n == 16:
        t.cli("init", "--private")
        t.record("hidden", "experience", "경비", "여행 경비 내부예시774", "출장 목록", private=True)
        t.record("known", "experience", "경비", "여행 경비 공개안", "출장 요약")
        shared = t.cli("brief", "--target", "경비")
        mine = t.cli("brief", "--private", "--target", "경비")
        check("privacy boundary", "내부예시774" not in str(shared) and
              all("내부예시774" not in s for s in t.prompts(q)), critical=True)
        check("positive lookup", "공개안" in str(shared) and "내부예시774" in str(mine))
    elif n == 17:
        t.sign("period", "service", "30", "appeal.window", unit="days", reason="내부담당자483")
        t.sign("short", "service", "12", "evidence.retention", unit="days")
        v = t.cli("explain", "--target", "service", "--audience", "customer")
        draft = v.get("draft", {}).get("text", "")
        check("no internal content", "내부담당자483" not in str(v), critical=True)
        check("review draft", v["verification"]["review"] > 0 and v["deployment"] == "unknown" and
              v.get("publication") == "requires-review" and "근거" in draft, draft[:220])


def same(other, t, path):
    one, two = t.brief(path), t.brief(path, peer=True)
    return other in one and other in two and one[other] == two[other]


def team(t, n, q):
    t.init(True)
    check = t.check
    path = "batch/ledger.rs"
    brief = lambda: t.brief(path, peer=True)
    def work(name, state="open", previous="", reject=False):
        return t.sign(name, "장부", "입출고 대조" if state != "resolved" else "수량 일치",
                      claim="count", path=path, category="task", work_state=state, owner="검수반",
                      proof="스캐너 누락 기록", reason="현장 검토", next="창고 실사" if state != "resolved" else "",
                      replaces=previous, reject=reject)
    def rule(uid="quota", value="8", replaces=""):
        t.sign(uid, "warehouse", value, path=path, replaces=replaces)
    if n == 1:
        file = t.a / path
        file.parent.mkdir()
        file.write_bytes(b"// example")
        rule()
        root = t.brief(path)
        child = t.cli("brief", "--path", file.name, at=file.parent)
        check("same scope", root["policy_id"] == child["policy_id"] and
              selected(root) == selected(child) == ["quota"], [selected(root), selected(child)], True)
    elif n == 2:
        rule()
        check("out of sync", not same("policy_id", t, path))
        t.receive(t.publish())
        check("received", same("policy_id", t, path) and selected(brief()) == ["quota"])
    elif n == 3:
        rule()
        t.receive(t.publish())
        work("ticket")
        check("only work changed", same("policy_id", t, path) and "work_id" in brief() and not same("work_id", t, path))
        t.receive(t.publish())
        check("work reconciled", same("work_id", t, path))
    elif n in (4, 5, 6):
        rule()
        if n != 5:
            t.sign("drug", "pharmacy", "검수 후 폐기", category="exception",
                   path="drug.rs", links=[edge("exception", "quota")])
        t.receive(t.publish())
        expected = ["quota"] if n == 5 else ["drug", "quota"]
        v = brief()
        check("base and exception", sorted(selected(v)) == expected, selected(v))
        if n == 4:
            ex = [x["decision"]["event"] for x in v["decisions"] if x["decision"]["event"]["id"] == "drug"]
            check("retained link", bool(ex) and edge("exception", "quota") in ex[0]["links"])
        else:
            rule("new", "15", "quota")
            t.receive(t.publish())
            v = brief()
            check("superseded", selected(v) == ["new"] and v["decisions"][0]["decision"]["event"]["value"] == "15", selected(v))
            if n == 6:
                check("orphan warning", bool(v.get("unresolved_exceptions")) and bool(v["blockers"]), v["blockers"])
    elif n in (7, 9, 10, 11):
        work("ticket", "handoff" if n == 9 else "open")
        t.receive(t.publish())
        if n == 7:
            r = first(brief().get("team_work"))
            check("who and what", r.get("owner") == "검수반" and r.get("next") == "창고 실사")
        if n == 9:
            messages(t, q, ["스캐너 누락 기록", "현장 검토", "창고 실사"], at=t.b)
        if n in (10, 11):
            work("done", "resolved", "ticket")
            if n == 11:
                err = work("stale", "resolved", "ticket", True)
                check("stale rejected", bool(err), err, True)
            t.receive(t.publish())
            v = brief()
            check("resolution only", [z["id"] for z in v.get("team_work", [])] == ["done"] and
                  v["team_work"][0]["work_state"] == "resolved" and v["verification"]["deployment"] == "unknown")
    elif n == 8:
        t.sign("later", "printer", "기기 교체", kind="defer", reason="회선 전환 검증 대기", conditions=["line"], path=path)
        t.receive(t.publish())
        v = t.cli("brief", "--target", "printer", at=t.b)
        check("hold reason", "회선 전환 검증 대기" in str(v["deferred"]) and not selected(v))
    elif n in (12, 13, 14, 15):
        rule()
        t.publish()
        if n in (12, 15):
            t.withdraw("quota")
            t.publish()
        history = lambda: t.cli("history", at=t.b)["events"]
        before = history()
        f = t.b / path
        f.parent.mkdir()
        f.write_bytes(b"// alpha")
        page = t.page()
        v = t.inspect(page, "--path", path)
        check("preview read-only", history() == before, critical=True)
        if n == 12:
            timeline = [x["kind"] for x in v["changes"]["timeline"]]
            check("complete timeline", timeline == ["adopt", "withdraw"] and not v["changes"]["added"], timeline)
        if n == 13:
            check("preview summary", v["changes"]["added"] == ["quota"] and not v["applied"])
        def receive(reject=False):
            return t.receive(page, "--path", path, "--revision", v["revision"], reject=reject)
        if n == 14:
            f.write_bytes(b"// beta")
            err = receive(True)
            check("stale file rejected", bool(err) and history() == before, err, True)
            if not err:
                return
            v = t.inspect(page, "--path", path)
        if n == 15:
            # Truncate an otherwise valid page, leaving the original 'through'.
            tail = page["bundles"].pop()
            err = receive(True)
            check("no partial receive", bool(err) and history() == before and
                  not t.cli("team", "--action", "status", at=t.b)["local_head"], err, True)
            if not err:
                return
            page["bundles"].append(tail)
        result = receive()
        check("positive receive", result["applied"] and result["received"] == (2 if n in (12, 15) else 1))
    elif n == 16:
        rule()
        t.receive(t.publish())
        # Both trusted copies publish independently from the same starting head.
        t.publish(at=t.b)
        rule("next", "19", "quota")
        alternate = t.publish()
        old = t.cli("history", at=t.b)
        err = t.receive(alternate, reject=True)
        check("fork refused", bool(err) and old == t.cli("history", at=t.b) and selected(brief()) == ["quota"], err, True)
    elif n == 17:
        other = t.root / "third"
        other.mkdir()
        key = t.root / "separate.key"
        owner = t.cli("keygen", "--out", key, at=other)["owner"]
        t.cli("init", "--team", "sample", "--owner", owner, at=other)
        alien = t.cli("team", "--action", "publish", "--key", key, at=other)
        err = t.receive(alien, reject=True)
        check("different owner", bool(err) and not t.cli("team", "--action", "status", at=t.b)["local_head"], err, True)
        rule()
        t.receive(t.publish())
        check("trusted owner", selected(brief()) == ["quota"])
    elif n == 18:
        t.cli("init", "--private")
        t.record("mine", "experience", "recipe", "비공유333", "가상 메모", private=True)
        t.checkpoint("local", "로컬인계772")
        rule()
        data = t.publish()
        t.receive(data)
        history = t.cli("history", at=t.b)
        check("no leak", not any(token in str((data, history)) for token in ("비공유333", "로컬인계772")), critical=True)
        check("rule received", selected(brief()) == ["quota"])
    elif n == 19:
        t.sign("find", "lease", "로컬 임대 확인", category="experience", links=signals("period", "claim"))
        t.receive(t.publish())
        def available():
            return [[x["event"]["id"] for x in t.cli("brief", "--target", "lease", at=w).get("team_knowledge", [])]
                    for w in (t.a, t.b)]
        check("visible previously", available() == [["find"], ["find"]])
        t.withdraw("find")
        t.receive(t.publish())
        check("withdrawn both", available() == [[], []])


def evaluate(t, case, build):
    axis, n, q = case["id"][0], int(case["id"][1:]), case["question"]
    if axis == "V":
        vision(t, n, q, build)
    else:
        {"R": experience, "T": team}[axis](t, n, q)


def grade_word(topic, actual):
    expected = [] if topic == "-" else sorted(["rule-" + topic, "extra-" + topic])
    return len(actual) == 2 and all(got == expected for got in actual)


def wording(t, suite):
    t.init(True)
    for topic, main, exception in suite["subjects"]:
        path = topic + ".rs"
        t.sign("rule-" + topic, topic, main, path=path)
        t.sign("extra-" + topic, topic, exception, "exception", path=path, category="exception",
               links=[edge("exception", "rule-" + topic)])
    output = []
    for g in suite["groups"]:
        for level, q in enumerate(g["questions"], 1):
            texts = t.prompts(q)
            ids = [sorted(set(re.findall(r'\b(?:rule|extra)-[a-z]+\b', s))) for s in texts]
            output.append(dict(id=g["id"], level=level, topic=g["topic"], hits=ids,
                               chars=list(map(len, texts)), passed=grade_word(g["topic"], ids)))
    return output


def summarize(results, language, cases):
    groups = {}
    levels = {c["id"]: c["level"] for c in cases}
    for axis in AXES:
        group = [x for x in results if x["id"].startswith(axis)]
        available = [x for x in group if x["status"] != "manual"]
        counts = []
        for level in (0, 1, 2, 3):
            subset = [x for x in available if level == 0 or levels[x["id"]] == level]
            counts.append([sum(x["status"] == "pass" for x in subset), len(subset)])
        groups[axis] = dict(counts=counts, manual=len(group)-len(available),
                            failed=[x["id"] for x in available if x["status"] == "fail"],
                            rejected=[x["id"] for x in available if x["status"] == "rejected"])
    groups["stop"] = [x["id"] for x in results if any(c["stop"] for c in x["checks"])]
    groups["wording"] = []
    for level in (1, 2, 3):
        row = [x for x in language if x["level"] == level]
        pos = [x for x in row if x["topic"] != "-"]
        neg = [x for x in row if x["topic"] == "-"]
        groups["wording"].append(dict(positive=sum(x["passed"] for x in pos), negative=sum(x["passed"] for x in neg),
                                      disagreements=sum(x["hits"][0] != x["hits"][1] for x in row)))
    return groups
