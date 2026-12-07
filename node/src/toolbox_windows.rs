//! Fixed Windows Toolbox actions. Ordinary tools, including Event Viewer,
//! start as the signed-in user even when Always On owns this node.

use super::{Group, Invocation, Tool};
use crate::win_privilege::{current_posture, Integrity};
use std::path::{Path, PathBuf};
use tokio::process::Command;

const WINDOWS_TOOLS: &[(Tool, &str, &[&str])] = &[
    (
        tool(
            "sfc",
            "System File Checker",
            "Scan and repair Windows system files.",
            Group::Repairs,
            false,
            true,
        ),
        "sfc.exe",
        &["/scannow"],
    ),
    (
        tool(
            "dism",
            "Windows image repair",
            "Repair the Windows component store.",
            Group::Repairs,
            false,
            true,
        ),
        "dism.exe",
        &["/Online", "/Cleanup-Image", "/RestoreHealth"],
    ),
    (
        tool(
            "chkdsk",
            "Online disk scan",
            "Run the online system drive check.",
            Group::Checks,
            false,
            true,
        ),
        "chkdsk.exe",
        &["/scan"],
    ),
    (
        tool(
            "flush_dns",
            "Flush DNS cache",
            "Clear stale local name-resolution entries.",
            Group::Repairs,
            false,
            true,
        ),
        "ipconfig.exe",
        &["/flushdns"],
    ),
    (
        tool(
            "disk_cleanup",
            "Disk Cleanup",
            "Review files Windows can safely remove.",
            Group::Desktop,
            true,
            false,
        ),
        "cleanmgr.exe",
        &[],
    ),
    (
        tool(
            "event_viewer",
            "Event Viewer",
            "Review Windows logs and recent errors.",
            Group::Desktop,
            true,
            false,
        ),
        "mmc.exe",
        &["eventvwr.msc"],
    ),
    (
        tool(
            "device_manager",
            "Device Manager",
            "Inspect hardware and drivers.",
            Group::Desktop,
            true,
            true,
        ),
        "mmc.exe",
        &["devmgmt.msc"],
    ),
    (
        tool(
            "services",
            "Services",
            "Inspect Windows background services.",
            Group::Desktop,
            true,
            true,
        ),
        "mmc.exe",
        &["services.msc"],
    ),
    (
        tool(
            "system_information",
            "System Information",
            "Review the hardware and OS summary.",
            Group::Desktop,
            true,
            false,
        ),
        "msinfo32.exe",
        &[],
    ),
    (
        tool(
            "task_manager",
            "Task Manager",
            "Review active processes and performance.",
            Group::Desktop,
            true,
            false,
        ),
        "taskmgr.exe",
        &[],
    ),
    (
        tool(
            "windows_settings",
            "Windows Settings",
            "Open Windows Settings.",
            Group::Desktop,
            true,
            false,
        ),
        "../explorer.exe",
        &["ms-settings:"],
    ),
    (
        tool(
            "control_panel",
            "Control Panel",
            "Open the original Control Panel.",
            Group::Advanced,
            true,
            false,
        ),
        "control.exe",
        &[],
    ),
    (
        tool(
            "registry_editor",
            "Registry Editor",
            "Inspect and edit the Windows registry.",
            Group::Advanced,
            true,
            true,
        ),
        "../regedit.exe",
        &[],
    ),
    (
        tool(
            "disk_management",
            "Disk Management",
            "Manage partitions and drive letters.",
            Group::Advanced,
            true,
            true,
        ),
        "mmc.exe",
        &["diskmgmt.msc"],
    ),
    (
        tool(
            "computer_management",
            "Computer Management",
            "Open the combined Windows management console.",
            Group::Advanced,
            true,
            true,
        ),
        "mmc.exe",
        &["compmgmt.msc"],
    ),
    (
        tool(
            "system_configuration",
            "System Configuration",
            "Review boot and service troubleshooting options.",
            Group::Advanced,
            true,
            true,
        ),
        "msconfig.exe",
        &[],
    ),
    (
        tool(
            "windows_features",
            "Windows Features",
            "Manage optional Windows components.",
            Group::Advanced,
            true,
            true,
        ),
        "optionalfeatures.exe",
        &[],
    ),
    (
        tool(
            "resource_monitor",
            "Resource Monitor",
            "Inspect CPU, memory, disk, and network activity.",
            Group::Advanced,
            true,
            false,
        ),
        "resmon.exe",
        &[],
    ),
    (
        tool(
            "reliability_monitor",
            "Reliability Monitor",
            "Review failures and crashes on the stability timeline.",
            Group::Advanced,
            true,
            false,
        ),
        "perfmon.exe",
        &["/rel"],
    ),
];

