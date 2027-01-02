// The host normalizes whitespace and case. Newlines separate input fields.
const STATES: &[&str] = &[
    "바뀜", "폐기", "보류", "취소", "반려", "만료", "초안", "접음", "보관", "바뀐",
];
fn prefix<'a>(s: &'a str, words: &[&str]) -> Option<&'a str> {
    words.iter().find_map(|w| s.strip_prefix(w))
}
fn skip<'a>(s: &'a str, words: &[&str]) -> &'a str {
    prefix(s, words).unwrap_or(s).trim_start_matches(' ')
}
fn any(s: &str, words: &[&str]) -> bool {
    words.iter().any(|w| s.contains(w))
}

// Commit the statuses only after the whole exclusion phrase matches.
// "폐기 사유", "폐기 제외 금지" and quoted literals are ordinary query text.
fn exclusion(s: &str) -> Option<(&str, Vec<&'static str>)> {
    let mut rest = s;
    let mut found = Vec::new();
    loop {
        let name = *STATES.iter().find(|&&w| rest.starts_with(w))?;
        found.push(if name == "바뀐" { "바뀜" } else { name });
        rest = &rest[name.len()..];
        let Some(next) = prefix(
            rest.trim_start_matches(' '),
            &["·", ",", "와", "과", "/", "및"],
        ) else {
            break;
        };
        rest = next.trim_start_matches(' ');
    }
    rest = skip(rest, &["된", "한", "인"]);
    rest = skip(rest, &["상태의", "상태"]);
    if let Some(name) = prefix(
        rest,
        &[
            "문서", "기록", "안건", "안", "항목", "제안", "실험", "버전", "결정", "자료", "설계",
        ],
    ) {
        rest = name;
    }
    rest = skip(rest, &["은", "는", "을", "를"]);
    let after = if let Some(t) = rest.strip_prefix("제외") {
        prefix(t, &["하고", "한", "해서", "시킨", "해", "하되", "할"])
            .or_else(|| (t.is_empty() || t.starts_with([' ', ',', '.'])).then_some(t))?
    } else {
        prefix(rest, &["뺀", "빼고", "제하고"])?
    };
    let tail = after.trim_start_matches(' ');
    if prefix(tail, &["금지", "하지", "안됨", "안 됨", "이유", "사유"]).is_some() {
        return None;
    }
    Some((after, found))
}

fn clean(mut s: &str, excluded: &mut Vec<&'static str>) -> String {
    let mut text = String::new();
    while let Some(ch) = s.chars().next() {
        let end = match ch {
            '"' => Some('"'),
            '“' => Some('”'),
            '「' => Some('」'),
            _ => None,
        };
        if let Some(end) = end
            && let Some(i) = s[ch.len_utf8()..].find(end)
        {
            let n = ch.len_utf8() + i + end.len_utf8();
            text.push_str(&s[..n]);
            s = &s[n..];
        } else if let Some((rest, states)) = exclusion(s) {
            for name in states {
                if !excluded.contains(&name) {
                    excluded.push(name)
                }
            }
            text.push(' ');
            s = rest;
        } else {
            text.push(ch);
            s = &s[ch.len_utf8()..];
        }
    }
    text.trim().to_string()
}

pub fn document(input: &str) -> String {
    let Some((initial, question)) = input.split_once('\n') else {
        return String::new();
    };
    let mut excluded = Vec::new();
    let query = clean(initial, &mut excluded);
    let mut text = clean(question, &mut excluded);
    if !query.is_empty() && text.strip_suffix(" 문서 선택") == Some(&query) {
        text.clone_from(&query)
    }
    let history = any(
        &format!("{text} {query}"),
        &[
            "예전",
            "과거",
            "당시",
            "이력",
            "변천",
            "변경 전",
            "이전 버전",
            "이전 결정",
            "이전 규칙",
            "이전 답변",
            "이전 기록",
            "초기안",
            "이전과",
            "비교",
            "바뀌기 전",
            "폐기 사유",
            "원자료",
            "작업 일지",
            "평가 기록",
        ],
    );
    let current = !history
        && (any(&text, &["현행", "지금", "현재", "요즘", "최신"])
            || text
                .match_indices("최종")
                .any(|(i, w)| text[i + w.len()..].trim_start().starts_with("채택"))
            || text.match_indices("확정된").any(|(i, w)| {
                prefix(
                    text[i + w.len()..].trim_start(),
                    &["문서", "결정", "안", "실험", "기준"],
                )
                .is_some()
            }));
    format!(
        "{}\n{query}\n{text}\n{}",
        u8::from(current),
        excluded.join(" ")
    )
}

