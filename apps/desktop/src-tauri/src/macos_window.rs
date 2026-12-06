use objc2::ffi::{
    objc_getAssociatedObject, objc_setAssociatedObject, OBJC_ASSOCIATION_RETAIN_NONATOMIC,
};
use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, Bool, MessageReceiver, NSObject};
use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSApplication, NSView, NSWindow, NSWindowButton, NSWindowStyleMask};
use objc2_foundation::{NSNotification, NSNotificationCenter, NSString};
use std::cell::Cell;
use std::ffi::c_void;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::WebviewWindow;

const QUIET_HEADER_HEIGHT: f64 = 40.0;
const QUIET_TRAFFIC_LIGHT_LEFT: f64 = 14.0;

static TRAFFIC_LIGHT_KEEPER_KEY: u8 = 0;
static FOCUS_FOLLOW_UP_GENERATION: AtomicU64 = AtomicU64::new(0);

struct TrafficLightKeeperIvars {
    window: *const NSWindow, // non-owning; associated object is released when window deallocates
    header_height: f64,
    left_inset: f64,
    applying: Cell<bool>,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = TrafficLightKeeperIvars]
    #[name = "QuietTrafficLightKeeper"]
    struct QuietTrafficLightKeeper;

    impl QuietTrafficLightKeeper {
        #[unsafe(method(realign:))]
        fn realign(&self, _note: Option<&NSNotification>) {
            self.realign_now();
        }
    }
);

impl Drop for QuietTrafficLightKeeper {
    fn drop(&mut self) {
        let nc = NSNotificationCenter::defaultCenter();
        unsafe {
            nc.removeObserver(self);
        }
    }
}

impl QuietTrafficLightKeeper {
    fn new(
        mtm: MainThreadMarker,
        window: &NSWindow,
        header_height: f64,
        left_inset: f64,
    ) -> Retained<Self> {
        let this = mtm.alloc::<Self>().set_ivars(TrafficLightKeeperIvars {
            window: window as *const NSWindow,
            header_height,
            left_inset,
            applying: Cell::new(false),
        });
        let keeper: Retained<Self> = unsafe { msg_send![super(this), init] };

        let nc = NSNotificationCenter::defaultCenter();
        let names = [
            "NSWindowDidResizeNotification",
            "NSWindowDidEndLiveResizeNotification",
            "NSWindowDidBecomeKeyNotification",
            "NSWindowDidResignKeyNotification",
            "NSWindowDidExitFullScreenNotification",
            "NSWindowDidDeminiaturizeNotification",
        ];
        let win_obj: &AnyObject = window;
        for name in names {
            let ns_name = NSString::from_str(name);
            unsafe {
                nc.addObserver_selector_name_object(
                    &keeper,
                    sel!(realign:),
                    Some(&ns_name),
                    Some(win_obj),
                );
            }
        }
        if let Some(container) = window
            .standardWindowButton(NSWindowButton::CloseButton)
            .and_then(|b| unsafe { b.superview() })
            .and_then(|tb| unsafe { tb.superview() })
        {
            container.setPostsFrameChangedNotifications(true);
            let container_obj: &AnyObject = &container;
            let frame_note = NSString::from_str("NSViewFrameDidChangeNotification");
            unsafe {
                nc.addObserver_selector_name_object(
                    &keeper,
                    sel!(realign:),
                    Some(&frame_note),
                    Some(container_obj),
                );
            }
        }
        keeper.realign_now();
        keeper
    }

    fn realign_now(&self) {
        let ivars = self.ivars();
        if ivars.applying.get() || ivars.window.is_null() {
            return;
        }
        ivars.applying.set(true);
        // SAFETY: Keeper is retained as an associated object on `window` and dropped on dealloc.
        let win: &NSWindow = unsafe { &*ivars.window };
        align_traffic_lights_on_window(win, ivars.header_height, ivars.left_inset);
        ivars.applying.set(false);
    }
}

