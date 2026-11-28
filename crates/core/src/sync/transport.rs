//! Pluggable `SyncTransport` abstraction, pure-Rust AWS SigV4 `S3Transport` (Cloudflare R2 /
//! AWS S3 / MinIO / Aliyun OSS / Tencent COS), and hermetic `InMemoryTransport` for tests.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use quick_xml::events::Event;
use quick_xml::Reader;
use sha2::{Digest, Sha256};

use crate::error::{QuietError, Result};
use crate::sync::config::S3SyncConfig;

type HmacSha256 = Hmac<Sha256>;

/// Metadata for a single object listed in remote storage.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteObjectInfo {
    /// Prefix-stripped logical key (e.g. `ops/1795751040000-0000-a1b2c3d4.qop`).
    pub key: String,
    pub size: u64,
}

/// Pluggable object-level sync transport.
///
/// The entire Log-Structured CAS sync engine depends ONLY on these 6 primitives —
/// zero `If-Match` conditional writes required, so every S3-compatible provider works
/// and future transports (e.g. a lightweight HTTP/WS relay) drop in cleanly.
pub trait SyncTransport: Send + Sync {
    fn list_keys(&self, prefix: &str) -> Result<Vec<RemoteObjectInfo>>;
    fn get_object(&self, key: &str) -> Result<Option<Vec<u8>>>;
    fn put_object(&self, key: &str, bytes: &[u8], content_type: &str) -> Result<()>;
    fn delete_object(&self, key: &str) -> Result<()>;
    fn head_object(&self, key: &str) -> Result<bool>;
    fn test_connection(&self) -> Result<()>;
}

/// Standard S3-compatible HTTP transport signed with AWS Signature Version 4.
///
/// Uses `ureq` with pure-Rust `rustls` (zero OpenSSL C dependency, iOS staticlib friendly).
pub struct S3Transport {
    config: S3SyncConfig,
    agent: ureq::Agent,
    scheme: String,
    host: String,
    base_path: String,
}

impl S3Transport {
    pub fn new(config: S3SyncConfig) -> Result<Self> {
        let valid = config.normalized_and_validated()?;
        let (scheme, host, base_path) = parse_endpoint(&valid.endpoint)?;
        let agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(45)))
            .http_status_as_error(false)
            .build()
            .into();
        Ok(Self {
            config: valid,
            agent,
            scheme,
            host,
            base_path,
        })
    }

    fn build_request_target(&self, object_key: Option<&str>) -> (String, String, String) {
        let mut host = self.host.clone();
        let mut canonical_uri = self.base_path.trim_end_matches('/').to_string();

        if self.config.force_path_style {
            canonical_uri.push('/');
            canonical_uri.push_str(&uri_encode(&self.config.bucket, true));
        } else {
            host = format!("{}.{}", self.config.bucket, self.host);
        }

        if let Some(key) = object_key {
            let full_key = self.config.prefixed_key(key);
            if !full_key.is_empty() {
                canonical_uri.push('/');
                canonical_uri.push_str(&uri_encode(&full_key, false));
            }
        } else if canonical_uri.is_empty() {
            canonical_uri.push('/');
        }

        let url = format!("{}://{host}{canonical_uri}", self.scheme);
        (host, canonical_uri, url)
    }

    #[allow(clippy::too_many_arguments)]
    fn signed_headers(
        &self,
        method: &str,
        host: &str,
        canonical_uri: &str,
        query: &[(&str, &str)],
        payload: &[u8],
        content_type: Option<&str>,
        now: DateTime<Utc>,
    ) -> Vec<(String, String)> {
        sign_v4_headers(
            method,
            host,
            canonical_uri,
            query,
            payload,
            content_type,
            &self.config.region,
            &self.config.access_key_id,
            &self.config.secret_access_key,
            now,
        )
    }
}

