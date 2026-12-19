//! A detached login-item refresh must run once. On macOS, launchctl submit
//! sets KeepAlive even after a successful exit, repeatedly replacing the GUI.
use std::path::Path;
use std::process::Command;

fn label(pid: u32) -> String {
    format!("com.allmystuff.autostart-refresh-{pid}")
}

fn domain() -> String {
    // SAFETY: getuid has no preconditions.
    format!("gui/{}", unsafe { libc::getuid() })
}

fn job(exe: &Path, parent: u32) -> Result<plist::Dictionary, String> {
    let exe = exe.to_str().ok_or("invalid login helper executable path")?;
    let mut job = plist::Dictionary::new();
    job.insert("Label".into(), label(parent).into());
    job.insert("RunAtLoad".into(), true.into());
    job.insert("KeepAlive".into(), false.into());
    job.insert(
        "ProgramArguments".into(),
        plist::Value::Array(vec![
            exe.into(),
            "--macos-autostart-refresh".into(),
            parent.to_string().into(),
        ]),
    );
    Ok(job)
}

pub(super) fn schedule(exe: &Path) -> Result<(), String> {
    let file = tempfile::Builder::new()
        .prefix("allmystuff-refresh-")
        .suffix(".plist")
        .tempfile()
        .map_err(|err| format!("creating login helper job: {err}"))?;
    plist::Value::Dictionary(job(exe, std::process::id())?)
        .to_writer_xml(file.as_file())
        .map_err(|err| format!("writing login helper job: {err}"))?;
    // launchd reads the job during bootstrap. No persistent login plist is needed.
    let output = Command::new("/bin/launchctl")
        .arg("bootstrap")
        .arg(domain())
        .arg(file.path())
        .output()
        .map_err(|err| format!("starting login helper: {err}"))?;
    if !output.status.success() {
        return Err(format!(
            "starting login helper ({}): {}",
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

fn own_parent(parent: &str, service: &str) -> Option<libc::pid_t> {
    let pid = parent.parse::<i32>().ok()?;
    let expected = label(pid as u32);
    (pid > 0 && parent == pid.to_string() && service == expected).then_some(pid)
}

/// Older GUIs can still launch the new binary via submit during upgrade.
/// Retire only our own job, and do it last since bootout may terminate us.
pub(super) fn run(parent: &str) -> Result<(), String> {
    let service = std::env::var("XPC_SERVICE_NAME").unwrap_or_default();
    let pid = own_parent(parent, &service).ok_or("unexpected login refresh job identity")?;
    if let Err(error) = super::run_macos_autostart_refresh(pid) {
        eprintln!("AllMyStuff login-item refresh failed: {error}");
    }
    let status = Command::new("/bin/launchctl")
        .arg("bootout")
        .arg(format!("{}/{}", domain(), service))
        .status()
        .map_err(|err| format!("retiring login helper: {err}"))?;
    if !status.success() {
        return Err(format!("retiring login helper: {status}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_refresh_runs_once_and_preserves_unusual_paths() {
        let path = "/Users/A & B/AllMyStuff.app/Contents/MacOS/AllMyStuff";
        let mut xml = Vec::new();
        plist::Value::Dictionary(job(Path::new(path), 42).unwrap())
            .to_writer_xml(&mut xml)
            .unwrap();
        let parsed = plist::Value::from_reader_xml(xml.as_slice()).unwrap();
        let dict = parsed.as_dictionary().unwrap();
        assert_eq!(dict["KeepAlive"].as_boolean(), Some(false));
        assert_eq!(dict["RunAtLoad"].as_boolean(), Some(true));
        assert_eq!(
            dict["Label"].as_string(),
            Some("com.allmystuff.autostart-refresh-42")
        );
        let args: Vec<_> = dict["ProgramArguments"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s.as_string().unwrap())
            .collect();
        assert_eq!(args, [path, "--macos-autostart-refresh", "42"]);
    }

    #[test]
    fn only_the_matching_helper_can_be_retired() {
        assert_eq!(own_parent("42", &label(42)), Some(42));
        assert_eq!(own_parent("42", "AllMyStuff"), None);
        assert_eq!(own_parent("42", "com.allmystuff.daemon"), None);
        assert_eq!(own_parent("42", &label(43)), None);
        assert_eq!(own_parent("../42", &label(42)), None);
        for invalid in ["0", "-1", "+42", "042", "4294967295"] {
            assert_eq!(
                own_parent(
                    invalid,
                    &format!("com.allmystuff.autostart-refresh-{invalid}")
                ),
                None
            );
        }
    }
}
