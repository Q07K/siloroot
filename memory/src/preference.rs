//! Parse whole, explicit statements, never a substring of a transcript.
//! Only vocabulary defined here can reach storage. Unknown subjects,
//! unfinished clauses and contradictory requests leave no partial record.
use std::collections::BTreeMap;
use std::path::Path;

pub type Items = BTreeMap<&'static str, String>;

// Concept keys are stable across languages and hosts. Choosing another
// value on one dimension supersedes only that preference.
fn subject(s: &str) -> Option<(&'static str, &'static str)> {
    Some(match s {
        "아이콘" | "icon" | "icons" => ("icons", "아이콘 사용"),
        "이모지" | "이모티콘" | "emoji" | "emojis" => ("emoji", "이모지 사용"),
        "표" | "표형식" | "테이블" | "tables" | "table format" => ("tables", "표 사용"),
        "체크박스" | "checkboxes" => ("checkboxes", "체크박스 사용"),
        "불릿" | "글머리기호" | "목록" | "bullet points" | "bullets" | "lists" => {
            ("lists", "목록 사용")
        }
        "굵은글씨" | "굵은글자" | "볼드" | "bold" | "bold text" => {
            ("bold", "굵은 글씨 사용")
        }
        "마크다운" | "markdown" => ("markdown", "마크다운 사용"),
        "다이어그램" | "diagrams" => ("diagrams", "다이어그램 사용"),
        "예시" | "예제" | "examples" => ("examples", "예시 사용"),
        "코드예시" | "코드예제" | "code examples" => ("code-examples", "코드 예시 사용"),
        "반말" => ("tone", "반말"),
        "존댓말" | "높임말" => ("tone", "존댓말"),
        "한국어" | "한글" | "korean" | "korean responses" => ("language", "한국어 답변"),
        "영어" | "english" | "english responses" => ("language", "영어 답변"),
        "짧게" | "간결하게" | "간단하게" | "간단히" | "짧은" | "간결한" | "간단한"
        | "짧고간결한" | "short answers" | "concise answers" | "brief answers"
        | "concise responses" | "brief responses" | "short responses" => ("length", "간결한 답변"),
        "길게"
        | "자세하게"
        | "상세하게"
        | "자세히"
        | "상세히"
        | "자세한"
        | "상세한"
        | "긴"
        | "detailed responses"
        | "detailed answers"
        | "detailed explanations" => ("length", "자세한 답변"),
        "결론부터" | "결론먼저" | "결론을먼저" | "결론을먼저말하는방식" | "conclusion first" => {
            ("order", "결론을 먼저 제시")
        }
        "탭" | "tabs" => ("indent", "탭 들여쓰기"),
        "스페이스2칸" | "공백2칸" | "2칸들여쓰기" | "two spaces" | "2 spaces" => {
            ("indent", "공백 2칸 들여쓰기")
        }
        "스페이스4칸" | "공백4칸" | "4칸들여쓰기" | "four spaces" | "4 spaces" => {
            ("indent", "공백 4칸 들여쓰기")
        }
        _ => return None,
    })
}

fn strip<'a>(s: &'a str, endings: &[&str]) -> &'a str {
    endings
        .iter()
        .find_map(|end| s.strip_suffix(end))
        .unwrap_or(s)
}
fn prefix<'a>(s: &'a str, words: &[&str]) -> &'a str {
    words
        .iter()
        .find_map(|start| s.strip_prefix(start))
        .unwrap_or(s)
}