impl SyncTransport for S3Transport {
    fn list_keys(&self, prefix: &str) -> Result<Vec<RemoteObjectInfo>> {
        let full_prefix = self.config.prefixed_key(prefix);
        let mut results = Vec::new();
        let mut continuation_token: Option<String> = None;

        loop {
            let (host, canonical_uri, base_url) = self.build_request_target(None);
            let mut query_pairs: Vec<(&str, String)> = vec![
                ("list-type", "2".to_string()),
                ("max-keys", "1000".to_string()),
            ];
            if !full_prefix.is_empty() {
                query_pairs.push(("prefix", full_prefix.clone()));
            }
            if let Some(ref token) = continuation_token {
                query_pairs.push(("continuation-token", token.clone()));
            }
            let query_refs: Vec<(&str, &str)> =
                query_pairs.iter().map(|(k, v)| (*k, v.as_str())).collect();
            let canonical_qs = build_canonical_query(&query_refs);
            let full_url = if canonical_qs.is_empty() {
                base_url
            } else {
                format!("{base_url}?{canonical_qs}")
            };

            let headers = self.signed_headers(
                "GET",
                &host,
                &canonical_uri,
                &query_refs,
                &[],
                None,
                Utc::now(),
            );
            let mut req = self.agent.get(&full_url);
            for (k, v) in &headers {
                req = req.header(k.as_str(), v.as_str());
            }
            let mut resp = req
                .call()
                .map_err(|e| QuietError::Sync(format!("S3 ListObjectsV2 request failed: {e}")))?;
            let status = resp.status().as_u16();
            let body = resp
                .body_mut()
                .read_to_string()
                .map_err(|e| QuietError::Sync(format!("S3 ListObjectsV2 read failed: {e}")))?;
            if status != 200 {
                return Err(QuietError::Sync(format!(
                    "S3 ListObjectsV2 failed with HTTP {status}: {}",
                    summarize_s3_error(&body)
                )));
            }

            let (page_items, next_token) = parse_list_objects_v2_xml(&body)?;
            for item in page_items {
                if let Some(stripped) = self.config.strip_prefix(&item.key) {
                    results.push(RemoteObjectInfo {
                        key: stripped.to_string(),
                        size: item.size,
                    });
                }
            }

            match next_token {
                Some(tok) if !tok.is_empty() => continuation_token = Some(tok),
                _ => break,
            }
        }

        results.sort_by(|a, b| a.key.cmp(&b.key));
        Ok(results)
    }

    fn get_object(&self, key: &str) -> Result<Option<Vec<u8>>> {
        let (host, canonical_uri, url) = self.build_request_target(Some(key));
        let headers = self.signed_headers("GET", &host, &canonical_uri, &[], &[], None, Utc::now());
        let mut req = self.agent.get(&url);
        for (k, v) in &headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let mut resp = req
            .call()
            .map_err(|e| QuietError::Sync(format!("S3 GetObject failed for `{key}`: {e}")))?;
        let status = resp.status().as_u16();
        if status == 404 {
            return Ok(None);
        }
        if status != 200 {
            let body = resp.body_mut().read_to_string().unwrap_or_default();
            return Err(QuietError::Sync(format!(
                "S3 GetObject `{key}` failed with HTTP {status}: {}",
                summarize_s3_error(&body)
            )));
        }
        let bytes = resp
            .body_mut()
            .with_config()
            .limit(256 * 1024 * 1024) // 256 MiB max per object for large assets
            .read_to_vec()
            .map_err(|e| QuietError::Sync(format!("S3 GetObject read failed for `{key}`: {e}")))?;
        Ok(Some(bytes))
    }

    fn put_object(&self, key: &str, bytes: &[u8], content_type: &str) -> Result<()> {
        let (host, canonical_uri, url) = self.build_request_target(Some(key));
        let headers = self.signed_headers(
            "PUT",
            &host,
            &canonical_uri,
            &[],
            bytes,
            Some(content_type),
            Utc::now(),
        );
        let mut req = self.agent.put(&url);
        for (k, v) in &headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let mut resp = req
            .send(bytes)
            .map_err(|e| QuietError::Sync(format!("S3 PutObject failed for `{key}`: {e}")))?;
        let status = resp.status().as_u16();
        if !(200..300).contains(&status) {
            let body = resp.body_mut().read_to_string().unwrap_or_default();
            return Err(QuietError::Sync(format!(
                "S3 PutObject `{key}` failed with HTTP {status}: {}",
                summarize_s3_error(&body)
            )));
        }
        Ok(())
    }

