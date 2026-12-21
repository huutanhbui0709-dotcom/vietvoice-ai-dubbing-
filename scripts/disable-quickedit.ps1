$ErrorActionPreference = "SilentlyContinue"

# Disable CMD QuickEdit Mode on the current console window so accidental mouse clicks
# never pause/freeze the Node.js server process ("Select Administrator: ...").
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class ConsoleQuickEdit {
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr GetStdHandle(int nStdHandle);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetConsoleMode(IntPtr hConsoleHandle, out uint lpMode);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetConsoleMode(IntPtr hConsoleHandle, uint dwMode);

    public static void Disable() {
        IntPtr handle = GetStdHandle(-10); // STD_INPUT_HANDLE
        uint mode;
        if (GetConsoleMode(handle, out mode)) {
            mode &= ~0x0040u; // Clear ENABLE_QUICK_EDIT_MODE
            mode |= 0x0080u;  // Set ENABLE_EXTENDED_FLAGS
            SetConsoleMode(handle, mode);
        }
    }
}
"@ -ErrorAction SilentlyContinue

[ConsoleQuickEdit]::Disable()
