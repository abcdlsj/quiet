#ifndef QUIET_FFI_H
#define QUIET_FFI_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct QuietWorkspaceHandle QuietWorkspaceHandle;

/// Opens (or initializes) a local Quiet workspace at `path`.
/// Returns NULL on error and writes a newly allocated UTF-8 error string to `out_err`
/// (which the caller must free with `quiet_string_free`).
QuietWorkspaceHandle *quiet_workspace_open(const char *path, char **out_err);

/// Releases a workspace handle created by `quiet_workspace_open`.
void quiet_workspace_close(QuietWorkspaceHandle *handle);

/// Dispatches a JSON-encoded workspace operation and returns a newly allocated UTF-8 JSON
/// envelope `{"ok":true,"data":...}` or `{"ok":false,"error":"..."}`.
/// Caller must free the returned string with `quiet_string_free`.
char *quiet_workspace_call(
    const QuietWorkspaceHandle *handle,
    const char *op,
    const char *payload_json
);

/// Saves raw binary asset bytes into `assets/<shard>/<blake3>.<ext>` with zero base64
/// overhead and returns a newly allocated JSON envelope with `AssetUploadResult`.
/// Caller must free the returned string with `quiet_string_free`.
char *quiet_workspace_save_asset(
    const QuietWorkspaceHandle *handle,
    const uint8_t *bytes,
    size_t len,
    const char *ext
);

/// Frees any C string allocated by `quiet_ffi_ios`.
void quiet_string_free(char *ptr);

#ifdef __cplusplus
}
#endif

#endif /* QUIET_FFI_H */
