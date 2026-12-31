use std::io;
use std::path::Path;
use winreg::enums::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE};
use winreg::RegKey;

pub(super) const UNINSTALL_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Uninstall\AllMyStuff";

pub(super) fn sync_running_desktop() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    if exe.file_name() != Some(super::ArtifactKind::Gui.bin_name().as_ref()) {
        return;
    }
    // Repair old installer entries on first launch after a ZIP update, even
    // when the updater that installed this executable predates this code.
    let installed_version = super::installed_artifact_version(super::ArtifactKind::Gui);
    sync(
        &exe,
        installed_version
            .as_deref()
            .unwrap_or_else(|| super::current_version()),
    );
}

pub(super) fn sync(exe: &Path, version: &str) {
    let hive = RegKey::predef(HKEY_CURRENT_USER);
    let result = match hive.open_subkey_with_flags(UNINSTALL_KEY, KEY_QUERY_VALUE | KEY_SET_VALUE) {
        Ok(entry) => sync_entry(&entry, exe, version),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return,
        Err(error) => Err(error),
    };
    if let Err(error) = result {
        tracing::warn!(%error, "couldn't update the Windows installed app version");
    }
}

fn sync_entry(entry: &RegKey, exe: &Path, version: &str) -> io::Result<()> {
    let Ok(location) = entry.get_value::<String, _>("InstallLocation") else {
        return Ok(());
    };
    // NSIS stores this path in quotes. Match the installation directory so
    // a standalone copy of the desktop cannot change another install's entry.
    let location = Path::new(location.trim().trim_matches('"'));
    if !location.is_absolute() {
        return Ok(());
    }
    let Ok(registered) = location.canonicalize() else {
        return Ok(());
    };
    let executable_dir = exe.parent().and_then(|path| path.canonicalize().ok());
    if executable_dir.as_ref() == Some(&registered)
        && entry
            .get_value::<String, _>("DisplayVersion")
            .ok()
            .as_deref()
            != Some(version)
    {
        entry.set_value("DisplayVersion", &version)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn syncs_legacy_nsis_version_only_for_the_registered_directory() {
        struct TestEntry(String);
        impl Drop for TestEntry {
            fn drop(&mut self) {
                let _ = RegKey::predef(HKEY_CURRENT_USER).delete_subkey(&self.0);
            }
        }

        let install = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let key = TestEntry(format!(
            r"Software\AllMyStuffUpdaterTest-{}",
            install.path().file_name().unwrap().to_string_lossy()
        ));
        let (entry, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey(&key.0)
            .unwrap();
        let location = format!("\"{}\"", install.path().display());
        let uninstall_cmd = format!("\"{}\" /S", install.path().join("uninstall.exe").display());
        entry.set_value("InstallLocation", &location).unwrap();
        entry.set_value("UninstallString", &uninstall_cmd).unwrap();
        entry.set_value("DisplayVersion", &"0.2.128").unwrap();

        sync_entry(&entry, &other.path().join("allmystuff-gui.exe"), "0.3.6").unwrap();
        assert_eq!(
            entry.get_value::<String, _>("DisplayVersion").unwrap(),
            "0.2.128"
        );

        let exe = install.path().join("allmystuff-gui.exe");
        sync_entry(&entry, &exe, "0.3.6").unwrap();
        sync_entry(&entry, &exe, "0.3.6").unwrap();
        assert_eq!(
            entry.get_value::<String, _>("DisplayVersion").unwrap(),
            "0.3.6"
        );
        assert_eq!(
            entry.get_value::<String, _>("UninstallString").unwrap(),
            uninstall_cmd
        );
    }
}
