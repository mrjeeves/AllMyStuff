//! One private SMB3 server per granted Storage route. Only the mesh tunnel
//! reaches it; no OS accounts, Windows shares, firewall rules, or LAN listener.
use allmystuff_session::{SmbEndpoint, SmbResumeKey};
use parking_lot::Mutex;
#[cfg(not(windows))]
use smb_server::LocalFsBackend as DriveBackend;
use smb_server::{Access, Share, SmbServer};
#[cfg(windows)]
mod cloud;
#[cfg(all(windows, test))]
pub(crate) use cloud::tests::check_cloud_read;
#[cfg(windows)]
use cloud::DriveBackend;
use std::{collections::HashMap, path::Path};

pub(crate) const FEATURE: &str = "smb-drives-v1";
pub(crate) const RESUME_FEATURE: &str = "smb-drive-resume-v1";

pub(crate) struct SmbTarget {
    pub(crate) route: String,
    pub(crate) peer: String,
    pub(crate) port: u16,
}

pub(crate) type SmbBinding = std::sync::Arc<Mutex<Option<SmbTarget>>>;

pub(crate) fn new_resume_key() -> Result<SmbResumeKey, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).map_err(|error| error.to_string())?;
    Ok(SmbResumeKey(bytes))
}

fn smb_identity(key: SmbResumeKey) -> (String, String) {
    use sha2::{Digest, Sha256};
    let share_hash = Sha256::new()
        .chain_update(b"ams-smb-share")
        .chain_update(key.0)
        .finalize();
    let password_hash = Sha256::new()
        .chain_update(b"ams-smb-password")
        .chain_update(key.0)
        .finalize();
    let password = password_hash
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let share = format!(
        "ams{}",
        share_hash[..8]
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>(),
    );
    (share, password)
}

pub(crate) fn matches_resume_key(endpoint: &SmbEndpoint, key: SmbResumeKey) -> bool {
    let (share, password) = smb_identity(key);
    endpoint.share == share && endpoint.password == password
}

struct Host {
    endpoint: SmbEndpoint,
    shutdown: smb_server::ShutdownHandle,
    task: tokio::task::JoinHandle<()>,
}
impl Drop for Host {
    fn drop(&mut self) {
        self.shutdown.shutdown();
        self.task.abort();
    }
}

#[derive(Default)]
pub(crate) struct SmbHosts {
    hosts: Mutex<HashMap<String, Host>>,
    startup: tokio::sync::Mutex<()>,
}

impl SmbHosts {
    pub(crate) fn port(&self, route: &str) -> Option<u16> {
        self.hosts.lock().get(route).map(|host| host.endpoint.port)
    }
    pub(crate) fn stop(&self, route: &str) {
        self.hosts.lock().remove(route);
    }

    pub(crate) async fn start(
        &self,
        route: &str,
        root: &Path,
        resume: Option<SmbResumeKey>,
    ) -> Result<SmbEndpoint, String> {
        let _guard = self.startup.lock().await;
        if let Some(host) = self
            .hosts
            .lock()
            .get(route)
            .filter(|host| !host.task.is_finished())
        {
            if resume.is_some_and(|key| !matches_resume_key(&host.endpoint, key)) {
                return Err("the live SMB endpoint belongs to another mapping".into());
            }
            return Ok(host.endpoint.clone());
        }
        let key = match resume {
            Some(key) => key,
            None => new_resume_key()?,
        };
        let (share, password) = smb_identity(key);
        let username = "ams".to_string();
        // cap-std confines all opens (including symlinks) to this root. Disable
        // SMB leases: applications can also modify the source outside SMB.
        let backend =
            DriveBackend::new(root).map_err(|error| format!("open SMB share root: {error}"))?;
        let server = SmbServer::builder()
            .listen("127.0.0.1:0".parse().unwrap())
            .netbios_name(format!("AMS{}", &share[3..15]))
            .user(&username, &password)
            .require_signing(true)
            .encrypt_data(true)
            .share(
                Share::new(&share, backend)
                    .user(&username, Access::ReadWrite)
                    .leases(false)
                    .encrypt_data(),
            )
            .build()
            .map_err(|error| format!("create SMB share: {error}"))?;
        let address = server
            .bind()
            .await
            .map_err(|error| format!("bind private SMB share: {error}"))?;
        let endpoint = SmbEndpoint {
            port: address.port(),
            share,
            username,
            password,
        };
        let shutdown = server.shutdown_handle();
        let task = tokio::spawn(async move {
            if let Err(error) = server.serve().await {
                tracing::warn!(%error, "private SMB server stopped");
            }
        });
        self.hosts.lock().insert(
            route.to_string(),
            Host {
                endpoint: endpoint.clone(),
                shutdown,
                task,
            },
        );
        Ok(endpoint)
    }
}

