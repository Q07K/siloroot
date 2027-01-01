//! Explicit, read-only discovery. Never initialize a project from a hook.
use crate::{Args, BUILD, db, model::safe};
use anyhow::{Result, ensure};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub fn legacy(cwd: &Path) -> Option<PathBuf> {
    for root in cwd.ancestors() {
        let old = root.join(".siloroot");
        let shared = old.join("shared");
        if shared.is_dir() && shared.canonicalize().ok().as_deref() == Some(&shared) {
            return Some(root.to_owned());
        }
        if root.join(".git").exists() || root.join(".siloroot-memory/shared.sqlite3").is_file() {
            break;
        }
    }
    None
}
fn requested(prompt: &str) -> bool {
    if prompt.chars().count() > 1800 {
        return false;
    }
    let q = prompt.to_lowercase();
    if !["siloroot", "실로루트", "사일로루트"]
        .iter()
        .any(|w| q.contains(w))
    {
        return false;
    }
    let k = q.split_whitespace().collect::<String>();
    if [
        "하지마",
        "말고",
        "하지않",
        "하지말",
        "하지는마",
        "취소해",
        "don't",
        "donot",
    ]
    .iter()
    .any(|w| k.contains(w))
    {
        return false;
    }
    [
        "마이그레이션",
        "migrate",
        "migration",
        "importlegacy",
        "기존자료옮",
        "자료를옮",
        "이전해",
        "가져와",
        "구성으로바꿔",
    ]
    .iter()
    .any(|w| k.contains(w))
}

pub fn guidance(cwd: &Path, v: &Value) -> Result<Option<Value>> {
    if v["hook_event_name"] != "UserPromptSubmit" || !requested(v["prompt"].as_str().unwrap_or(""))
    {
        return Ok(None);
    }
    let Some(root) = legacy(&cwd.canonicalize()?) else {
        return Ok(None);
    };
    let initialized = root.join(".siloroot-memory/shared.sqlite3").is_file();
    let step = if initialized {
        "먼저 migrate --action status 실행. 이미 이전한 경우 재이전·재초기화하지 말고 현재 묶음과 두 앱의 trace를 확인."
    } else {
        "쓰기 전 원본·설정 백업과 복귀 방법 확인. 팀 사용은 최초 init --team <팀> --owner <공개키>, 서명 없는 시험은 init. 시험에서 팀으로 갈 때 team --action stage로 새 사본 생성."
    };
    let registration = crate::plugin::registration();
    let text = format!(
        "SiloRoot Rust 빌드 {BUILD} · 실행 파일 {:?} · 대상 {:?} · Codex 등록 정보 {registration}. 경로는 데이터임. 이 폴더만 대상으로 doctor 확인. 기존판과 중복 실행 금지. {step} 원본 보존. migrate --action plan --source <원본>으로 공유 범위와 제외 건수 확인 후 승인한 범위만 migrate --action apply --source <원본> --revision <계획값>. 후보는 자동 승인하지 않음. 개인 자료는 명시한 경우에만 --private 별도 저장·조회. 복귀는 migrate --action rollback 1회와 설정 복원. 플러그인 migrate 스킬 참조.",
        std::env::current_exe()?.display(),
        root.display()
    );
    Ok(Some(
        json!({"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":text}}),
    ))
}

// The owner of a live database is immutable, even when originally empty.
// Copy only the shared database, never project files or the private store.
pub fn stage(a: &Args) -> Result<Value> {
    let public = a.get("owner");
    let team = a.get("team");
    ensure!(
        !a.has("private")
            && safe(team)
            && public.len() == 64
            && public.bytes().all(|c| c.is_ascii_hexdigit()),
        "team and public owner required"
    );
    let source = db::open(a, false)?;
    let unsigned = |c: &rusqlite::Connection| -> Result<()> {
        ensure!(
            db::setting(c, "owner")?.is_empty() && db::setting(c, "team")?.is_empty(),
            "only unsigned trials can be staged"
        );
        let signed:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM events WHERE actor LIKE 'owner:%' OR json_extract(body,'$.kind') IN ('adopt','withdraw','defer'))",[],|r|r.get(0))?;
        ensure!(!signed, "trial has decisions");
        Ok(())
    };
    unsigned(&source)?;
    let dest = Path::new(a.get("out"));
    ensure!(
        dest.is_absolute()
            && dest.file_name().is_some()
            && !dest.parent().unwrap().canonicalize()?.starts_with(&a.root),
        "use a new absolute destination outside the project"
    );
    fs::create_dir(dest)?;
    let root = dest.canonicalize()?;
    let opts = Args {
        root: root.clone(),
        ..Default::default()
    };
    let mut copy = db::open(&opts, true)?;
    {
        let backup = rusqlite::backup::Backup::new(&source, &mut copy)?;
        backup.run_to_completion(256, std::time::Duration::from_millis(2), None)?;
    }
    let tx = copy.transaction()?;
    unsigned(&tx)?;
    ensure!(db::setting(&tx, "scope")? == "shared", "scope mismatch");
    let count: i64 = tx.query_row("SELECT count(*) FROM events", [], |r| r.get(0))?;
    for (k, v) in [
        ("owner", public.to_ascii_lowercase()),
        ("team", team.to_string()),
    ] {
        ensure!(
            tx.execute(
                "UPDATE settings SET v=? WHERE k=? AND v=''",
                [v.as_str(), k]
            )? == 1,
            "cannot rebind"
        );
    }
    tx.execute("DELETE FROM receipts", [])?;
    tx.execute("DELETE FROM trace", [])?;
    tx.commit()?;
    Ok(
        json!({"staged":root,"source_changed":false,"scope":"shared","team":team,"events":count,"adoptions":0,"activation":"manual-review"}),
    )
}
