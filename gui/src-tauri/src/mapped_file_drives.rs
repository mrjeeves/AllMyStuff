//! Discover mapped filesystem roots without listing a directory or querying capacity.

use std::io;

#[derive(serde::Serialize)]
pub struct SystemMappedDrive {
    pub path: String,
    pub label: String,
    pub available: bool,
}

#[cfg(any(target_os = "linux", target_os = "macos", test))]
fn mounted_drive(path: String) -> SystemMappedDrive {
    let label = std::path::Path::new(&path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.clone());
    SystemMappedDrive {
        path,
        label,
        available: true,
    }
}

#[cfg(target_os = "linux")]
pub fn list() -> io::Result<Vec<SystemMappedDrive>> {
    let mounts = std::fs::read("/proc/self/mountinfo")?;
    Ok(linux_mapped_drives(&String::from_utf8_lossy(&mounts)))
}

#[cfg(any(target_os = "linux", test))]
fn linux_mapped_drives(mounts: &str) -> Vec<SystemMappedDrive> {
    let mut visible = std::collections::BTreeMap::new();
    for line in mounts.lines() {
        let Some((location, filesystem)) = line.split_once(" - ") else {
            continue;
        };
        let Some(path) = location.split_ascii_whitespace().nth(4) else {
            continue;
        };
        let mut filesystem = filesystem.split_ascii_whitespace();
        let kind = filesystem.next().unwrap_or_default();
        let source = filesystem.next().unwrap_or_default();
        let remote = matches!(
            kind,
            "cifs"
                | "smb3"
                | "smbfs"
                | "nfs"
                | "nfs4"
                | "afs"
                | "ceph"
                | "glusterfs"
                | "coda"
                | "davfs"
                | "davfs2"
                | "fuse.sshfs"
                | "fuse.davfs"
                | "fuse.rclone"
                | "fuse.gvfsd-fuse"
        ) || (kind == "fuse"
            && (source.starts_with("https://") || source.starts_with("http://")));
        // A later mount at the same path can cover the earlier one.
        visible.insert(path, remote);
    }
    visible
        .into_iter()
        .filter_map(|(path, remote)| {
            if !remote || path == "/" {
                return None;
            }
            let path = path
                .replace(r"\040", " ")
                .replace(r"\011", "\t")
                .replace(r"\012", "\n")
                .replace(r"\134", "\\");
            Some(mounted_drive(path))
        })
        .collect()
}

#[cfg(target_os = "macos")]
pub fn list() -> io::Result<Vec<SystemMappedDrive>> {
    use std::mem::{size_of, MaybeUninit};
    // MNT_NOWAIT reads the cached mount table, even when a server is offline.
    let count = unsafe { libc::getfsstat(std::ptr::null_mut(), 0, libc::MNT_NOWAIT) };
    if count < 0 {
        return Err(io::Error::last_os_error());
    }
    let mut mounts: Vec<MaybeUninit<libc::statfs>> = (0..count as usize + 8)
        .map(|_| MaybeUninit::uninit())
        .collect();
    let bytes = i32::try_from(mounts.len() * size_of::<libc::statfs>())
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    let written = unsafe { libc::getfsstat(mounts.as_mut_ptr().cast(), bytes, libc::MNT_NOWAIT) };
    if written < 0 {
        return Err(io::Error::last_os_error());
    }
    let strings = |value: &[libc::c_char]| {
        let bytes: Vec<_> = value
            .iter()
            .take_while(|&&c| c != 0)
            .map(|&c| c as u8)
            .collect();
        String::from_utf8_lossy(&bytes).into_owned()
    };
    let mut drives = std::collections::BTreeMap::new();
    for mount in mounts.into_iter().take(written as usize) {
        // Only the entries reported by getfsstat were initialized.
        let mount = unsafe { mount.assume_init() };
        let kind = strings(&mount.f_fstypename);
        let path = strings(&mount.f_mntonname);
        if mount.f_flags & libc::MNT_LOCAL as u32 == 0
            && !matches!(kind.as_str(), "autofs" | "devfs")
            && path != "/"
            && !path.is_empty()
        {
            drives
                .entry(path.clone())
                .or_insert_with(|| mounted_drive(path));
        }
    }
    Ok(drives.into_values().collect())
}