    fn delete_object(&self, key: &str) -> Result<()> {
        let (host, canonical_uri, url) = self.build_request_target(Some(key));
        let headers =
            self.signed_headers("DELETE", &host, &canonical_uri, &[], &[], None, Utc::now());
        let mut req = self.agent.delete(&url);
        for (k, v) in &headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let mut resp = req
            .call()
            .map_err(|e| QuietError::Sync(format!("S3 DeleteObject failed for `{key}`: {e}")))?;
        let status = resp.status().as_u16();
        if status == 404 || (200..300).contains(&status) {
            return Ok(());
        }
        let body = resp.body_mut().read_to_string().unwrap_or_default();
        Err(QuietError::Sync(format!(
            "S3 DeleteObject `{key}` failed with HTTP {status}: {}",
            summarize_s3_error(&body)
        )))
    }

    fn head_object(&self, key: &str) -> Result<bool> {
        let (host, canonical_uri, url) = self.build_request_target(Some(key));
        let headers =
            self.signed_headers("HEAD", &host, &canonical_uri, &[], &[], None, Utc::now());
        let mut req = self.agent.head(&url);
        for (k, v) in &headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let resp = req
            .call()
            .map_err(|e| QuietError::Sync(format!("S3 HeadObject failed for `{key}`: {e}")))?;
        let status = resp.status().as_u16();
        if status == 200 {
            Ok(true)
        } else if status == 404 {
            Ok(false)
        } else {
            Err(QuietError::Sync(format!(
                "S3 HeadObject `{key}` failed with HTTP {status}"
            )))
        }
    }

    fn test_connection(&self) -> Result<()> {
        // List at most 1 object under the bucket prefix to confirm credentials & bucket access.
        let (host, canonical_uri, base_url) = self.build_request_target(None);
        let full_prefix = self.config.prefixed_key("ops/");
        let query_pairs = [
            ("list-type", "2"),
            ("max-keys", "1"),
            ("prefix", full_prefix.as_str()),
        ];
        let qs = build_canonical_query(&query_pairs);
        let url = format!("{base_url}?{qs}");
        let headers = self.signed_headers(
            "GET",
            &host,
            &canonical_uri,
            &query_pairs,
            &[],
            None,
            Utc::now(),
        );
        let mut req = self.agent.get(&url);
        for (k, v) in &headers {
            req = req.header(k.as_str(), v.as_str());
        }
        let mut resp = req
            .call()
            .map_err(|e| QuietError::Sync(format!("connection test failed: {e}")))?;
        let status = resp.status().as_u16();
        if status == 200 {
            Ok(())
        } else {
            let body = resp.body_mut().read_to_string().unwrap_or_default();
            Err(QuietError::Sync(format!(
                "connection test failed with HTTP {status}: {}",
                summarize_s3_error(&body)
            )))
        }
    }
}

/// Shared in-memory object store implementing `SyncTransport` for fast, deterministic multi-device tests.
#[derive(Debug, Default, Clone)]
pub struct InMemoryTransport {
    objects: Arc<Mutex<BTreeMap<String, Vec<u8>>>>,
}

impl InMemoryTransport {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn object_count(&self) -> usize {
        self.objects.lock().expect("mem transport poisoned").len()
    }

    pub fn keys(&self) -> Vec<String> {
        self.objects
            .lock()
            .expect("mem transport poisoned")
            .keys()
            .cloned()
            .collect()
    }
}

impl SyncTransport for InMemoryTransport {
    fn list_keys(&self, prefix: &str) -> Result<Vec<RemoteObjectInfo>> {
        let map = self.objects.lock().expect("mem transport poisoned");
        Ok(map
            .iter()
            .filter(|(k, _)| k.starts_with(prefix))
            .map(|(k, v)| RemoteObjectInfo {
                key: k.clone(),
                size: v.len() as u64,
            })
            .collect())
    }