const fn tool(
    id: &'static str,
    title: &'static str,
    description: &'static str,
    group: Group,
    open: bool,
    elevated: bool,
) -> Tool {
    Tool {
        id,
        title,
        description,
        group,
        open,
        elevated,
        remote_window: false,
        report: false,
    }
}

pub(crate) fn system_directory() -> PathBuf {
    let mut buffer = [0u16; 1024];
    // SAFETY: The fixed buffer is writable and its capacity is passed to Win32.
    let copied = unsafe {
        windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW(
            buffer.as_mut_ptr(),
            buffer.len() as u32,
        )
    } as usize;
    if copied == 0 || copied >= buffer.len() {
        return PathBuf::new();
    }
    PathBuf::from(String::from_utf16_lossy(&buffer[..copied]))
}

pub(super) fn available(remote: bool) -> Vec<Invocation> {
    let system = system_directory();
    if !system.is_absolute() {
        return Vec::new();
    }
    #[allow(unused_mut)]
    let mut entries: Vec<_> = WINDOWS_TOOLS
        .iter()
        .filter_map(|(tool, executable, arguments)| {
            let program = system.join(executable);
            if !program.is_file() {
                return None;
            }
            if remote {
                if let Some((description, script)) = shell_report(tool.id) {
                    let program = system.join("WindowsPowerShell/v1.0/powershell.exe");
                    return program.is_file().then_some(Invocation {
                        tool: Tool {
                            description,
                            open: false,
                            report: true,
                            ..*tool
                        },
                        program,
                        arguments: script,
                    });
                }
            }
            Some(Invocation {
                tool: Tool {
                    remote_window: tool.open && cfg!(feature = "host"),
                    ..*tool
                },
                program,
                arguments,
            })
        })
        .collect();
    if remote {
        let program = system.join("WindowsPowerShell/v1.0/powershell.exe");
        if let Some((description, arguments)) =
            shell_report("windows_settings_report").filter(|_| program.is_file())
        {
            entries.push(Invocation {
                tool: Tool {
                    report: true,
                    ..tool(
                        "windows_settings_report",
                        "Windows Settings report",
                        description,
                        Group::Desktop,
                        false,
                        false,
                    )
                },
                program,
                arguments,
            });
        }
    }
    #[cfg(target_arch = "x86_64")]
    if remote {
        entries.extend(
            CRUCIBLE_REPORTS
                .iter()
                .map(|&(id, label, _, description)| Invocation {
                    tool: Tool {
                        report: true,
                        ..tool(id, label, description, Group::Advanced, false, true)
                    },
                    program: PathBuf::new(),
                    arguments: &[],
                }),
        );
    } else {
        entries.push(Invocation {
            tool: tool(
                "crucible_tests",
                "Crucible Tests",
                "Open the interactive hardware-test console.",
                Group::Advanced,
                true,
                true,
            ),
            program: PathBuf::new(),
            arguments: &[],
        });
    }
    entries
}

