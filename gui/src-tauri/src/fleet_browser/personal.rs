//! One interactive Chrome desktop per host, scoped to the current fleet.
//! The only interface to the guest is a private pipe. No listener, debug
//! port, cookies, host window handles or host input synthesis.
use super::{json, text, Reply, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{mpsc, LazyLock},
    time::Duration,
};

static SESSION: LazyLock<parking_lot::Mutex<Option<Guest>>> = LazyLock::new(Default::default);
const FAILED: &str =
    "Chrome closed or its virtual desktop stopped. Open it again on the fleet host.";
const WORKER: &str = include_str!("personal.py");

#[cfg(windows)]
pub(super) fn installed() -> bool {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let Ok(distros) = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Lxss")
    else {
        return false;
    };
    distros.enum_keys().flatten().any(|key| {
        let Ok(distro) = distros.open_subkey(key) else {
            return false;
        };
        distro
            .get_value::<String, _>("DistributionName")
            .as_deref()
            .ok()
            == Some("AMS-Browser")
            && distro.get_value::<u32, _>("Version").ok() == Some(2)
            && distro
                .get_value::<String, _>("BasePath")
                .ok()
                .is_some_and(|root| std::path::Path::new(&root).join("ready-v1").is_file())
    })
}

#[cfg(not(windows))]
pub(super) fn installed() -> bool {
    false
}

pub(super) fn shutdown() {
    SESSION.lock().take();
}

struct Guest {
    fleet: String,
    viewer: String,
    ticket: String,
    child: Child,
    input: Option<ChildStdin>,
    replies: mpsc::Receiver<Value>,
}

