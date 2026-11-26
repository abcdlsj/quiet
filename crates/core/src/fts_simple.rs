//! Statically registered SQLite FTS5 `simple` tokenizer for Chinese + Pinyin search.
//!
//! Design rationale (see `docs/DECISIONS.md` §2):
//! - During indexing (`FTS5_TOKENIZE_DOCUMENT`) and auxiliary highlight/snippet
//!   extraction (`FTS5_TOKENIZE_AUX`), each CJK character emits itself as the primary
//!   token plus colocated (`FTS5_TOKEN_COLOCATED`) full Pinyin syllables and initial
//!   letters at the exact UTF-8 byte span of that character.
//! - During query parsing (`FTS5_TOKENIZE_QUERY`), literal tokens are emitted without
//!   homophone expansion, while `build_fts_query` translates user input into exact
//!   CJK phrase queries, Pinyin syllable/prefix queries, Pinyin initial-letter
//!   sequences, and ASCII prefix queries.

use std::collections::HashSet;
use std::ffi::{c_char, c_int, c_void};
use std::panic;
use std::ptr;
use std::sync::OnceLock;

use pinyin::ToPinyinMulti;
use rusqlite::{ffi, Connection};

use crate::error::{QuietError, Result};

const FTS5_TOKEN_COLOCATED: c_int = 0x0001;
const FTS5_TOKENIZE_DOCUMENT: c_int = 0x0004;
const FTS5_TOKENIZE_AUX: c_int = 0x0008;

#[repr(C)]
struct Fts5TokenizerHandle {
    _unused: [u8; 0],
}

type XTokenFn = unsafe extern "C" fn(
    p_ctx: *mut c_void,
    tflags: c_int,
    p_token: *const c_char,
    n_token: c_int,
    i_start: c_int,
    i_end: c_int,
) -> c_int;

#[repr(C)]
struct Fts5TokenizerV1 {
    x_create: unsafe extern "C" fn(
        p_ctx: *mut c_void,
        az_arg: *mut *const c_char,
        n_arg: c_int,
        pp_out: *mut *mut Fts5TokenizerHandle,
    ) -> c_int,
    x_delete: unsafe extern "C" fn(p_tok: *mut Fts5TokenizerHandle),
    x_tokenize: unsafe extern "C" fn(
        p_tok: *mut Fts5TokenizerHandle,
        p_ctx: *mut c_void,
        flags: c_int,
        p_text: *const c_char,
        n_text: c_int,
        x_token: XTokenFn,
    ) -> c_int,
}

#[repr(C)]
struct Fts5Api {
    i_version: c_int,
    x_create_tokenizer: unsafe extern "C" fn(
        p_api: *mut Fts5Api,
        z_name: *const c_char,
        p_user_data: *mut c_void,
        p_tokenizer: *mut Fts5TokenizerV1,
        x_destroy: Option<unsafe extern "C" fn(*mut c_void)>,
    ) -> c_int,
}

/// Registers the `simple` CJK + Pinyin FTS5 tokenizer on `conn`.
pub fn register_simple_tokenizer(conn: &Connection) -> Result<()> {
    // SAFETY: We obtain SQLite's process-local `fts5_api` pointer through the
    // documented `SELECT fts5(?1)` pointer-binding protocol and register a
    // stateless tokenizer whose function pointers live for `'static`.
    unsafe {
        let db = conn.handle();
        let mut p_api: *mut Fts5Api = ptr::null_mut();
        let mut stmt: *mut ffi::sqlite3_stmt = ptr::null_mut();

        let sql = c"SELECT fts5(?1)";
        let rc = ffi::sqlite3_prepare_v2(db, sql.as_ptr(), -1, &mut stmt, ptr::null_mut());
        if rc != ffi::SQLITE_OK {
            return Err(QuietError::FtsInit(format!(
                "sqlite3_prepare_v2 failed with code {rc}"
            )));
        }

        let ptr_type = c"fts5_api_ptr";
        let rc_bind = ffi::sqlite3_bind_pointer(
            stmt,
            1,
            (&mut p_api as *mut *mut Fts5Api).cast::<c_void>(),
            ptr_type.as_ptr(),
            None,
        );
        if rc_bind != ffi::SQLITE_OK {
            ffi::sqlite3_finalize(stmt);
            return Err(QuietError::FtsInit(format!(
                "sqlite3_bind_pointer failed with code {rc_bind}"
            )));
        }

        let rc_step = ffi::sqlite3_step(stmt);
        ffi::sqlite3_finalize(stmt);
        if rc_step != ffi::SQLITE_ROW || p_api.is_null() {
            return Err(QuietError::FtsInit(
                "SQLite FTS5 extension is unavailable in bundled sqlite3".to_string(),
            ));
        }

        let mut tokenizer = Fts5TokenizerV1 {
            x_create: simple_create,
            x_delete: simple_delete,
            x_tokenize: simple_tokenize,
        };

        let name = c"simple";
        let rc_reg = ((*p_api).x_create_tokenizer)(
            p_api,
            name.as_ptr(),
            ptr::null_mut(),
            &mut tokenizer,
            None,
        );
        if rc_reg != ffi::SQLITE_OK {
            return Err(QuietError::FtsInit(format!(
                "xCreateTokenizer(simple) failed with code {rc_reg}"
            )));
        }
    }

    Ok(())
}

