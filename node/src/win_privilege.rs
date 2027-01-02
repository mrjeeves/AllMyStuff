//! Windows privilege posture: whether a support session can actually reach the
//! machine's repair tooling, and the desktop plumbing that lets it.
//!
//! ## The problem this exists to solve
//!
//! A remote-support session that runs as the logged-in user is locked out of
//! exactly the things a repair needs, by two separate Windows mechanisms that
//! look identical from the technician's chair (the click does nothing):
//!
//! 1. **UIPI** (User Interface Privilege Isolation). `SendInput` from a
//!    medium-integrity process is *silently discarded* by any window owned by a
//!    higher-integrity process. Event Viewer, Services, Device Manager,
//!    regedit, an administrator PowerShell — all of them run high-integrity
//!    when elevated. The technician can see the window and cannot type in it.
//!    No error is raised anywhere; the input simply evaporates.
//! 2. **The secure desktop**. UAC's consent dialog does not run on the ordinary
//!    `Default` desktop — it runs on a separate desktop object (`Winlogon`)
//!    whose DACL admits `SYSTEM` only. A process attached to `Default` can
//!    neither capture it (DXGI hands back `DXGI_ERROR_ACCESS_LOST`, which is
//!    why the stream appears to freeze at the exact moment a UAC prompt opens)
//!    nor inject into it.
//!
//! The two need *different* privilege, which is why this module reports them
//! separately rather than as one "am I admin" boolean:
//!
//! | Reach | Needs | Gets you |
//! |---|---|---|
//! | [`Posture::can_drive_elevated_windows`] | High integrity, **or** UIAccess | Event Viewer, Services, regedit, admin shells |
//! | [`Posture::can_follow_secure_desktop`] | `SYSTEM` integrity | Windows sign-in and UAC consent |
//!
//! Most repairs need the first. Clicking "Yes" on UAC for the customer needs
//! the second, and that is only reachable when the session is hosted by the
//! `LocalSystem` background service.
//!
//! ## What this module is not
//!
//! Nothing here decides *whether* someone may drive this machine. That is the
//! ordinary route/ownership gate the mesh already applies before an event ever
//! reaches the injector; a session that passes it gets the reach the host
//! process has, and this module's job is only to make sure that reach isn't
//! silently thrown away by UIPI or lost on a desktop switch. A posture is a
//! capability of the *process*, never an authorization.
//!
//! ## Cost
//!
//! [`DesktopFollower::follow`] is three Win32 calls even when nothing changed,
//! so it is not free to call per event. The injector rate-limits it; capture
//! calls it only when DXGI reports `ACCESS_LOST`, which *is* the desktop
//! switch. Neither path runs it per frame.

/// Windows' mandatory integrity levels, ordered so comparisons read the way
/// UIPI actually works: a process may synthesize input into a window whose
/// integrity is **at or below** its own.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub enum Integrity {
    /// Untrusted (`S-1-16-0`) — sandboxed to nothing.
    Untrusted,
    /// Low (`S-1-16-4096`) — a browser renderer, protected-mode content.
    Low,
    /// Medium (`S-1-16-8192`) — an ordinary interactive user process. **This is
    /// where a support agent lands by default, and why it is locked out.**
    #[default]
    Medium,
    /// High (`S-1-16-12288`) — elevated ("Run as administrator").
    High,
    /// System (`S-1-16-16384`) — `LocalSystem`, e.g. a service.
    System,
}

impl Integrity {
    /// Classify a mandatory-label SID's RID. Unrecognised values round *down*
    /// to the nearest known level rather than up, so an unfamiliar token is
    /// never mistaken for a more privileged one than it is.
    pub fn from_rid(rid: u32) -> Integrity {
        // SECURITY_MANDATORY_*_RID, from winnt.h.
        match rid {
            r if r >= 0x4000 => Integrity::System,
            r if r >= 0x3000 => Integrity::High,
            r if r >= 0x2000 => Integrity::Medium,
            r if r >= 0x1000 => Integrity::Low,
            _ => Integrity::Untrusted,
        }
    }

    /// The label a support log or the customer's UI should show.
    pub fn label(self) -> &'static str {
        match self {
            Integrity::Untrusted => "untrusted",
            Integrity::Low => "low",
            Integrity::Medium => "medium (standard user)",
            Integrity::High => "high (administrator)",
            Integrity::System => "system",
        }
    }
}

/// What the agent process **is** right now — not what it is allowed to do.
///
/// Deliberately a plain value with no handles in it: it is sampled once, passed
/// around freely, reported on the wire, and unit-tested on every platform.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Posture {
    /// The process token's mandatory integrity level.
    pub integrity: Integrity,
    /// The token's elevation flag (`TokenElevation`). Distinct from integrity:
    /// with UAC turned off entirely, a process can be "not elevated" by this
    /// flag and still run at high integrity, which is why input reach keys on
    /// integrity and this is carried only for diagnostics.
    pub elevated: bool,
    /// The token's `UIAccess` flag. Set by a manifest `uiAccess="true"`, which
    /// Windows honours **only** for an Authenticode-signed binary installed
    /// under a trusted path (`%ProgramFiles%`). It exempts the process from
    /// UIPI without making it an administrator — the accessibility-tool route
    /// to driving elevated windows.
    pub ui_access: bool,
}

impl Posture {
    /// A plain interactive user process: the default a support agent gets, and
    /// the one that cannot do the job.
    pub fn standard_user() -> Posture {
        Posture {
            integrity: Integrity::Medium,
            elevated: false,
            ui_access: false,
        }
    }

    /// Whether this process's synthesized input will actually land in an
    /// elevated window (Event Viewer, Services, regedit, an admin shell)
    /// instead of being dropped by UIPI.
    ///
    /// High integrity clears it because UIPI compares levels; `UIAccess` clears
    /// it because that is precisely the exemption the flag exists to grant.
    pub fn can_drive_elevated_windows(self) -> bool {
        self.integrity >= Integrity::High || self.ui_access
    }

    /// Whether this process can attach to the **secure desktop** — the separate
    /// desktop UAC's consent dialog runs on — and so keep the screen stream
    /// alive and clickable across a UAC prompt.
    ///
    /// `SYSTEM` only: the `Winlogon` desktop's DACL does not admit even an
    /// elevated administrator. This is the reach that requires the session be
    /// hosted by the `LocalSystem` service rather than launched from the
    /// customer's own desktop session.
    pub fn can_follow_secure_desktop(self) -> bool {
        self.integrity >= Integrity::System
    }
}

/// Build a Windows command line with the executable and every argument quoted.
///
/// Hoisted out of the Win32 module and kept pure so it is tested on every
/// platform, not just on the one CI runner that compiles the `cfg(windows)`
/// half. The bug it exists to prevent is not hypothetical: this is launched
/// from `C:\Program Files\…`, and an unquoted path there silently becomes two
/// arguments, so the agent fails to start on exactly the installs that matter
/// and works fine in every dev checkout.
///
/// Off Windows only the tests call it — which is the entire reason it lives out
/// here rather than inside the `cfg(windows)` module.
#[cfg_attr(not(windows), allow(dead_code))]
fn quote_command(exe: &std::path::Path, args: &[&str]) -> String {
    let mut s = format!("\"{}\"", exe.display());
    for a in args {
        s.push(' ');
        s.push('"');
        // Windows doubles backslashes before the closing quote, and
        // doubles them plus one before an embedded literal quote.
        let mut slashes = 0;
        for ch in a.chars() {
            if ch == '\\' {
                slashes += 1;
                continue;
            }
            let count = if ch == '"' { slashes * 2 + 1 } else { slashes };
            s.extend(std::iter::repeat_n('\\', count));
            s.push(ch);
            slashes = 0;
        }
        s.extend(std::iter::repeat_n('\\', slashes * 2));
        s.push('"');
    }
    s
}