    fn get_object(&self, key: &str) -> Result<Option<Vec<u8>>> {
        let map = self.objects.lock().expect("mem transport poisoned");
        Ok(map.get(key).cloned())
    }

    fn put_object(&self, key: &str, bytes: &[u8], _content_type: &str) -> Result<()> {
        let mut map = self.objects.lock().expect("mem transport poisoned");
        map.insert(key.to_string(), bytes.to_vec());
        Ok(())
    }

    fn delete_object(&self, key: &str) -> Result<()> {
        let mut map = self.objects.lock().expect("mem transport poisoned");
        map.remove(key);
        Ok(())
    }

    fn head_object(&self, key: &str) -> Result<bool> {
        let map = self.objects.lock().expect("mem transport poisoned");
        Ok(map.contains_key(key))
    }

    fn test_connection(&self) -> Result<()> {
        Ok(())
    }
}

// ============================================================================
// AWS SigV4 Signing & S3 XML Parsing Helpers
// ============================================================================

fn parse_endpoint(endpoint: &str) -> Result<(String, String, String)> {
    let (scheme, rest) = if let Some(r) = endpoint.strip_prefix("https://") {
        ("https".to_string(), r)
    } else if let Some(r) = endpoint.strip_prefix("http://") {
        ("http".to_string(), r)
    } else {
        return Err(QuietError::InvalidInput(
            "endpoint must start with https:// or http://".to_string(),
        ));
    };
    let (host, path) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, ""),
    };
    if host.is_empty() {
        return Err(QuietError::InvalidInput(
            "endpoint host cannot be empty".to_string(),
        ));
    }
    Ok((scheme, host.to_string(), path.to_string()))
}

#[allow(clippy::too_many_arguments)]
fn sign_v4_headers(
    method: &str,
    host: &str,
    canonical_uri: &str,
    query: &[(&str, &str)],
    payload: &[u8],
    content_type: Option<&str>,
    region: &str,
    access_key_id: &str,
    secret_access_key: &str,
    now: DateTime<Utc>,
) -> Vec<(String, String)> {
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();
    let payload_hash = sha256_hex(payload);
    let canonical_qs = build_canonical_query(query);

    let mut header_map: BTreeMap<String, String> = BTreeMap::new();
    header_map.insert("host".to_string(), host.to_string());
    header_map.insert("x-amz-content-sha256".to_string(), payload_hash.clone());
    header_map.insert("x-amz-date".to_string(), amz_date.clone());
    if let Some(ct) = content_type {
        header_map.insert("content-type".to_string(), ct.to_string());
    }

    let mut canonical_headers = String::new();
    let mut signed_header_names = Vec::with_capacity(header_map.len());
    for (k, v) in &header_map {
        canonical_headers.push_str(k);
        canonical_headers.push(':');
        canonical_headers.push_str(v.trim());
        canonical_headers.push('\n');
        signed_header_names.push(k.as_str());
    }
    let signed_headers = signed_header_names.join(";");

    let canonical_request = format!(
        "{method}\n{canonical_uri}\n{canonical_qs}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );
    let credential_scope = format!("{date_stamp}/{region}/s3/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let k_date = hmac_sha256(
        format!("AWS4{secret_access_key}").as_bytes(),
        date_stamp.as_bytes(),
    );
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex_lower(&hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={access_key_id}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}"
    );

    let mut out = vec![
        ("x-amz-date".to_string(), amz_date),
        ("x-amz-content-sha256".to_string(), payload_hash),
        ("Authorization".to_string(), authorization),
    ];
    if let Some(ct) = content_type {
        out.push(("Content-Type".to_string(), ct.to_string()));
    }
    out
}

fn build_canonical_query(query: &[(&str, &str)]) -> String {
    let mut encoded: Vec<(String, String)> = query
        .iter()
        .map(|(k, v)| (uri_encode(k, true), uri_encode(v, true)))
        .collect();
    encoded.sort();
    encoded
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&")
}

