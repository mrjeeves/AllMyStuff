//! Linux diagnostics and desktop launchers from the CECSupport Toolbox.

use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use tokio::process::Command;

use super::{Group, Invocation};

const SYSTEM_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin:/run/current-system/sw/bin";

#[derive(Clone, Copy)]
struct Program {
    name: &'static str,
    args: &'static [&'static str],
    desktop: Option<&'static str>,
}

impl Program {
    const fn cli(name: &'static str, args: &'static [&'static str]) -> Self {
        Self {
            name,
            args,
            desktop: None,
        }
    }

    const fn desktop(name: &'static str, desktop: &'static str) -> Self {
        Self {
            name,
            args: &[],
            desktop: Some(desktop),
        }
    }
}

enum Execution {
    Capture(Program),
    Open(&'static [Program]),
}

struct Tool {
    id: &'static str,
    label: &'static str,
    description: &'static str,
    group: Group,
    execution: Execution,
    requires: Option<&'static str>,
}

impl Tool {
    const fn check(
        id: &'static str,
        label: &'static str,
        description: &'static str,
        group: Group,
        program: &'static str,
        args: &'static [&'static str],
    ) -> Self {
        Self {
            id,
            label,
            description,
            group,
            execution: Execution::Capture(Program::cli(program, args)),
            requires: None,
        }
    }

    const fn open(
        id: &'static str,
        label: &'static str,
        description: &'static str,
        group: Group,
        programs: &'static [Program],
    ) -> Self {
        Self {
            id,
            label,
            description,
            group,
            execution: Execution::Open(programs),
            requires: None,
        }
    }

    const fn requiring(mut self, path: &'static str) -> Self {
        self.requires = Some(path);
        self
    }

    fn captures_output(&self) -> bool {
        matches!(self.execution, Execution::Capture(_))
    }

