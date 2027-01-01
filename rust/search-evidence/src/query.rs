use super::search::reformulate;

fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

fn version(s: &str) -> bool {
    let mut parts = s.strip_prefix('v').unwrap_or(s).split('.');
    (0..3).all(|_| parts.next().is_some_and(digits)) && parts.next().is_none()
}

// Responses are "kind", "kind\nsubject" or "plan\nsubject\nstep".
// Explicit document names take precedence over words that merely hint at a type.
pub fn purpose(query: &str) -> String {
    const TOPICS: &[(&str, &[&str])] = &[
        (
            "decision",
            &[
                "결정 사항",
                "결정 이유",
                "결정 근거",
                "결정 기록",
                "결정",
                "채택 이유",
                "채택 근거",
                "선택 이유",
                "결정문",
                "결정한 이유",
                "왜 정했어",
                "차이",
            ],
        ),
        (
            "requirement",
            &[
                "기능 명세",
                "기능 요구 사항",
                "기능 요구사항",
                "요구 사항",
                "요구사항",
                "완료 조건",
                "도입 목표",
                "구현 범위",
            ],
        ),
        (
            "design",
            &[
                "설계",
                "설계서",
                "설계안",
                "설계 문서",
                "아키텍처",
                "내부 구조",
            ],
        ),
        (
            "plan",
            &[
                "구현 계획",
                "작업 계획",
                "계획서",
                "구현 순서",
                "실행 순서",
                "작업 순서",
                "구현 단계",
            ],
        ),
        (
            "issue",
            &["버그", "장애", "오류", "실패 원인", "재현 방법", "이슈"],
        ),
        (
            "convention",
            &[
                "코딩 규칙",
                "작성 규칙",
                "준수 규칙",
                "컨벤션",
                "용어집",
                "용어 뜻",
            ],
        ),
        ("idea", &["아이디어", "제안", "초기 구상"]),
        ("roadmap", &["로드맵", "출시 일정", "배포 일정"]),
    ];
    let clean = reformulate(query);
    let plain = clean
        .strip_suffix(" 원문")
        .or_else(|| clean.strip_suffix(" 원본"))
        .unwrap_or(&clean);
    for (kind, suffixes) in TOPICS {
        for suffix in *suffixes {
            if let Some(topic) = plain.strip_suffix(suffix).and_then(|s| s.strip_suffix(' '))
                && !topic.is_empty()
            {
                return format!("{kind}\n{topic}");
            }
        }
    }
    if version(plain) {
        return "roadmap".into();
    }
    if let Some((subject, step)) = plain.strip_suffix("단계").and_then(|s| s.rsplit_once(' '))
        && step.len() <= 3
        && digits(step)
    {
        return format!("plan\n{subject}\n{step}");
    }
    let mut words = plain.split(' ');
    if words.clone().any(|s| {
        matches!(
            s,
            "버그"
                | "오류"
                | "장애"
                | "실패"
                | "깨짐"
                | "지연"
                | "누락"
                | "멈춤"
                | "고장"
                | "안됨"
                | "중복"
        )
    }) {
        return "issue".into();
    }
    if query.split(' ').any(|s| {
        ["근거", "차이", "채택", "개선했", "결정했"]
            .iter()
            .any(|p| s.starts_with(p))
    }) {
        return "decision".into();
    }
    let mut variant = false;
    for word in words.clone() {
        if matches!(word, "배치" | "레이아웃" | "목차")
            || (variant && word.len() == 1 && word.as_bytes()[0].is_ascii_lowercase())
        {
            return "design".into();
        }
        variant = word == "시안";
    }
    if words.any(|s| version(s) || s.strip_prefix('#').is_some_and(digits)) {
        return "requirement".into();
    }
    String::new()
}

// An alias may only replace an original word. This prevents recursive
// glossary expansion and preserves dictionary order across the eight retries.
pub fn expand(input: &str) -> String {
    let mut lines = input.split('\n');
    let original = format!(" {} ", lines.next().unwrap_or_default());
    let mut variants = vec![original.clone()];
    while let (Some(left), Some(right)) = (lines.next(), lines.next()) {
        let mut from = format!(" {left} ");
        let mut to = format!(" {right} ");
        if !original.contains(&from) {
            std::mem::swap(&mut from, &mut to);
        }
        if !original.contains(&from) {
            continue;
        }
        for i in 0..variants.len() {
            let value = variants[i].replacen(&from, &to, 1);
            if !variants.contains(&value) {
                variants.push(value);
            }
            if variants.len() == 9 {
                break;
            }
        }
        if variants.len() == 9 {
            break;
        }
    }
    variants
        .iter()
        .skip(1)
        .map(|s| s.trim())
        .collect::<Vec<_>>()
        .join("\n")
}

// Only supplement a multi-syllable Hangul word ending in the final consonant ㅁ.
pub fn nominal(word: &str) -> u32 {
    if word.chars().count() < 2 || !word.chars().all(|ch| matches!(ch, '가'..='힣')) {
        return 0;
    }
    let last = word.chars().next_back().unwrap() as u32;
    if (last - 0xac00) % 28 == 16 {
        last - 16
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguish_document_types_and_steps() {
        assert_eq!(nominal("떨림"), '리' as u32);
        assert_eq!(nominal("림"), 0);
        assert_eq!(nominal("환불"), 0);
        assert_eq!(purpose("검색 기능 요구 사항"), "requirement\n검색");
        assert_eq!(purpose("주문 취소 03단계"), "plan\n주문 취소\n03");
        assert_eq!(purpose("결제 결정 이유 원문"), "decision\n결제");
        assert_eq!(purpose("v1.2.3"), "roadmap");
        assert_eq!(purpose("변경 #71"), "requirement");
        assert_eq!(purpose("오류 코드 설계"), "design\n오류 코드");
        assert_eq!(purpose("오늘 날씨"), "");
        assert_eq!(
            expand("서버 오류\n서버\nserver\nserver\nhost\n오류\nerror"),
            "server 오류\n서버 error\nserver error"
        );
    }
}