/// Separate loopback identities avoid Windows' per-server credential collision
/// between simultaneous mappings. No network adapter or host-file entry needed.
#[cfg(any(windows, target_os = "linux", test))]
pub(crate) fn client_address(mapping: &str) -> std::net::Ipv4Addr {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(mapping.as_bytes());
    std::net::Ipv4Addr::new(127, 64 + (hash[0] & 63), hash[1], 1 + hash[2] % 254)
}

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
pub(crate) async fn client_listener(_mapping: &str) -> Result<tokio::net::TcpListener, String> {
    // Darwin requires its configured loopback address. On Windows the mount
    // owner registers the selected /32 on the existing loopback interface
    // before asking the native SMB client to connect.
    #[cfg(target_os = "macos")]
    let address = std::net::Ipv4Addr::LOCALHOST;
    #[cfg(target_os = "linux")]
    let address = client_address(_mapping);
    #[cfg(windows)]
    let address = {
        // Windows retains the server's TCP-port/credential association even
        // after its last mapping is removed. A reconnect gets a new tunnel
        // port and password, so it also needs a fresh private server identity.
        let mut incarnation = [0u8; 16];
        getrandom::getrandom(&mut incarnation).map_err(|error| error.to_string())?;
        client_address(&format!("{_mapping}:{incarnation:?}"))
    };
    tokio::net::TcpListener::bind((address, 0))
        .await
        .map_err(|error| format!("bind private SMB tunnel: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn loopback_servers_have_distinct_stable_client_identities() {
        assert_eq!(client_address("one"), client_address("one"));
        assert_ne!(client_address("one"), client_address("two"));
        assert!(client_address("one").is_loopback());
    }

    #[tokio::test]
    async fn private_share_negotiates_smb3_signing_and_releases_its_listener() {
        struct Cleanup(std::path::PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir(&self.0);
            }
        }
        let root = std::env::temp_dir().join(format!(
            "ams-smb-unit-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&root).unwrap();
        let _cleanup = Cleanup(root.clone());
        let hosts = SmbHosts::default();
        let resume = new_resume_key().unwrap();
        let endpoint = hosts
            .start("granted-route", &root, Some(resume))
            .await
            .unwrap();
        assert_eq!(
            hosts
                .start("granted-route", &root, Some(resume))
                .await
                .unwrap(),
            endpoint
        );
        assert!(hosts
            .start("granted-route", &root, Some(new_resume_key().unwrap()))
            .await
            .is_err());
        let other = hosts.start("other-route", &root, None).await.unwrap();
        assert_ne!(other.password, endpoint.password);
        assert_ne!(other.port, endpoint.port);
        assert_eq!(hosts.port("ungranted-route"), None);
        assert!(!format!("{endpoint:?}").contains(&endpoint.password));
        let exchange = async {
            let mut socket =
                tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, endpoint.port))
                    .await
                    .unwrap();
            // SMB2 NEGOTIATE: one SMB 3.0.2 dialect with encryption support.
            let mut request = vec![0u8; 64 + 38];
            request[..4].copy_from_slice(b"\xfeSMB");
            request[4..6].copy_from_slice(&64u16.to_le_bytes());
            request[6..8].copy_from_slice(&1u16.to_le_bytes());
            request[14..16].copy_from_slice(&1u16.to_le_bytes());
            request[24..32].copy_from_slice(&0u64.to_le_bytes());
            request[64..66].copy_from_slice(&36u16.to_le_bytes());
            request[66..68].copy_from_slice(&1u16.to_le_bytes());
            request[68..70].copy_from_slice(&1u16.to_le_bytes());
            request[72..76].copy_from_slice(&0x40u32.to_le_bytes());
            request[76..92].fill(1);
            request[100..102].copy_from_slice(&0x0302u16.to_le_bytes());
            socket
                .write_all(&(request.len() as u32).to_be_bytes())
                .await
                .unwrap();
            socket.write_all(&request).await.unwrap();
            let length = socket.read_u32().await.unwrap() as usize;
            assert!((128..65536).contains(&length));
            let mut reply = vec![0; length];
            socket.read_exact(&mut reply).await.unwrap();
            assert_eq!(&reply[..4], b"\xfeSMB");
            assert_eq!(&reply[8..12], &[0, 0, 0, 0]);
            assert_eq!(
                u16::from_le_bytes(reply[68..70].try_into().unwrap()),
                0x0302
            );
            assert_ne!(
                u16::from_le_bytes(reply[66..68].try_into().unwrap()) & 2,
                0,
                "SMB signing is required"
            );
            assert_ne!(
                u32::from_le_bytes(reply[88..92].try_into().unwrap()) & 0x40,
                0,
                "SMB encryption is supported"
            );
        };
        tokio::time::timeout(std::time::Duration::from_secs(5), exchange)
            .await
            .unwrap();
        hosts.stop("granted-route");
        assert_eq!(hosts.port("granted-route"), None);
        // Aborting the server schedules its cleanup. A single yield does not
        // guarantee the runtime has dropped the listener and its connections.
        let address = (std::net::Ipv4Addr::LOCALHOST, endpoint.port);
        let listener = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                match tokio::net::TcpListener::bind(address).await {
                    Ok(listener) => break listener,
                    Err(err) if err.kind() == std::io::ErrorKind::AddrInUse => {
                        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                    }
                    Err(err) => panic!("failed to rebind {address:?}: {err}"),
                }
            }
        })
        .await
        .expect("stopped SMB share did not release its listener");
        drop(listener);
        let resumed = hosts
            .start("replacement-route", &root, Some(resume))
            .await
            .unwrap();
        assert_eq!(resumed.share, endpoint.share);
        assert_eq!(resumed.password, endpoint.password);
        assert!(matches_resume_key(&resumed, resume));
        hosts.stop("replacement-route");
        hosts.stop("other-route");
        drop(hosts);
        tokio::task::yield_now().await;
        std::fs::remove_dir(&root).unwrap();
    }
}
