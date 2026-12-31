//! Keep a current-user desktop and its commands together. Never maintain a
//! machine PATH, follow a PATH result for repairs or delete a portable install.
use super::windows_installed_version::UNINSTALL_KEY;
use super::{
    artifact_version_marker, current_version, sha256_file, ArtifactKind, ArtifactVersionMarker,
};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use winreg::enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_EXPAND_SZ, REG_SZ};
use winreg::{types::ToRegValue, RegKey};

const COMMANDS: [ArtifactKind; 2] = [ArtifactKind::Cli, ArtifactKind::Amst];
const PATH_OWNER: &str = "AMSCommandPath";

fn location(entry: &RegKey) -> Option<PathBuf> {
    let raw: String = entry.get_value("InstallLocation").ok()?;
    let dir = PathBuf::from(raw.trim().trim_matches('"'));
    (dir.is_absolute() && dir.join(ArtifactKind::Gui.bin_name()).is_file()).then_some(dir)
}

/// Call in the interactive account only. Never search PATH, the service
/// installation, a different user's profile or the working directory.
pub fn command_path(command: &str) -> Option<PathBuf> {
    let local = dirs::data_local_dir()?;
    let registered = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(UNINSTALL_KEY)
        .ok()
        .and_then(|entry| location(&entry));
    let base = registered.unwrap_or_else(|| local.join("AllMyStuff"));
    find_command(command, &base, &local)
}

fn find_command(command: &str, base: &Path, local: &Path) -> Option<PathBuf> {
    let file = match command {
        "allmystuff" => ArtifactKind::Cli.bin_name(),
        "amst" => ArtifactKind::Amst.bin_name(),
        _ => return None,
    };
    [base.join(file), legacy(local).join(file)]
        .into_iter()
        .find(|file| file.is_file())
}

fn same_directory(a: &Path, b: &Path) -> bool {
    a.canonicalize()
        .ok()
        .zip(b.canonicalize().ok())
        .is_some_and(|(a, b)| a == b)
}

fn legacy(local: &Path) -> PathBuf {
    local.join("Programs").join("AllMyStuff")
}

fn target_for(exe: &Path, desktop: &Path, local: &Path, kind: ArtifactKind) -> Option<PathBuf> {
    let dir = exe.parent()?;
    let old_command = COMMANDS
        .iter()
        .any(|k| exe.file_name() == Some(k.bin_name().as_ref()))
        && same_directory(dir, &legacy(local))
        && !dir.join(ArtifactKind::Gui.bin_name()).exists();
    if old_command || same_directory(dir, desktop) {
        Some(desktop.join(kind.bin_name()))
    } else {
        None
    }
}

pub(super) fn desktop_target(kind: ArtifactKind) -> Option<PathBuf> {
    if !super::owns_shared_manifest() {
        return None;
    }
    let exe = std::env::current_exe().ok()?;
    let entry = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(UNINSTALL_KEY)
        .ok()?;
    target_for(&exe, &location(&entry)?, &dirs::data_local_dir()?, kind)
}

// A previous updater may already have put the *new* release in Programs.
// Check the staged bytes, never overwrite a sibling and leave missing/stale
// tools to the regular release repair if there is no matching updater marker.
fn recover(source: &Path, dest: &Path, marker: &Path) -> io::Result<()> {
    if dest.exists() || !source.is_file() || !marker.is_file() {
        return Ok(());
    }
    let Some(parent) = dest.parent() else {
        return Ok(());
    };
    let Ok(version) = serde_json::from_slice::<ArtifactVersionMarker>(&fs::read(marker)?) else {
        return Ok(());
    };
    if version.version != current_version() {
        return Ok(());
    }
    let tmp = tempfile::NamedTempFile::new_in(parent)?;
    fs::copy(source, tmp.path())?;
    if sha256_file(tmp.path())? == version.sha256 {
        tmp.persist_noclobber(dest).map_err(|e| e.error)?;
    }
    Ok(())
}

fn matches_entry(value: &str, path: &str) -> bool {
    value
        .trim()
        .trim_matches('"')
        .trim_end_matches(['\\', '/'])
        .eq_ignore_ascii_case(path)
}

