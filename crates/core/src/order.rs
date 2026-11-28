//! Conflict-resilient `_order.json` representation using fractional indexing + HLC.
//!
//! Version 2 stores a deterministic JSON map (`items: { "<filename>": { rank, hlc } }`)
//! so independent page reorders across devices merge cleanly per key without conflict
//! markers. Version 1 legacy JSON arrays (`["a.md", "b.md"]`) remain 100% readable.

use std::collections::{BTreeMap, HashMap};

use chrono::Utc;
use serde::{Deserialize, Serialize};

const ALPHABET: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE: usize = 62;

/// Single sibling entry's fractional rank and HLC stamp.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrderEntry {
    pub rank: String,
    pub hlc: String,
}

/// Version 2 conflict-resilient `_order.json` document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrderFile {
    pub version: u8,
    pub items: BTreeMap<String, OrderEntry>,
}

impl Default for OrderFile {
    fn default() -> Self {
        Self {
            version: 2,
            items: BTreeMap::new(),
        }
    }
}

impl OrderFile {
    /// Parses either a v2 JSON object or a legacy v1 JSON string array.
    pub fn parse_str(raw: &str) -> Self {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Self::default();
        }
        if let Ok(v2) = serde_json::from_str::<OrderFile>(trimmed) {
            if v2.version >= 2 {
                return v2;
            }
        }
        if let Ok(legacy) = serde_json::from_str::<Vec<String>>(trimmed) {
            let mut items = BTreeMap::new();
            for (idx, name) in legacy.into_iter().enumerate() {
                items.entry(name).or_insert_with(|| OrderEntry {
                    rank: rank_for_index(idx),
                    hlc: "0000000000000-0000-legacy".to_string(),
                });
            }
            return Self { version: 2, items };
        }
        Self::default()
    }

    /// Returns filenames/stems sorted by `(rank, name)`.
    pub fn ordered_names(&self) -> Vec<String> {
        let mut pairs: Vec<(&String, &OrderEntry)> = self.items.iter().collect();
        pairs.sort_by(|(name_a, entry_a), (name_b, entry_b)| {
            entry_a
                .rank
                .cmp(&entry_b.rank)
                .then_with(|| name_a.cmp(name_b))
        });
        pairs.into_iter().map(|(name, _)| name.clone()).collect()
    }

    /// Updates this order map to match `ordered`, preserving untouched items' existing
    /// ranks and HLCs whenever possible so concurrent reorders on other devices merge cleanly.
    pub fn apply_ordered_list(&mut self, ordered: &[String], hlc_stamp: &str) {
        // Normalize existing map into a quick lookup; drop entries no longer present.
        let existing = std::mem::take(&mut self.items);
        let mut new_ranks: Vec<Option<String>> = vec![None; ordered.len()];
        let mut new_hlcs: Vec<String> = vec![hlc_stamp.to_string(); ordered.len()];

        // Find longest increasing subsequence of existing ranks to preserve maximally.
        let mut present_indices: Vec<(usize, String, String)> = Vec::new();
        for (idx, name) in ordered.iter().enumerate() {
            if let Some(entry) = existing.get(name) {
                present_indices.push((idx, entry.rank.clone(), entry.hlc.clone()));
            }
        }

        let kept = longest_strictly_increasing_ranks(&present_indices);
        for (idx, rank, hlc) in kept {
            new_ranks[idx] = Some(rank);
            new_hlcs[idx] = hlc;
        }

        // Fill gaps between anchored ranks using fractional midpoint allocation.
        let n = ordered.len();
        let mut i = 0;
        while i < n {
            if new_ranks[i].is_some() {
                i += 1;
                continue;
            }
            let gap_start = i;
            while i < n && new_ranks[i].is_none() {
                i += 1;
            }
            let gap_end = i; // exclusive
            let left_rank = if gap_start > 0 {
                new_ranks[gap_start - 1].as_deref()
            } else {
                None
            };
            let right_rank = if gap_end < n {
                new_ranks[gap_end].as_deref()
            } else {
                None
            };

            let gap_len = gap_end - gap_start;
            let allocated = allocate_ranks_between(left_rank, right_rank, gap_len);
            for (offset, rank) in allocated.into_iter().enumerate() {
                new_ranks[gap_start + offset] = Some(rank);
                new_hlcs[gap_start + offset] = hlc_stamp.to_string();
            }
        }

        let mut items = BTreeMap::new();
        for (idx, name) in ordered.iter().enumerate() {
            let rank = new_ranks[idx]
                .clone()
                .unwrap_or_else(|| rank_for_index(idx));
            items.insert(
                name.clone(),
                OrderEntry {
                    rank,
                    hlc: new_hlcs[idx].clone(),
                },
            );
        }
        self.version = 2;
        self.items = items;
    }

    /// Semantically merges two `_order.json` files per key using LWW on HLC.
    pub fn merge(local: &OrderFile, remote: &OrderFile) -> OrderFile {
        let mut merged = BTreeMap::new();
        for (k, v) in &local.items {
            merged.insert(k.clone(), v.clone());
        }
        for (k, remote_entry) in &remote.items {
            match merged.get(k) {
                Some(local_entry) => {
                    if remote_entry.hlc > local_entry.hlc
                        || (remote_entry.hlc == local_entry.hlc
                            && remote_entry.rank > local_entry.rank)
                    {
                        merged.insert(k.clone(), remote_entry.clone());
                    }
                }
                None => {
                    merged.insert(k.clone(), remote_entry.clone());
                }
            }
        }
        OrderFile {
            version: 2,
            items: merged,
        }
    }

    /// Serializes deterministically as pretty JSON with trailing newline.
    pub fn to_pretty_bytes(&self) -> Result<Vec<u8>, serde_json::Error> {
        let mut s = serde_json::to_string_pretty(self)?;
        s.push('\n');
        Ok(s.into_bytes())
    }
}

