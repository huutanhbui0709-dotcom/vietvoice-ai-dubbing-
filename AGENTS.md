---
description: Deployment and Windows launcher invariants for VietVoice Studio
---

# VietVoice Studio Deployment Rules

1. **Zero-Install Windows Launchers:** Any Windows `.bat` launcher (`Chay_VietVoice_Studio.bat`, `Run_VietVoice_Studio.bat`) MUST remain 1-click runnable on a clean Windows machine without requiring manual Node.js installation or manual copying of gitignored `runtime/` folders.
2. **Auto-Bootstrap Missing Runtime:** Because `runtime/` is excluded in `.gitignore`, launchers must automatically download and extract portable Node.js (into `runtime\node\`) via PowerShell/curl/tar if neither `runtime\node\node.exe` nor global `node` is present, rather than aborting with a manual-install error.
3. **Keep Launchers in Sync & Safe Batch Syntax:** Never pass file paths containing backslashes or spaces to Windows `where` (use `if exist "..."` instead). Keep PowerShell bootstrap/download logic in standalone `.ps1` scripts (e.g. `scripts/bootstrap-runtime.ps1`) rather than inline inside `.bat` `if (...)` blocks (unescaped `)` breaks cmd parsing), and re-exec the `.bat` after `git pull` so self-updates never corrupt byte offsets. Whenever updating launcher logic, update both `Chay_VietVoice_Studio.bat` and `Run_VietVoice_Studio.bat` if both exist.

# Timeline Persistence & Audio Sync Invariants

4. **Immediate Commit on Discrete Edits:** Discrete UI commits (timeline drag drop, timestamp blur/Enter, segment add/delete, freeze/zoom add/delete) MUST flush `PUT /api/video-projects/:id` immediately (`0ms` debounce) rather than waiting on a typing debounce timer, so quick reloads never lose saved positions.
5. **Non-Clobbering Background Audio Re-Sync:** `PUT /api/video-projects/:id` MUST commit `segments_json` to SQLite and return immediately without blocking on FFmpeg. Background audio assembly (`syncMasterVoiceForProject`) MUST NEVER overwrite `segments_json` (only update audio/SRT columns), and must re-run against the latest DB state if edits arrived mid-encode, then broadcast SSE with the new audio version.
6. **Atomic Versioned Media Files on Windows:** Never overwrite an active streamed `master-voice.mp3` / `output.mp4` in-place on Windows (causes `EBUSY`/`Permission denied` locks and browser cache staleness). Always write newly assembled preview audio to a unique versioned filename (`vid_<id>_voice_<ts>.mp3`), update SQLite to point to it, and delete the previous file afterward.