unsafe extern "C" fn simple_create(
    _p_ctx: *mut c_void,
    _az_arg: *mut *const c_char,
    _n_arg: c_int,
    pp_out: *mut *mut Fts5TokenizerHandle,
) -> c_int {
    // Non-null sentinel pointer; stateless tokenizer requires no heap allocation.
    if !pp_out.is_null() {
        *pp_out = std::ptr::dangling_mut::<Fts5TokenizerHandle>();
    }
    ffi::SQLITE_OK
}

unsafe extern "C" fn simple_delete(_p_tok: *mut Fts5TokenizerHandle) {}

unsafe extern "C" fn simple_tokenize(
    _p_tok: *mut Fts5TokenizerHandle,
    p_ctx: *mut c_void,
    flags: c_int,
    p_text: *const c_char,
    n_text: c_int,
    x_token: XTokenFn,
) -> c_int {
    if p_text.is_null() || n_text <= 0 {
        return ffi::SQLITE_OK;
    }

    let result = panic::catch_unwind(|| {
        let bytes = std::slice::from_raw_parts(p_text.cast::<u8>(), n_text as usize);
        let text = match std::str::from_utf8(bytes) {
            Ok(s) => s,
            Err(_) => return ffi::SQLITE_OK,
        };

        let emit_pinyin = (flags & (FTS5_TOKENIZE_DOCUMENT | FTS5_TOKENIZE_AUX)) != 0;
        tokenize_text(text, emit_pinyin, |tflags, token, start, end| {
            x_token(
                p_ctx,
                tflags,
                token.as_ptr().cast::<c_char>(),
                token.len() as c_int,
                start as c_int,
                end as c_int,
            )
        })
    });

    result.unwrap_or(ffi::SQLITE_ERROR)
}

fn tokenize_text<F>(text: &str, emit_pinyin: bool, mut emit: F) -> c_int
where
    F: FnMut(c_int, &str, usize, usize) -> c_int,
{
    let mut iter = text.char_indices().peekable();
    let mut word_buf = String::new();
    let mut pinyin_seen: Vec<&'static str> = Vec::with_capacity(8);

    while let Some((idx, ch)) = iter.next() {
        if is_cjk(ch) {
            let end = idx + ch.len_utf8();
            let slice = &text[idx..end];
            let rc = emit(0, slice, idx, end);
            if rc != ffi::SQLITE_OK {
                return rc;
            }

            if emit_pinyin {
                if let Some(multi) = ch.to_pinyin_multi() {
                    pinyin_seen.clear();
                    for py in multi {
                        let plain = py.plain();
                        if !plain.is_empty() && !pinyin_seen.contains(&plain) {
                            pinyin_seen.push(plain);
                            let rc = emit(FTS5_TOKEN_COLOCATED, plain, idx, end);
                            if rc != ffi::SQLITE_OK {
                                return rc;
                            }
                        }
                        let initial = py.first_letter();
                        if !initial.is_empty() && !pinyin_seen.contains(&initial) {
                            pinyin_seen.push(initial);
                            let rc = emit(FTS5_TOKEN_COLOCATED, initial, idx, end);
                            if rc != ffi::SQLITE_OK {
                                return rc;
                            }
                        }
                    }
                }
            }
        } else if ch.is_alphanumeric() {
            let start = idx;
            let mut end = idx + ch.len_utf8();
            word_buf.clear();
            for lc in ch.to_lowercase() {
                word_buf.push(lc);
            }

            while let Some(&(next_idx, next_ch)) = iter.peek() {
                if next_ch.is_alphanumeric() && !is_cjk(next_ch) {
                    iter.next();
                    end = next_idx + next_ch.len_utf8();
                    for lc in next_ch.to_lowercase() {
                        word_buf.push(lc);
                    }
                } else {
                    break;
                }
            }

            let rc = emit(0, &word_buf, start, end);
            if rc != ffi::SQLITE_OK {
                return rc;
            }
        }
    }

    ffi::SQLITE_OK
}

