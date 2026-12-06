//! Native drive mounts backed by a live mesh Storage route.
//!
//! Desktop mapped folders use native SMB over the mesh. Windows Fleetfiles
//! keeps Cloud Files; macOS Fleetfiles keeps its separate local WebDAV volume.
//! SMB bytes and FileEvent RPCs use the encrypted mesh route. No listener is
//! exposed to the LAN and no local source path is disclosed to the receiver.

use std::collections::HashMap;
#[cfg(target_os = "macos")]
use std::convert::Infallible;
use std::fmt;
use std::io::SeekFrom;
#[cfg(any(target_os = "linux", target_os = "macos"))]
use std::path::Path;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use allmystuff_session::{FileEntry, FileEvent};
use bytes::{Buf, Bytes};
use dav_server::davpath::DavPath;
use dav_server::fs::{
    DavDirEntry, DavFile, DavFileSystem, DavMetaData, FsError, FsFuture, FsResult, FsStream,
    OpenOptions, ReadDirMeta,
};
use futures_util::{future, FutureExt, StreamExt};
#[cfg(target_os = "macos")]
use hyper::{server::conn::http1, service::service_fn};
#[cfg(target_os = "macos")]
use hyper_util::rt::TokioIo;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
#[cfg(target_os = "macos")]
use tokio::net::TcpListener;

#[cfg(target_os = "macos")]
use dav_server::localfs::LocalFs;
#[cfg(target_os = "macos")]
use dav_server::{fakels::FakeLs, DavHandler};

pub const FLEETFILES_ROUTE: &str = "fleetfiles:local";

#[cfg(all(test, windows))]
pub(crate) fn test_cloud_alias(
    root: &std::path::Path,
    mount: Option<&str>,
) -> Result<String, String> {
    if let Some(mount) = mount {
        windows_cloud_alias::alias(mount, root, true)?;
        return Ok(mount.to_string());
    }
    let mask = crate::win_privilege::assigned_drive_mask()?
        | crate::win_privilege::interactive_user_assigned_drive_mask()?;
    let mount = select_windows_mount(None, false, |mount| !drive_letter_assigned(mount, mask))?;
    windows_cloud_alias::alias(&mount, root, false)?;
    Ok(mount)
}

use crate::mesh::Mesh;

#[cfg(target_os = "linux")]
#[path = "linux_drive_mount.rs"]
#[allow(dead_code)] // Retained for exact legacy mount recovery and pending cache checks.
mod linux_drive_mount;

#[cfg(windows)]
#[path = "windows_cloud_alias.rs"]
mod windows_cloud_alias;
#[cfg(windows)]
#[path = "windows_drive_mount.rs"]
mod windows_drive_mount;

#[cfg(all(test, windows))]
mod smb_integration_tests {
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "requires elevated Windows SMB client; maps a temporary AMS-only drive"]
    async fn native_windows_smb_client_reads_and_writes_private_share() {
        struct Cleanup(std::path::PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = std::fs::remove_file(self.0.join("marker.txt"));
                let _ = std::fs::remove_dir(&self.0);
            }
        }
        let root = std::env::temp_dir().join(format!(
            "ams-native-smb-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&root).unwrap();
        let _cleanup = Cleanup(root.clone());
        std::fs::write(root.join("marker.txt"), b"before").unwrap();
        let hosts = crate::smb_drives::SmbHosts::default();
        let mut drives = Vec::new();
        let mut proxies: Vec<tokio::task::JoinHandle<()>> = Vec::new();
        for (index, route) in [
            "native-client-test",
            "native-client-test-2",
            "native-client-test",
        ]
        .into_iter()
        .enumerate()
        {
            if index == 2 {
                drop(drives.remove(0));
                proxies[0].abort();
                hosts.stop(route);
            }
            let endpoint = hosts.start(route, &root, None).await.unwrap();
            let listener = crate::smb_drives::client_listener(route).await.unwrap();
            let address = listener.local_addr().unwrap();
            let port = endpoint.port;
            let proxy = tokio::spawn(async move {
                while let Ok((mut client, _)) = listener.accept().await {
                    tokio::spawn(async move {
                        let mut host =
                            tokio::net::TcpStream::connect((std::net::Ipv4Addr::LOCALHOST, port))
                                .await
                                .unwrap();
                        let _ = tokio::io::copy_bidirectional(&mut client, &mut host).await;
                    });
                }
            });
            let mask = crate::win_privilege::assigned_drive_mask().unwrap()
                | crate::win_privilege::interactive_user_assigned_drive_mask().unwrap();
            let mount = super::select_windows_mount(None, false, |mount| {
                !super::drive_letter_assigned(mount, mask)
            })
            .unwrap();
            let label = format!("Fixture {index} (on Native SMB test)");
            let drive = super::windows_drive_mount::NativeSmbDrive::start(
                &mount, &label, address, endpoint,
            )
            .await
            .unwrap();
            let shell_mount = format!("{mount}\\");
            let expected_label = label.clone();
            let display_name = tokio::task::spawn_blocking(move || {
                use windows::Win32::System::Com::{
                    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_MULTITHREADED,
                };
                use windows::Win32::UI::Shell::{
                    IShellItem, SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY,
                };
                let path: Vec<u16> = shell_mount.encode_utf16().chain(Some(0)).collect();
                unsafe {
                    CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap();
                    // Shell change notifications are delivered asynchronously.
                    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
                    let display = loop {
                        let item: IShellItem =
                            SHCreateItemFromParsingName(windows::core::PCWSTR(path.as_ptr()), None)
                                .unwrap();
                        let name = item.GetDisplayName(SIGDN_NORMALDISPLAY).unwrap();
                        let display = name.to_string().unwrap();
                        CoTaskMemFree(Some(name.0.cast()));
                        drop(item);
                        if display.starts_with(&expected_label)
                            || std::time::Instant::now() >= deadline
                        {
                            break display;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(50));
                    };
                    CoUninitialize();
                    display
                }
            })
            .await
            .unwrap();
            assert!(
                display_name.starts_with(&label),
                "Windows Shell returned {display_name:?}, expected {label:?}"
            );
            drives.push(drive);
            proxies.push(proxy);
            let remote_file = std::path::PathBuf::from(format!("{mount}\\marker.txt"));
            std::fs::write(root.join("marker.txt"), b"before").unwrap();
            tokio::task::spawn_blocking(move || {
                assert_eq!(std::fs::read(&remote_file).unwrap(), b"before");
                std::fs::write(&remote_file, b"after").unwrap();
            })
            .await
            .unwrap();
            assert_eq!(std::fs::read(root.join("marker.txt")).unwrap(), b"after");
        }
        drop(drives);
        for proxy in proxies {
            proxy.abort();
        }
        hosts.stop("native-client-test");
        hosts.stop("native-client-test-2");
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NativeDriveInfo {
    pub route: String,
    pub label: String,
    pub mount: String,
    pub port: u16,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub disconnected: bool,
}

struct ActiveMount {
    info: NativeDriveInfo,
    server: tokio::task::JoinHandle<()>,
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    smb: Option<MountedSmb>,
    #[cfg(target_os = "linux")]
    helper: Option<linux_drive_mount::MountedHelper>,
    #[cfg(windows)]
    smb_drive: Option<windows_drive_mount::NativeSmbDrive>,
    #[cfg(windows)]
    cloud_provider: Option<crate::windows_cloud_files::CloudConnection>,
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    unix_smb: Option<crate::unix_smb_mount::NativeSmbMount>,
}

impl Drop for ActiveMount {
    fn drop(&mut self) {
        self.server.abort();
    }
}

impl ActiveMount {
    fn connected(&self) -> bool {
        #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
        if let Some(smb) = &self.smb {
            return smb.binding.lock().is_some() && !self.server.is_finished();
        }
        true
    }
}

#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
struct MountedSmb {
    mapping: String,
    resume: Option<allmystuff_session::SmbResumeKey>,
    binding: crate::smb_drives::SmbBinding,
}

#[cfg(all(test, any(windows, target_os = "linux", target_os = "macos")))]
#[tokio::test]
async fn offline_smb_keeps_the_native_mount_and_listener_reserved() {
    let mounts = DriveMounts::new();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let binding = Arc::new(Mutex::new(Some(crate::smb_drives::SmbTarget {
        route: "drive-route".into(),
        peer: "host".into(),
        port: 9456,
    })));
    let server = tokio::spawn(async move {
        let _listener = listener;
        std::future::pending::<()>().await;
    });
    mounts.active.lock().insert(
        "drive-route".into(),
        ActiveMount {
            info: NativeDriveInfo {
                route: "drive-route".into(),
                label: "Projects".into(),
                mount: "Z:".into(),
                port: address.port(),
                disconnected: false,
            },
            server,
            smb: Some(MountedSmb {
                mapping: "mapping".into(),
                resume: Some(crate::smb_drives::new_resume_key().unwrap()),
                binding: binding.clone(),
            }),
            #[cfg(target_os = "linux")]
            helper: None,
            #[cfg(windows)]
            cloud_provider: None,
            #[cfg(windows)]
            smb_drive: None,
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            unix_smb: None,
        },
    );

    mounts.suspend("drive-route");
    let saved = mounts.list();
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].mount, "Z:");
    assert_eq!(saved[0].port, address.port());
    assert!(saved[0].disconnected);
    assert!(binding.lock().is_none());
    assert!(tokio::net::TcpListener::bind(address).await.is_err());
}