fn edit_path(path: &str, desktop: &str, old: Option<&str>, uninstall: bool) -> String {
    let mut entries = Vec::new();
    let mut added = false;
    if !path.is_empty() {
        for entry in path.split(';') {
            if matches_entry(entry, desktop)
                || old.is_some_and(|old| {
                    matches_entry(entry, old)
                        || matches_entry(entry, r"%LOCALAPPDATA%\Programs\AllMyStuff")
                })
            {
                if !added && !uninstall {
                    entries.push(desktop);
                    added = true;
                }
            } else {
                entries.push(entry);
            }
        }
    }
    if !added && !uninstall {
        entries.push(desktop);
    }
    entries.join(";")
}

fn update_path(
    env: &RegKey,
    entry: &RegKey,
    dir: &str,
    old: Option<&str>,
    uninstall: bool,
) -> io::Result<bool> {
    let owner = entry.get_value::<String, _>(PATH_OWNER).ok();
    // Run once. Respect a later decision to remove the entry, and only
    // undo an entry we added ourselves.
    if uninstall && owner.as_deref() != Some(dir) || !uninstall && owner.is_some() {
        return Ok(false);
    }
    let (before, kind) = match env.get_raw_value("Path") {
        Ok(raw) if matches!(raw.vtype, REG_SZ | REG_EXPAND_SZ) => {
            let path = env.get_value::<String, _>("Path")?;
            (path, raw.vtype)
        }
        Ok(_) => return Ok(false),
        Err(e) if e.kind() == io::ErrorKind::NotFound => (String::new(), REG_EXPAND_SZ),
        Err(e) => return Err(e),
    };
    let after = edit_path(&before, dir, old, uninstall);
    if after.encode_utf16().count() >= 32767 {
        return Err(io::Error::other("user PATH would exceed the Windows limit"));
    }
    if before != after {
        let mut raw = after.to_reg_value();
        raw.vtype = kind;
        env.set_raw_value("Path", &raw)?;
    }
    if !uninstall {
        let owned = if before.split(';').any(|v| matches_entry(v, dir)) {
            ""
        } else {
            dir
        };
        entry.set_value(PATH_OWNER, &owned)?;
    }
    Ok(before != after)
}