/// Convenience helper for sync: merges local and remote `_order.json` bytes cleanly.
pub fn merge_order_json_bytes(local_bytes: &[u8], remote_bytes: &[u8]) -> Vec<u8> {
    let local = OrderFile::parse_str(&String::from_utf8_lossy(local_bytes));
    let remote = OrderFile::parse_str(&String::from_utf8_lossy(remote_bytes));
    let merged = OrderFile::merge(&local, &remote);
    merged
        .to_pretty_bytes()
        .unwrap_or_else(|_| local_bytes.to_vec())
}

/// Generates a default sortable HLC stamp for local `_order.json` writes.
pub fn default_order_hlc(device_tag: &str) -> String {
    let ms = Utc::now().timestamp_millis().max(0);
    format!("{ms:013}-0000-{device_tag}")
}

/// Computes an initial evenly spaced base-62 fractional rank for position `idx`.
pub fn rank_for_index(idx: usize) -> String {
    // Prefix with 'a' so ranks stay in a clean middle band with room before and after.
    // Encode idx+1 in fixed-width 3-digit base-62 so up to 238,327 siblings sort cleanly.
    let val = (idx + 1).min(BASE * BASE * BASE - 1);
    let d0 = ALPHABET[(val / (BASE * BASE)) % BASE] as char;
    let d1 = ALPHABET[(val / BASE) % BASE] as char;
    let d2 = ALPHABET[val % BASE] as char;
    format!("a{d0}{d1}{d2}")
}

/// Allocates `count` strictly increasing ranks between `left` and `right`.
fn allocate_ranks_between(left: Option<&str>, right: Option<&str>, count: usize) -> Vec<String> {
    if count == 0 {
        return Vec::new();
    }
    if left.is_none() && right.is_none() {
        return (0..count).map(rank_for_index).collect();
    }
    let mut out = Vec::with_capacity(count);
    let mut prev = left.map(ToOwned::to_owned);
    for _ in 0..count {
        let next = rank_between(prev.as_deref(), right);
        prev = Some(next.clone());
        out.push(next);
    }
    out
}

/// Generates a base-62 string strictly between `left` and `right` (`left < mid < right`).
pub fn rank_between(left: Option<&str>, right: Option<&str>) -> String {
    let l_bytes: Vec<usize> = left.unwrap_or("").bytes().map(char_to_digit).collect();
    let r_bytes: Vec<usize> = right.unwrap_or("").bytes().map(char_to_digit).collect();

    // Common fast paths when unbounded on one side.
    if left.is_none() {
        if right.is_some() {
            // Find something strictly less than `right`.
            return midpoint_digits(&[], &r_bytes);
        }
        return rank_for_index(0);
    }
    if right.is_none() {
        // Increment after `l`.
        return increment_digits(&l_bytes);
    }

    midpoint_digits(&l_bytes, &r_bytes)
}

fn char_to_digit(b: u8) -> usize {
    match b {
        b'0'..=b'9' => (b - b'0') as usize,
        b'A'..=b'Z' => (b - b'A') as usize + 10,
        b'a'..=b'z' => (b - b'a') as usize + 36,
        _ => 0,
    }
}

fn increment_digits(left: &[usize]) -> String {
    if left.is_empty() {
        return rank_for_index(0);
    }
    // Try incrementing the last digit if room exists.
    let mut out = left.to_vec();
    for i in (0..out.len()).rev() {
        if out[i] + 1 < BASE {
            out[i] += 1;
            out.truncate(i + 1);
            return digits_to_string(&out);
        }
    }
    // All 'z's: append midpoint digit.
    let mut extended = left.to_vec();
    extended.push(BASE / 2);
    digits_to_string(&extended)
}