#[cfg(target_os = "macos")]
async fn mount_macos_fleetfiles_location(
    root: PathBuf,
    active: &[NativeDriveInfo],
) -> Result<(NativeDriveInfo, tokio::task::JoinHandle<()>), String> {
    let label = "Fleetfiles".to_string();
    let mountpoint = dirs::home_dir()
        .ok_or_else(|| "couldn't find this user's home folder".to_string())?
        .join("Library")
        .join("Application Support")
        .join("AllMyStuff")
        .join("Mounts")
        .join(&label);
    let mount = choose_unix_mount(&mountpoint.to_string_lossy(), &label, active).await?;
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|error| format!("couldn't start the local Fleetfiles bridge: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let server = DavHandler::builder()
        .filesystem(LocalFs::new(root, false, false, true))
        .locksystem(FakeLs::new())
        .build_handler();
    let server_task = tokio::spawn(async move {
        loop {
            let Ok((stream, _)) = listener.accept().await else {
                return;
            };
            let handler = server.clone();
            tokio::spawn(async move {
                let io = TokioIo::new(stream);
                if let Err(error) = http1::Builder::new()
                    .serve_connection(
                        io,
                        service_fn(move |request| {
                            let handler = handler.clone();
                            async move { Ok::<_, Infallible>(handler.handle(request).await) }
                        }),
                    )
                    .await
                {
                    tracing::debug!("Fleetfiles Finder connection ended: {error}");
                }
            });
        }
    });
    let info = NativeDriveInfo {
        route: FLEETFILES_ROUTE.into(),
        label: label.clone(),
        mount: mount.clone(),
        port,
        disconnected: false,
    };
    if let Err(error) = remember_native_mount(&info) {
        server_task.abort();
        return Err(format!(
            "couldn't record the Fleetfiles Finder mount: {error}"
        ));
    }
    let url = format!("http://127.0.0.1:{port}/");
    if let Err(error) = mount_native(&mount, &url, &label).await {
        server_task.abort();
        if let Err(cleanup_error) = release_native_mount_if_owned(&mount, port).await {
            tracing::warn!(
                "couldn't clean failed Fleetfiles Finder mount {mount}: {cleanup_error}"
            );
        }
        return Err(error);
    }
    Ok((info, server_task))
}

#[derive(Clone, Default)]
pub struct DriveMounts {
    active: Arc<Mutex<HashMap<String, ActiveMount>>>,
    lifecycle: Arc<tokio::sync::Mutex<()>>,
}

impl DriveMounts {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn list(&self) -> Vec<NativeDriveInfo> {
        self.active
            .lock()
            .values()
            .map(|mount| NativeDriveInfo {
                disconnected: !mount.connected(),
                ..mount.info.clone()
            })
            .collect()
    }

    /// A transport outage ends the SMB sockets, while the native client
    /// retains its letter and reconnects to the same loopback endpoint.
    pub fn suspend(&self, route: &str) {
        #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
        if let Some(smb) = self
            .active
            .lock()
            .get(route)
            .and_then(|entry| entry.smb.as_ref())
        {
            if smb.resume.is_some() {
                smb.binding.lock().take();
                return;
            }
        }
        self.stop(route);
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    fn native_present(&self, route: &str) -> Result<bool, String> {
        let mounts = self.active.lock();
        let Some(entry) = mounts
            .get(route)
            .filter(|entry| !entry.server.is_finished())
        else {
            return Ok(false);
        };
        #[cfg(windows)]
        let native = &entry.smb_drive;
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        let native = &entry.unix_smb;
        native
            .as_ref()
            .map_or(Ok(false), |drive| drive.is_present())
    }

    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    pub async fn refresh_transport(&self, mesh: &Arc<Mesh>, route: &str) -> Result<(), String> {
        let _lifecycle = self.lifecycle.lock().await;
        if !self.native_present(route)? {
            self.stop(route);
            return Err("the operating system no longer exposes this drive".into());
        }
        let (key, binding) = self
            .active
            .lock()
            .get(route)
            .filter(|entry| !entry.server.is_finished())
            .and_then(|entry| entry.smb.as_ref())
            .map(|smb| (smb.resume, smb.binding.clone()))
            .ok_or("the native drive is not mounted")?;
        let (_, target) = mesh.smb_drive_endpoint(route, key).await?;
        let mounts = self.active.lock();
        if !mounts.contains_key(route) || !mesh.smb_route_active(route) {
            return Err("the drive disconnected during refresh".into());
        }
        *binding.lock() = Some(target);
        Ok(())
    }

    pub async fn cleanup_stale(&self) {
        cleanup_stale_native_mounts().await;
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        if let Err(error) = crate::unix_smb_mount::cleanup().await {
            tracing::warn!(%error,"couldn't recover native SMB mounts");
        }
        #[cfg(windows)]
        if let Err(error) = windows_drive_mount::cleanup() {
            tracing::warn!(%error,"couldn't recover AMS SMB mappings");
        }
        #[cfg(windows)]
        if let Err(error) = windows_cloud_alias::cleanup() {
            tracing::warn!(%error,"couldn't migrate previous Cloud Files drive aliases");
        }
    }

    #[cfg(windows)]
    pub(crate) fn refresh_fleetfiles(&self) {
        if let Some(active) = self.active.lock().get(FLEETFILES_ROUTE) {
            if let Some(provider) = &active.cloud_provider {
                provider.refresh();
            }
        }
    }
    /// Hold native-drive startup recovery ahead of any peer-driven mount.
    /// The owned guard can move into a background task while node control
    /// becomes available immediately.
    pub async fn begin_startup(&self) -> tokio::sync::OwnedMutexGuard<()> {
        self.lifecycle.clone().lock_owned().await
    }

    /// Expose the canonical Fleetfiles namespace to the host OS. The supplied
    /// root remains the authority used by the Files UI and replication engine.
    /// Windows registers that directory as its sync root; macOS keeps it at
    /// ~/Fleetfiles and adds a loopback-only volume named Fleetfiles so Finder
    /// presents the same data under Locations.
    pub async fn mount_fleetfiles(
        &self,
        _mesh: Arc<Mesh>,
        root: PathBuf,
    ) -> Result<NativeDriveInfo, String> {
        if let Some(existing) = self.active.lock().get(FLEETFILES_ROUTE) {
            return Ok(existing.info.clone());
        }
        std::fs::create_dir_all(&root)
            .map_err(|error| format!("couldn't create the Fleetfiles namespace: {error}"))?;

        #[cfg(windows)]
        let (info, server, cloud_provider) = {
            let mount = root.to_string_lossy().to_string();
            let provider = crate::windows_cloud_files::CloudConnection::connect(
                _mesh,
                root,
                None,
                "Fleetfiles".into(),
                "Fleetfiles".into(),
            )
            .await?;
            (
                NativeDriveInfo {
                    route: FLEETFILES_ROUTE.into(),
                    label: "Fleetfiles".into(),
                    mount,
                    port: 0,
                    disconnected: false,
                },
                tokio::spawn(std::future::pending()),
                provider,
            )
        };
        #[cfg(target_os = "macos")]
        let (info, server) = mount_macos_fleetfiles_location(root, &self.list()).await?;
        #[cfg(all(not(windows), not(target_os = "macos")))]
        let (info, server) = (
            NativeDriveInfo {
                route: FLEETFILES_ROUTE.into(),
                label: "Fleetfiles".into(),
                mount: root.to_string_lossy().into_owned(),
                port: 0,
                disconnected: false,
            },
            tokio::spawn(std::future::pending()),
        );

        self.active.lock().insert(
            FLEETFILES_ROUTE.into(),
            ActiveMount {
                info: info.clone(),
                server,
                #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
                smb: None,
                #[cfg(target_os = "linux")]
                helper: None,
                #[cfg(windows)]
                smb_drive: None,
                #[cfg(windows)]
                cloud_provider: Some(cloud_provider),
                #[cfg(any(target_os = "linux", target_os = "macos"))]
                unix_smb: None,
            },
        );
        #[cfg(windows)]
        tracing::info!(path = %info.mount, "Fleetfiles registered with Windows Explorer");
        #[cfg(target_os = "macos")]
        tracing::info!(path = %info.mount, "Fleetfiles registered under Finder Locations");
        #[cfg(all(not(windows), not(target_os = "macos")))]
        tracing::info!(path = %info.mount, "Fleetfiles available in the user's home folder");
        Ok(info)
    }

    /// Remove a native mount that belongs to AllMyStuff even when its live
    /// route has already disappeared. Windows can retain the `net use` entry
    /// after the in-memory mount task is gone; the private registry lease is
    /// the proof that lets us clean that half without touching another app's
    /// drive mapping.
    pub async fn remove_known(&self, mount: &str) -> Result<(), String> {
        let active_route = self
            .active
            .lock()
            .iter()
            .find(|(_, active)| active.info.mount.eq_ignore_ascii_case(mount))
            .map(|(route, _)| route.clone());
        if let Some(route) = active_route {
            self.stop(&route);
            return Ok(());
        }
        #[cfg(windows)]
        {
            if windows_drive_mount::remove_known(mount)? {
                return Ok(());
            }
            if windows_cloud_alias::remove_known(mount)? {
                return Ok(());
            }
            remove_known_native_mount(mount).await
        }
        #[cfg(not(windows))]
        {
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            if crate::unix_smb_mount::remove_known(Path::new(mount)).await? {
                return Ok(());
            }
            remove_known_native_mount(mount).await
        }
    }

    pub async fn mount(
        &self,
        mesh: Arc<Mesh>,
        route: String,
        label: String,
        requested_mount: String,
        exact_mount: bool,
        _mapping: &str,
    ) -> Result<NativeDriveInfo, String> {
        let _lifecycle = self.lifecycle.lock().await;
        #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
        {
            let saved = self.active.lock().iter().find_map(|(id, entry)| {
                let smb = entry.smb.as_ref().filter(|smb| smb.mapping == _mapping)?;
                let key = smb.resume?;
                Some((id.clone(), entry.info.clone(), key))
            });
            if let Some((previous_route, info, key)) = saved {
                if self.native_present(&previous_route)? {
                    let (_, target) = mesh.smb_drive_endpoint(&route, Some(key)).await?;
                    let mut mounts = self.active.lock();
                    if !mesh.smb_route_active(&route) {
                        return Err("the drive grant ended during SMB reconnect".into());
                    }
                    let mut entry = mounts
                        .remove(&previous_route)
                        .ok_or("the drive was removed during SMB reconnect")?;
                    let smb = entry.smb.as_ref().expect("saved native SMB drive");
                    *smb.binding.lock() = Some(target);
                    entry.info.route = route.clone();
                    let info = NativeDriveInfo {
                        route: route.clone(),
                        ..info
                    };
                    mounts.insert(route, entry);
                    return Ok(info);
                }
                self.stop(&previous_route);
            }
        }
        if let Some(existing) = self.active.lock().get(&route) {
            return Ok(existing.info.clone());
        }
        let active = self.list();
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        crate::unix_smb_mount::ensure_supported()?;
        #[cfg(target_os = "linux")]
        linux_drive_mount::check_migration_cache(_mapping)?;
        #[cfg(windows)]
        {
            windows_drive_mount::ensure_supported().await?;
            windows_cloud_alias::migrate(_mapping)?;
        }
        let mount = choose_mount(&requested_mount, exact_mount, &label, &active).await?;
        wait_for_route(&mesh, &route).await?;
        #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
        {
            let resume = mesh.smb_resume_key(&route)?;
            let (endpoint, target) = mesh.smb_drive_endpoint(&route, resume).await?;
            let listener = crate::smb_drives::client_listener(_mapping).await?;
            let address = listener.local_addr().map_err(|error| error.to_string())?;
            let binding = Arc::new(Mutex::new(Some(target)));
            let server = mesh.spawn_smb_accept(binding.clone(), listener);
            #[cfg(windows)]
            let native =
                windows_drive_mount::NativeSmbDrive::start(&mount, &label, address, endpoint).await;
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            let native =
                crate::unix_smb_mount::NativeSmbMount::start(Path::new(&mount), address, endpoint)
                    .await;
            let native = match native {
                Ok(native) => native,
                Err(error) => {
                    server.abort();
                    mesh.stop_smb_tunnel(&route);
                    return Err(error);
                }
            };
            if !mesh.smb_route_active(&route) {
                #[cfg(windows)]
                drop(native);
                #[cfg(any(target_os = "linux", target_os = "macos"))]
                let _ = native.stop().await;
                server.abort();
                mesh.stop_smb_tunnel(&route);
                return Err("the drive grant ended during native mount setup".into());
            }
            let info = NativeDriveInfo {
                route: route.clone(),
                label,
                mount,
                port: address.port(),
                disconnected: false,
            };
            self.active.lock().insert(
                route,
                ActiveMount {
                    info: info.clone(),
                    server,
                    smb: Some(MountedSmb {
                        mapping: _mapping.to_string(),
                        resume,
                        binding,
                    }),
                    #[cfg(windows)]
                    smb_drive: Some(native),
                    #[cfg(windows)]
                    cloud_provider: None,
                    #[cfg(any(target_os = "linux", target_os = "macos"))]
                    unix_smb: Some(native),
                    #[cfg(target_os = "linux")]
                    helper: None,
                },
            );
            Ok(info)
        }
        #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
        Err("native drive mounting is not available on this operating system".into())
    }

    pub fn stop(&self, route: &str) {
        let Some(active) = self.active.lock().remove(route) else {
            return;
        };
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        let mut active = active;
        #[cfg(any(target_os = "linux", target_os = "macos"))]
        if let Some(native) = active.unix_smb.take() {
            crate::spawn(async move {
                if let Err(error) = native.stop().await {
                    tracing::warn!(%error, "couldn't remove the owned native SMB mount");
                }
                active.server.abort();
            });
            return;
        }
        #[cfg(windows)]
        if active.smb_drive.is_some() || active.cloud_provider.is_some() {
            active.server.abort();
            drop(active);
            return;
        }
        #[cfg(windows)]
        if route == FLEETFILES_ROUTE {
            // Fleetfiles is a durable local sync root, not a per-process
            // network connection. Retain it across normal app
            // restarts so Explorer never sees the user's filesystem flap.
            active.server.abort();
            return;
        }
        crate::spawn(async move {
            #[cfg(target_os = "linux")]
            let mut active = active;
            // Keep the loopback endpoint alive while Windows verifies and
            // disconnects this exact mapping. Aborting it first can turn the
            // redirector into a disconnected/ambiguous state between these
            // two operations and strand a letter with no ownership marker.
            let released =
                release_native_mount_if_owned(&active.info.mount, active.info.port).await;
            #[cfg(target_os = "linux")]
            if let Some(helper) = active.helper.take() {
                helper.stop().await;
            }
            active.server.abort();
            match released {
                Ok(true) => {}
                Ok(false) => {
                    tracing::warn!(
                        "preserved reassigned native drive {} while stopping {}",
                        active.info.mount,
                        active.info.route
                    );
                }
                Err(error) => {
                    tracing::warn!(
                        "couldn't remove native drive {} for {}: {error}",
                        active.info.mount,
                        active.info.route
                    );
                }
            }
        });
    }
}

async fn choose_mount(
    requested: &str,
    _exact_mount: bool,
    _label: &str,
    _active: &[NativeDriveInfo],
) -> Result<String, String> {
    #[cfg(windows)]
    {
        let remembered = remembered_network_mounts().await?;
        let logical_drives = crate::win_privilege::assigned_drive_mask()?
            | crate::win_privilege::interactive_user_assigned_drive_mask()?;
        select_windows_mount(
            normalize_requested_mount(requested)?,
            _exact_mount,
            |mount| mount_available(mount, &remembered, logical_drives),
        )
    }
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        choose_unix_mount(requested, _label, _active).await
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    {
        let _ = (requested, _label, _active);
        Err("native drive mounting is not available on this operating system".into())
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
async fn choose_unix_mount(
    requested: &str,
    label: &str,
    active: &[NativeDriveInfo],
) -> Result<String, String> {
    if !requested.trim().is_empty() {
        let mount = PathBuf::from(requested.trim());
        validate_unix_mount(&mount, active).await?;
        #[cfg(target_os = "linux")]
        let mount = std::fs::canonicalize(&mount).map_err(|error| {
            format!("couldn't resolve mount point {}: {error}", mount.display())
        })?;
        return Ok(mount.to_string_lossy().into_owned());
    }

    let root = default_unix_mount_root()?;
    std::fs::create_dir_all(&root).map_err(|error| {
        format!(
            "couldn't create the AllMyStuff drive folder {}: {error}",
            root.display()
        )
    })?;
    let stem = crate::drive_label::unix_mount_name(label);
    for suffix in 1..=1_000 {
        let name = if suffix == 1 {
            stem.clone()
        } else {
            format!("{stem} {suffix}")
        };
        let mount = root.join(name);
        if validate_unix_mount(&mount, active).await.is_ok() {
            #[cfg(target_os = "linux")]
            let mount = std::fs::canonicalize(&mount).map_err(|error| {
                format!("couldn't resolve mount point {}: {error}", mount.display())
            })?;
            return Ok(mount.to_string_lossy().into_owned());
        }
    }
    Err("couldn't choose an available mount point".into())
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
async fn validate_unix_mount(mount: &Path, active: &[NativeDriveInfo]) -> Result<(), String> {
    if !mount.is_absolute() || mount.parent().is_none() {
        return Err("mount point must be an absolute folder path, not the filesystem root".into());
    }
    #[cfg(target_os = "linux")]
    if std::fs::symlink_metadata(mount).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return Err("mount point cannot be a symbolic link".into());
    }
    #[cfg(target_os = "linux")]
    let resolved = std::fs::canonicalize(mount).unwrap_or_else(|_| mount.to_path_buf());
    #[cfg(target_os = "linux")]
    let mount = resolved.as_path();
    if active.iter().any(|entry| Path::new(&entry.mount) == mount)
        || native_mount_is_active(&mount.to_string_lossy()).await?
    {
        return Err(format!("{} is already mounted", mount.display()));
    }
    match std::fs::symlink_metadata(mount) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            return Err("mount point cannot be a symbolic link".into());
        }
        Ok(metadata) if !metadata.is_dir() => {
            return Err("mount point must be a folder".into());
        }
        Ok(_) => {
            let mut entries = std::fs::read_dir(mount).map_err(|error| error.to_string())?;
            if entries.next().is_some() {
                return Err(format!("{} is not empty", mount.display()));
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            std::fs::create_dir_all(mount).map_err(|error| {
                format!("couldn't create mount point {}: {error}", mount.display())
            })?;
        }
        Err(error) => return Err(format!("couldn't inspect {}: {error}", mount.display())),
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn default_unix_mount_root() -> Result<PathBuf, String> {
    dirs::home_dir()
        .map(|home| home.join("AllMyStuff Drives"))
        .ok_or_else(|| "couldn't find this user's home folder".into())
}

#[cfg(target_os = "linux")]
fn default_unix_mount_root() -> Result<PathBuf, String> {
    if unsafe { libc::geteuid() } == 0 {
        Ok(PathBuf::from("/mnt/allmystuff"))
    } else {
        dirs::home_dir()
            .map(|home| home.join("AllMyStuff Drives"))
            .ok_or_else(|| "couldn't find this user's home folder".into())
    }
}

#[cfg(windows)]
fn select_windows_mount(
    requested: Option<String>,
    exact_mount: bool,
    mut available: impl FnMut(&str) -> bool,
) -> Result<String, String> {
    if let Some(mount) = requested.as_deref() {
        if available(mount) {
            return Ok(mount.to_string());
        }
        if exact_mount {
            return Err(format!(
                "{mount} is already assigned on the receiving computer. Remove that mapping if you want to reuse its letter, or choose another letter or Auto."
            ));
        }
        // Auto prefers its last successful letter and may safely relocate.
        // Older saved mappings also use this policy.
        tracing::warn!("{mount} is already in use; choosing another drive letter");
    }
    for letter in ('A'..='Z').rev() {
        let mount = format!("{letter}:");
        if requested.as_deref() == Some(mount.as_str()) {
            continue;
        }
        if available(&mount) {
            return Ok(mount);
        }
    }
    Err("there are no free drive letters".into())
}
#[cfg(windows)]
fn normalize_requested_mount(requested: &str) -> Result<Option<String>, String> {
    let requested = requested.trim();
    if requested.is_empty() {
        return Ok(None);
    }
    let mut chars = requested.chars();
    let letter = chars.next().unwrap().to_ascii_uppercase();
    let suffix = chars.as_str();
    if !letter.is_ascii_alphabetic()
        || (!suffix.is_empty() && suffix.trim_end_matches(['\\', '/']) != ":")
    {
        return Err("drive letter must look like X:".into());
    }
    Ok(Some(format!("{letter}:")))
}

#[cfg(windows)]
fn mount_available(
    mount: &str,
    remembered: &std::collections::HashSet<String>,
    logical_drives: u32,
) -> bool {
    if drive_letter_assigned(mount, logical_drives)
        || remembered.contains(&mount.to_ascii_uppercase())
    {
        return false;
    }
    true
}

#[cfg(windows)]
async fn windows_letter_available(mount: &str) -> Result<bool, String> {
    let remembered = remembered_network_mounts().await?;
    let assigned = crate::win_privilege::assigned_drive_mask()?
        | crate::win_privilege::interactive_user_assigned_drive_mask()?;
    Ok(mount_available(mount, &remembered, assigned))
}

#[cfg(windows)]
fn windows_logical_drive_mask() -> Result<u32, String> {
    use windows_sys::Win32::Storage::FileSystem::GetLogicalDrives;

    let mask = unsafe { GetLogicalDrives() };
    if mask == 0 {
        Err(format!(
            "couldn't inspect assigned Windows drive letters: {}",
            std::io::Error::last_os_error()
        ))
    } else {
        Ok(mask)
    }
}

#[cfg(windows)]
fn drive_letter_bit(mount: &str) -> Option<u32> {
    let letter = mount.as_bytes().first()?.to_ascii_uppercase();
    if !letter.is_ascii_alphabetic() {
        return None;
    }
    Some(1_u32 << u32::from(letter - b'A'))
}

#[cfg(windows)]
async fn remembered_network_mounts() -> Result<std::collections::HashSet<String>, String> {
    // One snapshot is both faster and more reliable than `net use X:` per
    // candidate: querying a disconnected remembered letter can make Windows
    // attempt a reconnect before it answers. Drive-letter tokens themselves
    // are stable even when the surrounding output is localized.
    //
    // `net use` is scoped to the caller's logon token. In particular, a node
    // launched elevated (or by the service) can see a different mapping table
    // than Explorer. Union it with the signed-in user's persistent Network
    // keys so an offline or disconnected desktop mapping is still occupied.
    let output = crate::child_process::command("net.exe")
        .arg("use")
        .output()
        .await
        .map_err(|error| format!("couldn't inspect Windows drive mappings: {error}"))?;
    if !output.status.success() {
        return Err("Windows couldn't list its existing drive mappings".into());
    }
    let mut mounts = String::from_utf8_lossy(&output.stdout)
        .split_whitespace()
        .filter(|token| {
            token.len() == 2
                && token.as_bytes()[0].is_ascii_alphabetic()
                && token.as_bytes()[1] == b':'
        })
        .map(str::to_ascii_uppercase)
        .collect::<std::collections::HashSet<_>>();
    mounts.extend(remembered_network_registry_mounts().await?);
    Ok(mounts)
}

#[cfg(windows)]
fn parse_network_registry_mounts(bytes: &[u8]) -> std::collections::HashSet<String> {
    String::from_utf8_lossy(bytes)
        .lines()
        .filter_map(|line| {
            let mut parts = line.trim().rsplit('\\');
            let letter = parts.next()?;
            let parent = parts.next()?;
            (parent.eq_ignore_ascii_case("Network")
                && letter.len() == 1
                && letter.as_bytes()[0].is_ascii_alphabetic())
            .then(|| format!("{}:", letter.to_ascii_uppercase()))
        })
        .collect()
}

#[cfg(windows)]
async fn remembered_network_registry_mounts() -> Result<std::collections::HashSet<String>, String> {
    let root = drive_registry_root()?;
    let base = format!(r"{root}\Network");
    let output = crate::child_process::command("reg.exe")
        .args(["query", &base])
        .output()
        .await
        .map_err(|error| format!("couldn't inspect remembered Windows drive mappings: {error}"))?;
    if output.status.success() {
        return Ok(parse_network_registry_mounts(&output.stdout));
    }

    // A missing Network key is the ordinary no-persistent-mappings case.
    // Prove the selected user hive itself is readable before treating it as
    // empty; otherwise fail closed instead of risking somebody else's letter.
    let root_query = crate::child_process::command("reg.exe")
        .args(["query", &root])
        .output()
        .await
        .map_err(|error| format!("couldn't inspect the signed-in user's registry: {error}"))?;
    if root_query.status.success() {
        Ok(std::collections::HashSet::new())
    } else {
        Err("Windows couldn't inspect the signed-in user's remembered drive mappings".into())
    }
}
#[cfg(windows)]
fn drive_letter_assigned(mount: &str, logical_drives: u32) -> bool {
    drive_letter_bit(mount).is_some_and(|bit| logical_drives & bit != 0)
}

#[cfg(windows)]
async fn reclaim_stale_owned_mount(mount: &str) -> Result<(), String> {
    let letter = mount.trim_end_matches(':');
    let marker = format!(
        r"{}\Software\AllMyStuff\MappedDrives\{letter}",
        drive_registry_root()?
    );
    let marker_query = crate::child_process::command("reg.exe")
        .args(["query", &marker])
        .output()
        .await
        .map_err(|error| format!("couldn't inspect the AllMyStuff drive lease: {error}"))?;
    if !marker_query.status.success() {
        return Ok(()); // not ours: ordinary availability checks decide
    }
    let Some(port) = parse_registry_dword(&marker_query.stdout).and_then(|p| u16::try_from(p).ok())
    else {
        clear_unowned_native_metadata(mount, None).await?;
        return Ok(());
    };
    if !wait_for_stale_mount_identity(mount, port).await? {
        tracing::warn!(
            "preserving {mount}: its stale AllMyStuff marker does not match the current mapping"
        );
        clear_unowned_native_metadata(mount, Some(port)).await?;
        return Ok(());
    }
    tracing::info!("reclaiming stale AllMyStuff drive mapping {mount}");
    release_native_mount_if_owned(mount, port).await?;

    // The Windows redirector may release a disconnected mapping slightly
    // after `net use /delete` returns. Wait for the provider's own listing,
    // not a fixed sleep, so reconnects are both fast and deterministic.
    for _ in 0..30 {
        if !windows_mount_is_assigned(mount).await? {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }

    Err(format!(
        "Windows is still releasing {mount}; AllMyStuff will retry"
    ))
}
#[cfg(windows)]
async fn wait_for_stale_mount_identity(mount: &str, port: u16) -> Result<bool, String> {
    // A newly launched process can observe the letter before Windows exposes
    // the corresponding WebDAV DOS-device target in its logon namespace.
    // Retry only while recovering a private stale lease; ordinary startup and
    // drive selection never poll. A different endpoint never passes the exact
    // port match, and loses only our stale marker after this bounded window.
    for attempt in 0..20 {
        if native_mount_matches_port(mount, port).await? {
            return Ok(true);
        }
        if !windows_mount_is_assigned(mount).await? {
            return Ok(false);
        }
        if attempt < 19 {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    Ok(false)
}

#[cfg(windows)]
async fn windows_mount_is_assigned(mount: &str) -> Result<bool, String> {
    let bit =
        drive_letter_bit(mount).ok_or_else(|| format!("{mount} is not a Windows drive letter"))?;
    let logical = windows_logical_drive_mask()?
        | crate::win_privilege::interactive_user_logical_drive_mask()?;
    Ok(logical & bit != 0
        || remembered_network_mounts()
            .await?
            .contains(&mount.to_ascii_uppercase()))
}

#[cfg(windows)]
async fn remove_known_native_mount(mount: &str) -> Result<(), String> {
    let mount = normalize_requested_mount(mount)?
        .ok_or_else(|| "the saved drive mapping has no drive letter".to_string())?;
    let letter = mount.trim_end_matches(':');
    let marker = format!(
        r"{}\Software\AllMyStuff\MappedDrives\{letter}",
        drive_registry_root()?
    );
    let port = crate::child_process::command("reg.exe")
        .args(["query", &marker, "/v", "Port"])
        .output()
        .await
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| parse_registry_dword(&output.stdout))
        .and_then(|port| u16::try_from(port).ok());
    let Some(port) = port else {
        clear_unowned_native_metadata(&mount, None).await?;
        return Ok(());
    };
    if release_native_mount_if_owned(&mount, port).await? {
        tracing::info!("removed saved AllMyStuff drive mapping {mount}");
    } else {
        tracing::warn!(
            "preserved {mount}: the saved AllMyStuff relationship no longer owns its current mapping"
        );
    }
    Ok(())
}

#[cfg(windows)]
fn windows_endpoint_matches_port(remote: &str, port: u16) -> bool {
    let expected = format!(r"\\localhost@{port}\DavWWWRoot");
    remote
        .trim()
        .trim_end_matches(['\\', '/'])
        .eq_ignore_ascii_case(&expected)
}

#[cfg(windows)]
fn windows_mapping_output_remote(bytes: &[u8]) -> Option<String> {
    String::from_utf8_lossy(bytes)
        .split_whitespace()
        .find(|token| token.starts_with(r"\\"))
        .map(|token| token.trim_end_matches(['\\', '/']).to_string())
}

#[cfg(windows)]
fn windows_mapping_output_matches_port(bytes: &[u8], port: u16) -> bool {
    windows_mapping_output_remote(bytes)
        .is_some_and(|remote| windows_endpoint_matches_port(&remote, port))
}

#[cfg(windows)]
async fn windows_mount_ownership(mount: &str, port: u16) -> Result<(bool, bool), String> {
    let output = crate::child_process::command("net.exe")
        .args(["use", mount])
        .output()
        .await
        .map_err(|error| format!("couldn't inspect Windows drive mapping {mount}: {error}"))?;
    let current = (output.status.success()
        && windows_mapping_output_matches_port(&output.stdout, port))
        || windows_dos_device_targets_match_port(
            &crate::win_privilege::dos_device_targets(mount)?,
            port,
        );
    let interactive = crate::win_privilege::interactive_user_network_mapping(mount)?
        .is_some_and(|remote| windows_endpoint_matches_port(&remote, port))
        || windows_dos_device_targets_match_port(
            &crate::win_privilege::interactive_user_dos_device_targets(mount)?,
            port,
        );
    Ok((current, interactive))
}

#[cfg(windows)]
fn windows_dos_device_targets_match_port(targets: &[String], port: u16) -> bool {
    let endpoint = format!(r"\localhost@{port}\davwwwroot");
    targets.iter().any(|target| {
        target
            .replace('/', "\\")
            .to_ascii_lowercase()
            .contains(&endpoint)
    })
}

#[cfg(windows)]
async fn native_mount_matches_port(mount: &str, port: u16) -> Result<bool, String> {
    let (current, interactive) = windows_mount_ownership(mount, port).await?;
    Ok(current || interactive)
}

#[cfg(target_os = "macos")]
async fn native_mount_matches_port(mount: &str, port: u16) -> Result<bool, String> {
    let output = crate::child_process::command("/sbin/mount")
        .output()
        .await
        .map_err(|error| format!("couldn't inspect macOS mounts: {error}"))?;
    if !output.status.success() {
        return Err("macOS couldn't list its mounted filesystems".into());
    }
    let endpoint = format!("http://127.0.0.1:{port}/");
    let marker = format!(" on {mount} (");
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .any(|line| line.contains(&endpoint) && line.contains(&marker)))
}

#[cfg(target_os = "linux")]
async fn native_mount_matches_port(mount: &str, port: u16) -> Result<bool, String> {
    let mounts = std::fs::read_to_string("/proc/self/mountinfo")
        .map_err(|error| format!("couldn't inspect Linux mounts: {error}"))?;
    Ok(linux_drive_mount::owns_mount(
        &mounts,
        Path::new(mount),
        port,
    ))
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
async fn native_mount_matches_port(_mount: &str, _port: u16) -> Result<bool, String> {
    Ok(false)
}

#[cfg(windows)]
async fn release_native_mount_if_owned(mount: &str, port: u16) -> Result<bool, String> {
    let (current_owned, interactive_seen) = windows_mount_ownership(mount, port).await?;
    let interactive_owned = if interactive_seen {
        // Reconfirm immediately before touching letter-scoped Explorer state.
        // If another process won a remap race, its different endpoint wins.
        crate::win_privilege::interactive_user_network_mapping(mount)?
            .is_some_and(|remote| windows_endpoint_matches_port(&remote, port))
    } else {
        false
    };
    if !current_owned && !interactive_owned {
        // An assigned-but-unresolved letter is ambiguous during Windows
        // logon/process teardown. Keep the private lease so the next startup
        // can prove the exact endpoint and recover it; never erase the only
        // ownership proof while the OS still reports the letter in use.
        if windows_mount_is_assigned(mount).await? {
            tracing::debug!("retaining unresolved AllMyStuff drive lease for {mount}");
            return Ok(false);
        }
        clear_unowned_native_metadata(mount, Some(port)).await?;
        let _ = forget_native_mount(mount);
        return Ok(false);
    }

    if interactive_owned {
        clear_owned_native_display(mount, Some(port)).await?;
    }
    if current_owned {
        unmount_native(mount).await?;
    }
    if interactive_owned {
        // net.exe may have removed the same mapping when both calls see one
        // logon namespace. The helper rechecks the exact endpoint while
        // impersonating Explorer and narrows the letter-reuse race around the
        // cancellation itself.
        let remote = format!(r"\\localhost@{port}\DavWWWRoot");
        crate::win_privilege::disconnect_interactive_user_network_mapping_if_matches(
            mount, &remote,
        )?;
    }

    // WNetCancelConnection2 can report success before WebClient removes the
    // DOS-device letter. Do not discard the private ownership lease until the
    // union of the service and Explorer namespaces proves the letter is free.
    // If it stays assigned (including an ambiguous or newly foreign mapping),
    // preserving the marker lets bounded startup recovery re-prove identity;
    // it is much safer than consuming another drive letter on every restart.
    for attempt in 0..30 {
        if !windows_mount_is_assigned(mount).await? {
            clear_owned_native_mount_history(port).await;
            clear_native_lease_marker(mount, Some(port)).await?;
            forget_native_mount(mount)?;
            return Ok(true);
        }
        if attempt < 29 {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    Err(format!(
        "Windows is still releasing {mount}; its AllMyStuff ownership lease was retained"
    ))
}

#[cfg(not(windows))]
async fn release_native_mount_if_owned(mount: &str, port: u16) -> Result<bool, String> {
    if !native_mount_matches_port(mount, port).await? {
        clear_unowned_native_metadata(mount, Some(port)).await?;
        let _ = forget_native_mount(mount);
        #[cfg(target_os = "linux")]
        linux_drive_mount::forget_lease(Path::new(mount), port);
        return Ok(false);
    }
    #[cfg(target_os = "linux")]
    linux_drive_mount::unmount_owned(Path::new(mount), port).await?;
    #[cfg(not(target_os = "linux"))]
    unmount_native(mount).await?;
    clear_native_label(mount, Some(port)).await?;
    forget_native_mount(mount)?;
    #[cfg(target_os = "linux")]
    linux_drive_mount::forget_lease(Path::new(mount), port);
    Ok(true)
}

async fn wait_for_route(mesh: &Arc<Mesh>, route: &str) -> Result<(), String> {
    // Accept and Storage media use separate mesh deliveries. The local route
    // is active before the source necessarily processes its Accept; letting
    // Windows issue the first DAV request in that gap makes the source drop it
    // and the redirector sit on a 30-second retry. Prove the scoped file plane
    // answers first, using the same Stat request Windows is about to make.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(15);
    while tokio::time::Instant::now() < deadline {
        let req = mesh.next_file_request_id();
        let probe = FileEvent::Stat {
            req,
            path: String::new(),
        };
        if mesh
            .drive_file_request_timeout(route, probe, Duration::from_secs(1))
            .await
            .is_ok()
        {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Err("the source accepted the drive but its file connection never became ready".into())
}

#[cfg(target_os = "macos")]
fn command_result(output: std::process::Output, context: String) -> Result<(), String> {
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let detail = if !stderr.is_empty() { stderr } else { stdout };
    if detail.is_empty() {
        Err(context)
    } else {
        Err(format!("{context}: {detail}"))
    }
}

#[cfg(target_os = "linux")]
async fn native_mount_is_active(mount: &str) -> Result<bool, String> {
    let mounts = std::fs::read_to_string("/proc/self/mountinfo")
        .map_err(|error| format!("couldn't inspect Linux mounts: {error}"))?;
    Ok(linux_drive_mount::is_mounted(&mounts, Path::new(mount)))
}

#[cfg(target_os = "macos")]
async fn native_mount_is_active(mount: &str) -> Result<bool, String> {
    let output = crate::child_process::command("/sbin/mount")
        .output()
        .await
        .map_err(|error| format!("couldn't inspect macOS mounts: {error}"))?;
    if !output.status.success() {
        return Err("macOS couldn't list its mounted filesystems".into());
    }
    let marker = format!(" on {mount} (");
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .any(|line| line.contains(&marker)))
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn native_mount_lease_path() -> Option<PathBuf> {
    allmystuff_protocol::myownmesh_state_dir().map(|dir| dir.join("allmystuff-native-mounts.json"))
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
static NATIVE_MOUNT_LEASE_LOCK: std::sync::LazyLock<Mutex<()>> =
    std::sync::LazyLock::new(|| Mutex::new(()));

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn load_native_mount_leases() -> Vec<NativeDriveInfo> {
    native_mount_lease_path()
        .map(|path| crate::persist::load_json(&path))
        .unwrap_or_default()
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn save_native_mount_leases(leases: &[NativeDriveInfo]) -> Result<(), String> {
    let path = native_mount_lease_path()
        .ok_or_else(|| "couldn't find the AllMyStuff state folder".to_string())?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("couldn't create the state folder: {error}"))?;
    }
    let json = serde_json::to_vec_pretty(leases)
        .map_err(|error| format!("couldn't encode native mount leases: {error}"))?;
    crate::persist::write_atomic(&path, &json)
        .map_err(|error| format!("couldn't save native mount leases: {error}"))
}

#[cfg(target_os = "macos")]
fn remember_native_mount(info: &NativeDriveInfo) -> Result<(), String> {
    let _guard = NATIVE_MOUNT_LEASE_LOCK.lock();
    let mut leases = load_native_mount_leases();
    leases.retain(|lease| lease.mount != info.mount && lease.route != info.route);
    leases.push(info.clone());
    save_native_mount_leases(&leases)
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn forget_native_mount(mount: &str) -> Result<(), String> {
    let _guard = NATIVE_MOUNT_LEASE_LOCK.lock();
    let mut leases = load_native_mount_leases();
    leases.retain(|lease| lease.mount != mount);
    save_native_mount_leases(&leases)
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn remember_native_mount(_info: &NativeDriveInfo) -> Result<(), String> {
    Ok(())
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn forget_native_mount(_mount: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
async fn remove_known_native_mount(mount: &str) -> Result<(), String> {
    let Some(lease) = load_native_mount_leases()
        .iter()
        .find(|lease| lease.mount == mount)
        .cloned()
    else {
        return Ok(());
    };
    release_native_mount_if_owned(mount, lease.port)
        .await
        .map(|_| ())
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
async fn remove_known_native_mount(_mount: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(all(windows, test))]
fn windows_webdav_remote(url: &str) -> Result<String, String> {
    let port = url
        .strip_prefix("http://localhost:")
        .and_then(|rest| rest.strip_suffix('/'))
        .and_then(|port| port.parse::<u16>().ok())
        .ok_or_else(|| format!("invalid local AllMyStuff WebDAV address: {url}"))?;
    Ok(format!(r"\\localhost@{port}\DavWWWRoot"))
}

#[cfg(target_os = "macos")]
async fn mount_native(mount: &str, url: &str, label: &str) -> Result<(), String> {
    let output = crate::child_process::command("/sbin/mount_webdav")
        .args(["-S", "-v", label, url, mount])
        .output()
        .await
        .map_err(|error| format!("couldn't launch macOS drive mounting: {error}"))?;
    command_result(
        output,
        format!("macOS couldn't mount the remote drive at {mount}"),
    )
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
async fn mount_native(_mount: &str, _url: &str, _label: &str) -> Result<(), String> {
    Err("native drive mounting is not available on this operating system".into())
}

#[cfg(windows)]
async fn unmount_native(mount: &str) -> Result<(), String> {
    let output = crate::child_process::command("net.exe")
        .args(["use", mount, "/delete", "/y"])
        .output()
        .await
        .map_err(|error| format!("couldn't launch Windows drive unmapping: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
    }
}

#[cfg(target_os = "macos")]
async fn unmount_native(mount: &str) -> Result<(), String> {
    if native_mount_is_active(mount).await? {
        let output = crate::child_process::command("/sbin/umount")
            .arg(mount)
            .output()
            .await
            .map_err(|error| format!("couldn't launch drive unmounting: {error}"))?;
        command_result(output, format!("couldn't unmount {mount}"))?;
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
async fn unmount_native(_mount: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "macos")]
async fn label_native(_mount: &str, _label: &str, _route: &str, _port: u16) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
async fn clear_native_lease_marker(mount: &str, port: Option<u16>) -> Result<(), String> {
    let letter = mount.trim_end_matches(':');
    let root = drive_registry_root()?;
    let marker = format!(r"{root}\Software\AllMyStuff\MappedDrives\{letter}");
    if let Some(port) = port {
        let mount_point_key = format!(
            r"{root}\Software\Microsoft\Windows\CurrentVersion\Explorer\MountPoints2\##localhost@{port}#DavWWWRoot"
        );
        // Leave Explorer's mount history intact; remove only our label.
        let _ = crate::child_process::command("reg.exe")
            .args(["delete", &mount_point_key, "/v", "_LabelFromReg", "/f"])
            .output()
            .await;
    }
    let _ = crate::child_process::command("reg.exe")
        .args(["delete", &marker, "/f"])
        .output()
        .await;
    Ok(())
}

#[cfg(windows)]
async fn clear_owned_native_mount_history(port: u16) {
    let Ok(root) = drive_registry_root() else {
        return;
    };
    let mount_point_key = format!(
        r"{root}\Software\Microsoft\Windows\CurrentVersion\Explorer\MountPoints2\##localhost@{port}#DavWWWRoot"
    );
    // This endpoint was proven to be ours and both Windows mapping namespaces
    // are now free. Remove its shell history too; retaining it makes Explorer
    // accumulate bare DavWWWRoot (\\localhost@port) network locations.
    let _ = crate::child_process::command("reg.exe")
        .args(["delete", &mount_point_key, "/f"])
        .output()
        .await;
}

#[cfg(not(windows))]
async fn clear_native_lease_marker(_mount: &str, _port: Option<u16>) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
async fn clear_owned_native_display(mount: &str, port: Option<u16>) -> Result<(), String> {
    let letter = mount.trim_end_matches(':');
    let root = drive_registry_root()?;
    let drive_icon_key = format!(
        r"{root}\Software\Microsoft\Windows\CurrentVersion\Explorer\DriveIcons\{letter}\DefaultLabel"
    );
    // The current mapping has already been proven to be ours. Remove
    // letter-scoped display state before unmapping so another process cannot
    // reuse the letter in the gap and then lose its own registry values.
    let network_key = format!(r"{root}\Network\{letter}");
    let _ = crate::child_process::command("reg.exe")
        .args(["delete", &network_key, "/f"])
        .output()
        .await;
    let _ = crate::child_process::command("reg.exe")
        .args(["delete", &drive_icon_key, "/f"])
        .output()
        .await;
    if let Some(port) = port {
        let mount_point_key = format!(
            r"{root}\Software\Microsoft\Windows\CurrentVersion\Explorer\MountPoints2\##localhost@{port}#DavWWWRoot"
        );
        let _ = crate::child_process::command("reg.exe")
            .args(["delete", &mount_point_key, "/v", "_LabelFromReg", "/f"])
            .output()
            .await;
    }
    Ok(())
}

#[cfg(windows)]
async fn clear_native_label(mount: &str, port: Option<u16>) -> Result<(), String> {
    clear_owned_native_display(mount, port).await?;
    clear_native_lease_marker(mount, port).await?;
    refresh_explorer_drive_labels().await;
    Ok(())
}

#[cfg(not(windows))]
async fn clear_native_label(_mount: &str, _port: Option<u16>) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
async fn clear_unowned_native_metadata(mount: &str, port: Option<u16>) -> Result<(), String> {
    // If the letter is now assigned, only our private marker and endpoint
    // label are safe to remove. Network and DriveIcons state may belong to
    // the current owner. A free letter cannot contain live third-party state.
    let logical_assigned = match windows_logical_drive_mask() {
        Ok(mask) => drive_letter_bit(mount).is_none_or(|bit| mask & bit != 0),
        Err(_) => true,
    };
    let interactive_assigned = match crate::win_privilege::interactive_user_logical_drive_mask() {
        Ok(mask) => drive_letter_bit(mount).is_none_or(|bit| mask & bit != 0),
        Err(_) => true,
    };
    let remembered_assigned = remembered_network_mounts()
        .await
        .map(|mounts| mounts.contains(&mount.to_ascii_uppercase()))
        .unwrap_or(true);
    let assigned = logical_assigned || interactive_assigned || remembered_assigned;
    if assigned {
        clear_native_lease_marker(mount, port).await
    } else {
        clear_native_label(mount, port).await
    }
}

#[cfg(not(windows))]
async fn clear_unowned_native_metadata(mount: &str, port: Option<u16>) -> Result<(), String> {
    clear_native_lease_marker(mount, port).await
}

#[cfg(windows)]
async fn refresh_explorer_drive_labels() {
    // Ask Explorer to re-read DriveIcons now; otherwise an already-open This
    // PC window can retain the transport name until its next manual refresh.
    let _ = crate::child_process::command("ie4uinit.exe")
        .arg("-show")
        .output()
        .await;
}

#[cfg(windows)]
async fn cleanup_stale_native_mounts() {
    let Ok(root) = drive_registry_root() else {
        tracing::warn!("couldn't select the signed-in user's drive registry hive");
        return;
    };
    let base = format!(r"{root}\Software\AllMyStuff\MappedDrives");
    let Ok(output) = crate::child_process::command("reg.exe")
        .args(["query", &base])
        .output()
        .await
    else {
        return;
    };
    if !output.status.success() {
        return;
    }
    let letters = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| line.trim().rsplit('\\').next())
        .filter(|part| part.len() == 1 && part.as_bytes()[0].is_ascii_alphabetic())
        .map(str::to_ascii_uppercase)
        .collect::<Vec<_>>();
    for letter in letters {
        let mount = format!("{letter}:");
        let marker = format!(r"{base}\{letter}");
        let port = crate::child_process::command("reg.exe")
            .args(["query", &marker, "/v", "Port"])
            .output()
            .await
            .ok()
            .filter(|output| output.status.success())
            .and_then(|output| parse_registry_dword(&output.stdout))
            .and_then(|port| u16::try_from(port).ok());
        let result = match port {
            Some(_) => reclaim_stale_owned_mount(&mount).await,
            None => clear_unowned_native_metadata(&mount, None).await,
        };
        if let Err(error) = result {
            tracing::warn!("couldn't clean stale AllMyStuff drive mapping {mount}: {error}");
        }
    }
}

#[cfg(windows)]
fn parse_registry_dword(bytes: &[u8]) -> Option<u32> {
    String::from_utf8_lossy(bytes)
        .split_whitespace()
        .find_map(|part| part.strip_prefix("0x"))
        .and_then(|hex| u32::from_str_radix(hex, 16).ok())
}

/// Registry root for per-user drive state. The Windows service launches the
/// node in the interactive session but retains its LocalSystem token, so HKCU
/// is the service account rather than the Explorer user's hive. The service
/// already supplies that user's SID for IPC ACLs; use the same SID explicitly
/// for drive leases and Explorer labels.
#[cfg(any(windows, test))]
fn registry_root_for_client(client_sid: Option<&str>) -> Result<String, String> {
    let Some(sid) = client_sid else {
        return Ok("HKCU".into());
    };
    let valid = sid.starts_with("S-1-")
        && sid
            .split('-')
            .skip(2)
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()));
    if !valid {
        return Err("refusing invalid ALLMYSTUFF_CLIENT_SID value".into());
    }
    Ok(format!(r"HKU\{sid}"))
}

#[cfg(windows)]
fn drive_registry_root() -> Result<String, String> {
    let sid = std::env::var("ALLMYSTUFF_CLIENT_SID").ok();
    registry_root_for_client(sid.as_deref())
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
async fn cleanup_stale_native_mounts() {
    let leases = load_native_mount_leases();
    if leases.is_empty() {
        return;
    }
    let mut retained = Vec::new();
    for lease in leases {
        tracing::info!("cleaning stale AllMyStuff drive mount {}", lease.mount);
        if let Err(error) = release_native_mount_if_owned(&lease.mount, lease.port).await {
            tracing::warn!(
                "couldn't clean stale native drive mount {}: {error}",
                lease.mount
            );
            retained.push(lease);
        }
    }
    if let Err(error) = save_native_mount_leases(&retained) {
        tracing::warn!("couldn't update native drive lease cleanup: {error}");
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
async fn cleanup_stale_native_mounts() {}

#[derive(Clone)]
pub struct RemoteDavFs {
    mesh: Arc<Mesh>,
    route: String,
}

impl RemoteDavFs {
    pub fn new(mesh: Arc<Mesh>, route: impl Into<String>) -> Self {
        Self {
            mesh,
            route: route.into(),
        }
    }

    fn path(path: &DavPath) -> String {
        path.as_pathbuf().to_string_lossy().replace('\\', "/")
    }

    async fn request(&self, make: impl FnOnce(u64) -> FileEvent) -> FsResult<Vec<FileEvent>> {
        let req = self.mesh.next_file_request_id();
        let started = Instant::now();
        let result = self.mesh.drive_file_request(&self.route, make(req)).await;
        if started.elapsed() >= Duration::from_millis(250) {
            tracing::debug!(
                "native drive request {req} on {} took {:?}",
                self.route,
                started.elapsed()
            );
        }
        result.map_err(|reason| map_remote_error(&reason))
    }

    async fn stat(&self, path: String) -> FsResult<RemoteMeta> {
        let events = self.request(|req| FileEvent::Stat { req, path }).await?;
        match events.into_iter().next() {
            Some(FileEvent::Metadata { entry, .. }) => Ok(RemoteMeta(entry)),
            Some(FileEvent::Err { reason, .. }) => Err(map_remote_error(&reason)),
            _ => Err(FsError::GeneralFailure),
        }
    }

    async fn mutate(&self, make: impl FnOnce(u64) -> FileEvent) -> FsResult<()> {
        match self.request(make).await?.into_iter().next() {
            Some(FileEvent::Ok { .. }) => Ok(()),
            Some(FileEvent::Err { reason, .. }) => Err(map_remote_error(&reason)),
            _ => Err(FsError::GeneralFailure),
        }
    }
}

impl DavFileSystem for RemoteDavFs {
    fn get_quota(&self) -> FsFuture<'_, (u64, Option<u64>)> {
        async move {
            let events = self.request(|req| FileEvent::Quota { req }).await?;
            match events.into_iter().next() {
                Some(FileEvent::QuotaInfo { used, total, .. }) => {
                    tracing::debug!(
                        route = %self.route,
                        used_bytes = used,
                        total_bytes = total,
                        available_bytes = total.saturating_sub(used),
                        "native filesystem capacity response"
                    );
                    Ok((used, Some(total)))
                }
                Some(FileEvent::Err { reason, .. }) => Err(map_remote_error(&reason)),
                _ => Err(FsError::GeneralFailure),
            }
        }
        .boxed()
    }

    fn open<'a>(
        &'a self,
        path: &'a DavPath,
        options: OpenOptions,
    ) -> FsFuture<'a, Box<dyn DavFile>> {
        let path = Self::path(path);
        async move {
            let current = self.stat(path.clone()).await;
            if options.create_new && current.is_ok() {
                return Err(FsError::Exists);
            }
            let size = match current {
                Ok(meta) if meta.is_dir() => return Err(FsError::Forbidden),
                Ok(meta) => meta.len(),
                Err(FsError::NotFound) if options.create || options.create_new => {
                    self.mutate(|req| FileEvent::WriteRange {
                        req,
                        path: path.clone(),
                        offset: 0,
                        data: Vec::new(),
                        truncate: true,
                    })
                    .await?;
                    0
                }
                Err(error) => return Err(error),
            };
            let size = if options.truncate {
                self.mutate(|req| FileEvent::WriteRange {
                    req,
                    path: path.clone(),
                    offset: 0,
                    data: Vec::new(),
                    truncate: true,
                })
                .await?;
                0
            } else {
                size
            };
            Ok(Box::new(RemoteFile {
                fs: self.clone(),
                path,
                pos: if options.append { size } else { 0 },
                size,
                append: options.append,
            }) as Box<dyn DavFile>)
        }
        .boxed()
    }

    fn read_dir<'a>(
        &'a self,
        path: &'a DavPath,
        _meta: ReadDirMeta,
    ) -> FsFuture<'a, FsStream<Box<dyn DavDirEntry>>> {
        let path = Self::path(path);
        async move {
            let events = self
                .request(|req| FileEvent::List {
                    req,
                    path,
                    cursor: None,
                    limit: None,
                })
                .await?;
            match events.into_iter().next() {
                Some(FileEvent::Entries { entries, .. }) => {
                    let entries: Vec<Box<dyn DavDirEntry>> = entries
                        .into_iter()
                        .map(|entry| Box::new(RemoteDirEntry(entry)) as Box<dyn DavDirEntry>)
                        .collect();
                    Ok(Box::pin(futures_util::stream::iter(entries).map(Ok))
                        as FsStream<Box<dyn DavDirEntry>>)
                }
                Some(FileEvent::Err { reason, .. }) => Err(map_remote_error(&reason)),
                _ => Err(FsError::GeneralFailure),
            }
        }
        .boxed()
    }

    fn metadata<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, Box<dyn DavMetaData>> {
        let path = Self::path(path);
        async move { Ok(Box::new(self.stat(path).await?) as Box<dyn DavMetaData>) }.boxed()
    }

    fn create_dir<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, ()> {
        let path = Self::path(path);
        async move { self.mutate(|req| FileEvent::Mkdir { req, path }).await }.boxed()
    }

    fn remove_dir<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, ()> {
        let path = Self::path(path);
        async move { self.mutate(|req| FileEvent::Delete { req, path }).await }.boxed()
    }

    fn remove_file<'a>(&'a self, path: &'a DavPath) -> FsFuture<'a, ()> {
        self.remove_dir(path)
    }

    fn rename<'a>(&'a self, from: &'a DavPath, to: &'a DavPath) -> FsFuture<'a, ()> {
        let from = Self::path(from);
        let to = Self::path(to);
        async move { self.mutate(|req| FileEvent::Rename { req, from, to }).await }.boxed()
    }
}

#[derive(Clone, Debug)]
struct RemoteMeta(FileEntry);

impl DavMetaData for RemoteMeta {
    fn len(&self) -> u64 {
        self.0.size
    }

    fn modified(&self) -> FsResult<SystemTime> {
        Ok(UNIX_EPOCH + Duration::from_secs(self.0.modified.unwrap_or(0)))
    }

    fn is_dir(&self) -> bool {
        self.0.dir
    }

    fn is_symlink(&self) -> bool {
        self.0.symlink
    }
}

struct RemoteDirEntry(FileEntry);

impl DavDirEntry for RemoteDirEntry {
    fn name(&self) -> Vec<u8> {
        self.0.name.as_bytes().to_vec()
    }

    fn metadata(&'_ self) -> FsFuture<'_, Box<dyn DavMetaData>> {
        future::ready(Ok(
            Box::new(RemoteMeta(self.0.clone())) as Box<dyn DavMetaData>
        ))
        .boxed()
    }
}

struct RemoteFile {
    fs: RemoteDavFs,
    path: String,
    pos: u64,
    size: u64,
    append: bool,
}

impl fmt::Debug for RemoteFile {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("RemoteFile")
            .field("path", &self.path)
            .field("pos", &self.pos)
            .finish()
    }
}

impl DavFile for RemoteFile {
    fn metadata(&'_ mut self) -> FsFuture<'_, Box<dyn DavMetaData>> {
        async move {
            let meta = self.fs.stat(self.path.clone()).await?;
            self.size = meta.len();
            Ok(Box::new(meta) as Box<dyn DavMetaData>)
        }
        .boxed()
    }

    fn write_buf(&'_ mut self, mut buf: Box<dyn Buf + Send>) -> FsFuture<'_, ()> {
        let bytes = buf.copy_to_bytes(buf.remaining());
        self.write_bytes(bytes)
    }

    fn write_bytes(&'_ mut self, bytes: Bytes) -> FsFuture<'_, ()> {
        async move {
            if self.append {
                self.pos = self.size;
            }
            let offset = self.pos;
            let len = bytes.len() as u64;
            self.fs
                .mutate(|req| FileEvent::WriteRange {
                    req,
                    path: self.path.clone(),
                    offset,
                    data: bytes.to_vec(),
                    truncate: false,
                })
                .await?;
            self.pos += len;
            self.size = self.size.max(self.pos);
            Ok(())
        }
        .boxed()
    }

    fn read_bytes(&'_ mut self, count: usize) -> FsFuture<'_, Bytes> {
        async move {
            let events = self
                .fs
                .request(|req| FileEvent::ReadRange {
                    req,
                    path: self.path.clone(),
                    offset: self.pos,
                    len: count as u64,
                })
                .await?;
            let mut out = Vec::new();
            for event in events {
                match event {
                    FileEvent::Chunk { data, total, .. } => {
                        self.size = total;
                        out.extend_from_slice(&data);
                    }
                    FileEvent::Err { reason, .. } => return Err(map_remote_error(&reason)),
                    _ => return Err(FsError::GeneralFailure),
                }
            }
            self.pos += out.len() as u64;
            Ok(Bytes::from(out))
        }
        .boxed()
    }

    fn seek(&'_ mut self, pos: SeekFrom) -> FsFuture<'_, u64> {
        async move {
            let next = match pos {
                SeekFrom::Start(offset) => offset as i128,
                SeekFrom::Current(offset) => self.pos as i128 + offset as i128,
                SeekFrom::End(offset) => self.size as i128 + offset as i128,
            };
            if next < 0 || next > u64::MAX as i128 {
                return Err(FsError::GeneralFailure);
            }
            self.pos = next as u64;
            Ok(self.pos)
        }
        .boxed()
    }

    fn flush(&'_ mut self) -> FsFuture<'_, ()> {
        future::ready(Ok(())).boxed()
    }
}

fn map_remote_error(reason: &str) -> FsError {
    let normalized = reason.to_ascii_lowercase();
    if normalized.contains("not found")
        || normalized.contains("cannot find")
        || normalized.contains("no such")
    {
        tracing::debug!("native drive lookup missed: {reason}");
        FsError::NotFound
    } else if normalized.contains("already") || normalized.contains("exists") {
        tracing::warn!("native drive operation failed: {reason}");
        FsError::Exists
    } else if normalized.contains("denied")
        || normalized.contains("permission")
        || normalized.contains("leaves the mapped")
    {
        tracing::warn!("native drive operation failed: {reason}");
        FsError::Forbidden
    } else {
        tracing::warn!("native drive operation failed: {reason}");
        FsError::GeneralFailure
    }
}

#[cfg(test)]
mod registry_tests {
    use super::registry_root_for_client;

    #[test]
    fn service_drive_state_targets_the_interactive_user_hive() {
        assert_eq!(
            registry_root_for_client(Some("S-1-5-21-1000-2000-3000-1001")).unwrap(),
            r"HKU\S-1-5-21-1000-2000-3000-1001"
        );
        assert_eq!(registry_root_for_client(None).unwrap(), "HKCU");
    }

    #[test]
    fn service_client_sid_cannot_inject_a_registry_path() {
        assert!(registry_root_for_client(Some(r"S-1-5-21\Software")).is_err());
        assert!(registry_root_for_client(Some("not-a-sid")).is_err());
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::{
        drive_letter_assigned, mount_available, normalize_requested_mount,
        parse_network_registry_mounts, parse_registry_dword, select_windows_mount,
        windows_dos_device_targets_match_port, windows_mapping_output_matches_port,
        windows_webdav_remote,
    };
    use std::collections::HashSet;

    #[test]
    fn parses_allmystuff_drive_marker_port() {
        let output = b"    Port    REG_DWORD    0xf05d\r\n";
        assert_eq!(parse_registry_dword(output), Some(61_533));
    }

    #[test]
    fn dos_device_identity_recovers_a_disconnected_webdav_mapping() {
        let targets = vec![
            r"\Device\WebDavRedirector\;R:0000000000001234\localhost@63229\DavWWWRoot".to_string(),
        ];
        assert!(windows_dos_device_targets_match_port(&targets, 63_229));
        assert!(!windows_dos_device_targets_match_port(&targets, 63_230));
    }

    #[test]
    fn local_webdav_url_becomes_the_windows_redirector_endpoint() {
        assert_eq!(
            windows_webdav_remote("http://localhost:64895/").unwrap(),
            r"\\localhost@64895\DavWWWRoot"
        );
        assert!(windows_webdav_remote("http://server:64895/").is_err());
    }
    #[test]

    fn requested_drive_letters_are_canonical_and_strict() {
        assert_eq!(
            normalize_requested_mount(" x:\\").unwrap(),
            Some("X:".into())
        );
        assert_eq!(normalize_requested_mount("").unwrap(), None);
        assert_eq!(normalize_requested_mount(" x ").unwrap(), Some("X:".into()));
        for requested in ["D", "d", "D:", "d:"] {
            assert_eq!(
                normalize_requested_mount(requested).unwrap(),
                Some("D:".into())
            );
        }
        assert!(normalize_requested_mount("/").is_err());
        assert!(normalize_requested_mount("X/folder").is_err());
        assert!(normalize_requested_mount("XX:").is_err());
        assert!(normalize_requested_mount("1:").is_err());
    }

    #[test]
    fn assigned_drive_mask_wins_even_when_the_path_is_inaccessible() {
        let z = 1_u32 << u32::from(b'Z' - b'A');
        assert!(drive_letter_assigned("Z:", z));
        assert!(drive_letter_assigned("z:", z));
        assert!(!drive_letter_assigned("Y:", z));
    }

    #[test]
    fn disconnected_user_mappings_are_parsed_without_localized_status_text() {
        let output = br#"
HKEY_CURRENT_USER\Network\Y
HKEY_USERS\S-1-5-21-1000\Network\p
HKEY_CURRENT_USER\Software\Unrelated\Q
HKEY_CURRENT_USER\Network\TooLong
"#;
        assert_eq!(
            parse_network_registry_mounts(output),
            HashSet::from(["P:".to_string(), "Y:".to_string()])
        );
    }

    #[test]
    fn assigned_and_disconnected_remembered_drives_are_unavailable() {
        let logical = 1_u32 << u32::from(b'X' - b'A');
        let remembered = HashSet::from(["Y:".to_string()]);
        assert!(!mount_available("X:", &remembered, logical));
        assert!(!mount_available("Y:", &remembered, logical));
        assert!(mount_available("W:", &remembered, logical));
        let next = select_windows_mount(Some("Y:".into()), false, |mount| {
            mount_available(mount, &HashSet::from(["Z:".into(), "Y:".into()]), logical)
        })
        .unwrap();
        assert_eq!(next, "W:");
    }

    #[test]
    fn auto_has_no_generically_reserved_letters() {
        for free in b'A'..=b'Z' {
            let available = format!("{}:", char::from(free));
            assert_eq!(
                select_windows_mount(None, false, |mount| mount == available).unwrap(),
                available
            );
        }
        assert_eq!(select_windows_mount(None, false, |_| true).unwrap(), "Z:");
        assert!(select_windows_mount(None, false, |_| false).is_err());
    }

    #[test]
    fn only_automatic_and_legacy_choices_can_relocate() {
        let exact = select_windows_mount(Some("Z:".into()), true, |mount| mount == "Z:").unwrap();
        assert_eq!(exact, "Z:");

        let mut checked = Vec::new();
        let occupied = select_windows_mount(Some("Z:".into()), true, |mount| {
            checked.push(mount.to_string());
            mount == "Y:"
        })
        .unwrap_err();
        assert!(occupied.contains("Z: is already assigned"));
        assert_eq!(checked, ["Z:"]);

        checked.clear();
        let relocated = select_windows_mount(Some("Z:".into()), false, |mount| {
            checked.push(mount.to_string());
            mount == "Y:"
        })
        .unwrap();
        assert_eq!(relocated, "Y:");
        assert_eq!(checked, ["Z:", "Y:"]);
    }

    #[test]
    fn ownership_requires_the_recorded_loopback_webdav_endpoint() {
        let ours = br#"Local name Z:
Remote name \\localhost@60488\DavWWWRoot
Status OK"#;
        let theirs = br#"Local name Z:
Remote name \\server\existing-share
Status OK"#;
        assert!(windows_mapping_output_matches_port(ours, 60_488));
        assert!(!windows_mapping_output_matches_port(ours, 50_734));
        assert!(!windows_mapping_output_matches_port(theirs, 60_488));
        assert!(!windows_mapping_output_matches_port(b"", 60_488));
    }
}