/// Centers native traffic lights vertically on `header_height` without attaching an `NSToolbar`
/// (which inflates window corner radius on macOS 26 Tahoe).
fn align_traffic_lights_on_window(window: &NSWindow, header_height: f64, left_inset: f64) -> bool {
    let mask = window.styleMask();
    if !mask.contains(NSWindowStyleMask::Titled) || mask.contains(NSWindowStyleMask::FullScreen) {
        return false;
    }
    let (Some(close_btn), Some(mini_btn), Some(zoom_btn)) = (
        window.standardWindowButton(NSWindowButton::CloseButton),
        window.standardWindowButton(NSWindowButton::MiniaturizeButton),
        window.standardWindowButton(NSWindowButton::ZoomButton),
    ) else {
        return false;
    };
    let Some(titlebar_view) = (unsafe { close_btn.superview() }) else {
        return false;
    };
    let Some(container) = (unsafe { titlebar_view.superview() }) else {
        return false;
    };
    let Some(theme_frame) = (unsafe { container.superview() }) else {
        return false;
    };

    let mut c_frame = container.frame();
    let tf_bounds = theme_frame.bounds();
    let close_frame = close_btn.frame();
    if c_frame.size.height <= 0.0 || close_frame.size.height <= 0.0 {
        return false;
    }

    // Keep container flush with the top of NSThemeFrame so _NSTitlebarDecorationView never
    // draws a second offset border line while expanding hover tracking across the full header.
    let target_origin_y = tf_bounds.size.height - header_height;
    if (c_frame.origin.y - target_origin_y).abs() > 0.5
        || (c_frame.size.height - header_height).abs() > 0.5
    {
        c_frame.origin.y = target_origin_y;
        c_frame.size.height = header_height;
        container.setFrame(c_frame);
    }

    let tb_bounds = titlebar_view.bounds();
    let top_inset = ((header_height - close_frame.size.height) / 2.0).round();
    let target_y = (tb_bounds.size.height - top_inset - close_frame.size.height).round();
    let raw_pitch = mini_btn.frame().origin.x - close_frame.origin.x;
    let pitch = if raw_pitch > 0.0 { raw_pitch } else { 20.0 };

    for (i, btn) in [close_btn, mini_btn, zoom_btn].into_iter().enumerate() {
        let mut bf = btn.frame();
        let target_x = left_inset + pitch * (i as f64);
        if (bf.origin.x - target_x).abs() > 0.5 || (bf.origin.y - target_y).abs() > 0.5 {
            bf.origin.x = target_x;
            bf.origin.y = target_y;
            btn.setFrame(bf);
        }
    }
    true
}

fn has_traffic_light_keeper(window: &NSWindow) -> bool {
    let win_ptr = (window as *const NSWindow) as *mut AnyObject;
    let key_ptr = &raw const TRAFFIC_LIGHT_KEEPER_KEY as *const c_void;
    !unsafe { objc_getAssociatedObject(win_ptr, key_ptr) }.is_null()
}

fn install_traffic_light_keeper(
    mtm: MainThreadMarker,
    window: &NSWindow,
    header_height: f64,
    left_inset: f64,
) -> bool {
    if !window.styleMask().contains(NSWindowStyleMask::Titled)
        || window
            .standardWindowButton(NSWindowButton::CloseButton)
            .is_none()
    {
        return false;
    }
    let win_ptr = (window as *const NSWindow) as *mut AnyObject;
    let key_ptr = &raw const TRAFFIC_LIGHT_KEEPER_KEY as *const c_void;
    let existing = unsafe { objc_getAssociatedObject(win_ptr, key_ptr) };
    if !existing.is_null() {
        let keeper: &QuietTrafficLightKeeper =
            unsafe { &*(existing as *const QuietTrafficLightKeeper) };
        keeper.realign_now();
        return true;
    }
    let keeper = QuietTrafficLightKeeper::new(mtm, window, header_height, left_inset);
    unsafe {
        objc_setAssociatedObject(
            win_ptr,
            key_ptr,
            Retained::as_ptr(&keeper) as *mut AnyObject,
            OBJC_ASSOCIATION_RETAIN_NONATOMIC,
        );
    }
    true
}

fn ensure_traffic_light_keeper(
    mtm: MainThreadMarker,
    window: &NSWindow,
    header_height: f64,
    left_inset: f64,
) -> bool {
    if has_traffic_light_keeper(window) {
        return true;
    }
    install_traffic_light_keeper(mtm, window, header_height, left_inset)
}

fn is_app_active_and_window_key(mtm: MainThreadMarker, window: &NSWindow) -> bool {
    let app = NSApplication::sharedApplication(mtm);
    app.isActive() && window.isKeyWindow()
}