/// Called only by the registered desktop. Returns whether Explorer needs
/// a user environment change notification.
pub fn reconcile(uninstall: bool) -> io::Result<bool> {
    let exe = std::env::current_exe()?;
    if exe.file_name() != Some(ArtifactKind::Gui.bin_name().as_ref()) {
        return Ok(false);
    }
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let access = KEY_QUERY_VALUE | KEY_SET_VALUE;
    let Ok(entry) = hkcu.open_subkey_with_flags(UNINSTALL_KEY, access) else {
        return Ok(false);
    };
    let Some(dir) = location(&entry) else {
        return Ok(false);
    };
    if !exe.parent().is_some_and(|p| same_directory(p, &dir)) {
        return Ok(false);
    }
    let Some(local) = dirs::data_local_dir() else {
        return Ok(false);
    };
    let old = legacy(&local);
    let split = !old.join(ArtifactKind::Gui.bin_name()).exists()
        && COMMANDS.iter().any(|k| old.join(k.bin_name()).is_file());
    if !uninstall {
        for kind in COMMANDS {
            let target = dir.join(kind.bin_name());
            if split && !target.exists() {
                if let Some(marker) = artifact_version_marker(kind) {
                    recover(&old.join(kind.bin_name()), &target, &marker)?;
                }
            }
        }
        if !COMMANDS.iter().all(|k| dir.join(k.bin_name()).is_file()) {
            return Ok(false);
        }
    }
    let Some(path) = dir.to_str().filter(|s| !s.contains([';', '%', '"'])) else {
        return Ok(false);
    };
    update_path(
        &hkcu.open_subkey_with_flags("Environment", access)?,
        &entry,
        path,
        if split && !uninstall {
            old.to_str()
        } else {
            None
        },
        uninstall,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn programs_split_prefers_registered_desktop_even_before_repair() {
        let local = tempfile::tempdir().unwrap();
        let dir = local.path().join("AllMyStuff");
        let old = legacy(local.path());
        fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(&old).unwrap();
        for k in COMMANDS {
            let old_exe = old.join(k.bin_name());
            fs::write(&old_exe, b"old").unwrap();
            for exe in [
                dir.join("allmystuff-gui.exe"),
                dir.join("allmystuff-serve.exe"),
                old_exe,
            ] {
                assert_eq!(
                    target_for(&exe, &dir, local.path(), k),
                    Some(dir.join(k.bin_name()))
                );
            }
            assert_eq!(
                target_for(&local.path().join("allmystuff.exe"), &dir, local.path(), k),
                None
            );
        }
        fs::write(old.join("allmystuff-gui.exe"), b"separate").unwrap();
        assert_eq!(
            target_for(
                &old.join("allmystuff.exe"),
                &dir,
                local.path(),
                ArtifactKind::Cli
            ),
            None
        );
    }

    #[test]
    fn resolve_only_the_requested_tool_while_a_split_install_is_being_repaired() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let dir = root.join("Custom installation");
        let old = legacy(root);
        fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("amst.exe"), b"existing").unwrap();
        fs::write(dir.join("allmystuff.exe"), b"installed").unwrap();
        assert_eq!(find_command("amst", &dir, root), Some(old.join("amst.exe")));
        assert_eq!(
            find_command("allmystuff", &dir, root),
            Some(dir.join("allmystuff.exe"))
        );
        assert_eq!(find_command("other", &dir, root), None);
        fs::write(dir.join("amst.exe"), b"new").unwrap();
        assert_eq!(find_command("amst", &dir, root), Some(dir.join("amst.exe")));
    }

    #[test]
    fn recovery_needs_matching_current_bytes_and_never_clobbers() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("old");
        let dst = tmp.path().join("new");
        let marker = tmp.path().join("cli.version");
        fs::write(&src, b"expected").unwrap();
        for version in ["0.0.1", current_version()] {
            fs::write(
                &marker,
                serde_json::to_vec(&ArtifactVersionMarker {
                    version: version.to_string(),
                    sha256: sha256_file(&src).unwrap(),
                })
                .unwrap(),
            )
            .unwrap();
            if version == current_version() {
                fs::write(&src, b"tampered").unwrap();
            }
            recover(&src, &dst, &marker).unwrap();
            assert!(!dst.exists());
        }
        fs::write(&src, b"expected").unwrap();
        recover(&src, &dst, &marker).unwrap();
        assert_eq!(fs::read(&dst).unwrap(), b"expected");
        fs::write(&dst, b"keep").unwrap();
        recover(&src, &dst, &marker).unwrap();
        assert_eq!(fs::read(&dst).unwrap(), b"keep");
        assert!(src.is_file());
    }

    #[test]
    fn registry_path_is_managed_once_and_only_our_entry_is_removed() {
        struct Disposable(String);
        impl Drop for Disposable {
            fn drop(&mut self) {
                let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey(&self.0);
            }
        }
        let guard = Disposable(format!(r"Software\AMSPathTest-{}", std::process::id()));
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey(&guard.0)
            .unwrap();
        let mut path = r"%CUSTOM%;C:\Other".to_reg_value();
        path.vtype = REG_EXPAND_SZ;
        key.set_raw_value("Path", &path).unwrap();
        let dir = r"C:\New";
        assert!(update_path(&key, &key, dir, None, false).unwrap());
        assert_eq!(key.get_raw_value("Path").unwrap().vtype, REG_EXPAND_SZ);
        assert_eq!(
            key.get_value::<String, _>("Path").unwrap(),
            r"%CUSTOM%;C:\Other;C:\New"
        );
        assert!(!update_path(&key, &key, dir, None, false).unwrap());
        assert!(update_path(&key, &key, dir, None, true).unwrap());
        assert!(!update_path(&key, &key, dir, None, false).unwrap());
        assert_eq!(key.get_raw_value("Path").unwrap().bytes, path.bytes);
        key.delete_value(PATH_OWNER).unwrap();
        assert!(!update_path(&key, &key, r"C:\Other", None, false).unwrap());
        assert!(!update_path(&key, &key, r"C:\Other", None, true).unwrap());
    }

    #[test]
    fn path_edits_preserve_unrelated_entries_and_expansion() {
        let dir = r"C:\Users\Chris\AppData\Local\AllMyStuff";
        let old = r"C:\Users\Chris\AppData\Local\Programs\AllMyStuff";
        let before = format!(r#"%CUSTOM%;"{}\";D:\Tools;{}"#, old.to_lowercase(), dir);
        let expected = format!(r"%CUSTOM%;{dir};D:\Tools");
        assert_eq!(edit_path(&before, dir, Some(old), false), expected);
        assert_eq!(edit_path(&expected, dir, Some(old), false), expected);
        assert_eq!(
            edit_path(r"%LOCALAPPDATA%\Programs\AllMyStuff", dir, Some(old), false),
            dir
        );
        assert_eq!(edit_path("", dir, None, false), dir);
        assert_eq!(edit_path(&expected, dir, None, true), r"%CUSTOM%;D:\Tools");
    }
}