fn shell_report(id: &str) -> Option<(&'static str, &'static [&'static str])> {
    // Windows can route these launchers through already-running shell
    // processes. A bounded report keeps their results scoped to this tool.
    match id {
        "windows_settings_report" => Some((
            "Read system, network, and power settings.",
            &[
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                r#"
$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,OSArchitecture | Format-List
Get-NetIPConfiguration | Format-List InterfaceAlias,IPv4Address,IPv6Address,IPv4DefaultGateway,DNSServer
powercfg.exe /getactivescheme
"#,
            ],
        )),
        "control_panel" => Some((
            "Report Windows features, startup entries, and local printer status.",
            &[
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                r#"
$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_OptionalFeature | Where-Object InstallState -eq 1 | Select-Object Name,Caption | Format-Table -AutoSize
Get-CimInstance Win32_StartupCommand | Select-Object Name,Location | Format-Table -AutoSize
Get-CimInstance Win32_Printer | Select-Object Name,Default,WorkOffline | Format-Table -AutoSize
"#,
            ],
        )),
        "reliability_monitor" => Some((
            "Report recent application failures and Windows reliability events.",
            &[
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                r#"
$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_ReliabilityRecords | Sort-Object TimeGenerated -Descending |
    Select-Object -First 40 TimeGenerated,SourceName,ProductName,EventIdentifier,Message | Format-List
"#,
            ],
        )),
        _ => None,
    }
}

#[cfg(target_arch = "x86_64")]
const CRUCIBLE_REPORTS: &[(&str, &str, &[&str], &str)] = &[
    (
        "crucible_tests",
        "Crucible CPU test",
        &["cpu", "--seconds", "30", "--json", "--no-report"],
        "Stress and verify CPU computation for 30 seconds.",
    ),
    (
        "crucible_memory",
        "Crucible memory test",
        &[
            "mem",
            "--seconds",
            "30",
            "--mb",
            "256",
            "--json",
            "--no-report",
        ],
        "Check 256 MB of RAM for 30 seconds.",
    ),
    (
        "crucible_gpu",
        "Crucible GPU test",
        &["gpu", "--seconds", "30", "--json", "--no-report"],
        "Stress and verify the GPU for 30 seconds.",
    ),
    (
        "crucible_vram",
        "Crucible VRAM test",
        &["vram", "--seconds", "30", "--json", "--no-report"],
        "Check GPU memory for errors for 30 seconds.",
    ),
    (
        "crucible_link",
        "Crucible PCIe test",
        &["link", "--seconds", "30", "--json", "--no-report"],
        "Check transfers between the host and GPU for 30 seconds.",
    ),
    (
        "crucible_storage",
        "Crucible storage test",
        &[
            "storage",
            "--seconds",
            "30",
            "--size-mb",
            "128",
            "--json",
            "--no-report",
        ],
        "Check the system’s temporary storage with a 128 MB scratch file.",
    ),
    (
        "crucible_sensors",
        "Crucible sensors",
        &["sensors", "--all"],
        "Report available hardware sensors and telemetry.",
    ),
];

#[cfg(target_arch = "x86_64")]
pub(super) fn crucible_args(id: &str) -> Option<&'static [&'static str]> {
    CRUCIBLE_REPORTS
        .iter()
        .find(|entry| entry.0 == id)
        .map(|entry| entry.2)
}

pub(super) fn configure(command: &mut Command, tool: Tool) -> Result<(), String> {
    if tool.elevated && current_posture().integrity < Integrity::High {
        return Err(
            "This tool needs an elevated AMS node or the installed Always On service.".into(),
        );
    }
    if !tool.open {
        command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    }
    let system = system_directory();
    if system.is_absolute() {
        command.current_dir(system);
    }
    Ok(())
}

pub(super) fn launch_as_desktop_user(exe: &Path, arguments: &[&str]) -> Result<u32, String> {
    if current_posture().integrity != Integrity::System {
        let mut child = std::process::Command::new(exe)
            .args(arguments)
            .current_dir(system_directory())
            .spawn()
            .map_err(|error| error.to_string())?;
        let pid = child.id();
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        return Ok(pid);
    }
    crate::win_privilege::launch_as_signed_in_user(exe, arguments)
}