fn should_run_focus_follow_up(
    expected_generation: u64,
    current_generation: u64,
    is_visible: bool,
    is_active_and_key: bool,
) -> bool {
    expected_generation == current_generation && is_visible && !is_active_and_key
}

/// Activates Quiet on macOS, preferring macOS 14+ Cooperative Activation `[NSApp activate]`
/// so activation yields granted by launchers (Beck / Raycast / Spotlight) or Dock reopen are
/// honored cleanly, with fallback to `activateIgnoringOtherApps:` on macOS < 14.
fn activate_application(mtm: MainThreadMarker) {
    let app = NSApplication::sharedApplication(mtm);
    // SAFETY: Valid AppKit main-thread activation selectors.
    unsafe {
        let responds_activate: bool = msg_send![&*app, respondsToSelector: sel!(activate)];
        if responds_activate {
            let _: () = msg_send![&*app, activate];
        } else {
            let _: () = msg_send![&*app, activateIgnoringOtherApps: true];
        }
    }
}

/// Unlocks native 120Hz ProMotion rendering on every `WKWebView` inside `window`
/// (disabling WebKit's default 60fps cap), suppresses browser back/forward swipe gestures,
/// and installs the traffic-light alignment keeper for Quiet's 40px overlay titlebar.
pub fn configure_webview_120hz(window: &WebviewWindow) {
    let win_handle = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(raw_window) = win_handle.ns_window() else {
            return;
        };
        if raw_window.is_null() {
            return;
        }
        // SAFETY: Valid NSWindow pointer owned by Tauri on the macOS main thread.
        let ns_window: &NSWindow = unsafe { &*(raw_window as *const NSWindow) };
        if let Some(mtm) = MainThreadMarker::new() {
            install_traffic_light_keeper(
                mtm,
                ns_window,
                QUIET_HEADER_HEIGHT,
                QUIET_TRAFFIC_LIGHT_LEFT,
            );
        }
        let Some(content_view) = ns_window.contentView() else {
            return;
        };
        configure_webviews_in_view(&content_view);
    });
}

/// Brings the Quiet window cleanly to the foreground on macOS using native Cooperative Activation.
pub fn activate_and_focus_window(window: &WebviewWindow, follow_up_ms: Option<u64>) {
    let generation = FOCUS_FOLLOW_UP_GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
    let win_handle = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        if let Ok(raw_window) = win_handle.ns_window() {
            if !raw_window.is_null() {
                // SAFETY: Valid NSWindow pointer owned by Tauri on the macOS main thread.
                let ns_window: &NSWindow = unsafe { &*(raw_window as *const NSWindow) };
                if ns_window.isMiniaturized() {
                    let _ = win_handle.unminimize();
                }
                ensure_traffic_light_keeper(
                    mtm,
                    ns_window,
                    QUIET_HEADER_HEIGHT,
                    QUIET_TRAFFIC_LIGHT_LEFT,
                );
                activate_application(mtm);
                ns_window.makeKeyAndOrderFront(None);
                return;
            }
        }
        let _ = win_handle.unminimize();
        let _ = win_handle.show();
        let _ = win_handle.set_focus();
    });

    if let Some(delay_ms) = follow_up_ms.filter(|&ms| ms > 0) {
        let win_follow = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(delay_ms));
            if FOCUS_FOLLOW_UP_GENERATION.load(Ordering::Acquire) != generation {
                return;
            }
            let win_main = win_follow.clone();
            let _ = win_follow.run_on_main_thread(move || {
                let Some(mtm) = MainThreadMarker::new() else {
                    return;
                };
                let Ok(raw_window) = win_main.ns_window() else {
                    return;
                };
                if raw_window.is_null() {
                    return;
                }
                // SAFETY: Valid NSWindow pointer owned by Tauri on the macOS main thread.
                let ns_window: &NSWindow = unsafe { &*(raw_window as *const NSWindow) };
                let current_generation = FOCUS_FOLLOW_UP_GENERATION.load(Ordering::Acquire);
                let active_and_key = is_app_active_and_window_key(mtm, ns_window);
                if !should_run_focus_follow_up(
                    generation,
                    current_generation,
                    ns_window.isVisible(),
                    active_and_key,
                ) {
                    return;
                }
                activate_application(mtm);
                ns_window.makeKeyAndOrderFront(None);
            });
        });
    }
}

