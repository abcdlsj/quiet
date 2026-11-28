//! Per-day activity aggregation for collection heatmaps.
//!
//! A "collection" is either the whole stream or a page used as a container (a
//! page plus all of its descendant pages; `DESIGN.md` §3.1 "page as
//! container"). The index stores only each document's creation time and its
//! *last* edit time, so a day's activity is:
//!
//! - `created`: documents created that local day, and
//! - `edited`: documents whose last edit fell on that local day, when that day
//!   differs from their creation day (so a note written once counts once).
//!
//! Earlier intermediate edits are not recorded anywhere and cannot be counted.

use chrono::DateTime;
use serde::{Deserialize, Serialize};

const DAY_MS: i64 = 86_400_000;
/// Hard cap on the requested window (~2 years) to bound response size.
pub const MAX_HEATMAP_DAYS: u32 = 731;
/// Default window: 53 full weeks, enough for a GitHub-style year grid.
pub const DEFAULT_HEATMAP_DAYS: u32 = 371;

/// Which documents a heatmap aggregates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ActivityScope {
    /// All `thread/` notes.
    Stream,
    /// Every descendant page of `root_id` (the container page itself excluded).
    PageSubtree { root_id: String },
}

/// Activity counts for one local calendar day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActivityDay {
    /// Local date, `YYYY-MM-DD`.
    pub date: String,
    pub created: u32,
    pub edited: u32,
}

/// Sparse day buckets (only days with activity) for an inclusive date window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActivityHeatmap {
    pub start_date: String,
    pub end_date: String,
    pub days: Vec<ActivityDay>,
    /// Largest `created + edited` of any day in the window.
    pub max_count: u32,
    pub total_created: u32,
    pub total_edited: u32,
    /// Documents in the collection (inside or outside the window).
    pub document_count: u32,
}

fn local_day(ms: i64, offset_ms: i64) -> i64 {
    (ms + offset_ms).div_euclid(DAY_MS)
}

fn day_to_date(day: i64) -> String {
    DateTime::from_timestamp(day * 86_400, 0)
        .map(|dt| dt.date_naive().format("%Y-%m-%d").to_string())
        .unwrap_or_default()
}

