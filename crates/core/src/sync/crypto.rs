//! Framing, zstd compression, and optional client-side XChaCha20-Poly1305 E2EE.
//!
//! Wire format:
//! - Bytes 0..4:  Magic `b"QSYN"`
//! - Byte  4:     Version (`1`)
//! - Byte  5:     Flags (`0x01` = zstd compressed, `0x02` = XChaCha20-Poly1305 encrypted)
//! - If encrypted:
//!   - Bytes 6..30:  24-byte random XNonce
//!   - Bytes 30..:   AEAD ciphertext + 16-byte Poly1305 tag (AAD = object key bytes)
//! - If unencrypted:
//!   - Bytes 6..:    Payload (raw or zstd-compressed)

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};

use crate::error::{QuietError, Result};

const MAGIC: &[u8; 4] = b"QSYN";
const VERSION: u8 = 1;
const FLAG_ZSTD: u8 = 0x01;
const FLAG_ENCRYPTED: u8 = 0x02;
const HEADER_LEN: usize = 6;
const NONCE_LEN: usize = 24;
const ZSTD_LEVEL: i32 = 3;

/// Decodes a 32-byte base64url (unpadded) master key.
pub fn decode_encryption_key(encoded: &str) -> Result<[u8; 32]> {
    let raw = URL_SAFE_NO_PAD.decode(encoded.trim()).map_err(|_| {
        QuietError::InvalidInput("encryption_key is not valid base64url".to_string())
    })?;
    if raw.len() != 32 {
        return Err(QuietError::InvalidInput(format!(
            "encryption_key must decode to 32 bytes (got {})",
            raw.len()
        )));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&raw);
    Ok(out)
}

/// Compresses (when `compress == true`) and optionally encrypts `plaintext` bound to `aad_key`.
pub fn encode_frame(
    aad_key: &str,
    plaintext: &[u8],
    compress: bool,
    key: Option<&[u8; 32]>,
) -> Result<Vec<u8>> {
    let mut flags = 0u8;
    let body = if compress {
        flags |= FLAG_ZSTD;
        zstd::bulk::compress(plaintext, ZSTD_LEVEL)
            .map_err(|e| QuietError::Sync(format!("zstd compress failed: {e}")))?
    } else {
        plaintext.to_vec()
    };

    if let Some(secret) = key {
        flags |= FLAG_ENCRYPTED;
        let mut nonce_bytes = [0u8; NONCE_LEN];
        getrandom::getrandom(&mut nonce_bytes)
            .map_err(|e| QuietError::Sync(format!("CSPRNG failed: {e}")))?;
        let cipher = XChaCha20Poly1305::new(secret.into());
        let ciphertext = cipher
            .encrypt(
                XNonce::from_slice(&nonce_bytes),
                Payload {
                    msg: &body,
                    aad: aad_key.as_bytes(),
                },
            )
            .map_err(|_| QuietError::Sync("E2EE encryption failed".to_string()))?;

        let mut out = Vec::with_capacity(HEADER_LEN + NONCE_LEN + ciphertext.len());
        out.extend_from_slice(MAGIC);
        out.push(VERSION);
        out.push(flags);
        out.extend_from_slice(&nonce_bytes);
        out.extend_from_slice(&ciphertext);
        Ok(out)
    } else {
        let mut out = Vec::with_capacity(HEADER_LEN + body.len());
        out.extend_from_slice(MAGIC);
        out.push(VERSION);
        out.push(flags);
        out.extend_from_slice(&body);
        Ok(out)
    }
}

/// Decodes, optionally decrypts (verifying `aad_key`), and decompresses a sync frame.
pub fn decode_frame(aad_key: &str, frame: &[u8], key: Option<&[u8; 32]>) -> Result<Vec<u8>> {
    if frame.len() < HEADER_LEN || &frame[..4] != MAGIC {
        return Err(QuietError::Sync("invalid sync frame header".to_string()));
    }
    let version = frame[4];
    if version != VERSION {
        return Err(QuietError::Sync(format!(
            "unsupported sync frame version: {version}"
        )));
    }
    let flags = frame[5];
    let payload = &frame[HEADER_LEN..];

    let decrypted = if (flags & FLAG_ENCRYPTED) != 0 {
        let secret = key.ok_or_else(|| {
            QuietError::Sync(
                "remote sync data is encrypted; configure the workspace encryption key".to_string(),
            )
        })?;
        if payload.len() < NONCE_LEN {
            return Err(QuietError::Sync(
                "truncated encrypted sync frame".to_string(),
            ));
        }
        let nonce = XNonce::from_slice(&payload[..NONCE_LEN]);
        let ciphertext = &payload[NONCE_LEN..];
        let cipher = XChaCha20Poly1305::new(secret.into());
        cipher
            .decrypt(
                nonce,
                Payload {
                    msg: ciphertext,
                    aad: aad_key.as_bytes(),
                },
            )
            .map_err(|_| {
                QuietError::Sync(
                    "decryption failed (wrong encryption key or tampered object)".to_string(),
                )
            })?
    } else {
        payload.to_vec()
    };

    if (flags & FLAG_ZSTD) != 0 {
        zstd::stream::decode_all(std::io::Cursor::new(&decrypted))
            .map_err(|e| QuietError::Sync(format!("zstd decompress failed: {e}")))
    } else {
        Ok(decrypted)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::config::generate_encryption_key;

    #[test]
    fn encrypted_compressed_frame_roundtrips_and_enforces_aad_and_key() {
        let key_str = generate_encryption_key();
        let key = decode_encryption_key(&key_str).unwrap();
        let plain = "鲁迅《呐喊》与跨设备端到端加密同步测试。".repeat(32);

        let frame = encode_frame("ops/0001.qop", plain.as_bytes(), true, Some(&key)).unwrap();
        // Ciphertext must not leak plaintext.
        assert!(!frame.windows(12).any(|w| w == "端到端加密".as_bytes()));

        let decoded = decode_frame("ops/0001.qop", &frame, Some(&key)).unwrap();
        assert_eq!(decoded, plain.as_bytes());

        // Transplanting frame to a different object key must fail AEAD verification.
        assert!(decode_frame("ops/0002.qop", &frame, Some(&key)).is_err());

        // Missing or wrong key must fail.
        assert!(decode_frame("ops/0001.qop", &frame, None).is_err());
        let other_key = decode_encryption_key(&generate_encryption_key()).unwrap();
        assert!(decode_frame("ops/0001.qop", &frame, Some(&other_key)).is_err());
    }

    #[test]
    fn unencrypted_raw_frame_roundtrips() {
        let data = b"\x89PNG\r\n\x1a\nhello";
        let frame = encode_frame("blobs/media/aa/hash.png", data, false, None).unwrap();
        let decoded = decode_frame("blobs/media/aa/hash.png", &frame, None).unwrap();
        assert_eq!(decoded, data);
    }
}
