//! Per-login IPC between the CLI and the desktop's app library.
//! No TCP port, URL handler, command-line payload or persistent request queue.
//! Both ends prove possession of separate per-run secrets before any payload.
//! The Windows pipe name alone is enumerable and is NOT an authorization check.
use anyhow::{bail, ensure, Context, Result};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::time::timeout;

// The largest package can be JSON-escaped again inside a local IPC request.
const MAX_BYTES: usize = 5 * 1024 * 1024;
const HANDSHAKE: Duration = Duration::from_secs(3);
// A confirmed package transfer may need several minutes over a relay.
pub const WAIT: Duration = Duration::from_secs(300);
const NOT_RUNNING: &str = "Open an updated AllMyStuff desktop as this user, unlock it and retry.";

fn directory() -> Result<PathBuf> {
    Ok(dirs::data_local_dir()
        .context("No local user directory")?
        .join("AllMyStuff")
        .join("app-ipc"))
}

#[cfg(windows)]
fn pipe(id: &str) -> String {
    format!(r"\\.\pipe\allmystuff-apps-{id}")
}

fn check(ticket: &str) -> Result<(&str, &str, &str)> {
    ensure!(
        ticket.len() == 96 && ticket.bytes().all(|c| c.is_ascii_hexdigit()),
        "Invalid desktop session"
    );
    Ok((&ticket[..32], &ticket[32..64], &ticket[64..]))
}

pub struct Listener {
    ticket: String,
    directory: PathBuf,
    #[cfg(windows)]
    server: tokio::net::windows::named_pipe::NamedPipeServer,
    #[cfg(unix)]
    server: tokio::net::UnixListener,
}

#[cfg(windows)]
fn server(
    id: &str,
    first: bool,
) -> std::io::Result<tokio::net::windows::named_pipe::NamedPipeServer> {
    tokio::net::windows::named_pipe::ServerOptions::new()
        .first_pipe_instance(first)
        .reject_remote_clients(true)
        .create(pipe(id))
}

impl Listener {
    pub fn bind(ticket: String) -> Result<Self> {
        Self::bind_in(directory()?, ticket)
    }

    fn bind_in(directory: PathBuf, ticket: String) -> Result<Self> {
        let (id, _, _) = check(&ticket)?;
        fs::create_dir_all(&directory)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            ensure!(
                directory.symlink_metadata()?.is_dir(),
                "Invalid app IPC directory"
            );
            fs::set_permissions(&directory, fs::Permissions::from_mode(0o700))?;
        }
        #[cfg(windows)]
        let server = server(id, true)?;
        #[cfg(unix)]
        let server = tokio::net::UnixListener::bind(directory.join(&id[..12]))?;
        // Publish only after binding. This file holds no app or Chat data.
        let next = directory.join(format!("{id}.new"));
        fs::write(&next, ticket.as_bytes())?;
        fs::rename(next, directory.join("session"))?;
        Ok(Self {
            ticket,
            directory,
            server,
        })
    }

    pub async fn accept(&mut self) -> Result<impl AsyncRead + AsyncWrite + Unpin + use<>> {
        #[cfg(windows)]
        {
            self.server.connect().await?;
            let next = server(&self.ticket[..32], false)?;
            Ok(std::mem::replace(&mut self.server, next))
        }
        #[cfg(unix)]
        Ok(self.server.accept().await?.0)
    }

    pub async fn receive<S: AsyncRead + AsyncWrite + Unpin>(
        &self,
        stream: &mut S,
    ) -> Result<Value> {
        let (_, client, host) = check(&self.ticket)?;
        timeout(HANDSHAKE, async {
            verify(stream, client).await?;
            stream.write_all(host.as_bytes()).await?;
            read_frame(stream).await
        })
        .await?
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        #[cfg(unix)]
        let _ = fs::remove_file(self.directory.join(&self.ticket[..12]));
        let path = self.directory.join("session");
        if fs::read_to_string(&path).ok().as_ref() == Some(&self.ticket) {
            let _ = fs::remove_file(path);
        }
    }
}