impl Drop for Guest {
    fn drop(&mut self) {
        // Let the guest tear down its process groups and delete the profile
        // before closing the WSL console. Killing the launcher can orphan Xvfb.
        if let Some(input) = self.input.as_mut() {
            let _ = input.write_all(b"{\"op\":\"shutdown\"}\n");
        }
        for _ in 0..150 {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(40));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn owns(viewer: &str, ticket: &str, from: &str, req: &Value) -> bool {
    !ticket.is_empty() && viewer == from && req["session"].as_str() == Some(ticket)
}

impl Guest {
    fn launch(fleet: &str) -> Result<Self, String> {
        if !installed() {
            return Err("Set up the Chrome desktop on a Windows fleet host first.".into());
        }
        let root = std::env::var_os("SystemRoot").ok_or(FAILED)?;
        let mut cmd = Command::new(std::path::PathBuf::from(root).join("System32/wsl.exe"));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        // No part of the command or the worker code comes from the client.
        let mut child = cmd
            .args([
                "--distribution",
                "AMS-Browser",
                "--user",
                "amsbrowser",
                "--cd",
                "/",
                "--exec",
                "/usr/bin/python3",
                "-I",
                "-u",
                "-c",
                WORKER,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| FAILED)?;
        let input = child.stdin.take();
        let stdout = child.stdout.take().ok_or(FAILED)?;
        let (tx, replies) = mpsc::sync_channel(1);
        let guest = Self {
            fleet: fleet.into(),
            viewer: String::new(),
            ticket: String::new(),
            child,
            input,
            replies,
        };
        std::thread::Builder::new()
            .name("ams-personal-browser".into())
            .spawn(move || {
                let mut reader = BufReader::new(stdout);
                loop {
                    let mut line = Vec::new();
                    if reader
                        .by_ref()
                        .take(400_000)
                        .read_until(b'\n', &mut line)
                        .is_err()
                        || !line.ends_with(b"\n")
                    {
                        break;
                    }
                    let Ok(row) = serde_json::from_slice::<Value>(&line) else {
                        break;
                    };
                    if tx.send(row).is_err() {
                        break;
                    }
                }
            })
            .map_err(|_| FAILED)?;
        Ok(guest)
    }

    fn call(&mut self, body: &Value) -> Reply {
        let input = self.input.as_mut().ok_or(FAILED)?;
        writeln!(input, "{body}").map_err(|_| FAILED)?;
        let reply = self
            .replies
            .recv_timeout(Duration::from_secs(22))
            .map_err(|_| FAILED)?;
        if reply["ok"] != true {
            return Err(FAILED.into());
        }
        Ok(reply)
    }
}

pub(super) fn dispatch(fleet: &str, viewer: &str, request: &Value) -> Reply {
    let action = text(request, "action")?;
    let mut slot = SESSION.lock();
    if slot
        .as_mut()
        .is_some_and(|g| g.child.try_wait().ok() != Some(None))
    {
        slot.take();
    }
    if action == "desktop-open" {
        if slot.as_ref().is_some_and(|g| g.fleet != fleet) {
            return Err("End the other fleet's browser on the host first.".into());
        }
        if slot.is_none() {
            *slot = Some(Guest::launch(fleet)?);
        }
    }
    let guest = slot.as_mut().filter(|g| g.fleet == fleet).ok_or(FAILED)?;
    if action != "desktop-open" && !owns(&guest.viewer, &guest.ticket, viewer, request) {
        return Err("Another window took over. Resume here to take control.".into());
    }
    let body = match action {
        "desktop-open" => json!({"op":"open"}),
        "desktop-read" => json!({"op":"read"}),
        "desktop-leave" => json!({"op":"leave"}),
        "desktop-input" => json!({"op":"input","event":request["event"]}),
        _ => return Err("Unknown desktop request.".into()),
    };
    let result = guest.call(&body);
    if result.is_err() {
        slot.take();
        return result;
    }
    if action == "desktop-open" {
        guest.ticket = uuid::Uuid::new_v4().simple().to_string();
        guest.viewer = viewer.into();
        return Ok(json!({"session":guest.ticket}));
    }
    let reply = result?;
    if action == "desktop-leave" || reply["detached"] == true {
        guest.ticket.clear();
        guest.viewer.clear();
    }
    if reply["detached"] == true {
        return Err("Streaming paused. Reopen the Chrome desktop to resume.".into());
    }
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    #[ignore = "Opt-in. Starts Chrome inside a provisioned AMS-Browser test guest."]
    fn guest_handoff_uses_new_stream_without_restarting_chrome() {
        if std::env::var_os("AMS_TEST_BROWSER_GUEST").is_none() {
            return;
        }
        assert!(installed());
        let open = json!({"action":"desktop-open"});
        let first = dispatch("test", "desktop", &open).unwrap();
        let pid = SESSION.lock().as_ref().unwrap().child.id();
        let read = json!({"action":"desktop-read","session":first["session"]});
        assert!(dispatch("other", "desktop", &read).is_err());
        assert!(dispatch("test", "phone", &read).is_err());
        let next = dispatch("test", "phone", &open).unwrap();
        assert_eq!(SESSION.lock().as_ref().unwrap().child.id(), pid);
        assert!(dispatch("test", "desktop", &read).is_err());
        let poll = json!({"action":"desktop-read","session":next["session"]});
        let mut data = false;
        for _ in 0..65 {
            let result = dispatch("test", "phone", &poll).unwrap();
            if !result["data"].as_str().unwrap().is_empty() {
                data = true;
                break;
            }
        }
        assert!(data);
        // A phone that stops polling loses its stream after twelve seconds.
        std::thread::sleep(Duration::from_secs(14));
        let error = dispatch("test", "phone", &poll).unwrap_err();
        assert!(error.contains("Streaming paused"));
        let resumed = dispatch("test", "phone", &open).unwrap();
        assert_eq!(SESSION.lock().as_ref().unwrap().child.id(), pid);
        assert!(dispatch("test", "phone", &poll).is_err());
        let end = json!({"action":"desktop-leave","session":resumed["session"]});
        dispatch("test", "phone", &end).unwrap();
        assert!(dispatch("test", "phone", &poll).is_err());
        shutdown();
        assert!(SESSION.lock().is_none());
    }

    #[test]
    fn only_latest_browser_viewer_can_read_or_send_input() {
        let request = json!({"session":"fresh"});
        assert!(owns("phone", "fresh", "phone", &request));
        assert!(!owns("phone", "fresh", "other", &request));
        assert!(!owns("phone", "new", "phone", &request));
        assert!(!owns("phone", "", "phone", &json!({"session":""})));
        assert!(!owns("phone", "fresh", "phone", &Value::Null));
    }
}
