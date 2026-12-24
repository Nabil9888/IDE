/*
 * AetherIDE single-file Windows launcher.
 *
 * One .exe that carries the packaged app (app.asar) appended after the PE
 * image, followed by a 32-byte trailer:
 *     char   marker[16]       "AETHERIDE_ASAR1\0"
 *     uint64 payloadSize      size of the appended app.asar
 *     uint64 payloadOffset    file offset where app.asar starts
 *
 * First run (needs internet once):
 *   - downloads the official Electron win32-x64 runtime zip from GitHub
 *     via PowerShell (Invoke-WebRequest) and extracts it to
 *     %LOCALAPPDATA%\Programs\AetherIDE, renaming electron.exe -> AetherIDE.exe
 * Every run:
 *   - extracts the embedded app.asar to <install>\resources\app.asar
 *     (so updating = replacing this one .exe file)
 *   - launches AetherIDE.exe from the install directory
 *
 * Build (see scripts/build-single-exe.sh):
 *   zig cc -target x86_64-windows-gnu -O2 windows-launcher.c -o launcher.exe
 *   cat launcher.exe app.asar > AetherIDE.exe  (+ 32-byte trailer appended)
 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char MARKER[16] = "AETHERIDE_ASAR1";

static void die(const char *msg) {
    printf("\n[AetherIDE] Error: %s\n", msg);
    printf("Press Enter to close...");
    fflush(stdout);
    getchar();
    exit(1);
}

static int file_exists(const char *path) {
    DWORD a = GetFileAttributesA(path);
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

/* mkdir -p for a Windows path (backslashes). */
static void make_dirs(char *path) {
    size_t len = strlen(path);
    for (size_t i = 1; i < len; i++) {
        if (path[i] == '\\' || path[i] == '/') {
            char save = path[i];
            path[i] = '\0';
            CreateDirectoryA(path, NULL);
            path[i] = save;
        }
    }
    CreateDirectoryA(path, NULL);
}

static int run_and_wait(char *cmdline) {
    STARTUPINFOA si;
    PROCESS_INFORMATION pi;
    memset(&si, 0, sizeof(si));
    si.cb = sizeof(si);
    if (!CreateProcessA(NULL, cmdline, NULL, NULL, TRUE, 0, NULL, NULL, &si, &pi)) {
        printf("[AetherIDE] Failed to start process (error %lu): %s\n",
               (unsigned long)GetLastError(), cmdline);
        return -1;
    }
    WaitForSingleObject(pi.hProcess, INFINITE);
    DWORD code = 1;
    GetExitCodeProcess(pi.hProcess, &code);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return (int)code;
}

static void ensure_runtime(const char *install_dir, const char *exe_path) {
    char electron_path[MAX_PATH * 2];
    snprintf(electron_path, sizeof(electron_path), "%s\\electron.exe", install_dir);
    if (file_exists(exe_path) || file_exists(electron_path)) return;

    printf("[AetherIDE] First run: downloading the Electron runtime (one time, ~110 MB)...\n");
    SetEnvironmentVariableA("AETHERIDE_INSTALL_DIR", install_dir);

    static const char *script =
        "$ErrorActionPreference='Stop'; "
        "$dir=$env:AETHERIDE_INSTALL_DIR; "
        "$zip=Join-Path $env:TEMP 'aetheride-electron-win32-x64.zip'; "
        "$tmp=Join-Path $env:TEMP 'aetheride-electron-extract'; "
        "Write-Host '[AetherIDE] Downloading Electron runtime...'; "
        "Invoke-WebRequest -Uri 'https://github.com/electron/electron/releases/download/v32.3.3/electron-v32.3.3-win32-x64.zip' -OutFile $zip; "
        "if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }; "
        "Expand-Archive -Path $zip -DestinationPath $tmp -Force; "
        "New-Item -ItemType Directory -Force -Path $dir | Out-Null; "
        "Copy-Item -Path (Join-Path $tmp '*') -Destination $dir -Recurse -Force; "
        "Write-Host '[AetherIDE] Runtime installed.'";

    char cmdline[4096];
    snprintf(cmdline, sizeof(cmdline),
             "powershell.exe -NoProfile -ExecutionPolicy Bypass -Command \"%s\"", script);
    int code = run_and_wait(cmdline);
    if (code != 0) {
        die("runtime download failed. Check your internet connection and try again.");
    }
    if (!file_exists(exe_path) && file_exists(electron_path)) {
        if (!MoveFileA(electron_path, exe_path)) {
            die("could not rename electron.exe to AetherIDE.exe");
        }
    }
    if (!file_exists(exe_path)) {
        die("Electron runtime was not installed correctly.");
    }
}

