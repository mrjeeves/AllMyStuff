//! Short-lived two-party signaling only. The parent reads the first line on a
//! private pipe. Neither the tokens nor any signaling frames belong in logs.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use serde_json::json;
use std::{
    env,
    io::{self, IsTerminal, Write},
    net::{Ipv4Addr, SocketAddr},
    time::Duration,
};
use tokio::{io::AsyncReadExt, time::timeout};
use wtransport::{
    endpoint::IncomingSession, Connection, Endpoint, Identity, RecvStream, SendStream, ServerConfig,
};

type Client = (Connection, SendStream, RecvStream);

fn ticket() -> [u8; 32] {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).expect("OS randomness");
    bytes
}

async fn admit(
    incoming: IncomingSession,
    origin: &str,
    path: &str,
    token: &[u8; 32],
) -> Option<Client> {
    let request = incoming.await.ok()?;
    if request.origin() != Some(origin) || request.path() != path {
        request.forbidden().await;
        return None;
    }
    let conn = request.accept().await.ok()?;
    let (mut send, mut recv) = conn.accept_bi().await.ok()?;
    let mut proof = [0; 32];
    recv.read_exact(&mut proof).await.ok()?;
    if proof != *token {
        return None;
    }
    send.write_all(&[1]).await.ok()?;
    Some((conn, send, recv))
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().collect();
    if args.len() != 4 || io::stdout().is_terminal() {
        return Err("Start this prototype through demo.mjs".into());
    }
    let ip: Ipv4Addr = args[1].parse()?;
    if ip != Ipv4Addr::LOCALHOST && !ip.is_private() {
        return Err("Use one private interface or loopback".into());
    }
    // Optionally exercise the LAN address class without accepting other machines.
    let self_test = env::var_os("AMS_QR_SELF_TEST").is_some();
    let identity = Identity::self_signed([ip.to_string()])?;
    let hash = identity.certificate_chain().as_slice()[0].hash();
    let config = ServerConfig::builder()
        .with_bind_address(SocketAddr::from((ip, 0)))
        .with_identity(identity)
        .keep_alive_interval(Some(Duration::from_secs(4)))
        .build();
    let server = Endpoint::server(config)?;
    let pc = ticket();
    let phone = ticket();
    let info = json!({
        "address": server.local_addr()?.to_string(),
        "hash": B64.encode(hash.as_ref()),
        "desktop": B64.encode(pc),
        "phone": B64.encode(phone)
    });
    println!("{info}");
    io::stdout().flush()?;

    // Exactly one desktop and one phone. A second scan can never replace
    // the phone waiting for approval. Close on either disconnect or expiry.
    let _ = timeout(Duration::from_secs(300), async {
        let next = async |path: &str, origin: &str, token: &[u8; 32]| {
            for _ in 0..16 {
                let incoming = server.accept().await;
                if (self_test || path == "/pc") && incoming.remote_address().ip() != ip {
                    incoming.refuse();
                    continue;
                }
                if let Ok(Some(client)) =
                    timeout(Duration::from_secs(5), admit(incoming, origin, path, token)).await
                {
                    return Some(client);
                }
            }
            None
        };
        let (owner, mut to_pc, from_pc) = next("/pc", &args[2], &pc).await?;
        let (guest, mut to_phone, from_phone) = tokio::select! {
            _ = owner.closed() => return None,
            result = next("/phone", &args[3], &phone) => result?,
        };
        let mut left = from_pc.take(512 * 1024);
        let mut right = from_phone.take(512 * 1024);
        tokio::select! {
            _ = tokio::io::copy(&mut left, &mut to_phone) => {},
            _ = tokio::io::copy(&mut right, &mut to_pc) => {},
            _ = owner.closed() => {},
            _ = guest.closed() => {},
            // Keep other scanners from waiting for a busy slot to reopen.
            _ = async { loop { server.accept().await.refuse(); } } => {},
        }
        Some(())
    })
    .await;
    server.close(0u32.into(), b"pairing ended");
    let _ = timeout(Duration::from_secs(1), server.wait_idle()).await;
    Ok(())
}