#[cfg(feature = "host")]
pub(crate) fn open_window(id: &str) -> Result<(u32, Tool, Option<PathBuf>), String> {
    let invocation = available(true)
        .into_iter()
        .find(|entry| entry.tool.id == id && entry.tool.remote_window)
        .ok_or("This application window is not available in Toolbox.")?;
    let singleton = matches!(
        id,
        "task_manager" | "system_information" | "resource_monitor" | "registry_editor"
    )
    .then_some(invocation.program.clone());
    let pid = if invocation.tool.elevated {
        if current_posture().integrity < Integrity::High {
            return Err(
                "This tool needs an elevated AMS node or the installed Always On service.".into(),
            );
        }
        let mut child = std::process::Command::new(&invocation.program)
            .args(invocation.arguments)
            .current_dir(system_directory())
            .spawn()
            .map_err(|error| error.to_string())?;
        let pid = child.id();
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        pid
    } else {
        launch_as_desktop_user(&invocation.program, invocation.arguments)?
    };
    Ok((pid, invocation.tool, singleton))
}

#[cfg(target_arch = "x86_64")]
pub(super) async fn prepare_crucible() -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    use std::time::Duration;

    const URL: &str = "https://github.com/nathanfraske/cec-crucible/releases/download/v0.0.6/cec-crucible-0.0.6-win-x64-portable.zip";
    const SHA256: &str = "0105244d90a70aed4c5bc8eb751a49970ad03d6e54f6ac3306941c40ec6218d8";
    const ARCHIVE_LIMIT: usize = 16 * 1024 * 1024;
    if current_posture().integrity < Integrity::High {
        return Err("Crucible Tests needs an elevated AMS node or Always On.".into());
    }
    // An elevated tool must never be loaded from the desktop user's profile.
    let installation = std::env::current_exe().map_err(|error| error.to_string())?;
    let base = std::env::var_os("ProgramData")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .map(|path| path.join("AllMyStuff").join("service"))
        .ok_or("The protected Always On installation is required for Crucible Tests.")?;
    if !installation.parent().is_some_and(|parent| parent == base) {
        return Err("Install Always On to run Crucible Tests from its protected directory.".into());
    }
    let mut response = reqwest::Client::builder()
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|error| error.to_string())?
        .get(URL)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| error.to_string())?;
    let mut archive = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        if archive.len() + chunk.len() > ARCHIVE_LIMIT {
            return Err("The Crucible archive exceeded its expected size.".into());
        }
        archive.extend_from_slice(&chunk);
    }
    if format!("{:x}", Sha256::digest(&archive)) != SHA256 {
        return Err("The Crucible archive did not match its pinned checksum.".into());
    }
    tokio::task::spawn_blocking(move || unpack_crucible(&base, archive))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(target_arch = "x86_64")]
fn unpack_crucible(base: &Path, archive: Vec<u8>) -> Result<PathBuf, String> {
    use std::io::{Cursor, Read};
    use std::sync::Mutex;

    static INSTALL: Mutex<()> = Mutex::new(());
    let _guard = INSTALL
        .lock()
        .map_err(|_| "Crucible install lock is unavailable.")?;
    let target = base.join("crucible-portable-0.0.6");
    let executable = target.join("cec-crucible.exe");
    if executable.is_file() {
        return Ok(executable);
    }
    let staging = tempfile::tempdir_in(base).map_err(|error| error.to_string())?;
    let mut archive =
        zip::ZipArchive::new(Cursor::new(archive)).map_err(|error| error.to_string())?;
    let mut remaining = 96 * 1024 * 1024;
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|error| error.to_string())?;
        let relative = entry
            .enclosed_name()
            .ok_or("Unexpected path in the Crucible archive.")?;
        if entry.is_symlink() || entry.size() > remaining {
            return Err("Unexpected file in the Crucible archive.".into());
        }
        remaining -= entry.size();
        let path = staging.path().join(relative);
        if entry.is_dir() {
            std::fs::create_dir_all(path).map_err(|error| error.to_string())?;
        } else {
            std::fs::create_dir_all(path.parent().expect("archive path has a parent"))
                .map_err(|error| error.to_string())?;
            let mut file = std::fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(path)
                .map_err(|error| error.to_string())?;
            let limit = entry.size();
            std::io::copy(&mut entry.by_ref().take(limit), &mut file)
                .map_err(|error| error.to_string())?;
        }
    }
    if !staging.path().join("cec-crucible.exe").is_file() {
        return Err("The Crucible archive was missing its executable.".into());
    }
    std::fs::rename(staging.path(), &target).map_err(|error| error.to_string())?;
    Ok(executable)
}
