//! Built-in device diagnostics. Peers supply a tool ID, never an executable
//! path, shell fragment, or arguments.

use parking_lot::Mutex;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use tokio::io::AsyncReadExt;
use tokio::process::Command;

#[cfg(target_os = "linux")]
#[path = "toolbox_linux.rs"]
mod linux;
#[cfg(windows)]
#[path = "toolbox_windows.rs"]
mod windows;
#[cfg(all(windows, feature = "host"))]
pub(crate) use windows::{open_window, system_directory};

/// The catalog and the executable binding live together on the machine that
/// runs the tool. The viewer only sees the descriptive fields.
#[derive(Clone, Copy, Serialize)]
pub(crate) struct Tool {
    pub id: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    pub group: Group,
    pub open: bool,
    pub elevated: bool,
    pub remote_window: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub report: bool,
}

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
pub(crate) enum Group {
    Checks,
    Repairs,
    Desktop,
    Advanced,
}

pub(crate) struct Invocation {
    pub tool: Tool,
    pub program: PathBuf,
    pub arguments: &'static [&'static str],
}

pub(crate) fn catalog(remote: bool) -> Vec<Tool> {
    available(remote)
        .into_iter()
        .map(|invocation| invocation.tool)
        .collect()
}

fn available(remote: bool) -> Vec<Invocation> {
    #[cfg(windows)]
    return windows::available(remote);
    #[cfg(target_os = "linux")]
    return linux::available(remote);
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = remote;
        Vec::new()
    }
}

#[cfg(all(windows, feature = "host"))]
pub(crate) fn window_tools() -> impl Iterator<Item = Tool> {
    catalog(true).into_iter().filter(|tool| tool.remote_window)
}

const OUTPUT_LIMIT: usize = 24 * 1024;

#[derive(Serialize)]
pub(crate) struct ResultSummary {
    pub success: bool,
    pub output: String,
}

pub(crate) async fn run(id: &str, remote: bool, output: &Output) -> Result<ResultSummary, String> {
    let invocation = available(remote)
        .into_iter()
        .find(|entry| entry.tool.id == id)
        .ok_or("This tool is unavailable on this device.")?;
    if remote && invocation.tool.remote_window {
        return Err("Open this tool in its application console.".into());
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    if id == "crucible_tests" && !remote {
        let executable = windows::prepare_crucible().await?;
        let mut child = Command::new(&executable)
            .current_dir(
                executable
                    .parent()
                    .expect("Crucible executable has a directory"),
            )
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("Opening Crucible Tests: {error}"))?;
        tokio::spawn(async move {
            let _ = child.wait().await;
        });
        return Ok(ResultSummary {
            success: true,
            output: "Crucible Tests opened.".into(),
        });
    }
    #[cfg(all(windows, target_arch = "x86_64"))]
    let crucible_dir = if remote && windows::crucible_args(id).is_some() {
        let executable = windows::prepare_crucible().await?;
        Some((
            executable,
            tempfile::tempdir().map_err(|error| error.to_string())?,
        ))
    } else {
        None
    };
    #[cfg(all(windows, target_arch = "x86_64"))]
    let program = crucible_dir
        .as_ref()
        .map_or(&invocation.program, |(exe, _)| exe);
    #[cfg(not(all(windows, target_arch = "x86_64")))]
    let program = &invocation.program;
    let mut command = Command::new(program);
    command.args(invocation.arguments).stdin(Stdio::null());
    #[cfg(target_os = "linux")]
    linux::configure(&mut command);
    #[cfg(windows)]
    windows::configure(&mut command, invocation.tool)?;
    #[cfg(all(windows, target_arch = "x86_64"))]
    if let Some((executable, directory)) = &crucible_dir {
        command.current_dir(executable.parent().expect("Crucible install directory"));
        command.args(windows::crucible_args(id).expect("Crucible test arguments"));
        if id == "crucible_storage" {
            command.arg("--path").arg(directory.path());
        }
    }

    if invocation.tool.open {
        #[cfg(windows)]
        if !invocation.tool.elevated {
            tokio::task::spawn_blocking(move || {
                windows::launch_as_desktop_user(&invocation.program, invocation.arguments)
            })
            .await
            .map_err(|error| error.to_string())??;
            return Ok(ResultSummary {
                success: true,
                output: format!("{} opened.", invocation.tool.title),
            });
        }
        let mut child = command
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("Opening {}: {error}", invocation.tool.title))?;
        match tokio::time::timeout(Duration::from_millis(350), child.wait()).await {
            Ok(Ok(status)) if status.success() => {}
            Ok(Ok(status)) => {
                return Err(format!("{} exited with {status}.", invocation.tool.title))
            }
            Ok(Err(error)) => return Err(format!("Opening {}: {error}", invocation.tool.title)),
            Err(_) => {
                tokio::spawn(async move {
                    let _ = child.wait().await;
                });
            }
        }
        return Ok(ResultSummary {
            success: true,
            output: format!("{} opened.", invocation.tool.title),
        });
    }

    command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|error| format!("Starting {}: {error}", invocation.tool.title))?;
    let stdout = child.stdout.take().expect("stdout was piped");
    let stderr = child.stderr.take().expect("stderr was piped");
    let deadline = if invocation.tool.elevated {
        Duration::from_secs(60 * 60)
    } else {
        Duration::from_secs(30)
    };
    let (status, (), ()) = tokio::time::timeout(deadline, async {
        tokio::try_join!(
            child.wait(),
            output.read_pipe(stdout),
            output.read_pipe(stderr)
        )
    })
    .await
    .map_err(|_| format!("{} timed out.", invocation.tool.title))?
    .map_err(|error| format!("{} failed: {error}", invocation.tool.title))?;
    let mut output = output.snapshot();
    if !status.success() || output.is_empty() {
        output = format!("{}: {status}\n{output}", invocation.tool.title);
    }
    Ok(ResultSummary {
        success: status.success(),
        output: output.trim().into(),
    })
}