fn configure_webviews_in_view(root: &NSView) {
    for subview in root.subviews().iter() {
        let cls_name = subview.class().name().to_string_lossy();
        if cls_name.contains("WebView") {
            let view_obj: &AnyObject = &subview;
            let _ = unlock_webview_120hz(view_obj);
            disable_webview_nav_gestures(view_obj);
        }
        configure_webviews_in_view(&subview);
    }
}

fn disable_webview_nav_gestures(web_view: &AnyObject) {
    let setters = [
        sel!(setAllowsBackForwardNavigationGestures:),
        sel!(setAllowsMagnification:),
    ];
    for setter in setters {
        unsafe {
            let responds: bool = msg_send![web_view, respondsToSelector: setter];
            if responds {
                let (): () = web_view.send_message(setter, (Bool::NO,));
            }
        }
    }
}

fn unlock_webview_120hz(web_view: &AnyObject) -> bool {
    unsafe {
        let has_config: bool = msg_send![web_view, respondsToSelector: sel!(configuration)];
        if !has_config {
            return false;
        }
        let config: *mut AnyObject = msg_send![web_view, configuration];
        if config.is_null() {
            return false;
        }
        let has_prefs: bool = msg_send![config, respondsToSelector: sel!(preferences)];
        if !has_prefs {
            return false;
        }
        let prefs: *mut AnyObject = msg_send![config, preferences];
        if prefs.is_null() {
            return false;
        }
        disable_60fps_cap_on_preferences(&*prefs)
    }
}

