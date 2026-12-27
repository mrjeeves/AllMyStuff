//! An AMS-owned browser process. Only inherited pipes, no debugger TCP
//! listener and no attachment to a user's regular browser or profile.
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, PipeReader, PipeWriter, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{sync_channel, Receiver};
use std::time::{Duration, Instant};

pub(super) fn executable() -> Result<PathBuf, String> {
    #[cfg(windows)]
    let choices = ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"]
        .iter()
        .filter_map(std::env::var_os)
        .flat_map(|dir| {
            [
                r"Microsoft\Edge\Application\msedge.exe",
                r"Google\Chrome\Application\chrome.exe",
                r"Chromium\Application\chrome.exe",
            ]
            .map(|tail| PathBuf::from(&dir).join(tail))
        });
    #[cfg(target_os = "macos")]
    let choices = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ]
    .into_iter()
    .map(PathBuf::from);
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let choices = [
        "/usr/bin/chromium",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium-browser",
        "/usr/bin/microsoft-edge",
        "/snap/bin/chromium",
    ]
    .into_iter()
    .map(PathBuf::from);
    choices
        .into_iter()
        .find(|p| p.is_file())
        .ok_or_else(|| "Install Edge, Chrome or Chromium on the host to run AMS Browser.".into())
}

#[cfg(windows)]
fn start(cmd: &mut Command, input: PipeReader, output: PipeWriter) -> std::io::Result<Child> {
    use std::os::windows::{io::AsRawHandle, process::CommandExt};
    use windows_sys::Win32::Foundation::{SetHandleInformation, HANDLE_FLAG_INHERIT};
    let read = input.as_raw_handle();
    let write = output.as_raw_handle();
    cmd.creation_flags(0x08000000).arg(format!(
        "--remote-debugging-io-pipes={},{}",
        read as usize, write as usize
    ));
    // SAFETY: these are the two owned child ends. Parent ends stay non-inheritable.
    for handle in [read, write] {
        if unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    cmd.spawn()
}
#[cfg(unix)]
fn start(cmd: &mut Command, input: PipeReader, output: PipeWriter) -> std::io::Result<Child> {
    use std::os::unix::{io::AsRawFd, process::CommandExt};
    // SAFETY: keep both child ends alive through spawn. Duplicate above fd 4
    // first to avoid collisions and use only async-signal-safe syscalls.
    unsafe {
        cmd.pre_exec(move || {
            let a = libc::fcntl(input.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 5);
            let b = libc::fcntl(output.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 5);
            if a < 0 || b < 0 || libc::dup2(a, 3) < 0 || libc::dup2(b, 4) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    cmd.spawn()
}

pub(super) struct Pipe {
    process: Child,
    input: PipeWriter,
    messages: Receiver<Value>,
    counter: u64,
    pub events: Vec<Value>,
}
impl Drop for Pipe {
    fn drop(&mut self) {
        let _ = self
            .input
            .write_all(b"{\"id\":0,\"method\":\"Browser.close\"}\0");
        for _ in 0..20 {
            if matches!(self.process.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}
impl Pipe {
    pub fn launch(profile: &Path) -> Result<Self, String> {
        let failed = |_: std::io::Error| {
            "Couldn’t start the isolated browser. Check the desktop installation.".to_string()
        };
        let (read, input) = std::io::pipe().map_err(failed)?;
        let (output, write) = std::io::pipe().map_err(failed)?;
        let mut cmd = Command::new(executable()?);
        let mut user_data = std::ffi::OsString::from("--user-data-dir=");
        user_data.push(profile);
        cmd.arg(user_data)
            .args([
                "--headless=new",
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-extensions",
                "--disable-sync",
                "--disable-background-networking",
                "--disable-component-update",
                "--remote-debugging-pipe",
                "--no-startup-window",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let mut process = start(&mut cmd, read, write).map_err(failed)?;
        let (tx, messages) = sync_channel(32);
        if let Err(e) = std::thread::Builder::new()
            .name("ams-browser".into())
            .spawn(move || {
                let mut buf = BufReader::new(output);
                loop {
                    let mut frame = Vec::new();
                    loop {
                        let Ok(block) = buf.fill_buf() else { return };
                        if block.is_empty() {
                            return;
                        }
                        let stop = block.iter().position(|&x| x == 0);
                        let n = stop.unwrap_or(block.len());
                        if frame.len() + n > 4 * 1024 * 1024 {
                            return;
                        }
                        frame.extend_from_slice(&block[..n]);
                        buf.consume(n + usize::from(stop.is_some()));
                        if stop.is_some() {
                            break;
                        }
                    }
                    let Ok(v) = serde_json::from_slice::<Value>(&frame) else {
                        continue;
                    };
                    if (v.get("id").is_some()
                        || matches!(
                            v["method"].as_str(),
                            Some("Browser.downloadWillBegin" | "Browser.downloadProgress")
                        ))
                        && tx.send(v).is_err()
                    {
                        return;
                    }
                }
            })
        {
            let _ = process.kill();
            let _ = process.wait();
            return Err(failed(e));
        }
        Ok(Self {
            process,
            input,
            messages,
            counter: 0,
            events: Vec::new(),
        })
    }
    pub fn dead(&mut self) -> bool {
        !matches!(self.process.try_wait(), Ok(None))
    }
    pub fn call(
        &mut self,
        session: Option<&str>,
        method: &'static str,
        params: Value,
    ) -> Result<Value, String> {
        self.counter += 1;
        let mut request = json!({"id":self.counter,"method":method,"params":params});
        if let Some(s) = session {
            request["sessionId"] = json!(s);
        }
        let mut bytes = serde_json::to_vec(&request).map_err(|_| "Invalid browser request.")?;
        bytes.push(0);
        let closed = "The browser stopped responding. Reopen Browser on the host.";
        self.input.write_all(&bytes).map_err(|_| closed)?;
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let msg = self
                .messages
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .map_err(|_| {
                    let _ = self.process.kill();
                    closed
                })?;
            if msg.get("method").is_some() {
                if self.events.len() < 256 {
                    self.events.push(msg)
                }
                continue;
            }
            if msg["id"].as_u64() == Some(self.counter) {
                if msg.get("error").is_some() {
                    return Err(format!("Browser could not complete {method}."));
                }
                return Ok(msg["result"].clone());
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires a local Chromium installation"]
    fn browser_pipe_smoke() {
        let dir = tempfile::tempdir().unwrap();
        let mut pipe = Pipe::launch(dir.path()).unwrap();
        let version = pipe.call(None, "Browser.getVersion", json!({})).unwrap();
        assert!(version["product"].is_string());
    }
}