const UNITS: &[&str] = &[
    "%", "px", "ms", "kb", "mb", "gb", "초", "분", "시간", "일", "주", "개월", "년", "단계",
    "차례", "회", "개소", "개", "건", "명", "줄", "자", "배", "쪽", "번", "세션", "토큰", "포트",
];
fn numbers(text: &str) -> Vec<&str> {
    let mut result = Vec::new();
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if !bytes[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let start = i;
        while i < bytes.len()
            && (bytes[i].is_ascii_digit()
                || matches!(bytes[i], b'.' | b',')
                    && bytes.get(i + 1).is_some_and(u8::is_ascii_digit))
        {
            i += 1
        }
        if let Some(unit) = UNITS.iter().find(|&&w| text[i..].starts_with(w)) {
            i += unit.len()
        }
        let token = &text[start..i];
        if !result.contains(&token) {
            result.push(token)
        }
    }
    result
}

fn negative(text: &str) -> bool {
    any(
        text,
        &[
            "금지",
            "비목표",
            "범위 밖",
            "하지 않",
            "빼기로",
            "제외",
            "차단",
            "미지원",
            "불가",
            "불허",
            "않",
            "못하",
            "못한",
            "못해",
            "못할",
            "못했",
            "안되",
            "안돼",
            "안됨",
            "아니라",
            "아니다",
            "아니며",
            "아니면",
            "아닌",
            "말아",
            "말라",
            "빼야",
            "예외",
            "생략",
            "건너뛰",
            "건너뛴",
            "무시",
            "불필요",
            "거부",
            "하지마",
        ],
    ) || text
        .match_indices("없")
        .any(|(i, w)| !text[i + w.len()..].starts_with(['애', '앴']))
        || text
            .split_inclusive(' ')
            .any(|s| matches!(s, "안 " | "못 "))
}

fn inverse(text: &str) -> bool {
    ["금지", "제외", "차단", "생략", "무시", "거부"]
        .iter()
        .enumerate()
        .any(|(j, &word)| {
            text.match_indices(word).any(|(i, w)| {
                let rest = &text[i + w.len()..];
                prefix(rest, &["하지", "되지", "시키지", "지"])
                    .is_some_and(|s| s.trim_start().starts_with('않'))
                    || j < 3
                        && prefix(rest.trim_start(), &["대상이", "대상"])
                            .is_some_and(|s| s.trim_start().starts_with("아니"))
            })
        })
}

// Numbers in the background clause only affect ranking unless the question
// repeats them or they are quoted explicitly. Do not merge different units.
pub fn conditions(input: &str) -> String {
    let mut lines = input.splitn(4, '\n');
    let (Some(all), Some(context), Some(focus), Some(quoted)) =
        (lines.next(), lines.next(), lines.next(), lines.next())
    else {
        return String::new();
    };
    let mentioned = numbers(context);
    let required = numbers(focus);
    let explicit = numbers(quoted);
    let strict: Vec<_> = numbers(all)
        .into_iter()
        .filter(|num| !mentioned.contains(num) || required.contains(num) || explicit.contains(num))
        .collect();
    let optional: Vec<_> = mentioned
        .into_iter()
        .filter(|num| !strict.contains(num))
        .collect();
    let background =
        negative(context) && !negative(&focus.replace("예외", "")) && !quoted.lines().any(negative);
    let deny = !background && negative(&all.replace("예외", ""));
    let exception = any(
        all,
        &[
            "예외",
            "다만",
            "한해서",
            "한하여",
            "일 때만",
            "경우에만",
            "때에만",
            "해도 되",
            "허용되는 경우",
            "어떤 경우",
            "특례",
        ],
    );
    let inverted = inverse(if context.is_empty() { all } else { focus });
    let flags = u8::from(background)
        | (u8::from(deny) << 1)
        | (u8::from(exception) << 2)
        | (u8::from(inverted) << 3);
    format!("{flags}\n{}\n{}", strict.join(" "), optional.join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exclude_only_explicit_status_filters() {
        assert_eq!(
            document("주문\n폐기·바뀐 문서 제외하고 현재 주문"),
            "1\n주문\n현재 주문\n폐기 바뀜"
        );
        for q in [
            "폐기 제외 금지",
            "「보류 문서 제외」",
            "폐기 사유",
            "취소 제외하지 않음",
            "보류 빼고 안 됨",
        ] {
            assert_eq!(document(&format!("주문\n{q}")), format!("0\n주문\n{q}\n"));
        }
        assert_eq!(
            document("이전 결정\n현재 주문"),
            "0\n이전 결정\n현재 주문\n"
        );
    }
    #[test]
    fn background_numbers_and_negation_are_not_hard_filters() {
        assert_eq!(
            conditions(
                "30초 동안 차단된 상황에서 최대 1,000.5ms\n30초 동안 차단된 상황에서 \n최대 1,000.5ms\n"
            ),
            "1\n1,000.5ms\n30초"
        );
        assert_eq!(
            conditions("5개월 5개 5개 금지하지 않는다\n\n5개월 5개 5개 금지하지 않는다\n"),
            "10\n5개월 5개\n"
        );
        assert_eq!(
            conditions("5초 오류 6초 예외\n5초 오류 \n6초 예외\n5초"),
            "4\n5초 6초\n"
        );
    }
}
