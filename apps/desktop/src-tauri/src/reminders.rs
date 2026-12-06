use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use quiet_core::{resolve_workspace_state_dir, ReminderItem};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::AppState;

const POLL_INTERVAL_SECS: u64 = 30;
const INITIAL_DELAY_SECS: u64 = 5;
const RECENT_DUE_WINDOW_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const RETENTION_MS: i64 = 30 * 24 * 60 * 60 * 1000;

pub const REMINDER_FIRED_EVENT: &str = "reminder-fired";

#[derive(Debug, Default, Serialize, Deserialize)]
struct FiredReminderStore {
    #[serde(default)]
    fired: HashMap<String, i64>,
}

impl FiredReminderStore {
    fn load(path: &Path) -> Self {
        let Ok(raw) = fs::read_to_string(path) else {
            return Self::default();
        };
        serde_json::from_str(&raw).unwrap_or_default()
    }

    fn save(&mut self, path: &Path, now_ms: i64) {
        self.fired
            .retain(|_, fired_at| now_ms.saturating_sub(*fired_at) <= RETENTION_MS);
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(self) {
            let _ = fs::write(path, json);
        }
    }

    fn is_fired(&self, key: &str) -> bool {
        self.fired.contains_key(key)
    }

    fn mark_fired(&mut self, key: String, now_ms: i64) {
        self.fired.insert(key, now_ms);
    }
}

fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn fired_store_path(workspace_root: &Path) -> PathBuf {
    resolve_workspace_state_dir(workspace_root).join("fired_reminders.json")
}

/// Spawns the background reminder scheduler that polls SQLite every 30 seconds
/// for due reminders, sends native macOS notifications, emits `reminder-fired`
/// to the frontend, and records fired keys in `<state-dir>/fired_reminders.json`.
pub fn spawn_reminder_scheduler(app: AppHandle) {
    if std::env::var_os("QUIET_BENCH_REPORT").is_some()
        || std::env::var_os("QUIET_VERIFY_DIR").is_some()
    {
        return;
    }

    std::thread::Builder::new()
        .name("quiet-reminder-scheduler".to_string())
        .spawn(move || {
            std::thread::sleep(Duration::from_secs(INITIAL_DELAY_SECS));
            loop {
                check_and_fire_due_reminders(&app);
                std::thread::sleep(Duration::from_secs(POLL_INTERVAL_SECS));
            }
        })
        .ok();
}

fn check_and_fire_due_reminders(app: &AppHandle) {
    let state = app.state::<AppState>();
    let ws = state.current_workspace();
    let now_ms = now_epoch_ms();

    let Ok(due_items) = ws.list_reminders(false, Some(now_ms)) else {
        return;
    };
    if due_items.is_empty() {
        return;
    }

    let store_path = fired_store_path(ws.root());
    let mut store = FiredReminderStore::load(&store_path);
    let mut dirty = false;

    for item in due_items {
        let key = item.dedup_key();
        if store.is_fired(&key) {
            continue;
        }

        // Silently mark ancient reminders (> 7 days old) as fired to avoid notification storms.
        let within_window = now_ms.saturating_sub(item.fire_at_ms) <= RECENT_DUE_WINDOW_MS;
        store.mark_fired(key, now_ms);
        dirty = true;

        if within_window {
            dispatch_system_notification(&item);
            let _ = app.emit(REMINDER_FIRED_EVENT, &item);
        }
    }

    if dirty {
        store.save(&store_path, now_ms);
    }
}

#[cfg(target_os = "macos")]
fn escape_applescript_string(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace(['\r', '\n'], " ")
}

#[cfg(target_os = "macos")]
fn dispatch_system_notification(item: &ReminderItem) {
    let title = "Quiet Reminder";
    let subtitle = if item.doc_title.is_empty() {
        item.doc_rel_path.as_str()
    } else {
        item.doc_title.as_str()
    };
    let body = if item.snippet.is_empty() {
        subtitle
    } else {
        item.snippet.as_str()
    };

    let script = format!(
        "display notification \"{}\" with title \"{}\" subtitle \"{}\" sound name \"default\"",
        escape_applescript_string(body),
        escape_applescript_string(title),
        escape_applescript_string(subtitle),
    );

    let _ = std::process::Command::new("osascript")
        .args(["-e", &script])
        .spawn();
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn escape_xml_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
        .replace(['\r', '\n'], " ")
}

#[cfg(target_os = "windows")]
fn dispatch_system_notification(item: &ReminderItem) {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let title = "Quiet Reminder";
    let subtitle = if item.doc_title.is_empty() {
        item.doc_rel_path.as_str()
    } else {
        item.doc_title.as_str()
    };
    let body = if item.snippet.is_empty() {
        subtitle
    } else {
        item.snippet.as_str()
    };

    let xml = format!(
        "<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text><text>{}</text></binding></visual></toast>",
        escape_xml_text(title),
        escape_xml_text(subtitle),
        escape_xml_text(body),
    );
    let ps_xml = xml.replace('\'', "''");
    let script = format!(
        "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null; \
         [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null; \
         $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; \
         $xml.LoadXml('{ps_xml}'); \
         $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
         [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Quiet').Show($toast)"
    );

    let _ = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn dispatch_system_notification(_item: &ReminderItem) {}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn fired_store_persists_dedups_and_prunes_stale_entries() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("fired_reminders.json");
        let now = 1_800_000_000_000i64;

        let mut store = FiredReminderStore::default();
        store.mark_fired("doc1:3:100".to_string(), now);
        store.mark_fired("old:1:50".to_string(), now - RETENTION_MS - 10_000);
        store.save(&path, now);

        let reloaded = FiredReminderStore::load(&path);
        assert!(reloaded.is_fired("doc1:3:100"));
        assert!(!reloaded.is_fired("old:1:50"));
    }

    #[test]
    fn xml_escaping_handles_entities_and_newlines() {
        assert_eq!(
            escape_xml_text("A & <B> \"C\" 'D'\nnext"),
            "A &amp; &lt;B&gt; &quot;C&quot; &apos;D&apos; next"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn applescript_escaping_handles_quotes_backslashes_and_newlines() {
        assert_eq!(
            escape_applescript_string("Check \"Phase 3\" \\ done\nnext"),
            "Check \\\"Phase 3\\\" \\\\ done next"
        );
    }
}
