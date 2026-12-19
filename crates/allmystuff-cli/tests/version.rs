use std::fs::File;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

fn check_version_commands(profile: &Path) {
    for arg in ["--version", "-V", "version"] {
        let mut child = Command::new(env!("CARGO_BIN_EXE_allmystuff"))
            .arg(arg)
            .env("ALLMYSTUFF_HOME", profile)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let start = Instant::now();
        while child.try_wait().unwrap().is_none() {
            if start.elapsed() > Duration::from_secs(5) {
                let _ = child.kill();
                let _ = child.wait();
                panic!("allmystuff {arg} blocked while querying its version");
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let output = child.wait_with_output().unwrap();
        assert!(output.status.success(), "{arg}");
        assert_eq!(
            String::from_utf8(output.stdout).unwrap().trim(),
            concat!("allmystuff ", env!("CARGO_PKG_VERSION"))
        );
    }
}

#[test]
fn version_probes_leave_updater_state_untouched() {
    let root = tempfile::tempdir().unwrap();
    let profile = root.path().join("profile");
    check_version_commands(&profile);
    assert!(!profile.exists());
}

#[test]
fn version_probes_return_while_the_parent_owns_pending_lock() {
    let root = tempfile::tempdir().unwrap();
    let updates = root.path().join("updates");
    std::fs::create_dir(&updates).unwrap();
    let pending = updates.join("pending.json");
    let original = br#"{"version":"0.0.0","artifacts":[]}"#;
    std::fs::write(&pending, original).unwrap();
    let lock = File::create_new(updates.join("pending.lock")).unwrap();
    fs2::FileExt::lock_exclusive(&lock).unwrap();
    check_version_commands(root.path());
    assert_eq!(std::fs::read(pending).unwrap(), original);
    drop(lock);
}