fn korean(s: &str, ongoing: bool) -> Option<(&str, bool)> {
    let s = prefix(s, &["그리고", "하지만", "그런데", "대신"]);
    let s = prefix(
        s,
        &[
            "개인적으로는",
            "개인적으로",
            "저는",
            "나는",
            "난",
            "저도",
            "나도",
        ],
    );
    let s = prefix(
        s,
        &[
            "답변할때는",
            "답변할때",
            "답변에는",
            "답변에",
            "응답에는",
            "응답에",
            "답변은",
            "응답은",
        ],
    );
    let s = prefix(s, &["앞으로는", "앞으로", "이제는", "이젠", "이제", "항상"]);
    let negative = strip(
        s,
        &[
            "좋아하지않습니다",
            "좋아하지않아요",
            "좋아하지않아",
            "선호하지않습니다",
            "선호하지않아요",
            "선호하지않아",
            "별로예요",
            "별로야",
            "싫습니다",
            "싫어해요",
            "싫어한다",
            "싫어해",
            "싫어요",
            "싫어",
            "싫다",
            "안좋아해요",
            "안좋아해",
            "안좋아요",
            "안좋아",
            "안쓰는게좋아",
            "안쓰는게좋아요",
            "안쓰는걸선호해",
            "쓰지않는게좋아",
            "사용하지않는게좋아",
            "없이답변하는게좋아",
            "안썼으면좋겠어",
            "쓰지않았으면좋겠어",
        ],
    );
    let positive = strip(
        s,
        &[
            "선호합니다",
            "선호한다",
            "선호해요",
            "선호해",
            "좋아합니다",
            "좋아해요",
            "좋아한다",
            "좋아해",
            "좋습니다",
            "좋아요",
            "좋아",
            "좋다",
            "좋네요",
            "좋네",
        ],
    );
    let (s, yes) = if negative != s {
        (negative, false)
    } else if positive != s {
        (positive, true)
    } else if ongoing {
        let avoid = strip(
            s,
            &[
                "사용하지말아주세요",
                "쓰지말아주세요",
                "사용하지말아줘",
                "쓰지말아줘",
                "사용하지마세요",
                "사용하지마",
                "쓰지마세요",
                "쓰지마",
                "빼줘",
                "빼주세요",
            ],
        );
        let use_it = strip(
            s,
            &[
                "답변해주세요",
                "답변해줘",
                "답해주세요",
                "답해줘",
                "말해줘",
                "설명해줘",
                "정리해줘",
                "써주세요",
                "사용해주세요",
                "사용해줘",
                "써줘",
            ],
        );
        if avoid != s {
            (avoid, false)
        } else if use_it != s {
            (use_it, true)
        } else {
            return None;
        }
    } else {
        return None;
    };
    let s = strip(s, &["으로", "로", "은", "는", "이", "가", "을", "를"]);
    let s = strip(
        s,
        &[
            "들어가는게",
            "들어간답변",
            "사용하는게",
            "쓰는게",
            "사용하기",
            "사용",
            "답변",
            "응답",
            "설명",
        ],
    );
    let s = strip(s, &["을", "를", "으로", "로", "이", "가"]);
    Some((s, yes))
}

fn english(s: &str, first: bool) -> Option<(&str, bool)> {
    let clause = s.strip_prefix("i ").or_else(|| (!first).then_some(s))?;
    for (prefix, yes) in [
        ("prefer not to use ", false),
        ("prefer ", true),
        ("like ", true),
        ("love ", true),
        ("dislike ", false),
        ("hate ", false),
        ("don't like ", false),
        ("do not like ", false),
        ("don't want ", false),
    ] {
        if let Some(part) = clause.strip_prefix(prefix) {
            return Some((part.strip_prefix("using ").unwrap_or(part), yes));
        }
    }
    None
}