// ---------------------------------------------------------------------------
// Windows backend
// ---------------------------------------------------------------------------

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;
    use std::path::Path;

    use windows_sys::Win32::Foundation::{
        CloseHandle, DuplicateHandle, GetLastError, LocalFree, DUPLICATE_SAME_ACCESS,
        ERROR_BAD_DEVICE, ERROR_CONNECTION_UNAVAIL, ERROR_FILE_NOT_FOUND,
        ERROR_INSUFFICIENT_BUFFER, ERROR_MORE_DATA, ERROR_NOT_CONNECTED, ERROR_PATH_NOT_FOUND,
        FALSE, HANDLE, NO_ERROR, TRUE, WAIT_OBJECT_0,
    };
    use windows_sys::Win32::NetworkManagement::WNet::{
        WNetAddConnection2W, WNetCancelConnection2W, WNetGetConnectionW, NETRESOURCEW,
        RESOURCETYPE_DISK,
    };
    use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
    use windows_sys::Win32::Security::{
        DuplicateTokenEx, GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation,
        ImpersonateLoggedOnUser, RevertToSelf, SecurityImpersonation, SetTokenInformation,
        TokenElevation, TokenIntegrityLevel, TokenPrimary, TokenSessionId, TokenUIAccess,
        TokenUser, TOKEN_ALL_ACCESS, TOKEN_ASSIGN_PRIMARY, TOKEN_DUPLICATE, TOKEN_ELEVATION,
        TOKEN_IMPERSONATE, TOKEN_MANDATORY_LABEL, TOKEN_QUERY, TOKEN_USER,
    };
    use windows_sys::Win32::Storage::FileSystem::{GetLogicalDrives, QueryDosDeviceW};
    use windows_sys::Win32::System::Environment::{
        CreateEnvironmentBlock, DestroyEnvironmentBlock,
    };
    use windows_sys::Win32::System::RemoteDesktop::{
        WTSEnumerateProcessesW, WTSFreeMemory, WTSGetActiveConsoleSessionId, WTSQueryUserToken,
        WTS_CURRENT_SERVER_HANDLE, WTS_PROCESS_INFOW,
    };
    use windows_sys::Win32::System::StationsAndDesktops::{
        CloseDesktop, GetThreadDesktop, GetUserObjectInformationW, OpenInputDesktop,
        SetThreadDesktop,
    };
    use windows_sys::Win32::System::Threading::{
        CreateProcessAsUserW, DeleteProcThreadAttributeList, GetCurrentProcess, GetCurrentThread,
        GetCurrentThreadId, InitializeProcThreadAttributeList, OpenProcess, OpenProcessToken,
        OpenThreadToken, TerminateProcess, UpdateProcThreadAttribute, WaitForSingleObject,
        CREATE_NO_WINDOW, CREATE_UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO_PRESENT,
        LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION,
        PROC_THREAD_ATTRIBUTE_HANDLE_LIST, STARTUPINFOEXW, STARTUPINFOW,
    };

    use super::{Integrity, Posture};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetShellWindow, GetWindowThreadProcessId};

    /// `UOI_NAME` — ask `GetUserObjectInformationW` for an object's name.
    const UOI_NAME: u32 = 2;

    /// The desktop rights the capture and input threads need together: read the
    /// desktop's objects (capture), write to them (`SendInput`), and enumerate.
    /// Requested as one set so a single handle serves both callers.
    const DESKTOP_READOBJECTS: u32 = 0x0001;
    const DESKTOP_CREATEWINDOW: u32 = 0x0002;
    const DESKTOP_CREATEMENU: u32 = 0x0004;
    const DESKTOP_HOOKCONTROL: u32 = 0x0008;
    const DESKTOP_JOURNALRECORD: u32 = 0x0010;
    const DESKTOP_JOURNALPLAYBACK: u32 = 0x0020;
    const DESKTOP_ENUMERATE: u32 = 0x0040;
    const DESKTOP_WRITEOBJECTS: u32 = 0x0080;
    const DESKTOP_SWITCHDESKTOP: u32 = 0x0100;
    const DESKTOP_ALL: u32 = DESKTOP_READOBJECTS
        | DESKTOP_CREATEWINDOW
        | DESKTOP_CREATEMENU
        | DESKTOP_HOOKCONTROL
        | DESKTOP_JOURNALRECORD
        | DESKTOP_JOURNALPLAYBACK
        | DESKTOP_ENUMERATE
        | DESKTOP_WRITEOBJECTS
        | DESKTOP_SWITCHDESKTOP;

    /// Read one fixed-size field out of the current process token.
    ///
    /// # Safety
    /// `T` must be the exact struct Windows documents for `class`; the caller
    /// gets a zeroed value back if the query fails, never uninitialised memory.
    unsafe fn token_field<T: Copy + Default>(class: i32) -> Option<T> {
        let mut token: HANDLE = std::ptr::null_mut();
        // SAFETY: TOKEN_QUERY on our own process; `token` is written only on success.
        if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
            return None;
        }
        let mut value = T::default();
        let mut returned = 0u32;
        // SAFETY: `value` is exactly `size_of::<T>()` bytes of writable storage.
        let ok = unsafe {
            GetTokenInformation(
                token,
                class,
                &mut value as *mut T as *mut c_void,
                std::mem::size_of::<T>() as u32,
                &mut returned,
            )
        };
        // SAFETY: `token` came from a successful OpenProcessToken above.
        unsafe { CloseHandle(token) };
        (ok != 0).then_some(value)
    }

    /// The process token's mandatory integrity level.
    ///
    /// Unlike the fixed-size fields above, `TokenIntegrityLevel` returns a
    /// variable-length `TOKEN_MANDATORY_LABEL` (it carries a SID), so this
    /// sizes the buffer from the failed first call.
    fn integrity_level() -> Option<Integrity> {
        let mut token: HANDLE = std::ptr::null_mut();
        // SAFETY: TOKEN_QUERY on our own process.
        if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
            return None;
        }
        let mut needed = 0u32;
        // First call fails with ERROR_INSUFFICIENT_BUFFER and sets `needed`.
        // SAFETY: a null buffer with zero length is the documented sizing call.
        unsafe {
            GetTokenInformation(
                token,
                TokenIntegrityLevel,
                std::ptr::null_mut(),
                0,
                &mut needed,
            )
        };
        if needed == 0 {
            // SAFETY: `token` came from a successful OpenProcessToken.
            unsafe { CloseHandle(token) };
            return None;
        }
        let mut buf = vec![0u8; needed as usize];
        // SAFETY: `buf` is `needed` writable bytes, the size Windows just asked for.
        let ok = unsafe {
            GetTokenInformation(
                token,
                TokenIntegrityLevel,
                buf.as_mut_ptr() as *mut c_void,
                needed,
                &mut needed,
            )
        };
        // SAFETY: `token` came from a successful OpenProcessToken.
        unsafe { CloseHandle(token) };
        if ok == 0 {
            return None;
        }
        // SAFETY: on success `buf` holds a TOKEN_MANDATORY_LABEL whose `Label.Sid`
        // points into Windows-owned memory valid for the life of the buffer.
        unsafe {
            let label = &*(buf.as_ptr() as *const TOKEN_MANDATORY_LABEL);
            let sid = label.Label.Sid;
            if sid.is_null() {
                return None;
            }
            let count = GetSidSubAuthorityCount(sid);
            if count.is_null() || *count == 0 {
                return None;
            }
            // The integrity RID is the SID's last sub-authority.
            let rid = *GetSidSubAuthority(sid, (*count - 1) as u32);
            Some(Integrity::from_rid(rid))
        }
    }

    /// Command discovery must fail closed. Do not use the diagnostics
    /// fallback that treats a failed token query as medium integrity.
    pub fn standard_desktop_account() -> bool {
        // SAFETY: these fixed-size fields match TokenElevation and TokenUIAccess.
        unsafe {
            integrity_level() == Some(Integrity::Medium)
                && token_field::<TOKEN_ELEVATION>(TokenElevation)
                    .is_some_and(|e| e.TokenIsElevated == 0)
                && token_field::<u32>(TokenUIAccess) == Some(0)
        }
    }

    /// Sample this process's privilege posture.
    pub fn current_posture() -> Posture {
        // SAFETY: TOKEN_ELEVATION is the documented struct for TokenElevation.
        let elevated = unsafe { token_field::<TOKEN_ELEVATION>(TokenElevation) }
            .map(|e| e.TokenIsElevated != 0)
            .unwrap_or(false);
        // SAFETY: TokenUIAccess returns a DWORD.
        let ui_access = unsafe { token_field::<u32>(TokenUIAccess) }
            .map(|v| v != 0)
            .unwrap_or(false);
        Posture {
            integrity: integrity_level().unwrap_or(Integrity::Medium),
            elevated,
            ui_access,
        }
    }

    /// The session id of the physical console — the desktop a human is sitting
    /// at. A service running in session 0 has no desktop of its own and must
    /// host the session here instead.
    pub fn active_console_session() -> u32 {
        // SAFETY: no arguments, no preconditions.
        unsafe { WTSGetActiveConsoleSessionId() }
    }

    /// Drive letters visible to the signed-in user's Explorer token.
    ///
    /// UAC gives elevated and ordinary processes separate DOS-device maps.
    /// The service has the same split because it retains its SYSTEM token even
    /// after moving into the console session. Looking only at our own
    /// `GetLogicalDrives` result can therefore select a letter already used on
    /// the actual desktop. Impersonate Explorer only for this read and return
    /// its bitmask; no process is launched and no mapping is contacted.
    pub fn interactive_user_logical_drive_mask() -> Result<u32, String> {
        // Token impersonation is thread-local. Isolate it on a short-lived OS
        // thread so even a pathological RevertToSelf failure cannot leak the
        // desktop user's token onto a long-lived async executor worker.
        std::thread::Builder::new()
            .name("ams-drive-namespace".into())
            .spawn(read_interactive_user_logical_drive_mask)
            .map_err(|error| format!("couldn't start the drive namespace check: {error}"))?
            .join()
            .map_err(|_| "the drive namespace check stopped unexpectedly".to_string())?
    }

    fn read_interactive_user_logical_drive_mask() -> Result<u32, String> {
        with_interactive_user(|| {
            let mask = unsafe { GetLogicalDrives() };
            (mask != 0)
                .then_some(mask)
                .ok_or_else(|| "couldn't inspect the signed-in user's drive letters".into())
        })
        .map(|mask| mask.unwrap_or(0))
    }

    /// Local Windows assignment state, including unavailable network drives.
    /// Do not open a drive root or probe whether its server is reachable.
    pub(crate) fn assigned_drive_mask() -> Result<u32, String> {
        let mut mask = unsafe { GetLogicalDrives() };
        if mask == 0 {
            return Err("couldn't inspect assigned drive letters".into());
        }
        for letter in b'A'..=b'Z' {
            let mount = format!("{}:", char::from(letter));
            if !read_dos_device_targets(&mount)?.is_empty() {
                mask |= 1u32 << (letter - b'A');
                continue;
            }
            let local = [u16::from(letter), u16::from(b':'), 0];
            let mut remote = [0u16; 16];
            let mut length = remote.len() as u32;
            let status =
                unsafe { WNetGetConnectionW(local.as_ptr(), remote.as_mut_ptr(), &mut length) };
            match status {
                NO_ERROR | ERROR_MORE_DATA | ERROR_CONNECTION_UNAVAIL => {
                    mask |= 1u32 << (letter - b'A')
                }
                ERROR_BAD_DEVICE | ERROR_NOT_CONNECTED | ERROR_FILE_NOT_FOUND
                | ERROR_PATH_NOT_FOUND => {}
                error => {
                    return Err(format!(
                        "couldn't inspect the Windows mapping for {mount} (error {error})"
                    ))
                }
            }
        }
        Ok(mask)
    }

    pub(crate) fn interactive_user_assigned_drive_mask() -> Result<u32, String> {
        interactive_user_call("ams-drive-assignments", assigned_drive_mask)
    }

    /// Resolve a drive in the signed-in Explorer user's DOS-device namespace.
    pub fn interactive_user_network_mapping(mount: &str) -> Result<Option<String>, String> {
        let mount = mount.to_string();
        std::thread::Builder::new()
            .name("ams-drive-lookup".into())
            .spawn(move || {
                with_interactive_user(|| read_network_mapping(&mount)).map(Option::flatten)
            })
            .map_err(|error| format!("couldn't start the drive mapping check: {error}"))?
            .join()
            .map_err(|_| "the drive mapping check stopped unexpectedly".to_string())?
    }

    /// Read the DOS-device targets behind a drive in this process's logon
    /// namespace. Unlike opening the drive or asking WebDAV to reconnect, this
    /// is a local object-manager lookup and remains reliable when the old
    /// localhost bridge died in a crash.
    pub fn dos_device_targets(mount: &str) -> Result<Vec<String>, String> {
        read_dos_device_targets(mount)
    }

    /// Read the same object-manager identity in the signed-in Explorer user's
    /// namespace. Elevated/service and desktop mappings can be different.
    pub fn interactive_user_dos_device_targets(mount: &str) -> Result<Vec<String>, String> {
        let mount = mount.to_string();
        std::thread::Builder::new()
            .name("ams-drive-device-lookup".into())
            .spawn(move || {
                with_interactive_user(|| read_dos_device_targets(&mount))
                    .map(|targets| targets.unwrap_or_default())
            })
            .map_err(|error| format!("couldn't start the drive device check: {error}"))?
            .join()
            .map_err(|_| "the drive device check stopped unexpectedly".to_string())?
    }

    fn read_dos_device_targets(mount: &str) -> Result<Vec<String>, String> {
        let local = mount
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        let mut targets = vec![0_u16; 1024];
        loop {
            let length = unsafe {
                QueryDosDeviceW(local.as_ptr(), targets.as_mut_ptr(), targets.len() as u32)
            };
            if length != 0 {
                return Ok(targets[..length as usize]
                    .split(|unit| *unit == 0)
                    .filter(|target| !target.is_empty())
                    .map(String::from_utf16_lossy)
                    .collect());
            }
            let error = unsafe { GetLastError() };
            match error {
                ERROR_INSUFFICIENT_BUFFER if targets.len() < 32_768 => {
                    targets.resize((targets.len() * 2).min(32_768), 0);
                }
                ERROR_BAD_DEVICE | ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND => {
                    return Ok(Vec::new());
                }
                _ => {
                    return Err(format!(
                        "Windows couldn't inspect the DOS-device target for {mount} (error {error})"
                    ));
                }
            }
        }
    }

    /// Create a temporary drive mapping in the signed-in Explorer user's
    /// logon namespace. A service or scheduled task has a different DOS-device
    /// map; running `net use` there produces a drive the user cannot see and
    /// leaks one private-session mapping on every restart.
    pub fn connect_interactive_user_network_mapping(
        mount: &str,
        remote: &str,
    ) -> Result<(), String> {
        let mount = mount.to_string();
        let remote = remote.to_string();
        std::thread::Builder::new()
            .name("ams-drive-connect".into())
            .spawn(move || {
                with_interactive_user(|| {
                    let mut local = mount
                        .encode_utf16()
                        .chain(std::iter::once(0))
                        .collect::<Vec<_>>();
                    let mut remote_wide = remote
                        .encode_utf16()
                        .chain(std::iter::once(0))
                        .collect::<Vec<_>>();
                    let resource = NETRESOURCEW {
                        dwType: RESOURCETYPE_DISK,
                        lpLocalName: local.as_mut_ptr(),
                        lpRemoteName: remote_wide.as_mut_ptr(),
                        ..Default::default()
                    };
                    let status = unsafe {
                        WNetAddConnection2W(
                            &resource,
                            std::ptr::null(),
                            std::ptr::null(),
                            0,
                        )
                    };
                    (status == NO_ERROR).then_some(()).ok_or_else(|| {
                        format!(
                            "Windows couldn't connect {mount} to {remote} in the signed-in user's drive namespace (error {status})"
                        )
                    })
                })
            })
            .map_err(|error| format!("couldn't start the drive connection: {error}"))?
            .join()
            .map_err(|_| "the drive connection stopped unexpectedly".to_string())?
            .and_then(|connected| {
                connected.ok_or_else(|| {
                    "there is no signed-in Explorer session to receive the drive mapping".into()
                })
            })
    }
    fn read_network_mapping(mount: &str) -> Result<Option<String>, String> {
        let local = mount
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        let mut remote = vec![0_u16; 512];
        loop {
            let mut length = remote.len() as u32;
            let status =
                unsafe { WNetGetConnectionW(local.as_ptr(), remote.as_mut_ptr(), &mut length) };
            match status {
                NO_ERROR => {
                    let end = remote
                        .iter()
                        .position(|unit| *unit == 0)
                        .unwrap_or(remote.len());
                    return Ok(Some(String::from_utf16_lossy(&remote[..end])));
                }
                ERROR_MORE_DATA => {
                    let required = usize::try_from(length)
                        .map_err(|_| "Windows returned an invalid network path length")?;
                    if required == 0 || required > 32_768 {
                        return Err("Windows returned an invalid network path length".into());
                    }
                    remote.resize(required.saturating_add(1), 0);
                }
                ERROR_BAD_DEVICE | ERROR_NOT_CONNECTED => return Ok(None),
                error => {
                    return Err(format!(
                        "Windows couldn't inspect {mount} in the signed-in user's drive namespace (error {error})"
                    ));
                }
            }
        }
    }

    /// Disconnect a mapping only while it still resolves to the exact endpoint
    /// the caller proved belongs to AllMyStuff. Keep the identity check and
    /// cancellation under one Explorer-token impersonation window so a drive
    /// letter reused by another application is never cancelled from a stale
    /// observation made by the service session.
    pub fn disconnect_interactive_user_network_mapping_if_matches(
        mount: &str,
        expected_remote: &str,
    ) -> Result<bool, String> {
        let mount = mount.to_string();
        let expected_remote = expected_remote.to_string();
        std::thread::Builder::new()
            .name("ams-drive-disconnect".into())
            .spawn(move || {
                with_interactive_user(|| {
                    let Some(remote) = read_network_mapping(&mount)? else {
                        return Ok(false);
                    };
                    if !remote
                        .trim_end_matches(['\\', '/'])
                        .eq_ignore_ascii_case(expected_remote.trim_end_matches(['\\', '/']))
                    {
                        return Ok(false);
                    }
                    let local = mount
                        .encode_utf16()
                        .chain(std::iter::once(0))
                        .collect::<Vec<_>>();
                    let status = unsafe { WNetCancelConnection2W(local.as_ptr(), 0, TRUE) };
                    match status {
                        NO_ERROR => Ok(true),
                        ERROR_BAD_DEVICE | ERROR_NOT_CONNECTED => Ok(false),
                        error => Err(format!(
                            "Windows couldn't disconnect {mount} in the signed-in user's drive namespace (error {error})"
                        )),
                    }
                })
                .map(|removed| removed.unwrap_or(false))
            })
            .map_err(|error| format!("couldn't start the drive disconnect: {error}"))?
            .join()
            .map_err(|_| "the drive disconnect stopped unexpectedly".to_string())?
    }

    /// Run one bounded operation as the signed-in Explorer user. Every public
    /// caller uses a disposable OS thread so a failed revert cannot leak the
    /// desktop user's token onto a long-lived async executor worker.
    fn with_interactive_user<T>(
        read: impl FnOnce() -> Result<T, String>,
    ) -> Result<Option<T>, String> {
        with_interactive_user_token(|_| read())
    }

    fn with_interactive_user_token<T>(
        read: impl FnOnce(HANDLE) -> Result<T, String>,
    ) -> Result<Option<T>, String> {
        let Some(process_id) = interactive_explorer_process_id()? else {
            return Ok(None);
        };
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, process_id) };
        if process.is_null() {
            return Err("couldn't inspect the signed-in user's Explorer process".into());
        }
        let mut token: HANDLE = std::ptr::null_mut();
        let opened = unsafe {
            OpenProcessToken(
                process,
                TOKEN_QUERY | TOKEN_DUPLICATE | TOKEN_IMPERSONATE,
                &mut token,
            )
        };
        unsafe { CloseHandle(process) };
        if opened == 0 {
            return Err("couldn't inspect the signed-in user's Explorer token".into());
        }
        if unsafe { ImpersonateLoggedOnUser(token) } == 0 {
            unsafe { CloseHandle(token) };
            return Err("couldn't enter the signed-in user's drive namespace".into());
        }
        let result = read(token);
        let reverted = unsafe { RevertToSelf() };
        unsafe { CloseHandle(token) };
        if reverted == 0 {
            return Err("couldn't leave the signed-in user's drive namespace".into());
        }
        result.map(Some)
    }

    /// Execute a short operation in the signed-in Explorer user's identity.
    ///
    /// The disposable thread is part of the safety boundary: even if Windows
    /// fails to revert impersonation, no async worker can retain that token.
    pub(crate) fn interactive_user_call<T: Send + 'static>(
        thread_name: &str,
        action: impl FnOnce() -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        interactive_user_token_call(thread_name, move |_| action())
    }

    fn interactive_user_token_call<T: Send + 'static>(
        thread_name: &str,
        action: impl FnOnce(HANDLE) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let thread_name = thread_name.to_string();
        std::thread::Builder::new()
            .name(thread_name)
            .spawn(move || with_interactive_user_token(action))
            .map_err(|error| format!("couldn't start the interactive-user operation: {error}"))?
            .join()
            .map_err(|_| "the interactive-user operation stopped unexpectedly".to_string())?
            .and_then(|value| {
                value.ok_or_else(|| "there is no signed-in Explorer session".to_string())
            })
    }

    /// Resolve Windows' Downloads known folder with the Explorer user's token
    /// and perform the operation under that same account.
    pub(crate) fn interactive_user_download<T: Send + 'static>(
        action: impl FnOnce(&Path) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        use std::os::windows::ffi::OsStringExt as _;
        use windows::Win32::System::Com::CoTaskMemFree;
        use windows_sys::Win32::UI::Shell::{
            FOLDERID_Downloads, SHGetKnownFolderPath, KF_FLAG_CREATE,
        };

        interactive_user_token_call("ams-download", move |token| {
            if let Ok(expected_sid) = std::env::var("ALLMYSTUFF_CLIENT_SID") {
                if effective_user_sid()? != expected_sid {
                    return Err("the AllMyStuff service user is not signed in to Explorer".into());
                }
            }
            let mut raw_path = std::ptr::null_mut();
            let status = unsafe {
                SHGetKnownFolderPath(
                    &FOLDERID_Downloads,
                    KF_FLAG_CREATE as u32,
                    token,
                    &mut raw_path,
                )
            };
            let path = (status >= 0 && !raw_path.is_null()).then(|| {
                let path = unsafe { widestring::U16CStr::from_ptr_str(raw_path) };
                std::ffi::OsString::from_wide(path.as_slice())
            });
            unsafe { CoTaskMemFree(Some(raw_path.cast())) };
            let path = path.ok_or_else(|| {
                format!(
                    "couldn't open the user's Downloads folder (0x{:08x})",
                    status as u32
                )
            })?;
            action(Path::new(&path))
        })
    }

    /// Return the SID of the effective thread token. Fleetfiles calls this
    /// while impersonating Explorer, so a LocalSystem service registers the
    /// sync root in the desktop user's namespace with the required stable ID.
    pub(crate) fn effective_user_sid() -> Result<String, String> {
        let mut token: HANDLE = std::ptr::null_mut();
        if unsafe { OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, TRUE, &mut token) } == 0 {
            return Err("couldn't inspect the signed-in user's token".into());
        }

        let result = token_sid(token);
        unsafe { CloseHandle(token) };
        result
    }

    fn token_sid(token: HANDLE) -> Result<String, String> {
        let mut required = 0_u32;
        unsafe { GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut required) };
        if required < std::mem::size_of::<TOKEN_USER>() as u32 {
            return Err("Windows returned an invalid user-token identity".into());
        }
        let words = (required as usize).div_ceil(std::mem::size_of::<usize>());
        let mut buffer = vec![0_usize; words];
        if unsafe {
            GetTokenInformation(
                token,
                TokenUser,
                buffer.as_mut_ptr().cast(),
                required,
                &mut required,
            )
        } == 0
        {
            return Err("couldn't read the signed-in user's identity".into());
        }
        let user = unsafe { &*(buffer.as_ptr().cast::<TOKEN_USER>()) };
        let mut sid_text = std::ptr::null_mut();
        if unsafe { ConvertSidToStringSidW(user.User.Sid, &mut sid_text) } == 0
            || sid_text.is_null()
        {
            return Err("couldn't format the signed-in user's identity".into());
        }
        let mut length = 0_usize;
        while length < 256 && unsafe { *sid_text.add(length) } != 0 {
            length += 1;
        }
        let sid = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(sid_text, length) });
        unsafe { LocalFree(sid_text.cast()) };
        if length == 0 || length == 256 {
            return Err("Windows returned an invalid user SID".into());
        }
        Ok(sid)
    }

    /// Find Explorer in the physical console session even when the caller is a
    /// service or scheduled task in a different Windows session. GetShellWindow
    /// only sees the caller's window station and is therefore merely a fallback.
    fn interactive_explorer_process_id() -> Result<Option<u32>, String> {
        let session = unsafe { WTSGetActiveConsoleSessionId() };
        if session == NO_SESSION {
            return Ok(None);
        }

        let mut processes: *mut WTS_PROCESS_INFOW = std::ptr::null_mut();
        let mut count = 0_u32;
        let enumerated = unsafe {
            WTSEnumerateProcessesW(WTS_CURRENT_SERVER_HANDLE, 0, 1, &mut processes, &mut count)
        };
        if enumerated != 0 {
            let process_id = if processes.is_null() || count == 0 {
                None
            } else {
                let entries = unsafe { std::slice::from_raw_parts(processes, count as usize) };
                entries
                    .iter()
                    .find(|entry| {
                        entry.SessionId == session
                            && wide_process_name_is(entry.pProcessName, "explorer.exe")
                    })
                    .map(|entry| entry.ProcessId)
                    .filter(|process_id| *process_id != 0)
            };
            if !processes.is_null() {
                unsafe { WTSFreeMemory(processes.cast()) };
            }
            return Ok(process_id);
        }

        // Restricted desktop builds can deny WTS enumeration while still
        // allowing a same-session process to inspect its own shell.
        let shell = unsafe { GetShellWindow() };
        if shell.is_null() {
            return Err("couldn't enumerate the signed-in user's Explorer process".into());
        }
        let mut process_id = 0;
        if unsafe { GetWindowThreadProcessId(shell, &mut process_id) } == 0 || process_id == 0 {
            return Err("couldn't identify the signed-in user's Explorer process".into());
        }
        Ok(Some(process_id))
    }

    fn wide_process_name_is(name: *const u16, expected: &str) -> bool {
        if name.is_null() {
            return false;
        }
        let mut length = 0;
        while length < 260 && unsafe { *name.add(length) } != 0 {
            length += 1;
        }
        let name = unsafe { std::slice::from_raw_parts(name, length) };
        String::from_utf16_lossy(name).eq_ignore_ascii_case(expected)
    }
    /// `WTSGetActiveConsoleSessionId` returns this when no session is attached
    /// to the console — between a logoff and the next logon, or on a box whose
    /// session is being transferred.
    const NO_SESSION: u32 = 0xFFFF_FFFF;

    /// Launch a fixed desktop tool in the active user's security context,
    /// with their environment, even when the host node is LocalSystem.
    pub(crate) fn launch_as_signed_in_user(exe: &Path, args: &[&str]) -> Result<u32, String> {
        launch_desktop_tool(exe, args, &[], false).map(|(pid, _)| pid)
    }

    #[cfg(feature = "host")]
    pub(crate) fn launch_capture_as_signed_in_user(
        exe: &Path,
        args: &[&str],
        pipe: &std::io::PipeWriter,
        target: &std::os::windows::io::OwnedHandle,
    ) -> Result<std::os::windows::io::OwnedHandle, String> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::Threading::PROCESS_SYNCHRONIZE;

        let target = duplicate(target.as_raw_handle(), PROCESS_SYNCHRONIZE, 0)?;
        let pipe = duplicate(pipe.as_raw_handle(), 0, DUPLICATE_SAME_ACCESS)?;
        let handles = [pipe.as_raw_handle(), target.as_raw_handle()];
        let [output, lifetime] = handles.map(|handle| (handle as usize).to_string());
        let mut args = args.to_vec();
        args.extend([output.as_str(), lifetime.as_str()]);
        launch_desktop_tool(exe, &args, &handles, false).map(|(_, child)| child)
    }

    #[cfg(feature = "host")]
    fn duplicate(
        handle: HANDLE,
        access: u32,
        flags: u32,
    ) -> Result<std::os::windows::io::OwnedHandle, String> {
        use std::os::windows::io::{FromRawHandle, OwnedHandle};

        let mut inherited = std::ptr::null_mut();
        // SAFETY: Both source handles remain owned by the caller. A
        // successful duplicate transfers ownership to this function.
        unsafe {
            let process = GetCurrentProcess();
            if DuplicateHandle(
                process,
                handle,
                process,
                &mut inherited,
                access,
                TRUE,
                flags,
            ) == 0
            {
                return Err(std::io::Error::last_os_error().to_string());
            }
            Ok(OwnedHandle::from_raw_handle(inherited))
        }
    }

    /// Run only this service's fixed helper, with the console owner's
    /// environment and three private pipes. Do not share the SYSTEM console.
    #[cfg(feature = "host")]
    pub fn launch_terminal_command(
        args: &[&str],
        input: &std::io::PipeReader,
        output: &std::io::PipeWriter,
        error: &std::io::PipeWriter,
    ) -> Result<std::os::windows::io::OwnedHandle, String> {
        use std::os::windows::io::AsRawHandle;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let stdin = duplicate(input.as_raw_handle(), 0, DUPLICATE_SAME_ACCESS)?;
        let stdout = duplicate(output.as_raw_handle(), 0, DUPLICATE_SAME_ACCESS)?;
        let stderr = duplicate(error.as_raw_handle(), 0, DUPLICATE_SAME_ACCESS)?;
        let handles = [
            stdin.as_raw_handle(),
            stdout.as_raw_handle(),
            stderr.as_raw_handle(),
        ];
        launch_desktop_tool(&exe, args, &handles, true).map(|(_, child)| child)
    }

    // Some older and command-line installations registered only --state-home.
    // Compare the actual token's profile verbatim, without following links.
    // A configured SID always takes precedence, even on mismatch.
    fn terminal_identity(token: HANDLE) -> Result<(String, String), String> {
        use windows_sys::Win32::UI::Shell::GetUserProfileDirectoryW;
        if let Some(sid) = std::env::var_os("ALLMYSTUFF_CLIENT_SID") {
            return Ok((
                sid.into_string().map_err(|_| "Invalid Always On account")?,
                token_sid(token)?,
            ));
        }
        let expected = std::env::var("ALLMYSTUFF_USER_HOME")
            .map_err(|_| "Always On has no configured desktop user.")?;
        let mut profile = vec![0u16; 32768];
        let mut size = profile.len() as u32;
        // SAFETY: the token is live and size is the capacity in UTF-16 units.
        if unsafe { GetUserProfileDirectoryW(token, profile.as_mut_ptr(), &mut size) } == 0
            || size < 2
        {
            return Err("Cannot identify the signed-in Windows profile.".into());
        }
        let actual = String::from_utf16(&profile[..size as usize - 1])
            .map_err(|_| "Invalid Windows profile directory")?;
        Ok((expected, actual))
    }

    fn matching_terminal_user(session: u32, current: u32, expected: &str, signed_in: &str) -> bool {
        session != NO_SESSION
            && session != 0
            && session == current
            && !expected.is_empty()
            && signed_in == expected
    }

    #[test]
    fn desktop_command_requires_the_configured_console_user() {
        assert!(matching_terminal_user(3, 3, "A", "A"));
        assert!(matching_terminal_user(3, 3, r"C:\Users\A", r"C:\Users\A"));
        assert!(!matching_terminal_user(
            3,
            3,
            r"C:\Users\A",
            r"C:\Users\Other"
        ));
        assert!(!matching_terminal_user(3, 3, "A", "B"));
        assert!(!matching_terminal_user(3, 4, "A", "A"));
        assert!(!matching_terminal_user(3, 3, "", ""));
        assert!(!matching_terminal_user(0, 0, "A", "A"));
        assert!(!matching_terminal_user(NO_SESSION, NO_SESSION, "A", "A"));
    }

    fn check_terminal_user(token: HANDLE, session: u32) -> Result<(), String> {
        use windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId;
        let (expected, signed_in) = terminal_identity(token)?;
        let mut current = 0;
        // SAFETY: current points to live storage. Verify the same token we launch with.
        if unsafe { ProcessIdToSessionId(std::process::id(), &mut current) } == 0
            || !matching_terminal_user(session, current, &expected, &signed_in)
        {
            return Err(
                "Sign in on the Windows console with the account that set up Always On.".into(),
            );
        }
        Ok(())
    }

    struct InheritedHandleList {
        _storage: Vec<usize>,
        list: LPPROC_THREAD_ATTRIBUTE_LIST,
    }

    impl InheritedHandleList {
        fn new(handles: &[HANDLE]) -> Result<Self, String> {
            unsafe {
                let mut bytes = 0;
                InitializeProcThreadAttributeList(std::ptr::null_mut(), 1, 0, &mut bytes);
                let mut storage = vec![0_usize; bytes.div_ceil(std::mem::size_of::<usize>())];
                let list = storage.as_mut_ptr().cast();
                if InitializeProcThreadAttributeList(list, 1, 0, &mut bytes) == 0 {
                    return Err(std::io::Error::last_os_error().to_string());
                }
                let attributes = Self {
                    _storage: storage,
                    list,
                };
                if UpdateProcThreadAttribute(
                    list,
                    0,
                    PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                    handles.as_ptr().cast(),
                    std::mem::size_of_val(handles),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                ) == 0
                {
                    return Err(std::io::Error::last_os_error().to_string());
                }
                Ok(attributes)
            }
        }
    }

    impl Drop for InheritedHandleList {
        fn drop(&mut self) {
            unsafe { DeleteProcThreadAttributeList(self.list) };
        }
    }

    fn launch_desktop_tool(
        exe: &Path,
        args: &[&str],
        inherited: &[HANDLE],
        terminal: bool,
    ) -> Result<(u32, std::os::windows::io::OwnedHandle), String> {
        use std::os::windows::ffi::OsStrExt;
        use std::os::windows::io::{FromRawHandle, OwnedHandle};

        let session = active_console_session();
        if session == NO_SESSION || session == 0 {
            return Err("There is no signed-in Windows desktop.".into());
        }
        let handles = (!inherited.is_empty())
            .then(|| InheritedHandleList::new(inherited))
            .transpose()?;
        let mut token: HANDLE = std::ptr::null_mut();
        // SAFETY: All pointers refer to owned, live storage. Only this
        // function owns the token, environment and returned process handles.
        unsafe {
            if WTSQueryUserToken(session, &mut token) == 0 {
                return Err(format!(
                    "Finding the signed-in user: {}",
                    std::io::Error::last_os_error()
                ));
            }
            if terminal {
                if let Err(error) = check_terminal_user(token, session) {
                    CloseHandle(token);
                    return Err(error);
                }
            }
            let mut environment = std::ptr::null_mut();
            if CreateEnvironmentBlock(&mut environment, token, FALSE) == 0 {
                let error = std::io::Error::last_os_error();
                CloseHandle(token);
                return Err(format!("Loading the user's environment: {error}"));
            }
            let program: Vec<u16> = exe.as_os_str().encode_wide().chain([0]).collect();
            let mut command: Vec<u16> = super::quote_command(exe, args)
                .encode_utf16()
                .chain([0])
                .collect();
            let mut desktop: Vec<u16> = "WinSta0\\Default".encode_utf16().chain([0]).collect();
            let mut startup = STARTUPINFOEXW::default();
            let mut flags = CREATE_UNICODE_ENVIRONMENT;
            startup.StartupInfo.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
            startup.StartupInfo.lpDesktop = desktop.as_mut_ptr();
            if let Some(handles) = &handles {
                startup.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
                startup.lpAttributeList = handles.list;
                if terminal {
                    startup.StartupInfo.dwFlags |=
                        windows_sys::Win32::System::Threading::STARTF_USESTDHANDLES;
                    startup.StartupInfo.hStdInput = inherited[0];
                    startup.StartupInfo.hStdOutput = inherited[1];
                    startup.StartupInfo.hStdError = inherited[2];
                }
                flags |= EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW;
            }
            let mut process: PROCESS_INFORMATION = std::mem::zeroed();
            let directory: Option<Vec<u16>> = exe
                .parent()
                .map(|path| path.as_os_str().encode_wide().chain([0]).collect());
            let ok = CreateProcessAsUserW(
                token,
                program.as_ptr(),
                command.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                i32::from(handles.is_some()),
                flags,
                environment,
                directory
                    .as_ref()
                    .map_or(std::ptr::null(), |path| path.as_ptr()),
                &startup.StartupInfo,
                &mut process,
            );
            let error = std::io::Error::last_os_error();
            DestroyEnvironmentBlock(environment);
            CloseHandle(token);
            if ok == 0 {
                return Err(format!("Opening the Windows tool: {error}"));
            }
            CloseHandle(process.hThread);
            Ok((
                process.dwProcessId,
                OwnedHandle::from_raw_handle(process.hProcess),
            ))
        }
    }

    /// Launch `exe args` as **`SYSTEM` in the interactive console session**.
    ///
    /// This is the whole point of the background service. A service runs in
    /// session 0, which since Vista has no desktop at all — nothing there can
    /// capture a screen or synthesize input, however privileged it is. Meanwhile
    /// a process launched from the customer's own desktop has a desktop but only
    /// medium integrity, so Windows discards its input into anything elevated.
    /// Neither half can do the job alone.
    ///
    /// Duplicating the service's own `SYSTEM` token and retargeting it at the
    /// console session produces the process that can: `SYSTEM` integrity *and*
    /// a real desktop. That is what makes elevated windows clickable and the
    /// secure desktop reachable.
    ///
    /// Requires `SeTcbPrivilege` to retarget the session, which `LocalSystem`
    /// holds and an ordinary administrator does not — so this only ever
    /// succeeds from the service, which is exactly the intended constraint.
    ///
    /// The child inherits the service's environment deliberately (null `lpEnvironment`):
    /// its state must live under the service's `*_HOME`, not the console user's,
    /// so a machine with several logins keeps one agent identity rather than
    /// minting a new node per user.
    ///
    /// Returns the child's process handle, which the caller owns and must close
    /// (see [`ConsoleAgent`], which does).
    pub fn launch_in_console_session(exe: &Path, args: &[&str]) -> Result<*mut c_void, String> {
        let session = active_console_session();
        if session == NO_SESSION {
            return Err("no interactive console session is attached".into());
        }
        if session == 0 {
            // Session 0 is the service session — launching there would reproduce
            // the exact desktop-less situation this function exists to escape.
            return Err("the console session is session 0 (no interactive desktop)".into());
        }

        let mut token: HANDLE = std::ptr::null_mut();
        // SAFETY: our own process; the access mask is what DuplicateTokenEx +
        // CreateProcessAsUser need.
        if unsafe {
            OpenProcessToken(
                GetCurrentProcess(),
                TOKEN_DUPLICATE | TOKEN_QUERY | TOKEN_ASSIGN_PRIMARY,
                &mut token,
            )
        } == 0
        {
            return Err("opening this process's token failed".into());
        }

        let mut primary: HANDLE = std::ptr::null_mut();
        // SAFETY: `token` is live; a primary token is what CreateProcessAsUser
        // requires (an impersonation token is rejected).
        let dup_ok = unsafe {
            DuplicateTokenEx(
                token,
                TOKEN_ALL_ACCESS,
                std::ptr::null(),
                SecurityImpersonation,
                TokenPrimary,
                &mut primary,
            )
        };
        // SAFETY: `token` came from a successful OpenProcessToken and is no
        // longer needed once duplicated.
        unsafe { CloseHandle(token) };
        if dup_ok == 0 {
            return Err("duplicating the service token failed".into());
        }

        // Retarget the duplicate at the console session. This is the step that
        // needs SeTcbPrivilege, and the step that moves the child out of the
        // desktop-less session 0.
        // SAFETY: `primary` is a live primary token; TokenSessionId takes a DWORD.
        let set_ok = unsafe {
            SetTokenInformation(
                primary,
                TokenSessionId,
                &session as *const u32 as *const c_void,
                std::mem::size_of::<u32>() as u32,
            )
        };
        if set_ok == 0 {
            // SAFETY: `primary` is ours and unused from here.
            unsafe { CloseHandle(primary) };
            return Err(format!(
                "retargeting the token at session {session} failed (SeTcbPrivilege is required — \
                 this must run as LocalSystem)"
            ));
        }

        // `CreateProcessAsUserW` writes into the command line buffer, so it must
        // be owned and mutable.
        let mut cmdline: Vec<u16> = super::quote_command(exe, args)
            .encode_utf16()
            .chain([0])
            .collect();
        // `WinSta0\Default` is the interactive window station's ordinary desktop.
        // The agent re-attaches to whatever desktop is taking input once it's
        // running (see `DesktopFollower`); this is only where it starts.
        let mut desktop: Vec<u16> = "WinSta0\\Default".encode_utf16().chain([0]).collect();

        let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
        si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
        si.lpDesktop = desktop.as_mut_ptr();
        let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };

        // SAFETY: `primary` is a session-retargeted primary token; `cmdline` is
        // a NUL-terminated mutable UTF-16 buffer that outlives the call.
        let ok = unsafe {
            CreateProcessAsUserW(
                primary,
                std::ptr::null(),
                cmdline.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                0, // don't inherit handles
                CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
                std::ptr::null(),
                std::ptr::null(),
                &si,
                &mut pi,
            )
        };
        // SAFETY: `primary` is ours; the child holds its own reference now.
        unsafe { CloseHandle(primary) };
        if ok == 0 {
            return Err("CreateProcessAsUser into the console session failed".into());
        }
        // The thread handle is surplus — only the process handle is waited on.
        // SAFETY: both handles came from a successful CreateProcessAsUser.
        unsafe { CloseHandle(pi.hThread) };
        Ok(pi.hProcess)
    }

    /// A child launched by [`launch_in_console_session`], closed on drop.
    pub struct ConsoleAgent {
        handle: *mut c_void,
        /// The console session it was launched into. When the console moves to a
        /// different session (logoff, fast user switching, an RDP takeover) this
        /// child is stranded on a desktop nobody is at and has to be replaced.
        session: u32,
    }

    // SAFETY: a process handle is valid from any thread of the process.
    unsafe impl Send for ConsoleAgent {}

    fn console_session_changed(previous: u32, current: u32) -> bool {
        current != NO_SESSION && current != previous
    }

    #[test]
    fn console_handoff_preserves_lock_and_consent_desktops_until_a_new_session() {
        // Lock, Winlogon and UAC change the desktop within the console session.
        // WTS can also report NO_SESSION while the user is signing out.
        let session = 2;
        assert!(!console_session_changed(session, session));
        assert!(!console_session_changed(session, NO_SESSION));
        assert!(console_session_changed(session, 3));
        assert!(console_session_changed(NO_SESSION, 3));
    }

    impl ConsoleAgent {
        /// Launch and wrap. See [`launch_in_console_session`].
        pub fn launch(exe: &Path, args: &[&str]) -> Result<ConsoleAgent, String> {
            let session = active_console_session();
            let handle = launch_in_console_session(exe, args)?;
            Ok(ConsoleAgent { handle, session })
        }

        /// Whether the child is still running.
        pub fn alive(&self) -> bool {
            // SAFETY: `self.handle` is a live process handle this value owns.
            // A zero timeout makes this a poll, not a wait.
            let signalled = unsafe { WaitForSingleObject(self.handle, 0) };
            signalled != WAIT_OBJECT_0
        }

        /// Whether the interactive console has moved to a different session than
        /// the one this agent was launched into — i.e. it is now on a desktop
        /// nobody is sitting at, and the supervisor should replace it.
        pub fn session_moved(&self) -> bool {
            console_session_changed(self.session, active_console_session())
        }

        /// Stop the child. Terminating is correct here rather than harsh: the
        /// agent holds no user data and no in-flight writes worth draining, and
        /// a stranded one must not outlive the session it was launched for.
        pub fn stop(&self) {
            // SAFETY: a live process handle this value owns.
            unsafe { TerminateProcess(self.handle, 0) };
        }
    }

    impl Drop for ConsoleAgent {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                // SAFETY: this value owns `handle` and is being destroyed.
                unsafe { CloseHandle(self.handle) };
            }
        }
    }

    /// A handle to a desktop, closed on drop.
    ///
    /// Ownership matters more than usual here: the handle currently assigned to
    /// a thread must outlive the assignment, so [`DesktopFollower`] holds the
    /// live one and drops the previous only *after* a successful switch.
    struct Desktop(*mut c_void);

    impl Drop for Desktop {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: `self.0` is a handle from OpenInputDesktop that this
                // value owns and is no longer assigned to any thread.
                unsafe { CloseDesktop(self.0) };
            }
        }
    }

    fn desktop_name(handle: *mut c_void) -> Option<String> {
        if handle.is_null() {
            return None;
        }
        let mut buf = [0u16; 256];
        let mut needed = 0u32;
        // SAFETY: `buf` is 256 writable u16s and its byte length is passed exactly.
        let ok = unsafe {
            GetUserObjectInformationW(
                handle,
                UOI_NAME as i32,
                buf.as_mut_ptr() as *mut c_void,
                std::mem::size_of_val(&buf) as u32,
                &mut needed,
            )
        };
        if ok != 0 {
            let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            Some(String::from_utf16_lossy(&buf[..end]))
        } else {
            None
        }
    }

    /// Open the desktop currently receiving input, and read its name.
    fn open_input_desktop() -> Option<(Desktop, String)> {
        let desktop = Desktop(unsafe { OpenInputDesktop(0, FALSE, DESKTOP_ALL) });
        let name = desktop_name(desktop.0)?;
        Some((desktop, name))
    }

    /// Keeps one thread attached to whichever desktop is currently receiving
    /// input, including the secure desktop for Windows sign-in and UAC.
    ///
    /// One per thread: `SetThreadDesktop` is a *per-thread* association, and it
    /// fails outright on a thread that owns any window or hook — which is why
    /// the injector and capture threads (neither creates a window) are the two
    /// places this is used.
    pub struct DesktopFollower {
        original: *mut c_void,
        current: Option<Desktop>,
        name: String,
    }

    impl Default for DesktopFollower {
        fn default() -> Self {
            Self::new()
        }
    }

    impl DesktopFollower {
        pub fn new() -> DesktopFollower {
            // GetThreadDesktop supplies a borrowed handle for this thread.
            let original = unsafe { GetThreadDesktop(GetCurrentThreadId()) };
            DesktopFollower {
                original,
                current: None,
                name: desktop_name(original).unwrap_or_default(),
            }
        }

        /// The name of the desktop this thread is attached to (`"Default"`,
        /// `"Winlogon"`, a screensaver desktop), when Windows supplies it.
        pub fn desktop_name(&self) -> &str {
            &self.name
        }

        /// Whether the thread is attached to the secure desktop right now.
        pub fn on_secure_desktop(&self) -> bool {
            self.name.eq_ignore_ascii_case("Winlogon")
        }

        /// Attach this thread to the input desktop if it has changed since the
        /// last call. Returns `true` when a switch actually happened, so a
        /// caller holding desktop-derived state (a DXGI duplication) knows to
        /// rebuild it.
        ///
        /// Not free: even the unchanged case opens the input desktop, reads its
        /// name, and drops the handle — three Win32 calls. Callers on a hot path
        /// (the injector, once per input event) rate-limit it; callers that need
        /// a truthful answer at a specific moment (capture, on `ACCESS_LOST`)
        /// ask directly.
        pub fn follow(&mut self) -> bool {
            let Some((desktop, name)) = open_input_desktop() else {
                // Nothing to attach to — a locked session with no input desktop
                // this process may open. Keep the current attachment; the next
                // call retries.
                return false;
            };
            if name == self.name {
                return false; // unchanged; `desktop` closes on drop
            }
            // SAFETY: `desktop.0` is a live handle; this thread owns no windows
            // or hooks (the injector and capture threads create none).
            if unsafe { SetThreadDesktop(desktop.0) } == 0 {
                // Refused — almost always "this process isn't privileged enough
                // for that desktop", i.e. the secure desktop without SYSTEM.
                // Stay where we are rather than ending up attached to nothing.
                return false;
            }
            // Only now is it safe to release the previous desktop: the thread is
            // no longer standing on it.
            self.current = Some(desktop);
            self.name = name;
            true
        }
    }

    impl Drop for DesktopFollower {
        fn drop(&mut self) {
            if self.current.is_some() && !self.original.is_null() {
                // CloseDesktop cannot release the handle while the thread is
                // using it. Return to the borrowed desktop before dropping it.
                unsafe { SetThreadDesktop(self.original) };
            }
        }
    }

    #[cfg(test)]
    mod namespace_tests {
        use super::*;
        use windows_sys::Win32::Foundation::ERROR_ACCESS_DENIED;

        enum ExplorerAccess {
            NoShell,
            Readable,
            Restricted,
        }

        // Establish the expectation independently of the namespace read. A
        // scheduled task in session 0 can see another user's Explorer in WTS
        // without being allowed to open it, even for a read-only query.
        fn explorer_access() -> ExplorerAccess {
            let Some(pid) = interactive_explorer_process_id().unwrap() else {
                return ExplorerAccess::NoShell;
            };
            let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid) };
            if !process.is_null() {
                unsafe { CloseHandle(process) };
                return ExplorerAccess::Readable;
            }

            let error = unsafe { GetLastError() };
            assert_eq!(
                error, ERROR_ACCESS_DENIED,
                "unexpected Explorer query failure"
            );
            // SAFETY: TokenSessionId returns a DWORD, TokenElevation a TOKEN_ELEVATION.
            let session = unsafe { token_field::<u32>(TokenSessionId) }.unwrap();
            let elevation = unsafe { token_field::<TOKEN_ELEVATION>(TokenElevation) }.unwrap();
            assert_eq!(
                session, 0,
                "an interactive process must be able to inspect Explorer"
            );
            assert_eq!(
                elevation.TokenIsElevated, 0,
                "unexpected denial for an elevated process"
            );
            ExplorerAccess::Restricted
        }

        const DENIED: &str = "couldn't inspect the signed-in user's Explorer process";

        #[test]
        fn the_interactive_drive_namespace_can_be_inspected_without_mutation() {
            let access = explorer_access();
            let result = interactive_user_logical_drive_mask();
            match access {
                ExplorerAccess::NoShell => assert_eq!(result.unwrap(), 0),
                ExplorerAccess::Readable => assert_ne!(result.unwrap(), 0),
                ExplorerAccess::Restricted => assert_eq!(result.unwrap_err(), DENIED),
            }
        }

        #[test]
        fn the_interactive_network_namespace_can_be_queried_without_mutation() {
            let access = explorer_access();
            let result = interactive_user_network_mapping("X:");
            match access {
                ExplorerAccess::NoShell => assert_eq!(result.unwrap(), None),
                ExplorerAccess::Readable => {
                    if let Some(remote) = result.unwrap() {
                        assert!(!remote.is_empty());
                    }
                }
                ExplorerAccess::Restricted => assert_eq!(result.unwrap_err(), DENIED),
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Non-Windows stub — same shape, so callers stay free of `cfg` noise
// ---------------------------------------------------------------------------

#[cfg(not(windows))]
mod imp {
    use super::{Integrity, Posture};

    /// On Unix there is no UAC/UIPI split; the process is whatever the OS says
    /// and the support session already has the reach the user has.
    pub fn current_posture() -> Posture {
        Posture {
            integrity: Integrity::Medium,
            elevated: false,
            ui_access: false,
        }
    }

    pub fn active_console_session() -> u32 {
        0
    }

    pub fn interactive_user_logical_drive_mask() -> Result<u32, String> {
        Ok(0)
    }

    pub fn interactive_user_network_mapping(_mount: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    pub fn connect_interactive_user_network_mapping(
        _mount: &str,
        _remote: &str,
    ) -> Result<(), String> {
        Err("interactive Windows drive mappings are unavailable".into())
    }

    pub fn disconnect_interactive_user_network_mapping_if_matches(
        _mount: &str,
        _expected_remote: &str,
    ) -> Result<bool, String> {
        Ok(false)
    }

    pub fn dos_device_targets(_mount: &str) -> Result<Vec<String>, String> {
        Ok(Vec::new())
    }

    pub fn interactive_user_dos_device_targets(_mount: &str) -> Result<Vec<String>, String> {
        Ok(Vec::new())
    }

    /// No session-0 split to escape: a Unix daemon that needs a display gets it
    /// from the display server's own rules, not from token surgery.
    pub struct ConsoleAgent;

    impl ConsoleAgent {
        pub fn launch(_exe: &std::path::Path, _args: &[&str]) -> Result<ConsoleAgent, String> {
            Err("launching a console-session agent is a Windows-only mechanism".into())
        }
        pub fn alive(&self) -> bool {
            false
        }
        pub fn session_moved(&self) -> bool {
            false
        }
        pub fn stop(&self) {}
    }

    /// A follower that never has anywhere to follow to.
    #[derive(Default)]
    pub struct DesktopFollower;

    impl DesktopFollower {
        pub fn new() -> DesktopFollower {
            DesktopFollower
        }
        pub fn desktop_name(&self) -> &str {
            ""
        }
        pub fn on_secure_desktop(&self) -> bool {
            false
        }
        pub fn follow(&mut self) -> bool {
            false
        }
    }
}

#[cfg(all(windows, feature = "host"))]
pub(crate) use imp::launch_capture_as_signed_in_user;
#[cfg(all(windows, test, feature = "host"))]
pub(crate) use imp::launch_in_console_session;
#[cfg(all(windows, feature = "host"))]
pub use imp::launch_terminal_command;
#[cfg(windows)]
pub use imp::standard_desktop_account;
pub use imp::{
    active_console_session, connect_interactive_user_network_mapping, current_posture,
    disconnect_interactive_user_network_mapping_if_matches, dos_device_targets,
    interactive_user_dos_device_targets, interactive_user_logical_drive_mask,
    interactive_user_network_mapping, ConsoleAgent, DesktopFollower,
};
#[cfg(windows)]
pub(crate) use imp::{
    assigned_drive_mask, effective_user_sid, interactive_user_assigned_drive_mask,
    interactive_user_call, interactive_user_download, launch_as_signed_in_user,
};

/// Whether this build targets Windows at all, hoisted here so callers don't
/// sprinkle `cfg!`.
pub const IS_WINDOWS: bool = cfg!(windows);

/// Notify the current desktop of connected drive letters. Explorer can cache
/// a missing global SMB letter even after the redirector can already open it.
/// Call from a blocking worker because the notification is synchronous.
#[cfg(windows)]
pub fn announce_network_volume_arrival<'a>(mounts: impl IntoIterator<Item = &'a str>) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        SendMessageTimeoutW, DBTF_NET, DBT_DEVICEARRIVAL, DBT_DEVTYP_VOLUME, DEV_BROADCAST_VOLUME,
        HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_DEVICECHANGE,
    };

    let mask = mounts
        .into_iter()
        .fold(0, |mask, mount| match mount.as_bytes() {
            [letter, b':'] if letter.is_ascii_alphabetic() => {
                mask | (1 << (letter.to_ascii_uppercase() - b'A'))
            }
            _ => mask,
        });
    if mask == 0 {
        return;
    }
    let volume = DEV_BROADCAST_VOLUME {
        dbcv_size: std::mem::size_of::<DEV_BROADCAST_VOLUME>() as u32,
        dbcv_devicetype: DBT_DEVTYP_VOLUME,
        dbcv_reserved: 0,
        dbcv_unitmask: mask,
        dbcv_flags: DBTF_NET,
    };
    // The synchronous send uses a system message and a live volume descriptor.
    let mut result = 0;
    unsafe {
        SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_DEVICECHANGE,
            DBT_DEVICEARRIVAL as usize,
            (&volume as *const DEV_BROADCAST_VOLUME) as isize,
            SMTO_ABORTIFHUNG,
            250,
            &mut result,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn posture(integrity: Integrity, ui_access: bool) -> Posture {
        Posture {
            integrity,
            elevated: integrity >= Integrity::High,
            ui_access,
        }
    }

    #[test]
    fn integrity_rids_map_to_levels() {
        assert_eq!(Integrity::from_rid(0x0000), Integrity::Untrusted);
        assert_eq!(Integrity::from_rid(0x1000), Integrity::Low);
        assert_eq!(Integrity::from_rid(0x2000), Integrity::Medium);
        assert_eq!(Integrity::from_rid(0x3000), Integrity::High);
        assert_eq!(Integrity::from_rid(0x4000), Integrity::System);
        // Protected-process levels above System still classify as System.
        assert_eq!(Integrity::from_rid(0x5000), Integrity::System);
        // An in-between value rounds DOWN, never up.
        assert_eq!(Integrity::from_rid(0x2FFF), Integrity::Medium);
    }

    #[test]
    fn a_standard_user_process_cannot_reach_anything() {
        let p = Posture::standard_user();
        assert!(!p.can_drive_elevated_windows());
        assert!(!p.can_follow_secure_desktop());
    }

    #[test]
    fn high_integrity_drives_elevated_windows_but_not_the_secure_desktop() {
        // The distinction that makes this module worth having: "run as
        // administrator" fixes Event Viewer and does NOT fix the UAC prompt.
        let p = posture(Integrity::High, false);
        assert!(p.can_drive_elevated_windows());
        assert!(!p.can_follow_secure_desktop());
    }

    #[test]
    fn system_reaches_both() {
        let p = posture(Integrity::System, false);
        assert!(p.can_drive_elevated_windows());
        assert!(p.can_follow_secure_desktop());
    }

    #[test]
    fn ui_access_exempts_from_uipi_without_being_admin() {
        let p = posture(Integrity::Medium, true);
        assert!(p.can_drive_elevated_windows());
        // …but it is not SYSTEM, so the secure desktop stays out of reach.
        assert!(!p.can_follow_secure_desktop());
    }

    #[cfg(not(windows))]
    #[test]
    fn the_follower_stub_has_no_secure_desktop() {
        let f = DesktopFollower::new();
        assert!(!f.on_secure_desktop());
    }

    #[test]
    fn a_program_files_path_stays_one_argument() {
        // The install path has a space in it. Unquoted, `CreateProcessAsUser`
        // would try to run `C:\Program` — and only ever on a real install, never
        // in a dev checkout, which is the worst possible place to find out.
        let cmd = quote_command(
            std::path::Path::new(r"C:\Program Files\CEC Support\cec-support.exe"),
            &["run", "--session-agent"],
        );
        assert_eq!(
            cmd,
            r#""C:\Program Files\CEC Support\cec-support.exe" "run" "--session-agent""#
        );
    }

    #[test]
    fn an_argument_containing_a_quote_is_escaped() {
        let cmd = quote_command(std::path::Path::new("agent.exe"), &[r#"a"b"#]);
        assert_eq!(cmd, r#""agent.exe" "a\"b""#);
    }

    #[test]
    fn desktop_command_keeps_trailing_backslashes_and_json_in_their_arguments() {
        let cmd = quote_command(
            std::path::Path::new("agent.exe"),
            &[r"C:\my dir\", r#"{"name":"test"}"#, ""],
        );
        assert_eq!(cmd, r#""agent.exe" "C:\my dir\\" "{\"name\":\"test\"}" """#);
    }

    #[test]
    fn no_arguments_is_just_the_quoted_exe() {
        let cmd = quote_command(std::path::Path::new("agent.exe"), &[]);
        assert_eq!(cmd, r#""agent.exe""#);
    }

    #[test]
    fn a_console_agent_cannot_be_launched_off_windows() {
        // The stub must fail loudly rather than pretend it launched something:
        // a service that believes it has a session agent when it hasn't would
        // sit there supervising nothing.
        let r = ConsoleAgent::launch(std::path::Path::new("agent"), &[]);
        assert!(r.is_err() || cfg!(windows));
    }
}