async fn verify(stream: &mut (impl AsyncRead + Unpin), expected: &str) -> Result<()> {
    let mut bytes = [0; 32];
    stream.read_exact(&mut bytes).await?;
    if bytes != expected.as_bytes() {
        bail!("Unrecognized desktop session")
    }
    Ok(())
}

async fn read_frame(stream: &mut (impl AsyncRead + Unpin)) -> Result<Value> {
    let len = stream.read_u32().await? as usize;
    ensure!(len <= MAX_BYTES, "App response too large");
    let mut bytes = vec![0; len];
    stream.read_exact(&mut bytes).await?;
    Ok(serde_json::from_slice(&bytes)?)
}

async fn write_frame(stream: &mut (impl AsyncWrite + Unpin), value: &Value) -> Result<()> {
    let bytes = serde_json::to_vec(value)?;
    ensure!(bytes.len() <= MAX_BYTES, "App message too large");
    stream.write_u32(bytes.len() as u32).await?;
    stream.write_all(&bytes).await?;
    stream.flush().await?;
    Ok(())
}

// A Windows named pipe can discard unread data at close. Wait for the
// receiver to consume even a large result before dropping the server.
pub async fn respond(
    stream: &mut (impl AsyncRead + AsyncWrite + Unpin),
    value: &Value,
) -> Result<()> {
    write_frame(stream, value).await?;
    stream.read_u8().await?;
    Ok(())
}

pub async fn request(value: Value) -> Result<Value> {
    exchange(&directory()?, value).await
}

async fn exchange(directory: &Path, value: Value) -> Result<Value> {
    let ticket = fs::read_to_string(directory.join("session")).context(NOT_RUNNING)?;
    let (id, client, host) = check(&ticket)?;
    #[cfg(windows)]
    let mut stream = tokio::net::windows::named_pipe::ClientOptions::new()
        .open(pipe(id))
        .context(NOT_RUNNING)?;
    #[cfg(unix)]
    let mut stream = tokio::net::UnixStream::connect(directory.join(&id[..12]))
        .await
        .context(NOT_RUNNING)?;
    timeout(HANDSHAKE, async {
        stream.write_all(client.as_bytes()).await?;
        verify(&mut stream, host).await
    })
    .await
    .context("Desktop busy. Retry shortly.")??;
    write_frame(&mut stream, &value).await?;
    let reply = timeout(WAIT + Duration::from_secs(5), read_frame(&mut stream))
        .await
        .context("No response. Check the app or Chat before retrying.")?
        .context("Desktop disconnected. Check the app or Chat before retrying.")?;
    let _ = stream.write_u8(1).await;
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_session_is_rejected() {
        assert!(check(&"f".repeat(95)).is_err());
        assert!(check(&"g".repeat(96)).is_err());
    }
    #[tokio::test]
    async fn local_round_trip_and_rejection() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let ticket = format!(
            "{:032x}{}{}",
            std::process::id(),
            "a".repeat(32),
            "b".repeat(32)
        );
        let mut service = Listener::bind_in(dir.to_owned(), ticket.clone()).unwrap();
        let task = tokio::spawn(async move {
            let mut stale = service.accept().await.unwrap();
            assert!(service.receive(&mut stale).await.is_err());
            drop(stale);
            let mut stream = service.accept().await.unwrap();
            let request = service.receive(&mut stream).await.unwrap();
            respond(&mut stream, &request).await.unwrap();
        });
        fs::write(
            dir.join("session"),
            ticket.replace(&"a".repeat(32), &"e".repeat(32)),
        )
        .unwrap();
        assert!(exchange(dir, Value::Null).await.is_err());
        fs::write(dir.join("session"), ticket).unwrap();
        let request = serde_json::json!({"op":"validate","package":"x".repeat(150_000)});
        assert_eq!(exchange(dir, request.clone()).await.unwrap(), request);
        task.await.unwrap();
        assert!(!dir.join("session").exists());
    }
}
