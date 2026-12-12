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

/// Formats the system notification `(title, body)` for a reminder item.
///
/// Title is `Quiet <doc_title>` (appending ` [TODO]` when the reminder sits on a
/// Markdown checkbox line); body is the cleaned line snippet directly.
pub fn format_notification_content(item: &ReminderItem) -> (String, String) {
    let doc_label = if !item.doc_title.trim().is_empty() {
        item.doc_title.trim()
    } else if !item.doc_rel_path.trim().is_empty() {
        item.doc_rel_path.trim()
    } else {
        "Reminder"
    };

    let title = if item.is_todo {
        format!("Quiet {doc_label} [TODO]")
    } else {
        format!("Quiet {doc_label}")
    };

    let body = if item.snippet.trim().is_empty() {
        doc_label.to_string()
    } else {
        item.snippet.trim().to_string()
    };

    (title, body)
}

/// Spawns the background reminder scheduler that polls SQLite every 30 seconds
/// for due reminders, sends native OS notifications, emits `reminder-fired`
/// to the frontend, and records fired keys in `<state-dir>/fired_reminders.json`.
pub fn spawn_reminder_scheduler(app: AppHandle) {
    if std::env::var_os("QUIET_BENCH_REPORT").is_some()
        || std::env::var_os("QUIET_VERIFY_DIR").is_some()
    {
        return;
    }

    #[cfg(target_os = "macos")]
    macos_notifications::setup();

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
mod macos_notifications {
    use std::sync::Once;

    use block2::{DynBlock, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool, NSObject};
    use objc2::{define_class, msg_send, AnyThread};
    use objc2_foundation::NSString;

    #[link(name = "UserNotifications", kind = "framework")]
    extern "C" {}

    // UNAuthorizationOptionBadge (1 << 0) | Sound (1 << 1) | Alert (1 << 2)
    const AUTH_OPTIONS: usize = (1 << 0) | (1 << 1) | (1 << 2);
    // UNNotificationPresentationOptionSound (1 << 1) | List (1 << 3) | Banner (1 << 4)
    const PRESENT_OPTIONS: usize = (1 << 1) | (1 << 3) | (1 << 4);

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "QuietNotificationCenterDelegate"]
        struct QuietNotificationDelegate;

        impl QuietNotificationDelegate {
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present_notification(
                &self,
                _center: *mut AnyObject,
                _notification: *mut AnyObject,
                completion_handler: &DynBlock<dyn Fn(usize)>,
            ) {
                completion_handler.call((PRESENT_OPTIONS,));
            }
        }
    );

    impl QuietNotificationDelegate {
        fn new() -> Retained<Self> {
            unsafe { msg_send![Self::alloc(), init] }
        }
    }

    fn is_bundled_macos_app() -> bool {
        unsafe {
            let Some(cls) = AnyClass::get(c"NSBundle") else {
                return false;
            };
            let bundle: *mut AnyObject = msg_send![cls, mainBundle];
            if bundle.is_null() {
                return false;
            }
            let bundle_id: *mut AnyObject = msg_send![bundle, bundleIdentifier];
            if bundle_id.is_null() {
                return false;
            }
            let bundle_path: Option<Retained<NSString>> = msg_send![bundle, bundlePath];
            bundle_path
                .map(|p| p.to_string().ends_with(".app"))
                .unwrap_or(false)
        }
    }

    /// Installs the foreground-presentation delegate and requests notification
    /// authorization once when running inside `Quiet.app`.
    pub fn setup() {
        static INIT: Once = Once::new();
        INIT.call_once(|| {
            if !is_bundled_macos_app() {
                return;
            }
            unsafe {
                let Some(center_cls) = AnyClass::get(c"UNUserNotificationCenter") else {
                    return;
                };
                let center: *mut AnyObject = msg_send![center_cls, currentNotificationCenter];
                if center.is_null() {
                    return;
                }
                let delegate = QuietNotificationDelegate::new();
                let delegate_ptr: *const QuietNotificationDelegate = &*delegate;
                let _: () = msg_send![center, setDelegate: delegate_ptr];
                // Keep the delegate alive for the lifetime of the app (UNUserNotificationCenter holds a weak ref).
                std::mem::forget(delegate);

                let auth_block = RcBlock::new(|granted: Bool, err: *mut AnyObject| {
                    if !err.is_null() {
                        let desc: Option<Retained<NSString>> =
                            msg_send![err, localizedDescription];
                        let msg = desc
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| "unknown error".to_string());
                        eprintln!("[quiet] macOS notification authorization error: {msg}");
                    } else if !granted.as_bool() {
                        eprintln!("[quiet] macOS notification authorization not granted");
                    }
                });
                let _: () = msg_send![
                    center,
                    requestAuthorizationWithOptions: AUTH_OPTIONS,
                    completionHandler: &*auth_block
                ];
            }
        });
    }

    /// Sends a native macOS notification via `UNUserNotificationCenter` so
    /// Notification Center renders Quiet's real `.app` icon. Returns `true`
    /// when dispatched natively, or `false` if running outside an `.app` bundle.
    pub fn send(id: &str, title: &str, body: &str) -> bool {
        if !is_bundled_macos_app() {
            return false;
        }
        setup();
        unsafe {
            let Some(center_cls) = AnyClass::get(c"UNUserNotificationCenter") else {
                return false;
            };
            let Some(content_cls) = AnyClass::get(c"UNMutableNotificationContent") else {
                return false;
            };
            let Some(req_cls) = AnyClass::get(c"UNNotificationRequest") else {
                return false;
            };

            let center: *mut AnyObject = msg_send![center_cls, currentNotificationCenter];
            if center.is_null() {
                return false;
            }

            let content: Option<Retained<AnyObject>> = msg_send![content_cls, new];
            let Some(content) = content else {
                return false;
            };

            let ns_title = NSString::from_str(title);
            let ns_body = NSString::from_str(body);
            let _: () = msg_send![&*content, setTitle: &*ns_title];
            let _: () = msg_send![&*content, setBody: &*ns_body];

            if let Some(sound_cls) = AnyClass::get(c"UNNotificationSound") {
                let sound: *mut AnyObject = msg_send![sound_cls, defaultSound];
                if !sound.is_null() {
                    let _: () = msg_send![&*content, setSound: sound];
                }
            }

            let ns_id = NSString::from_str(id);
            let req: *mut AnyObject = msg_send![
                req_cls,
                requestWithIdentifier: &*ns_id,
                content: &*content,
                trigger: std::ptr::null::<AnyObject>()
            ];
            if req.is_null() {
                return false;
            }

            let delivery_block = RcBlock::new(|err: *mut AnyObject| {
                if !err.is_null() {
                    let desc: Option<Retained<NSString>> =
                        msg_send![err, localizedDescription];
                    let msg = desc
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| "unknown error".to_string());
                    eprintln!("[quiet] macOS notification delivery failed: {msg}");
                }
            });
            let _: () = msg_send![
                center,
                addNotificationRequest: req,
                withCompletionHandler: &*delivery_block
            ];
            true
        }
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
    let (title, body) = format_notification_content(item);
    if macos_notifications::send(&item.dedup_key(), &title, &body) {
        return;
    }

    // Fallback for unbundled `cargo run` dev binaries where UNUserNotificationCenter is unavailable.
    let script = format!(
        "display notification \"{}\" with title \"{}\" sound name \"default\"",
        escape_applescript_string(&body),
        escape_applescript_string(&title),
    );

    let _ = std::process::Command::new("osascript")
        .args(["-e", &script])
        .spawn();
}