    fn invocation(&self, desktop: &str, remote: bool) -> Option<Invocation> {
        if self.requires.is_some_and(|path| !Path::new(path).exists()) {
            return None;
        }
        let report = remote && !self.captures_output();
        let reports: &[Program] = match self.id {
            "linux_settings" if desktop.contains("GNOME") => &[
                Program::cli(
                    "gsettings",
                    &["list-recursively", "org.gnome.desktop.session"],
                ),
                Program::cli("hostnamectl", &["status"]),
            ],
            "linux_settings" => &[
                Program::cli("hostnamectl", &["status"]),
                Program::cli("uname", &["-srm"]),
            ],
            "linux_system_monitor" => &[Program::cli(
                "ps",
                &["-e", "-o", "pid,stat,pcpu,pmem,comm", "--sort=-pcpu"],
            )],
            "linux_disks" => &[Program::cli(
                "lsblk",
                &[
                    "--output",
                    "NAME,TYPE,MODEL,SIZE,FSTYPE,FSAVAIL,MOUNTPOINTS",
                ],
            )],
            _ => &[],
        };
        let choices = match &self.execution {
            Execution::Capture(program) => std::slice::from_ref(program),
            Execution::Open(_) if report => reports,
            Execution::Open(programs) => programs,
        };
        let (program, path) = choices.iter().find_map(|program| {
            if report && program.name == "hostnamectl" && !Path::new("/run/systemd/system").exists()
            {
                return None;
            }
            let matches_desktop = program.desktop.is_none_or(|name| {
                desktop
                    .split(':')
                    .any(|entry| entry.eq_ignore_ascii_case(name))
            });
            matches_desktop
                .then(|| system_program(program.name))
                .flatten()
                .map(|path| (program, path))
        })?;
        Some(Invocation {
            tool: super::Tool {
                id: self.id,
                title: self.label,
                description: if report {
                    match self.id {
                        "linux_settings" if desktop.contains("GNOME") => {
                            "Read GNOME session settings."
                        }
                        "linux_settings" => {
                            "Read the operating system and desktop host configuration."
                        }
                        "linux_system_monitor" => "Report active processes, sorted by CPU usage.",
                        "linux_disks" => {
                            "Report local disks, filesystems, free space, and mount points."
                        }
                        _ => self.description,
                    }
                } else {
                    self.description
                },
                group: self.group,
                open: !self.captures_output() && !report,
                elevated: false,
                remote_window: false,
                report,
            },
            program: path,
            arguments: program.args,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_desktop_tools_report_even_without_a_graphical_session() {
        for id in ["linux_settings", "linux_system_monitor", "linux_disks"] {
            let spec = TOOLS.iter().find(|entry| entry.id == id).unwrap();
            let invocation = spec
                .invocation("", true)
                .expect("headless report available");
            assert!(invocation.tool.report);
            assert!(!invocation.tool.open);
        }
    }
}

const TOOLS: &[Tool] = &[
    Tool::check(
        "linux_disk_space",
        "Disk space",
        "Check free space on local filesystems.",
        Group::Checks,
        "df",
        &["-h", "-l", "-x", "tmpfs", "-x", "devtmpfs"],
    ),
    Tool::check(
        "linux_memory",
        "Memory and swap",
        "Check how much memory and swap are in use.",
        Group::Checks,
        "free",
        &["-h"],
    ),
    Tool::check(
        "linux_failed_services",
        "Failed services",
        "Find failed systemd services.",
        Group::Checks,
        "systemctl",
        &[
            "list-units",
            "--type=service",
            "--state=failed",
            "--no-pager",
            "--no-legend",
            "--plain",
            "--full",
        ],
    )
    .requiring("/run/systemd/system"),
    Tool::check(
        "linux_package_audit",
        "Debian package audit",
        "Find partially installed packages and missing package metadata.",
        Group::Checks,
        "dpkg",
        &["--audit"],
    )
    .requiring("/var/lib/dpkg/status"),
    Tool::check(
        "linux_flush_dns",
        "Flush DNS cache",
        "Clear cached lookups in systemd-resolved.",
        Group::Repairs,
        "resolvectl",
        &["flush-caches"],
    )
    .requiring("/run/systemd/resolve/resolv.conf"),
    Tool::check(
        "linux_os_release",
        "Linux distribution",
        "Show the installed distribution and version.",
        Group::Desktop,
        "cat",
        &["/etc/os-release"],
    )
    .requiring("/etc/os-release"),
    Tool::check(
        "linux_kernel",
        "Kernel and architecture",
        "Show the running kernel version and machine architecture.",
        Group::Desktop,
        "uname",
        &["-srm"],
    ),
    Tool::check(
        "linux_storage",
        "Storage devices",
        "List disks, partitions, filesystems, and mount points.",
        Group::Desktop,
        "lsblk",
        &["--output", "NAME,TYPE,SIZE,FSTYPE,MOUNTPOINTS"],
    ),
    Tool::check(
        "linux_interfaces",
        "Network interfaces",
        "Review interface state and IP addresses.",
        Group::Desktop,
        "ip",
        &["-brief", "address", "show"],
    ),
    Tool::check(
        "linux_routes",
        "IPv4 routes",
        "Review the default gateway and other IPv4 routes.",
        Group::Desktop,
        "ip",
        &["route", "show"],
    ),
    Tool::check(
        "linux_dns_config",
        "DNS configuration",
        "Read the configured name servers and search domains.",
        Group::Desktop,
        "cat",
        &["/etc/resolv.conf"],
    )
    .requiring("/etc/resolv.conf"),
    Tool::check(
        "linux_dns_status",
        "DNS resolver status",
        "Show upstream and per-interface DNS settings from systemd-resolved.",
        Group::Desktop,
        "resolvectl",
        &["status"],
    )
    .requiring("/run/systemd/resolve/resolv.conf"),
    Tool::check(
        "linux_system_logs",
        "Recent system warnings",
        "Read up to 100 warnings and errors from this boot that your account can access.",
        Group::Desktop,
        "journalctl",
        &["--boot", "--priority=warning", "--lines=100", "--no-pager"],
    ),
    Tool::check(
        "linux_processes",
        "Process snapshot",
        "Review running processes sorted by CPU use.",
        Group::Desktop,
        "ps",
        &["-e", "-o", "pid,ppid,stat,pcpu,pmem,comm", "--sort=-pcpu"],
    ),
    Tool::open(
        "linux_settings",
        "Desktop settings",
        "Open settings for this desktop.",
        Group::Desktop,
        &[
            Program::desktop("gnome-control-center", "GNOME"),
            Program::desktop("systemsettings", "KDE"),
            Program::desktop("systemsettings5", "KDE"),
            Program::desktop("xfce4-settings-manager", "XFCE"),
            Program::desktop("cinnamon-settings", "X-Cinnamon"),
            Program::desktop("cinnamon-settings", "Cinnamon"),
            Program::desktop("mate-control-center", "MATE"),
        ],
    ),
    Tool::open(
        "linux_system_monitor",
        "System Monitor",
        "Open a live view of processes and resource usage.",
        Group::Desktop,
        &[
            Program::desktop("gnome-system-monitor", "GNOME"),
            Program::desktop("plasma-systemmonitor", "KDE"),
            Program::desktop("ksysguard", "KDE"),
            Program::desktop("xfce4-taskmanager", "XFCE"),
            Program::desktop("mate-system-monitor", "MATE"),
            Program::cli("gnome-system-monitor", &[]),
            Program::cli("plasma-systemmonitor", &[]),
            Program::cli("xfce4-taskmanager", &[]),
        ],
    ),
    Tool::check(
        "linux_pci_devices",
        "PCI devices and drivers",
        "List PCI hardware and its kernel drivers.",
        Group::Advanced,
        "lspci",
        &["-nnk"],
    ),
    Tool::check(
        "linux_usb_devices",
        "USB devices",
        "List USB hardware detected by Linux.",
        Group::Advanced,
        "lsusb",
        &[],
    ),
    Tool::open(
        "linux_disks",
        "Disks",
        "Open GNOME Disks to inspect or manage drives and partitions.",
        Group::Advanced,
        &[Program::cli("gnome-disks", &[])],
    ),
];

fn system_program(name: &str) -> Option<PathBuf> {
    SYSTEM_PATH
        .split(':')
        .map(|dir| Path::new(dir).join(name))
        .find(|path| {
            path.metadata()
                .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
        })
}

fn current_desktop() -> String {
    std::env::var("XDG_CURRENT_DESKTOP")
        .or_else(|_| std::env::var("XDG_SESSION_DESKTOP"))
        .unwrap_or_default()
}

pub(super) fn available(remote: bool) -> Vec<Invocation> {
    let desktop = current_desktop();
    TOOLS
        .iter()
        .filter_map(|tool| tool.invocation(&desktop, remote))
        .collect()
}

pub(super) fn configure(command: &mut Command) {
    command.env("PATH", SYSTEM_PATH);
    // Use the host libraries for system tools launched from an AppImage.
    if std::env::var_os("APPIMAGE").is_some() {
        for name in [
            "LD_LIBRARY_PATH",
            "LD_PRELOAD",
            "GTK_PATH",
            "GIO_MODULE_DIR",
        ] {
            command.env_remove(name);
        }
    }
}
