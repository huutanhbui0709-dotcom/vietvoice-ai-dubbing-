---
description: Deployment and Windows launcher invariants for VietVoice Studio
---

# VietVoice Studio Deployment Rules

1. **Zero-Install Windows Launchers:** Any Windows `.bat` launcher (`Chay_VietVoice_Studio.bat`, `Run_VietVoice_Studio.bat`) MUST remain 1-click runnable on a clean Windows machine without requiring manual Node.js installation or manual copying of gitignored `runtime/` folders.
2. **Auto-Bootstrap Missing Runtime:** Because `runtime/` is excluded in `.gitignore`, launchers must automatically download and extract portable Node.js (into `runtime\node\`) via PowerShell/curl/tar if neither `runtime\node\node.exe` nor global `node` is present, rather than aborting with a manual-install error.
3. **Keep Launchers in Sync & Safe Batch Syntax:** Never pass file paths containing backslashes or spaces to Windows `where` (use `if exist "..."` instead). Whenever updating launcher logic, update both `Chay_VietVoice_Studio.bat` and `Run_VietVoice_Studio.bat` if both exist.