fn disable_60fps_cap_on_preferences(prefs: &AnyObject) -> bool {
    let Some(prefs_cls) = AnyClass::get(c"WKPreferences") else {
        return false;
    };
    let Some(array_cls) = AnyClass::get(c"NSArray") else {
        return false;
    };
    let Some(string_cls) = AnyClass::get(c"NSString") else {
        return false;
    };

    let target_key = "PreferPageRenderingUpdatesNear60FPSEnabled";
    let variants = [
        (sel!(_features), sel!(_setEnabled:forFeature:)),
        (
            sel!(_experimentalFeatures),
            sel!(_setEnabled:forExperimentalFeature:),
        ),
    ];

    for (list_sel, set_sel) in variants {
        unsafe {
            let class_responds: bool = msg_send![prefs_cls, respondsToSelector: list_sel];
            let inst_responds: bool = msg_send![prefs, respondsToSelector: set_sel];
            if !class_responds || !inst_responds {
                continue;
            }
            let features: *mut AnyObject = prefs_cls.send_message(list_sel, ());
            if features.is_null() {
                continue;
            }
            let is_array: bool = msg_send![features, isKindOfClass: array_cls];
            if !is_array {
                continue;
            }
            let count: usize = msg_send![features, count];
            for idx in 0..count {
                let feature: *mut AnyObject = msg_send![features, objectAtIndex: idx];
                if feature.is_null() {
                    continue;
                }
                let has_key: bool = msg_send![feature, respondsToSelector: sel!(key)];
                if !has_key {
                    continue;
                }
                let key_obj: *mut AnyObject = msg_send![feature, key];
                if key_obj.is_null() {
                    continue;
                }
                let is_str: bool = msg_send![key_obj, isKindOfClass: string_cls];
                if !is_str {
                    continue;
                }
                let key_str: &NSString = &*(key_obj as *const NSString);
                if key_str.to_string() == target_key {
                    let (): () = prefs.send_message(set_sel, (Bool::NO, feature));
                    return true;
                }
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appkit_activation_selectors_exist() {
        let app_cls = AnyClass::get(c"NSApplication").expect("NSApplication class");
        let win_cls = AnyClass::get(c"NSWindow").expect("NSWindow class");
        let has_activate: bool =
            unsafe { msg_send![app_cls, instancesRespondToSelector: sel!(activate)] };
        let has_legacy: bool = unsafe {
            msg_send![
                app_cls,
                instancesRespondToSelector: sel!(activateIgnoringOtherApps:)
            ]
        };
        let has_is_active: bool =
            unsafe { msg_send![app_cls, instancesRespondToSelector: sel!(isActive)] };
        let win_ok: bool =
            unsafe { msg_send![win_cls, instancesRespondToSelector: sel!(makeKeyAndOrderFront:)] };
        let has_is_key: bool =
            unsafe { msg_send![win_cls, instancesRespondToSelector: sel!(isKeyWindow)] };
        assert!(has_activate || has_legacy);
        assert!(has_is_active);
        assert!(win_ok);
        assert!(has_is_key);
    }

    #[test]
    fn focus_follow_up_short_circuits_when_superseded_hidden_or_already_focused() {
        assert!(should_run_focus_follow_up(3, 3, true, false));
        // Coalesced by a newer activate_and_focus_window call.
        assert!(!should_run_focus_follow_up(3, 4, true, false));
        // Skipped when window was hidden before the timer fired.
        assert!(!should_run_focus_follow_up(3, 3, false, false));
        // Skipped when app is already active and window is already key.
        assert!(!should_run_focus_follow_up(3, 3, true, true));
    }

    #[test]
    fn traffic_light_keeper_aligns_and_survives_resize() {
        use objc2::ClassType;
        use objc2_app_kit::{NSBackingStoreType, NSWindowTitleVisibility};
        use objc2_foundation::{NSPoint, NSRect, NSSize};

        let Some(mtm) = MainThreadMarker::new() else {
            // Run with `--test-threads=1` to execute AppKit window assertions on the main thread.
            let _ = QuietTrafficLightKeeper::class();
            return;
        };

        let mask = NSWindowStyleMask::Titled
            | NSWindowStyleMask::Closable
            | NSWindowStyleMask::Miniaturizable
            | NSWindowStyleMask::Resizable
            | NSWindowStyleMask::FullSizeContentView;
        let window = unsafe {
            NSWindow::initWithContentRect_styleMask_backing_defer(
                mtm.alloc(),
                NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(1180.0, 780.0)),
                mask,
                NSBackingStoreType::Buffered,
                false,
            )
        };
        window.setTitlebarAppearsTransparent(true);
        window.setTitleVisibility(NSWindowTitleVisibility::Hidden);
        window.layoutIfNeeded();

        assert!(!has_traffic_light_keeper(&window));
        assert!(install_traffic_light_keeper(
            mtm,
            &window,
            QUIET_HEADER_HEIGHT,
            QUIET_TRAFFIC_LIGHT_LEFT
        ));
        assert!(has_traffic_light_keeper(&window));
        assert!(ensure_traffic_light_keeper(
            mtm,
            &window,
            QUIET_HEADER_HEIGHT,
            QUIET_TRAFFIC_LIGHT_LEFT
        ));

        let close_btn = window
            .standardWindowButton(NSWindowButton::CloseButton)
            .expect("close button");
        let mini_btn = window
            .standardWindowButton(NSWindowButton::MiniaturizeButton)
            .expect("mini button");
        let container = unsafe { close_btn.superview().unwrap().superview().unwrap() };
        let theme_frame = unsafe { container.superview().unwrap() };

        let top_gap = theme_frame.bounds().size.height
            - (container.frame().origin.y + container.frame().size.height);
        assert!(top_gap.abs() <= 0.5, "container top gap={top_gap}");

        let btn_in_win = close_btn.convertRect_toView(close_btn.bounds(), None);
        let center_y =
            window.frame().size.height - (btn_in_win.origin.y + btn_in_win.size.height / 2.0);
        assert!(
            (center_y - 20.0).abs() <= 0.5,
            "expected center_y ~20pt for 40px header, got {center_y}"
        );
        assert!(
            (btn_in_win.origin.x - QUIET_TRAFFIC_LIGHT_LEFT).abs() <= 0.5,
            "expected left ~14pt, got {}",
            btn_in_win.origin.x
        );
        let pitch = mini_btn.frame().origin.x - close_btn.frame().origin.x;
        assert!((19.0..=25.0).contains(&pitch), "unexpected pitch={pitch}");

        // Resize window and confirm keeper preserves alignment.
        window.setFrame_display(
            NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(900.0, 640.0)),
            false,
        );
        window.layoutIfNeeded();
        let after_in_win = close_btn.convertRect_toView(close_btn.bounds(), None);
        let after_center_y =
            window.frame().size.height - (after_in_win.origin.y + after_in_win.size.height / 2.0);
        assert!(
            (after_center_y - 20.0).abs() <= 0.5,
            "expected keeper to preserve center_y ~20pt after resize, got {after_center_y}"
        );
    }
}