#[derive(Default)]
pub(crate) struct Output {
    bytes: Mutex<(VecDeque<u8>, bool)>,
}

impl Output {
    async fn read_pipe(&self, mut pipe: impl AsyncReadExt + Unpin) -> std::io::Result<()> {
        let mut buf = [0; 4096];
        let mut decoder = PipeText::default();
        loop {
            let count = pipe.read(&mut buf).await?;
            let text = decoder.decode(&buf[..count], count == 0);
            let mut state = self.bytes.lock();
            let excess = (state.0.len() + text.len()).saturating_sub(OUTPUT_LIMIT);
            state.0.extend(text.bytes());
            state.1 |= excess != 0;
            state.0.drain(..excess);
            while state.0.front().is_some_and(|byte| byte & 0xc0 == 0x80) {
                state.0.pop_front();
            }
            if count == 0 {
                return Ok(());
            }
        }
    }

    pub(crate) fn snapshot(&self) -> String {
        let state = self.bytes.lock();
        let bytes: Vec<_> = state.0.iter().copied().collect();
        let output = text_tail(&bytes);
        if state.1 {
            format!("Earlier output trimmed.\n{output}")
        } else {
            output
        }
    }
}

#[derive(Clone, Copy)]
enum PipeEncoding {
    Utf8,
    Utf16Le,
    Utf16Be,
}

#[derive(Default)]
struct PipeText {
    encoding: Option<PipeEncoding>,
    pending: Vec<u8>,
}

impl PipeText {
    fn decode(&mut self, bytes: &[u8], eof: bool) -> String {
        self.pending.extend_from_slice(bytes);
        let encoding = match self.encoding {
            Some(encoding) => encoding,
            None if self.pending.len() < 4 && !eof => return String::new(),
            None => {
                let (encoding, skip) = match self.pending.as_slice() {
                    [0xff, 0xfe, ..] => (PipeEncoding::Utf16Le, 2),
                    [0xfe, 0xff, ..] => (PipeEncoding::Utf16Be, 2),
                    [0xef, 0xbb, 0xbf, ..] => (PipeEncoding::Utf8, 3),
                    // SFC redirects UTF-16LE, with no byte order mark.
                    [a, 0, b, 0, ..] if a.is_ascii() && b.is_ascii() && (*a != 0 || *b != 0) => {
                        (PipeEncoding::Utf16Le, 0)
                    }
                    _ => (PipeEncoding::Utf8, 0),
                };
                self.pending.drain(..skip);
                self.encoding = Some(encoding);
                encoding
            }
        };
        let len = self.pending.len();
        let (length, text) = match encoding {
            PipeEncoding::Utf8 => {
                let mut end = len;
                if !eof {
                    if let Some(start) = self.pending.iter().rposition(|byte| byte & 0xc0 != 0x80) {
                        if std::str::from_utf8(&self.pending[start..])
                            .is_err_and(|error| error.error_len().is_none())
                        {
                            end = start;
                        }
                    }
                }
                (
                    end,
                    String::from_utf8_lossy(&self.pending[..end]).into_owned(),
                )
            }
            PipeEncoding::Utf16Le | PipeEncoding::Utf16Be => {
                let code_unit = |pair: &[u8]| match encoding {
                    PipeEncoding::Utf16Le => u16::from_le_bytes([pair[0], pair[1]]),
                    _ => u16::from_be_bytes([pair[0], pair[1]]),
                };
                let mut end = len & !1;
                if !eof
                    && end >= 2
                    && (0xd800..=0xdbff).contains(&code_unit(&self.pending[end - 2..end]))
                {
                    end -= 2;
                }
                let units: Vec<_> = self.pending[..end].chunks_exact(2).map(code_unit).collect();
                let mut text = String::from_utf16_lossy(&units);
                if eof && end != len {
                    text.push(char::REPLACEMENT_CHARACTER);
                    end = len;
                }
                (end, text)
            }
        };
        self.pending.drain(..length);
        text
    }
}

fn text_tail(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes)
        .chars()
        .filter(|ch| !ch.is_control() || matches!(ch, '\n' | '\r' | '\t'))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_windows_progress_split_across_pipe_chunks() {
        let transcript = "\r\r\nVérification 37% complète.\rRapport 📋";
        let utf16: Vec<_> = transcript
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        let mut decoder = PipeText::default();
        let mut decoded: String = utf16
            .chunks(3)
            .map(|chunk| decoder.decode(chunk, false))
            .collect();
        decoded.push_str(&decoder.decode(&[], true));
        assert_eq!(decoded, transcript);
    }

    #[test]
    fn retains_a_partial_utf8_character_until_the_next_read() {
        let mut decoder = PipeText::default();
        assert_eq!(decoder.decode(b"Report: caf\xc3", false), "Report: caf");
        assert_eq!(decoder.decode(b"\xa9\n", false), "é\n");
        assert_eq!(decoder.decode(&[], true), "");
    }
}