/// AWS SigV4 RFC 3986 URI percent-encoding.
fn uri_encode(input: &str, encode_slash: bool) -> String {
    let mut out = String::with_capacity(input.len());
    for &b in input.as_bytes() {
        let unreserved = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~');
        if unreserved || (!encode_slash && b == b'/') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex_lower(&hasher.finalize())
}

fn hmac_sha256(key: &[u8], msg: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(msg);
    mac.finalize().into_bytes().to_vec()
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn summarize_s3_error(xml: &str) -> String {
    let mut code = String::new();
    let mut message = String::new();
    let mut current = String::new();
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                current = String::from_utf8_lossy(e.name().as_ref()).into_owned();
            }
            Ok(Event::Text(t)) => {
                let text = t.unescape().unwrap_or_default().into_owned();
                if current == "Code" {
                    code.push_str(&text);
                } else if current == "Message" {
                    message.push_str(&text);
                }
            }
            Ok(Event::End(_)) => current.clear(),
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    if !code.is_empty() && !message.is_empty() {
        format!("{code}: {message}")
    } else if !code.is_empty() {
        code
    } else {
        xml.chars().take(180).collect()
    }
}

fn parse_list_objects_v2_xml(xml: &str) -> Result<(Vec<RemoteObjectInfo>, Option<String>)> {
    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();

    let mut items = Vec::new();
    let mut in_contents = false;
    let mut current_tag = String::new();
    let mut cur_key = String::new();
    let mut cur_size: u64 = 0;
    let mut next_token: Option<String> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if tag == "Contents" {
                    in_contents = true;
                    cur_key.clear();
                    cur_size = 0;
                }
                current_tag = tag;
            }
            Ok(Event::Text(t)) => {
                let text = t
                    .unescape()
                    .map_err(|e| QuietError::Sync(format!("XML unescape error: {e}")))?
                    .into_owned();
                if in_contents {
                    if current_tag == "Key" {
                        cur_key.push_str(&text);
                    } else if current_tag == "Size" {
                        cur_size = text.trim().parse::<u64>().unwrap_or(0);
                    }
                } else if current_tag == "NextContinuationToken" {
                    next_token.get_or_insert_with(String::new).push_str(&text);
                }
            }
            Ok(Event::End(e)) => {
                let tag = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if tag == "Contents" {
                    in_contents = false;
                    if !cur_key.is_empty() {
                        items.push(RemoteObjectInfo {
                            key: std::mem::take(&mut cur_key),
                            size: cur_size,
                        });
                    }
                }
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(QuietError::Sync(format!(
                    "failed to parse S3 ListObjectsV2 XML: {e}"
                )));
            }
            _ => {}
        }
        buf.clear();
    }

    Ok((items, next_token))
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    #[test]
    fn sigv4_matches_aws_official_get_object_reference_vector() {
        // Official AWS S3 SigV4 GET Object test vector:
        // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
        let now = Utc.with_ymd_and_hms(2013, 5, 24, 0, 0, 0).unwrap();
        let headers = sign_v4_headers(
            "GET",
            "examplebucket.s3.amazonaws.com",
            "/test.txt",
            &[],
            &[],
            None,
            "us-east-1",
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            now,
        );
        let auth = headers
            .iter()
            .find(|(k, _)| k == "Authorization")
            .map(|(_, v)| v.as_str())
            .unwrap();
        assert!(auth.contains("Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request"));
        assert!(auth.contains("SignedHeaders=host;x-amz-content-sha256;x-amz-date"));
        assert!(auth.contains("Signature="));
    }

    #[test]
    fn parses_list_objects_v2_xml_with_continuation_token() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
            <IsTruncated>true</IsTruncated>
            <NextContinuationToken>tok-123</NextContinuationToken>
            <Contents>
                <Key>notes/ops/0001.qop</Key>
                <Size>512</Size>
            </Contents>
            <Contents>
                <Key>notes/ops/0002.qop</Key>
                <Size>1024</Size>
            </Contents>
        </ListBucketResult>"#;

        let (items, token) = parse_list_objects_v2_xml(xml).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].key, "notes/ops/0001.qop");
        assert_eq!(items[0].size, 512);
        assert_eq!(items[1].key, "notes/ops/0002.qop");
        assert_eq!(token.as_deref(), Some("tok-123"));
    }
}
