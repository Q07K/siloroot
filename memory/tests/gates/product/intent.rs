//! Independent contracts for scope, competing subjects and transfer. No model calls.
use super::*;

#[test]
fn topic_conjunctions_do_not_let_recency_or_extra_description_break_a_tie() {
    let dir = tempdir().unwrap();
    let p = project(&dir);
    get(&p, &["init"]);
    for (target, summary) in [("채색", "도구 정리"), ("윤곽", "윤곽 선 굵기 검토")] {
        call(
            &p,
            &["checkpoint"],
            json!({"target":target,"summary":summary,"evidence":"도안","next":"후보 비교"}),
            true,
        );
    }
    for q in [
        "채색이랑 윤곽 이어서 하자",
        "윤곽 선 굵기랑 채색 이어서 하자",
        "채색랑 윤곽 이어서 하자",
        "채색 및 윤곽 이어서 하자",
    ] {
        let r = get(&p, &["resume", "--query", q]);
        assert_eq!(r["reason"], "ambiguous", "{q} {r}");
        assert!(r.get("checkpoint").is_none());
        for host in ["codex", "claude"] {
            let msg = prompt(&p, host, q);
            assert!(
                msg.contains("선택 보류") && !msg.contains("후보 비교"),
                "{msg}"
            );
        }
    }
    for q in [
        "윤곽 말고 채색 이어서 하자",
        "채색 이어서 하자. 윤곽은 제외해 줘",
        "채색만 이어서 하자",
    ] {
        assert_eq!(get(&p, &["resume", "--query", q])["target"], "채색", "{q}");
    }
}

#[test]
fn exclusions_change_discovery_but_have_no_power_over_file_rules() {
    let dir = tempdir().unwrap();
    let p = project(&dir);
    let k = owner(&p);
    for (key, target, value) in [
        ("c1", "위성", "위성 궤적 보정은 승인 필수"),
        ("c2", "천체", "천체 목록 동기화는 주말만 가능"),
    ] {
        approve(
            &p,
            &k,
            key,
            json!({"target":target,"value":value,"path":format!("{key}.rs"),"claim":"limit","evidence":"규정"}),
        );
    }
    for q in [
        "위성 궤적 말고 천체 목록 동기화 해줘",
        "천체 목록 동기화. 위성 궤적은 그대로 둬",
        "위성 궤적은 건드리지 말고 천체 목록 동기화 해줘",
    ] {
        for host in ["codex", "claude"] {
            let msg = prompt(&p, host, q);
            assert!(
                msg.contains("주말만") && !msg.contains("승인 필수"),
                "{q} => {msg}"
            );
        }
    }
    for q in [
        "위성 궤적 페이지의 자간만 수정",
        "위성 궤적은 수정하지 마",
        "위성 궤적 차트의 여백을 바꾸자. 보정은 건드리지 마",
    ] {
        assert!(prompt(&p, "claude", q).is_empty(), "{q}");
    }
    let fixed = get(
        &p,
        &[
            "brief",
            "--path",
            "c1.rs",
            "--query",
            "위성 궤적은 제외하고 천체 목록 검토",
        ],
    );
    assert_eq!(fixed["decisions"][0]["decision"]["event"]["id"], "c1");
    assert_eq!(fixed["decisions"].as_array().unwrap().len(), 1);
}

#[test]
fn a_repeat_requires_uncertainty_and_a_related_action_in_the_same_request() {
    let d = tempdir().unwrap();
    let p = project(&d);
    get(&p, &["init"]);
    call(
        &p,
        &["record"],
        json!({"kind":"experience","target":"인쇄","id":"spool","claim":"cost",
        "value":"인쇄 대기열 점검","evidence":"응답 유실 뒤 재전송으로 이중 인쇄","next":"먼저 작업 번호 대조"}),
        true,
    );
    for text in [
        "전자 서명 제출했는데 아무 반응이 없어. 또 제출할까?",
        "No reply after submitting the form. Can I submit it again?",
    ] {
        let r = get(&p, &["recall", "--query", text]);
        assert_eq!(r["lessons"][0]["source"], "spool", "{text}");
        assert_eq!(r["lessons"][0]["authority"], "review-only");
        assert_eq!(r["decisions"], json!([]));
        for host in ["codex", "claude"] {
            assert!(prompt(&p, host, text).contains("작업 번호 대조"));
        }
    }
    for text in [
        "전자 서명 제출했는데 반응이 없어",
        "서명을 다시 제출해",
        "타임아웃이면 재전송하지 마",
        "타임아웃 원인을 조회해. 별개로 노래 다시 재생해",
        "No response. Do not retry.",
    ] {
        assert!(
            get(&p, &["recall", "--query", text])["lessons"] == json!([]),
            "{text}"
        );
    }
}