pub fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF
            | 0x4E00..=0x9FFF
            | 0xF900..=0xFAFF
            | 0x20000..=0x2A6DF
            | 0x2A700..=0x2B73F
            | 0x2B740..=0x2B81F
            | 0x2B820..=0x2CEAF
            | 0x2CEB0..=0x2EBEF
            | 0x30000..=0x3134F
    )
}

/// Converts arbitrary user input into a safe FTS5 `MATCH` expression supporting:
/// - Single CJK characters and arbitrary CJK substrings (`日食` -> `"日" + "食"`)
/// - Full Pinyin (`rishi` -> `("rishi"* OR ("ri" + "shi"))`)
/// - Prefix Pinyin (`rish` -> `("rish"* OR ("ri" + "sh"*))`)
/// - Pinyin initials (`rszy` -> `("rszy"* OR ("r" + "s" + "z" + "y"))`)
/// - English / numeric prefixes (`tauri` -> `"tauri"*`)
pub fn build_fts_query(raw: &str) -> Option<String> {
    let chunks = split_query_chunks(raw);
    if chunks.is_empty() {
        return None;
    }

    let mut clauses = Vec::with_capacity(chunks.len());
    for chunk in chunks {
        match chunk {
            QueryChunk::Cjk(chars) => {
                if chars.len() == 1 {
                    clauses.push(format!("\"{}\"", chars[0]));
                } else {
                    let phrase = chars
                        .iter()
                        .map(|c| format!("\"{c}\""))
                        .collect::<Vec<_>>()
                        .join(" + ");
                    clauses.push(format!("({phrase})"));
                }
            }
            QueryChunk::AsciiLetters(word) => {
                let mut variants = Vec::new();
                variants.push(format!("\"{word}\"*"));

                if word.len() >= 2 {
                    for seg in segment_pinyin(&word, 2) {
                        if seg.len() >= 2 {
                            let phrase = seg
                                .iter()
                                .enumerate()
                                .map(|(idx, part)| {
                                    if idx + 1 == seg.len() && !is_exact_syllable(part) {
                                        format!("\"{part}\"*")
                                    } else if idx + 1 == seg.len() && has_longer_syllable(part) {
                                        // Allow prefix match on trailing syllable (e.g. "guanc" -> "guan" + "c"*,
                                        // or "rishi" still matches "shi" and "shing" if any).
                                        format!("\"{part}\"*")
                                    } else {
                                        format!("\"{part}\"")
                                    }
                                })
                                .collect::<Vec<_>>()
                                .join(" + ");
                            let expr = format!("({phrase})");
                            if !variants.contains(&expr) {
                                variants.push(expr);
                            }
                        }
                    }

                    if word.len() <= 10 && word.chars().all(is_valid_pinyin_initial) {
                        let initials = word
                            .chars()
                            .map(|c| format!("\"{c}\""))
                            .collect::<Vec<_>>()
                            .join(" + ");
                        let expr = format!("({initials})");
                        if !variants.contains(&expr) {
                            variants.push(expr);
                        }
                    }
                }

                if variants.len() == 1 {
                    clauses.push(variants.remove(0));
                } else {
                    clauses.push(format!("({})", variants.join(" OR ")));
                }
            }
            QueryChunk::OtherAlnum(word) => {
                clauses.push(format!("\"{word}\"*"));
            }
        }
    }

    if clauses.is_empty() {
        None
    } else {
        Some(clauses.join(" AND "))
    }
}

enum QueryChunk {
    Cjk(Vec<char>),
    AsciiLetters(String),
    OtherAlnum(String),
}

