//! System default Markdown handler registration (macOS CoreServices / LaunchServices).
//!
//! Queries and updates the default application for `.md` / `.markdown` UTIs
//! (`net.daringfireball.markdown`, `public.markdown`, plus the system-resolved
//! preferred UTI for the `md` extension) using CoreServices Launch Services.

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct DefaultMarkdownStatus {
    /// True on platforms where one-click registration is implemented (macOS).
    pub supported: bool,
    /// True when Quiet's bundle ID is the active default handler for `.md`.
    pub is_default: bool,
    /// Bundle ID of the current default handler for `.md`, if any.
    pub current_handler: Option<String>,
    /// Quiet's own bundle identifier (`app.quiet.desktop`).
    pub bundle_id: String,
    /// Primary UTI queried for `.md` files.
    pub primary_uti: String,
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{c_char, c_void, CStr};
    use std::process::Command;
    use std::ptr;

    use super::DefaultMarkdownStatus;

    type CFStringRef = *const c_void;
    type OSStatus = i32;
    type LSRolesMask = u32;

    const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
    const K_LS_ROLES_VIEWER: LSRolesMask = 0x0000_0002;
    const K_LS_ROLES_ALL: LSRolesMask = 0xFFFF_FFFF;
    const K_LS_APP_NOT_FOUND_ERR: OSStatus = -10814;

    const STATIC_MARKDOWN_UTIS: &[&str] = &["net.daringfireball.markdown", "public.markdown"];

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithBytes(
            alloc: *const c_void,
            bytes: *const u8,
            num_bytes: isize,
            encoding: u32,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFStringGetLength(the_string: CFStringRef) -> isize;
        fn CFStringGetMaximumSizeForEncoding(length: isize, encoding: u32) -> isize;
        fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut c_char,
            buffer_size: isize,
            encoding: u32,
        ) -> u8;
        fn CFRelease(cf: *const c_void);
    }

    #[link(name = "CoreServices", kind = "framework")]
    extern "C" {
        static kUTTagClassFilenameExtension: CFStringRef;
        fn UTTypeCreatePreferredIdentifierForTag(
            in_tag_class: CFStringRef,
            in_tag: CFStringRef,
            in_conforming_to_uti: CFStringRef,
        ) -> CFStringRef;
        fn LSCopyDefaultRoleHandlerForContentType(
            in_content_type: CFStringRef,
            in_role: LSRolesMask,
        ) -> CFStringRef;
        fn LSSetDefaultRoleHandlerForContentType(
            in_content_type: CFStringRef,
            in_role: LSRolesMask,
            in_handler_bundle_id: CFStringRef,
        ) -> OSStatus;
    }

    /// Owned wrapper around a CoreFoundation `CFStringRef` that releases on drop.
    struct OwnedCfString(CFStringRef);

    impl OwnedCfString {
        fn from_str(s: &str) -> Option<Self> {
            let bytes = s.as_bytes();
            // SAFETY: `bytes` is valid UTF-8 and lives for the duration of the call;
            // `CFStringCreateWithBytes` copies the bytes into a newly owned CFString.
            let raw = unsafe {
                CFStringCreateWithBytes(
                    ptr::null(),
                    bytes.as_ptr(),
                    bytes.len() as isize,
                    K_CF_STRING_ENCODING_UTF8,
                    0,
                )
            };
            if raw.is_null() {
                None
            } else {
                Some(Self(raw))
            }
        }

        /// Takes ownership of a `+1` retained `CFStringRef` returned by a `Copy`/`Create` API.
        unsafe fn from_owned_raw(raw: CFStringRef) -> Option<Self> {
            if raw.is_null() {
                None
            } else {
                Some(Self(raw))
            }
        }

        fn as_raw(&self) -> CFStringRef {
            self.0
        }

        fn to_rust_string(&self) -> Option<String> {
            // SAFETY: `self.0` is a valid non-null CFStringRef.
            unsafe {
                let len = CFStringGetLength(self.0);
                let max_bytes = CFStringGetMaximumSizeForEncoding(len, K_CF_STRING_ENCODING_UTF8);
                if max_bytes < 0 {
                    return None;
                }
                let buf_len = (max_bytes as usize) + 1;
                let mut buf = vec![0u8; buf_len];
                let ok = CFStringGetCString(
                    self.0,
                    buf.as_mut_ptr().cast::<c_char>(),
                    buf_len as isize,
                    K_CF_STRING_ENCODING_UTF8,
                );
                if ok == 0 {
                    return None;
                }
                let cstr = CStr::from_ptr(buf.as_ptr().cast::<c_char>());
                cstr.to_str().ok().map(ToOwned::to_owned)
            }
        }
    }

    impl Drop for OwnedCfString {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: `self.0` was created/retained by CoreFoundation and is non-null.
                unsafe { CFRelease(self.0) };
            }
        }
    }

    fn preferred_uti_for_ext(ext: &str) -> Option<String> {
        let cf_ext = OwnedCfString::from_str(ext)?;
        // SAFETY: `kUTTagClassFilenameExtension` is a static CFString constant in CoreServices,
        // and `cf_ext` is a valid CFStringRef. Returns a `+1` owned CFStringRef or null.
        let uti_raw = unsafe {
            UTTypeCreatePreferredIdentifierForTag(
                kUTTagClassFilenameExtension,
                cf_ext.as_raw(),
                ptr::null(),
            )
        };
        // SAFETY: Ownership transfers to `OwnedCfString`.
        let uti = unsafe { OwnedCfString::from_owned_raw(uti_raw)? };
        uti.to_rust_string()
    }

    fn target_markdown_utis() -> Vec<String> {
        let mut utis = Vec::new();
        for ext in ["md", "markdown"] {
            if let Some(uti) = preferred_uti_for_ext(ext) {
                if !utis.iter().any(|u| u == &uti) {
                    utis.push(uti);
                }
            }
        }
        for &uti in STATIC_MARKDOWN_UTIS {
            if !utis.iter().any(|u| u == uti) {
                utis.push(uti.to_string());
            }
        }
        utis
    }

    fn copy_default_handler_for_uti(uti: &str) -> Option<String> {
        let cf_uti = OwnedCfString::from_str(uti)?;
        for role in [K_LS_ROLES_ALL, K_LS_ROLES_VIEWER] {
            // SAFETY: `cf_uti` is a valid CFStringRef; return value is `+1` owned or null.
            let raw = unsafe { LSCopyDefaultRoleHandlerForContentType(cf_uti.as_raw(), role) };
            // SAFETY: Ownership transfers to `OwnedCfString`.
            if let Some(owned) = unsafe { OwnedCfString::from_owned_raw(raw) } {
                if let Some(s) = owned.to_rust_string() {
                    if !s.is_empty() {
                        return Some(s);
                    }
                }
            }
        }
        None
    }

    pub fn get_status(bundle_id: &str) -> DefaultMarkdownStatus {
        let primary_uti = preferred_uti_for_ext("md")
            .unwrap_or_else(|| "net.daringfireball.markdown".to_string());
        let current_handler = copy_default_handler_for_uti(&primary_uti)
            .or_else(|| copy_default_handler_for_uti("net.daringfireball.markdown"))
            .or_else(|| copy_default_handler_for_uti("public.markdown"));
        let is_default = current_handler
            .as_deref()
            .is_some_and(|h| h.eq_ignore_ascii_case(bundle_id));
        DefaultMarkdownStatus {
            supported: true,
            is_default,
            current_handler,
            bundle_id: bundle_id.to_string(),
            primary_uti,
        }
    }

    pub fn set_default(bundle_id: &str) -> Result<DefaultMarkdownStatus, String> {
        let cf_bundle = OwnedCfString::from_str(bundle_id)
            .ok_or_else(|| "invalid bundle identifier".to_string())?;
        let utis = target_markdown_utis();
        let mut last_err: Option<OSStatus> = None;

        for uti in &utis {
            let Some(cf_uti) = OwnedCfString::from_str(uti) else {
                continue;
            };
            // SAFETY: Both `cf_uti` and `cf_bundle` are valid non-null CFStringRefs.
            let status = unsafe {
                LSSetDefaultRoleHandlerForContentType(
                    cf_uti.as_raw(),
                    K_LS_ROLES_ALL,
                    cf_bundle.as_raw(),
                )
            };
            if status != 0 {
                last_err = Some(status);
            }
        }

        let after = get_status(bundle_id);
        if after.is_default {
            return Ok(after);
        }

        Err(format_set_default_error(last_err))
    }

    fn format_set_default_error(last_err: Option<OSStatus>) -> String {
        match last_err {
            Some(K_LS_APP_NOT_FOUND_ERR) => {
                "Quiet.app is not registered with macOS Launch Services yet (OSStatus -10814). \
                 Install Quiet.app to /Applications first, or assign it via Finder → Get Info → Open with → Change All."
                    .to_string()
            }
            Some(code) => format!(
                "macOS could not set Quiet as the default Markdown handler (OSStatus {code}). \
                 You can set it manually via Finder → Get Info on a .md file → Open with → Change All."
            ),
            None => {
                "macOS did not switch the default handler to Quiet. \
                 Make sure Quiet.app is installed in /Applications, or set it via Finder → Get Info → Open with → Change All."
                    .to_string()
            }
        }
    }

    pub fn open_system_settings() -> Result<(), String> {
        let status = Command::new("open")
            .arg("x-apple.systempreferences:com.apple.Desktop-Settings.extension")
            .status()
            .map_err(|e| e.to_string())?;
        if status.success() {
            return Ok(());
        }
        let fallback = Command::new("open")
            .args(["-a", "System Settings"])
            .status()
            .map_err(|e| e.to_string())?;
        if fallback.success() {
            Ok(())
        } else {
            Err("Could not open System Settings.".to_string())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn cfstring_roundtrips_ascii_and_utf8() {
            let s = OwnedCfString::from_str("net.daringfireball.markdown·测试").unwrap();
            assert_eq!(
                s.to_rust_string().as_deref(),
                Some("net.daringfireball.markdown·测试")
            );
        }

        #[test]
        fn status_queries_macos_uti_without_mutating_defaults() {
            let st = get_status("app.quiet.desktop");
            assert!(st.supported);
            assert_eq!(st.bundle_id, "app.quiet.desktop");
            assert!(!st.primary_uti.is_empty());
        }

        #[test]
        fn format_set_default_error_gives_actionable_guidance_without_touching_os() {
            let not_found = format_set_default_error(Some(K_LS_APP_NOT_FOUND_ERR));
            assert!(not_found.contains("-10814") && not_found.contains("Finder"));

            let other = format_set_default_error(Some(-50));
            assert!(other.contains("-50") && other.contains("Finder"));

            let silent = format_set_default_error(None);
            assert!(silent.contains("/Applications") && silent.contains("Finder"));
        }
    }
}

pub fn get_default_markdown_status(bundle_id: &str) -> DefaultMarkdownStatus {
    #[cfg(target_os = "macos")]
    {
        macos::get_status(bundle_id)
    }
    #[cfg(not(target_os = "macos"))]
    {
        DefaultMarkdownStatus {
            supported: false,
            is_default: false,
            current_handler: None,
            bundle_id: bundle_id.to_string(),
            primary_uti: "net.daringfireball.markdown".to_string(),
        }
    }
}

pub fn set_default_markdown_handler(bundle_id: &str) -> Result<DefaultMarkdownStatus, String> {
    #[cfg(target_os = "macos")]
    {
        macos::set_default(bundle_id)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = bundle_id;
        Err("One-click default Markdown app registration is only supported on macOS.".to_string())
    }
}

pub fn open_default_app_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        macos::open_system_settings()
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Opening System Settings is only supported on macOS.".to_string())
    }
}