/* Extract the appended app.asar payload from this executable. */
static void extract_payload(const char *self_path, const char *dest_asar) {
    HANDLE h = CreateFileA(self_path, GENERIC_READ, FILE_SHARE_READ, NULL,
                           OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) die("cannot open own executable to read the payload.");

    LARGE_INTEGER size;
    if (!GetFileSizeEx(h, &size) || size.QuadPart < 32) {
        CloseHandle(h);
        die("executable payload is missing or corrupt.");
    }

    unsigned char trailer[32];
    LARGE_INTEGER pos;
    pos.QuadPart = size.QuadPart - 32;
    if (!SetFilePointerEx(h, pos, NULL, FILE_BEGIN)) { CloseHandle(h); die("seek failed."); }
    DWORD read = 0;
    if (!ReadFile(h, trailer, 32, &read, NULL) || read != 32) { CloseHandle(h); die("cannot read payload trailer."); }
    if (memcmp(trailer, MARKER, 16) != 0) { CloseHandle(h); die("executable payload marker not found."); }

    uint64_t payload_size = 0, payload_offset = 0;
    memcpy(&payload_size, trailer + 16, 8);   /* little-endian hosts (x86_64) */
    memcpy(&payload_offset, trailer + 24, 8);
    if (payload_offset + payload_size + 32 != (uint64_t)size.QuadPart) {
        CloseHandle(h);
        die("executable payload size mismatch (file may be truncated).");
    }

    HANDLE out = CreateFileA(dest_asar, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS,
                             FILE_ATTRIBUTE_NORMAL, NULL);
    if (out == INVALID_HANDLE_VALUE) { CloseHandle(h); die("cannot create app.asar in the install folder."); }

    pos.QuadPart = (LONGLONG)payload_offset;
    if (!SetFilePointerEx(h, pos, NULL, FILE_BEGIN)) { CloseHandle(h); CloseHandle(out); die("seek to payload failed."); }

    unsigned char buf[64 * 1024];
    uint64_t remaining = payload_size;
    while (remaining > 0) {
        DWORD want = remaining > sizeof(buf) ? (DWORD)sizeof(buf) : (DWORD)remaining;
        DWORD got = 0;
        if (!ReadFile(h, buf, want, &got, NULL) || got == 0) { CloseHandle(h); CloseHandle(out); die("reading payload failed."); }
        DWORD written = 0;
        if (!WriteFile(out, buf, got, &written, NULL) || written != got) { CloseHandle(h); CloseHandle(out); die("writing app.asar failed (disk full?)."); }
        remaining -= got;
    }
    CloseHandle(out);
    CloseHandle(h);
}

int main(void) {
    char self_path[MAX_PATH * 2];
    if (GetModuleFileNameA(NULL, self_path, (DWORD)sizeof(self_path)) == 0) {
        die("cannot determine own executable path.");
    }

    char local_app_data[MAX_PATH];
    DWORD n = GetEnvironmentVariableA("LOCALAPPDATA", local_app_data, (DWORD)sizeof(local_app_data));
    if (n == 0 || n >= sizeof(local_app_data)) {
        die("LOCALAPPDATA environment variable is not set.");
    }

    char install_dir[MAX_PATH * 2];
    snprintf(install_dir, sizeof(install_dir), "%s\\Programs\\AetherIDE", local_app_data);
    char runtime_exe[MAX_PATH * 2];
    snprintf(runtime_exe, sizeof(runtime_exe), "%s\\AetherIDE.exe", install_dir);

    char dir_copy[MAX_PATH * 2];
    strncpy(dir_copy, install_dir, sizeof(dir_copy) - 1);
    dir_copy[sizeof(dir_copy) - 1] = '\0';
    make_dirs(dir_copy);

    ensure_runtime(install_dir, runtime_exe);

    char resources_dir[MAX_PATH * 2];
    snprintf(resources_dir, sizeof(resources_dir), "%s\\resources", install_dir);
    char res_copy[MAX_PATH * 2];
    strncpy(res_copy, resources_dir, sizeof(res_copy) - 1);
    res_copy[sizeof(res_copy) - 1] = '\0';
    make_dirs(res_copy);

    char dest_asar[MAX_PATH * 2];
    snprintf(dest_asar, sizeof(dest_asar), "%s\\app.asar", resources_dir);
    extract_payload(self_path, dest_asar);

    char electron_exe[MAX_PATH * 2];
    snprintf(electron_exe, sizeof(electron_exe), "%s\\electron.exe", install_dir);
    const char *launch_path = file_exists(runtime_exe) ? runtime_exe : electron_exe;

    char cmdline[MAX_PATH * 2 + 4];
    snprintf(cmdline, sizeof(cmdline), "\"%s\"", launch_path);

    STARTUPINFOA si;
    PROCESS_INFORMATION pi;
    memset(&si, 0, sizeof(si));
    si.cb = sizeof(si);
    if (!CreateProcessA(launch_path, cmdline, NULL, NULL, FALSE, 0, NULL,
                        install_dir, &si, &pi)) {
        die("failed to launch AetherIDE");
    }
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    printf("[AetherIDE] Launched.\n");
    return 0;
}