/// Buckets `(created_ms, updated_ms)` pairs into local days.
///
/// The window is the `days` local days ending on the day containing `now_ms`.
/// `tz_offset_minutes` is the local offset east of UTC (UTC+8 → `480`).
pub fn bucket_activity(
    stamps: &[(i64, i64)],
    now_ms: i64,
    tz_offset_minutes: i32,
    days: u32,
) -> ActivityHeatmap {
    let days = days.clamp(1, MAX_HEATMAP_DAYS) as i64;
    let offset_ms = i64::from(tz_offset_minutes.clamp(-14 * 60, 14 * 60)) * 60_000;
    let end_day = local_day(now_ms, offset_ms);
    let start_day = end_day - days + 1;

    let mut created = vec![0u32; days as usize];
    let mut edited = vec![0u32; days as usize];
    let in_window = |d: i64| (start_day..=end_day).contains(&d);

    for &(created_ms, updated_ms) in stamps {
        let c = local_day(created_ms, offset_ms);
        let u = local_day(updated_ms, offset_ms);
        if in_window(c) {
            created[(c - start_day) as usize] += 1;
        }
        if u != c && in_window(u) {
            edited[(u - start_day) as usize] += 1;
        }
    }

    let mut out = Vec::new();
    let mut max_count = 0;
    for i in 0..days as usize {
        let total = created[i] + edited[i];
        if total > 0 {
            max_count = max_count.max(total);
            out.push(ActivityDay {
                date: day_to_date(start_day + i as i64),
                created: created[i],
                edited: edited[i],
            });
        }
    }

    ActivityHeatmap {
        start_date: day_to_date(start_day),
        end_date: day_to_date(end_day),
        total_created: created.iter().sum(),
        total_edited: edited.iter().sum(),
        days: out,
        max_count,
        document_count: stamps.len() as u32,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const H: i64 = 3_600_000;
    // 2026-11-26T14:30:00Z
    const NOW: i64 = 1_795_703_400_000;

    fn ms(date: &str, hour: i64) -> i64 {
        let d = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").unwrap();
        d.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp_millis() + hour * H
    }

    #[test]
    fn window_ends_today_and_spans_requested_days() {
        let hm = bucket_activity(&[], NOW, 0, 7);
        assert_eq!(hm.start_date, "2026-11-20");
        assert_eq!(hm.end_date, "2026-11-26");
        assert!(hm.days.is_empty());
        assert_eq!(hm.max_count, 0);
    }

    #[test]
    fn counts_creation_and_distinct_last_edit_days() {
        let stamps = [
            (ms("2026-11-20", 9), ms("2026-11-20", 18)), // same-day edit counts once
            (ms("2026-11-20", 10), ms("2026-11-24", 8)), // created 20th, edited 24th
            (ms("2026-11-24", 7), ms("2026-11-24", 7)),
        ];
        let hm = bucket_activity(&stamps, NOW, 0, 7);
        assert_eq!(
            hm.days,
            vec![
                ActivityDay {
                    date: "2026-11-20".into(),
                    created: 2,
                    edited: 0
                },
                ActivityDay {
                    date: "2026-11-24".into(),
                    created: 1,
                    edited: 1
                },
            ]
        );
        assert_eq!(hm.max_count, 2);
        assert_eq!((hm.total_created, hm.total_edited), (3, 1));
        assert_eq!(hm.document_count, 3);
    }

    #[test]
    fn uses_local_day_boundaries() {
        // 2026-11-25T20:00Z is 2026-11-26 04:00 in UTC+8 but 2026-11-25 in UTC-5.
        let stamp = ms("2026-11-25", 20);
        let east = bucket_activity(&[(stamp, stamp)], NOW, 480, 3);
        assert_eq!(east.days[0].date, "2026-11-26");
        let west = bucket_activity(&[(stamp, stamp)], NOW, -300, 3);
        assert_eq!(west.days[0].date, "2026-11-25");
        // "Today" itself moves with the offset: NOW is 2026-11-26 22:30 in UTC+8.
        assert_eq!(east.end_date, "2026-11-26");
        assert_eq!(bucket_activity(&[], NOW, 600, 1).end_date, "2026-11-27");
    }

    #[test]
    fn ignores_activity_outside_the_window_and_clamps_inputs() {
        let old = ms("2020-01-01", 0);
        let future = NOW + 10 * 24 * H;
        let hm = bucket_activity(
            &[(old, old), (old, ms("2026-11-26", 1)), (future, future)],
            NOW,
            0,
            30,
        );
        assert_eq!(hm.total_created, 0);
        assert_eq!(hm.total_edited, 1);
        assert_eq!(hm.days.len(), 1);
        assert_eq!(hm.document_count, 3);

        let huge = bucket_activity(&[], NOW, 99_999, 100_000);
        assert_eq!(huge.end_date, "2026-11-27"); // offset clamped to +14h
        let start = chrono::NaiveDate::parse_from_str(&huge.start_date, "%Y-%m-%d").unwrap();
        let end = chrono::NaiveDate::parse_from_str(&huge.end_date, "%Y-%m-%d").unwrap();
        assert_eq!((end - start).num_days() + 1, MAX_HEATMAP_DAYS as i64);
        assert_eq!(bucket_activity(&[], NOW, 0, 0).start_date, "2026-11-26");
    }

    #[test]
    fn handles_pre_epoch_timestamps() {
        let t = -DAY_MS - 1; // 1969-12-30T23:59:59.999Z
        assert_eq!(local_day(t, 0), -2);
        assert_eq!(day_to_date(-2), "1969-12-30");
    }

    #[test]
    fn scope_serializes_with_kind_tag() {
        let s: ActivityScope =
            serde_json::from_str(r#"{"kind":"page_subtree","root_id":"P1"}"#).unwrap();
        assert_eq!(
            s,
            ActivityScope::PageSubtree {
                root_id: "P1".into()
            }
        );
        let s: ActivityScope = serde_json::from_str(r#"{"kind":"stream"}"#).unwrap();
        assert_eq!(s, ActivityScope::Stream);
    }
}