#[cfg(windows)]
pub fn announce_mounted_drive(mount: &str) {
    use windows_sys::Win32::UI::Shell::{
        SHChangeNotify, SHCNE_DRIVEADD, SHCNE_UPDATEITEM, SHCNF_FLUSHNOWAIT, SHCNF_PATHW,
    };

    let [letter, b':'] = mount.as_bytes() else {
        return;
    };
    if !letter.is_ascii_alphabetic() {
        return;
    }
    let root = [
        u16::from(letter.to_ascii_uppercase()),
        b':' as u16,
        b'\\' as u16,
        0,
    ];
    // Deliver this from the desktop process, in Explorer's session. A service
    // thread can adopt the user's token and still be isolated in session 0.
    for event in [SHCNE_DRIVEADD, SHCNE_UPDATEITEM] {
        unsafe {
            SHChangeNotify(
                event as i32,
                SHCNF_PATHW | SHCNF_FLUSHNOWAIT,
                root.as_ptr().cast(),
                std::ptr::null(),
            );
        }
    }
}

#[cfg(windows)]
pub fn list() -> io::Result<Vec<SystemMappedDrive>> {
    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, QueryDosDeviceW};
    use windows_sys::Win32::System::WindowsProgramming::{
        DRIVE_NO_ROOT_DIR, DRIVE_REMOTE, DRIVE_UNKNOWN,
    };

    let roots = super::windows_logical_drive_roots();
    let mut drives = Vec::new();
    // Run in the desktop's logon session, which owns these drive letters.
    for letter in b'A'..=b'Z' {
        let label = format!("{}:", char::from(letter));
        let path = format!("{label}\\");
        let assigned = roots.iter().any(|root| root.eq_ignore_ascii_case(&path));
        let kind = if assigned {
            let root: Vec<_> = path.encode_utf16().chain(std::iter::once(0)).collect();
            unsafe { GetDriveTypeW(root.as_ptr()) }
        } else {
            DRIVE_NO_ROOT_DIR
        };
        let available = kind == DRIVE_REMOTE
            || (assigned && {
                let letter: Vec<_> = label.encode_utf16().chain(std::iter::once(0)).collect();
                let mut target = [0u16; 1024];
                let written = unsafe {
                    QueryDosDeviceW(letter.as_ptr(), target.as_mut_ptr(), target.len() as u32)
                };
                written > 0 && windows_subst_target(&String::from_utf16_lossy(&target))
            });
        // A remembered share must not shadow a letter now used by a local disk.
        if available
            || (matches!(kind, DRIVE_NO_ROOT_DIR | DRIVE_UNKNOWN) && windows_remembered(letter))
        {
            drives.push(SystemMappedDrive {
                path,
                label,
                available,
            });
        }
    }
    Ok(drives)
}

#[cfg(any(windows, test))]
fn windows_subst_target(target: &str) -> bool {
    // QueryDosDevice returns the current target first, followed by older targets.
    let current = target.split('\0').next().unwrap_or_default();
    let Some(rest) = current.strip_prefix(r"\??\") else {
        return false;
    };
    matches!(rest.as_bytes(), [letter, b':', b'\\', ..] if letter.is_ascii_alphabetic())
}

#[cfg(windows)]
fn windows_remembered(letter: u8) -> bool {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    let key: Vec<_> = format!("Network\\{}", char::from(letter))
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let name: Vec<_> = "RemotePath"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let mut len = 0;
    (unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut len,
        )
    }) == ERROR_SUCCESS
        && len > 2
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
pub fn list() -> io::Result<Vec<SystemMappedDrive>> {
    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linux_lists_network_mounts_and_decodes_paths_without_exposing_sources() {
        let mounts = concat!(
            "51 1 0:45 / /mnt/Archive\\040Drive rw - cifs //server/share rw\n",
            "52 1 0:46 / /mnt/Projects rw shared:2 - nfs4 server:/private rw\n",
            "53 1 8:3 / /mnt/Local rw - ext4 /dev/sdb rw\n",
            "54 1 0:47 / /mnt/Covered rw - fuse.sshfs remote:/ rw\n",
            "55 1 0:48 / /mnt/Covered rw - tmpfs tmpfs rw\n",
        );
        let drives = linux_mapped_drives(mounts);
        assert_eq!(drives.len(), 2);
        assert_eq!(drives[0].path, "/mnt/Archive Drive");
        assert_eq!(drives[0].label, "Archive Drive");
        assert_eq!(drives[1].path, "/mnt/Projects");
        assert!(drives.iter().all(|drive| drive.available));
    }

    #[test]
    fn windows_recognizes_a_substituted_drive_without_counting_physical_disks() {
        assert!(windows_subst_target(r"\??\C:\Project archives"));
        assert!(!windows_subst_target(r"\Device\HarddiskVolume3"));
        assert!(!windows_subst_target(
            "\\Device\\HarddiskVolume3\0\\??\\C:\\old"
        ));
    }
}