fn split_query_chunks(raw: &str) -> Vec<QueryChunk> {
    let mut chunks = Vec::new();
    let mut iter = raw.chars().peekable();

    while let Some(ch) = iter.next() {
        if is_cjk(ch) {
            let mut cjk = vec![ch];
            while let Some(&next) = iter.peek() {
                if is_cjk(next) {
                    cjk.push(next);
                    iter.next();
                } else {
                    break;
                }
            }
            chunks.push(QueryChunk::Cjk(cjk));
        } else if ch.is_alphanumeric() {
            let mut word = String::new();
            for lc in ch.to_lowercase() {
                word.push(lc);
            }
            while let Some(&next) = iter.peek() {
                if next.is_alphanumeric() && !is_cjk(next) {
                    for lc in next.to_lowercase() {
                        word.push(lc);
                    }
                    iter.next();
                } else {
                    break;
                }
            }

            if word.bytes().all(|b| b.is_ascii_lowercase()) {
                chunks.push(QueryChunk::AsciiLetters(word));
            } else {
                chunks.push(QueryChunk::OtherAlnum(word));
            }
        }
    }

    chunks
}

fn is_valid_pinyin_initial(c: char) -> bool {
    c.is_ascii_lowercase() && !matches!(c, 'i' | 'u' | 'v')
}

struct PinyinDict {
    exact: HashSet<&'static str>,
    prefixes: HashSet<&'static str>,
}

fn pinyin_dict() -> &'static PinyinDict {
    static DICT: OnceLock<PinyinDict> = OnceLock::new();
    DICT.get_or_init(|| {
        let mut exact = HashSet::with_capacity(PINYIN_SYLLABLES.len() * 2);
        let mut prefixes = HashSet::with_capacity(PINYIN_SYLLABLES.len() * 4);
        for &syl in PINYIN_SYLLABLES {
            exact.insert(syl);
            for end in 1..=syl.len() {
                prefixes.insert(&syl[..end]);
            }
        }
        PinyinDict { exact, prefixes }
    })
}

fn is_exact_syllable(s: &str) -> bool {
    pinyin_dict().exact.contains(s)
}

fn is_syllable_prefix(s: &str) -> bool {
    pinyin_dict().prefixes.contains(s)
}

fn has_longer_syllable(s: &str) -> bool {
    PINYIN_SYLLABLES
        .iter()
        .any(|&syl| syl.len() > s.len() && syl.starts_with(s))
}

/// Segments an ASCII string into valid Mandarin Pinyin syllables, permitting
/// the final segment to be a valid Pinyin prefix (e.g. `rish` -> `["ri", "sh"]`).
fn segment_pinyin(input: &str, max_results: usize) -> Vec<Vec<String>> {
    if input.len() < 2 || input.len() > 28 {
        return Vec::new();
    }

    let mut results = Vec::new();
    let mut current = Vec::new();
    segment_dfs(input, 0, &mut current, &mut results, max_results * 4);

    // Prefer segmentations with fewer syllables (greedy longest syllable match).
    results.sort_by_key(|seg| seg.len());
    results.dedup();
    results.truncate(max_results);
    results
}

fn segment_dfs(
    input: &str,
    pos: usize,
    current: &mut Vec<String>,
    results: &mut Vec<Vec<String>>,
    limit: usize,
) {
    if results.len() >= limit {
        return;
    }
    if pos == input.len() {
        if current.len() >= 2 {
            results.push(current.clone());
        }
        return;
    }

    let remaining = input.len() - pos;
    let max_len = remaining.min(6);

    // Try longest exact syllables first.
    for len in (1..=max_len).rev() {
        let slice = &input[pos..pos + len];
        if is_exact_syllable(slice) {
            current.push(slice.to_string());
            segment_dfs(input, pos + len, current, results, limit);
            current.pop();
        }
    }

    // Allow the final trailing remainder to be a valid Pinyin prefix (e.g. `sh` for `shi`).
    if !current.is_empty() && remaining <= 5 {
        let tail = &input[pos..];
        if !is_exact_syllable(tail) && is_syllable_prefix(tail) {
            current.push(tail.to_string());
            results.push(current.clone());
            current.pop();
        }
    }
}