/// Matches `tauri.conf.json` -> `identifier`, which the Windows NSIS installer
/// also binds to Quiet's Start Menu shortcut as `System.AppUserModel.ID`.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const WINDOWS_AUMID: &str = "app.quiet.desktop";

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn escape_xml_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
        .replace(['\r', '\n'], " ")
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn build_windows_toast_script(title: &str, body: &str) -> String {
    let xml = format!(
        "<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual></toast>",
        escape_xml_text(title),
        escape_xml_text(body),
    );
    let ps_xml = xml.replace('\'', "''");
    format!(
        "$aumid = '{aumid}'; \
         $regPath = \"HKCU:\\Software\\Classes\\AppUserModelId\\$aumid\"; \
         if (-not (Test-Path $regPath)) {{ New-Item -Path $regPath -Force | Out-Null; Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'Quiet' -Force }}; \
         [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null; \
         [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null; \
         $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; \
         $xml.LoadXml('{ps_xml}'); \
         $toast = [Windows.UI.Notifications.ToastNotification]::new($xml); \
         [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($aumid).Show($toast)",
        aumid = WINDOWS_AUMID,
        ps_xml = ps_xml,
    )
}

#[cfg(target_os = "windows")]
fn dispatch_system_notification(item: &ReminderItem) {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let (title, body) = format_notification_content(item);
    let script = build_windows_toast_script(&title, &body);

    if let Err(err) = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
    {
        eprintln!("[quiet] failed to spawn Windows toast notification: {err}");
    }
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

    #[test]
    fn formats_notification_title_and_body_with_optional_todo_tag() {
        let base = ReminderItem {
            doc_id: "doc1".into(),
            doc_title: "项目周报".into(),
            doc_rel_path: "pages/weekly.md".into(),
            doc_kind: quiet_core::DocumentKind::Page,
            line_no: 3,
            fire_at_ms: 1_800_000_000_000,
            snippet: "记得去掉鸿蒙的配置".into(),
            is_done: false,
            is_todo: true,
        };
        assert_eq!(
            format_notification_content(&base),
            ("Quiet 项目周报 [TODO]".to_string(), "记得去掉鸿蒙的配置".to_string())
        );

        let plain = ReminderItem {
            is_todo: false,
            ..base
        };
        assert_eq!(
            format_notification_content(&plain),
            ("Quiet 项目周报".to_string(), "记得去掉鸿蒙的配置".to_string())
        );
    }

    #[test]
    fn windows_toast_script_uses_registered_aumid_and_escapes_payload() {
        let script = build_windows_toast_script("Quiet A & B", "Check 'it' <now>");
        assert!(script.contains("$aumid = 'app.quiet.desktop'"));
        assert!(script.contains("AppUserModelId\\$aumid"));
        assert!(script.contains("CreateToastNotifier($aumid).Show($toast)"));
        assert!(script.contains("Quiet A &amp; B"));
        assert!(script.contains("Check &apos;it&apos; &lt;now&gt;"));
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