fn midpoint_digits(left: &[usize], right: &[usize]) -> String {
    let mut out = Vec::new();
    let max_len = left.len().max(right.len());
    for i in 0..=max_len + 8 {
        let l = if i < left.len() { left[i] } else { 0 };
        let r = if i < right.len() { right[i] } else { BASE };
        if l == r {
            out.push(l);
            continue;
        }
        if l + 1 < r {
            let mid = l + (r - l) / 2;
            out.push(mid);
            return digits_to_string(&out);
        }
        // Adjacent digits (r == l + 1): keep `l` and continue with unbounded right (`BASE`)
        // in subsequent positions so the result is guaranteed > left and < right.
        out.push(l);
        // Now find first position after `i` where `left` is < BASE - 1.
        let mut j = i + 1;
        loop {
            let lj = if j < left.len() { left[j] } else { 0 };
            if lj + 1 < BASE {
                let mid = lj + (BASE - lj) / 2;
                out.push(mid);
                return digits_to_string(&out);
            }
            out.push(lj);
            j += 1;
        }
    }
    out.push(BASE / 2);
    digits_to_string(&out)
}

fn digits_to_string(digits: &[usize]) -> String {
    digits
        .iter()
        .map(|&d| ALPHABET[d.min(BASE - 1)] as char)
        .collect()
}

/// Computes the longest strictly increasing subsequence by `rank` so untouched items
/// retain their exact original rank & HLC.
fn longest_strictly_increasing_ranks(
    items: &[(usize, String, String)],
) -> Vec<(usize, String, String)> {
    let n = items.len();
    if n == 0 {
        return Vec::new();
    }
    let mut dp = vec![1usize; n];
    let mut prev: Vec<Option<usize>> = vec![None; n];
    let mut best_len = 1usize;
    let mut best_end = 0usize;

    for i in 0..n {
        for j in 0..i {
            if items[j].1 < items[i].1 && dp[j] + 1 > dp[i] {
                dp[i] = dp[j] + 1;
                prev[i] = Some(j);
            }
        }
        if dp[i] > best_len {
            best_len = dp[i];
            best_end = i;
        }
    }

    let mut indices = Vec::with_capacity(best_len);
    let mut cur = Some(best_end);
    while let Some(idx) = cur {
        indices.push(idx);
        cur = prev[idx];
    }
    indices.reverse();

    // Guard against duplicate ranks in corrupted input.
    let mut seen_ranks: HashMap<&str, ()> = HashMap::new();
    let mut out = Vec::with_capacity(indices.len());
    for idx in indices {
        let entry = &items[idx];
        if seen_ranks.insert(entry.1.as_str(), ()).is_none() {
            out.push(entry.clone());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_legacy_v1_array_and_v2_map() {
        let legacy = OrderFile::parse_str(r#"["B.md", "A.md"]"#);
        assert_eq!(legacy.ordered_names(), vec!["B.md", "A.md"]);

        let bytes = legacy.to_pretty_bytes().unwrap();
        let reparsed = OrderFile::parse_str(&String::from_utf8(bytes).unwrap());
        assert_eq!(reparsed.version, 2);
        assert_eq!(reparsed.ordered_names(), vec!["B.md", "A.md"]);
    }

    #[test]
    fn repeated_midpoint_insertions_stay_strictly_ordered() {
        let mut order = OrderFile::default();
        order.apply_ordered_list(&["First.md".into(), "Last.md".into()], "1000-0000-a");

        let mut list = vec!["First.md".to_string(), "Last.md".to_string()];
        for i in 0..80 {
            let name = format!("Mid-{i:03}.md");
            list.insert(1, name);
            order.apply_ordered_list(&list, &format!("{:013}-0000-a", 2000 + i));
            assert_eq!(order.ordered_names(), list);
        }
    }

    #[test]
    fn concurrent_reorders_on_different_pages_merge_cleanly() {
        let mut base = OrderFile::default();
        base.apply_ordered_list(
            &["A.md".into(), "B.md".into(), "C.md".into(), "D.md".into()],
            "0001000000000-0000-base",
        );

        // Device 1 moves D before A (keeps A, B, C ranks untouched!)
        let mut dev1 = base.clone();
        dev1.apply_ordered_list(
            &["D.md".into(), "A.md".into(), "B.md".into(), "C.md".into()],
            "0002000000000-0000-mac",
        );

        // Device 2 inserts E between B and C (keeps A, B, C, D ranks untouched!)
        let mut dev2 = base.clone();
        dev2.apply_ordered_list(
            &[
                "A.md".into(),
                "B.md".into(),
                "E.md".into(),
                "C.md".into(),
                "D.md".into(),
            ],
            "0002000000005-0000-ios",
        );

        let merged = OrderFile::merge(&dev1, &dev2);
        assert_eq!(
            merged.ordered_names(),
            vec!["D.md", "A.md", "B.md", "E.md", "C.md"]
        );
    }
}