/// Complete standard Mandarin Pinyin syllable inventory (tone-stripped).
const PINYIN_SYLLABLES: &[&str] = &[
    "a", "ai", "an", "ang", "ao", "ba", "bai", "ban", "bang", "bao", "bei", "ben", "beng", "bi",
    "bian", "biao", "bie", "bin", "bing", "bo", "bu", "ca", "cai", "can", "cang", "cao", "ce",
    "cen", "ceng", "cha", "chai", "chan", "chang", "chao", "che", "chen", "cheng", "chi", "chong",
    "chou", "chu", "chua", "chuai", "chuan", "chuang", "chui", "chun", "chuo", "ci", "cong", "cou",
    "cu", "cuan", "cui", "cun", "cuo", "da", "dai", "dan", "dang", "dao", "de", "dei", "den",
    "deng", "di", "dia", "dian", "diao", "die", "ding", "diu", "dong", "dou", "du", "duan", "dui",
    "dun", "duo", "e", "ei", "en", "eng", "er", "fa", "fan", "fang", "fei", "fen", "feng", "fiao",
    "fo", "fou", "fu", "ga", "gai", "gan", "gang", "gao", "ge", "gei", "gen", "geng", "gong",
    "gou", "gu", "gua", "guai", "guan", "guang", "gui", "gun", "guo", "ha", "hai", "han", "hang",
    "hao", "he", "hei", "hen", "heng", "hong", "hou", "hu", "hua", "huai", "huan", "huang", "hui",
    "hun", "huo", "ji", "jia", "jian", "jiang", "jiao", "jie", "jin", "jing", "jiong", "jiu", "ju",
    "juan", "jue", "jun", "ka", "kai", "kan", "kang", "kao", "ke", "kei", "ken", "keng", "kong",
    "kou", "ku", "kua", "kuai", "kuan", "kuang", "kui", "kun", "kuo", "la", "lai", "lan", "lang",
    "lao", "le", "lei", "leng", "li", "lia", "lian", "liang", "liao", "lie", "lin", "ling", "liu",
    "lo", "long", "lou", "lu", "luan", "lue", "lun", "luo", "lv", "lve", "ma", "mai", "man",
    "mang", "mao", "me", "mei", "men", "meng", "mi", "mian", "miao", "mie", "min", "ming", "miu",
    "mo", "mou", "mu", "na", "nai", "nan", "nang", "nao", "ne", "nei", "nen", "neng", "ni", "nian",
    "niang", "niao", "nie", "nin", "ning", "niu", "nong", "nou", "nu", "nuan", "nue", "nun", "nuo",
    "nv", "nve", "o", "ou", "pa", "pai", "pan", "pang", "pao", "pei", "pen", "peng", "pi", "pian",
    "piao", "pie", "pin", "ping", "po", "pou", "pu", "qi", "qia", "qian", "qiang", "qiao", "qie",
    "qin", "qing", "qiong", "qiu", "qu", "quan", "que", "qun", "ran", "rang", "rao", "re", "ren",
    "reng", "ri", "rong", "rou", "ru", "rua", "ruan", "rui", "run", "ruo", "sa", "sai", "san",
    "sang", "sao", "se", "sen", "seng", "sha", "shai", "shan", "shang", "shao", "she", "shei",
    "shen", "sheng", "shi", "shou", "shu", "shua", "shuai", "shuan", "shuang", "shui", "shun",
    "shuo", "si", "song", "sou", "su", "suan", "sui", "sun", "suo", "ta", "tai", "tan", "tang",
    "tao", "te", "tei", "teng", "ti", "tian", "tiao", "tie", "ting", "tong", "tou", "tu", "tuan",
    "tui", "tun", "tuo", "wa", "wai", "wan", "wang", "wei", "wen", "weng", "wo", "wu", "xi", "xia",
    "xian", "xiang", "xiao", "xie", "xin", "xing", "xiong", "xiu", "xu", "xuan", "xue", "xun",
    "ya", "yan", "yang", "yao", "ye", "yi", "yin", "ying", "yo", "yong", "you", "yu", "yuan",
    "yue", "yun", "za", "zai", "zan", "zang", "zao", "ze", "zei", "zen", "zeng", "zha", "zhai",
    "zhan", "zhang", "zhao", "zhe", "zhei", "zhen", "zheng", "zhi", "zhong", "zhou", "zhu", "zhua",
    "zhuai", "zhuan", "zhuang", "zhui", "zhun", "zhuo", "zi", "zong", "zou", "zu", "zuan", "zui",
    "zun", "zuo",
];