pub fn parse(prompt: &str) -> Option<Items> {
    if prompt.len() > 600
        || prompt.contains('|')
        || prompt.contains(['\n', '\r', '?', '？', '"', '“', '”', '`', ':', '<', '>'])
    {
        return None;
    }
    let q = prompt
        .trim()
        .trim_end_matches(['.', '!', '。', '~'])
        .to_lowercase();
    let en = q.starts_with("i ");
    let mut text = if en {
        q.replace(", but ", "|")
            .replace(" but ", "|")
            .replace(" and ", "|")
    } else {
        // The spaced pronoun must not turn e.g. 전표 (voucher) into 표 (table).
        let compact = q
            .strip_prefix("전 ")
            .unwrap_or(&q)
            .split_whitespace()
            .collect::<String>();
        let compact = prefix(&compact, &["그...", "그..", "그…", "음...", "음.."]);
        compact
            .replace("좋아하지만", "좋아|")
            .replace("좋지만", "좋아|")
            .replace("좋은데", "좋아|")
            .replace("좋고", "좋아|")
            .replace("싫지만", "싫어|")
            .replace("싫은데", "싫어|")
            .replace("싫고", "싫어|")
            .replace("선호하고", "선호해|")
            .replace("선호하는데", "선호해|")
            .replace("|,", "|")
            .replace(',', "|")
    };
    let ongoing =
        text.starts_with("앞으로") || text.starts_with("항상") || text.starts_with("이제부터");
    if ongoing {
        text = prefix(
            &text,
            &["앞으로는", "앞으로", "항상", "이제부터는", "이제부터"],
        )
        .to_owned();
    }
    let mut items = Items::new();
    for (n, part) in text.split('|').enumerate() {
        if n >= 5 {
            return None;
        }
        let (name, yes) = if en {
            english(part.trim(), n == 0)?
        } else {
            korean(part, ongoing)?
        };
        let (claim, label) = subject(name)?;
        let value = format!("{} · {}", label, if yes { "선호" } else { "선호하지 않음" });
        if items.get(claim).is_some_and(|previous| previous != &value) {
            return None;
        }
        items.insert(claim, value);
    }
    Some(items)
}

pub fn notice(root: &Path, host: &str, prompt: &str) -> Option<String> {
    if !matches!(host, "codex" | "claude") {
        return None;
    }
    let items = parse(prompt)?;
    let count = items.len();
    let receipt = match crate::portable::capture(root, host, items) {
        Ok(Some(0)) => format!("개인 선호 {count}건은 이미 저장됨 · 중복 추가 없음"),
        Ok(Some(n)) => format!(
            "개인 선호 {n}건 자동 저장 완료 · 기존과 동일 {}건",
            count - n
        ),
        Ok(None) => return Some(
            "개인 선호 자동 저장이 꺼져 있습니다. 이번 대화에만 반영하고 별도로 저장하지 마세요."
                .into(),
        ),
        Err(_) => {
            return Some(
                "개인 선호 자동 저장 실패. 저장했다고 말하거나 공유 영역에 대신 기록하지 마세요."
                    .into(),
            );
        }
    };
    Some(format!(
        "{receipt}. 이 프로젝트의 개인 영역에만 저장했고 팀에 공유하지 않았다고 짧게 알리세요. 기존 기록을 추가 조회하거나 다시 저장하지 마세요."
    ))
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn polarity_and_punctuation_do_not_change_identity() {
        let both = parse("I like icons but dislike emojis.").unwrap();
        assert_eq!(both.len(), 2);
        assert_eq!(both["icons"], "아이콘 사용 · 선호");
        assert_eq!(both["emoji"], "이모지 사용 · 선호하지 않음");
        for q in [
            "그.. 아이콘 사용은 좋은데 이모지 사용은 싫어",
            "전 아이콘은 좋지만, 이모지를 좋아하지 않아요.",
            "아이콘을 선호하고, 이모지는 안 쓰는 게 좋아!",
            "아이콘이 좋고 답변에 이모지가 들어가는 게 싫어",
            "I like icons, but I prefer not to use emoji",
        ] {
            assert_eq!(parse(q).as_ref(), Some(&both), "{q}");
        }
    }

    #[test]
    fn require_a_complete_unambiguous_statement() {
        for q in [
            "전표가 좋아",
            "표로 정리해 줘",
            "나는 이모지가 좋아, 이번에만",
            "I like emojis but not in this project",
            "이모지를 사용하자는 말이 좋아",
            "아이콘은 좋은데, 이모지는 아직...",
            "I like icons|I dislike emoji",
            "앞으로는 이모지를 써줘, 이모지는 싫어",
        ] {
            assert!(parse(q).is_none(), "{q}");
        }
        assert!(parse("앞으로 표로 정리해 줘").is_some());
        assert!(parse("전 표가 좋아").is_some());
    }
}
