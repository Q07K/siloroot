use std::collections::{HashMap, HashSet};

const FORMAT: u32 = 8;
const MAX_AGE_MS: f64 = 86_400_000.;
const SHARD_THRESHOLD: usize = 2048;

pub fn disk_valid(format: u32, checked: f64, now: f64, verified: bool) -> bool {
    verified
        && format == FORMAT
        && checked.is_finite()
        && checked > 0.
        && (0.0..MAX_AGE_MS).contains(&(now - checked))
}

pub fn resident_valid(checked: f64, now: f64, max_age: f64, invalid: bool) -> bool {
    !invalid && checked.is_finite() && (0.0..max_age).contains(&(now - checked))
}

fn area(path: &str, project: bool) -> usize {
    if !project {
        0
    } else if path.starts_with("shared/") {
        1
    } else if path.starts_with("private/") {
        2
    } else {
        0
    }
}

// Preserve v8 shard names (JS charCodeAt operates on UTF-16 code units).
// The low 9 bits are zero for an unsplit area, otherwise bucket + 1.
pub fn layout(input: &str, project: bool, previous: u32, out: &mut Vec<u32>) {
    let mut counts = [0usize; 3];
    let mut split = previous;
    for path in input.split_terminator('\0') {
        let area = area(path, project);
        counts[area] += 1;
        if counts[area] > SHARD_THRESHOLD {
            split |= 1 << area;
        }
    }
    out.push(split);
    for path in input.split_terminator('\0') {
        let area = area(path, project);
        let mut key = (area as u32) << 9;
        if split & (1 << area) != 0 {
            let hash = path
                .encode_utf16()
                .fold(2166136261u32, |h, c| (h ^ c as u32).wrapping_mul(16777619));
            key |= (hash >> 24) + 1;
        }
        out.push(key);
    }
}

// 0 ignore, 1 amend just the file, 2 rescan. A renamed directory can
// invalidate an arbitrary number of descendants.
pub fn change(path: &str, rename: bool, scope: u32, pending: usize) -> u32 {
    if path.is_empty() {
        return 2;
    }
    if path
        .split('/')
        .any(|p| p.starts_with(['.', '_']) || p == "node_modules")
    {
        return 0;
    }
    if !path.rsplit_once('.').is_some_and(|(_, ext)| {
        ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown")
    }) {
        return if rename { 2 } else { 0 };
    }
    if scope != 0 && area(path, true) as u32 != scope {
        return 0;
    }
    if pending >= 256 { 2 } else { 1 }
}

// The host checks the cache digest and owns filesystem access. Only metadata
// enters this planner, never a document body or a filesystem handle.
// Prior rows: path, stamp, redaction mode, id. Current rows: path, stamp.
// Paths cannot contain NUL. A zero row number denotes a required reread.
pub fn plan(input: &str, old: usize, shared: bool) -> Option<Vec<u32>> {
    let mut fields = input.split_terminator('\0');
    let mut previous = HashMap::new();
    let mut ids = HashSet::new();
    for row in 1..=old {
        let path = fields.next()?;
        let stamp = fields.next()?;
        let mode = fields.next()?;
        let id = fields.next()?.parse::<u32>().ok()?;
        if id == u32::MAX || !ids.insert(id) || !matches!(mode, "-" | "0" | "1") {
            return None;
        }
        let allowed = mode == "-" || (mode == "1") == shared;
        if previous
            .insert(path, (stamp, allowed, row as u32, id))
            .is_some()
        {
            return None;
        }
    }
    let mut out = vec![0, 0];
    let mut live = Vec::new();
    while let Some(path) = fields.next() {
        let stamp = fields.next()?;
        if let Some((before, true, row, id)) = previous.remove(path)
            && before == stamp
        {
            live.push((id, out.len()));
            out[0] = out[0].max(id + 1);
            out.extend([row, id]);
            continue;
        }
        out.extend([0, 0]);
    }
    // Compact sparse shards in the previous ID order so postings stay sorted.
    if out[0] as usize > 4 * live.len() + 1024 {
        live.sort_unstable();
        out[0] = live.len() as u32;
        out[1] = 1;
        for (next, (_, offset)) in live.into_iter().enumerate() {
            out[offset + 1] = next as u32;
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserve_scope_split_and_expiry() {
        let mut out = Vec::new();
        layout(&"shared/order.md\0".repeat(2048), true, 4, &mut out);
        assert_eq!(out[0], 4);
        assert_eq!(out[1], 512);
        out.clear();
        layout(&"shared/order.md\0".repeat(2049), true, 4, &mut out);
        assert_eq!(out[0], 6);
        assert_ne!(out[1], 512);
        assert!(disk_valid(8, 1., MAX_AGE_MS, true));
        assert!(!disk_valid(8, 1., MAX_AGE_MS + 1., true));
        assert!(!disk_valid(8, 2., 1., true));
        assert!(!disk_valid(8, 1., 2., false));
        assert!(!resident_valid(10., 11., 3., true));
        assert_eq!(change("private/x.md", true, 1, 0), 0);
        assert_eq!(change("shared/a.MARKDOWN", false, 1, 255), 1);
        assert_eq!(change("shared/a.md", false, 1, 256), 2);
        assert_eq!(change("shared/dir", true, 1, 0), 2);
    }
    #[test]
    fn reuse_obeys_redaction_stamp_and_id_order() {
        let prev = "a\0v\0-\x002000\0b\0v\x001\x004\0c\0v\x000\x008\0";
        let data = format!("{prev}a\0v\0b\0v\0c\0v\0d\0v\0");
        assert_eq!(
            plan(&data, 3, true).unwrap(),
            [2, 1, 1, 1, 2, 0, 0, 0, 0, 0]
        );
        assert_eq!(
            plan(&data, 3, false).unwrap(),
            [2, 1, 1, 1, 0, 0, 3, 0, 0, 0]
        );
        assert_eq!(
            plan(&format!("{prev}a\0new\0"), 3, false).unwrap(),
            [0, 0, 0, 0]
        );
        assert!(plan("a\0", 1, true).is_none());
    }
}
