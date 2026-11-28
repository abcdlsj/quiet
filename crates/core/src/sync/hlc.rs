//! Hybrid Logical Clock (HLC) producing fixed-width, lexicographically sortable timestamps.
//!
//! Format: `<13-digit-unix-ms>-<4-hex-counter>-<device_id>`
//! Example: `1795751040000-0000-a3f9c2d1`

use chrono::Utc;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HlcClock {
    pub physical_ms: i64,
    pub counter: u16,
}

impl HlcClock {
    /// Generates the next strictly greater HLC timestamp for a local event.
    pub fn tick(&mut self, device_id: &str) -> String {
        let now = Utc::now().timestamp_millis().max(0);
        if now > self.physical_ms {
            self.physical_ms = now;
            self.counter = 0;
        } else {
            self.counter = self.counter.saturating_add(1);
        }
        self.format(device_id)
    }

    /// Advances the local clock past an observed remote HLC timestamp.
    pub fn observe(&mut self, remote_hlc: &str) {
        let Some((remote_ms, remote_counter)) = parse_hlc(remote_hlc) else {
            return;
        };
        let now = Utc::now().timestamp_millis().max(0);
        if now > self.physical_ms && now > remote_ms {
            self.physical_ms = now;
            self.counter = 0;
        } else if self.physical_ms == remote_ms {
            self.counter = self.counter.max(remote_counter).saturating_add(1);
        } else if remote_ms > self.physical_ms {
            self.physical_ms = remote_ms;
            self.counter = remote_counter.saturating_add(1);
        } else {
            self.counter = self.counter.saturating_add(1);
        }
    }

    pub fn format(&self, device_id: &str) -> String {
        format!(
            "{:013}-{:04x}-{device_id}",
            self.physical_ms.max(0),
            self.counter
        )
    }
}

/// Parses `<ms>-<hex_counter>-<device>` returning `(ms, counter)`.
pub fn parse_hlc(raw: &str) -> Option<(i64, u16)> {
    let mut parts = raw.splitn(3, '-');
    let ms = parts.next()?.parse::<i64>().ok()?;
    let counter = u16::from_str_radix(parts.next()?, 16).ok()?;
    Some((ms, counter))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hlc_ticks_monotonically_and_advances_past_future_remote() {
        let mut clock = HlcClock::default();
        let t1 = clock.tick("dev1");
        let t2 = clock.tick("dev1");
        assert!(t2 > t1);

        // Simulate a remote device 60 seconds ahead in wall clock.
        let future = format!("{:013}-0005-dev2", clock.physical_ms + 60_000);
        clock.observe(&future);
        let t3 = clock.tick("dev1");
        assert!(t3 > future);
    }
}
