//! Native client registrations are local to this device and installation.
//! The renderer can never supply a program path, command line or working directory.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize, Deserialize)]
pub struct Client {
    path: PathBuf,
    digest: String,
}

fn fingerprint(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|_| "Choose the installed program again.")?;
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("Select a regular program file.".into());
    }
    let mut magic = [0; 4];
    file.read_exact(&mut magic)
        .map_err(|_| "Invalid program.")?;
    let valid = if cfg!(windows) {
        path.extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
            && &magic[..2] == b"MZ"
    } else if cfg!(target_os = "macos") {
        matches!(
            u32::from_be_bytes(magic),
            0xcffaedfe | 0xcafebabe | 0xcafebabf
        )
    } else {
        magic == *b"\x7fELF"
    };
    if !valid {
        return Err("Select a native executable for this platform.".into());
    }
    let mut hash = Sha256::new();
    hash.update(magic);
    std::io::copy(&mut file, &mut hash).map_err(|_| "Could not read the program.")?;
    Ok(format!("{:x}", hash.finalize()))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Service {
    scheme: String,
    port: u16,
}
fn address(scheme: &str, port: u16) -> Result<String, String> {
    if port == 0 || !matches!(scheme, "http" | "https" | "tcp") {
        return Err("Invalid service endpoint.".into());
    }
    Ok(format!("{scheme}://127.0.0.1:{port}"))
}

fn additional_services(services: &[Option<Service>]) -> Result<String, String> {
    if services.len() > 4 {
        return Err("Too many services.".into());
    }
    let urls = services
        .iter()
        .map(|slot| {
            slot.as_ref()
                .map(|s| address(&s.scheme, s.port))
                .transpose()
        })
        .collect::<Result<Vec<_>, _>>()?;
    serde_json::to_string(&urls).map_err(|e| e.to_string())
}

fn program(
    client: &Client,
    port: Option<u16>,
    scheme: Option<&str>,
    route: Option<&str>,
) -> Result<Command, String> {
    if !client.path.is_absolute() || fingerprint(&client.path)? != client.digest {
        return Err("The program has changed. Choose it again before opening.".into());
    }
    let mut command = Command::new(&client.path);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .env_remove("AMS_SERVICE_URLS")
        .env_remove("AMS_SERVICE_URL")
        .env_remove("AMS_APP_LINK");
    if let Some(p) = port {
        command.env("AMS_SERVICE_URL", address(scheme.unwrap_or_default(), p)?);
    }
    if let Some(link) = route {
        if link.is_empty()
            || link.len() > 128
            || link.split('/').count() > 2
            || !link.split('/').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            })
        {
            return Err("Invalid app link.".into());
        }
        command.env("AMS_APP_LINK", link);
    }
    Ok(command)
}

// Only the native picker and the authenticated local CLI can supply this path.
// Never register a program from a renderer argument or an app package.
pub(crate) fn select_program(
    app: &tauri::AppHandle,
    subject: &str,
    path: PathBuf,
    preview: bool,
) -> Result<Client, String> {
    if subject.is_empty() || subject.len() > 16384 || !path.is_absolute() {
        return Err("Invalid installation or path.".into());
    }
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    let client = Client {
        digest: fingerprint(&path)?,
        path,
    };
    if !preview {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("app-clients");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let file = dir.join(format!("{:x}.json", Sha256::digest(subject.as_bytes())));
        let mut next = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
        serde_json::to_writer(&mut next, &client).map_err(|e| e.to_string())?;
        next.persist(file).map_err(|e| e.to_string())?;
    }
    Ok(client)
}

#[tauri::command]
pub async fn local_client(
    app: tauri::AppHandle,
    subject: String,
    action: String,
    port: Option<u16>,
    scheme: Option<String>,
    route: Option<String>,
    expected: Option<String>,
    services: Option<Vec<Option<Service>>>,
) -> Result<Option<Client>, String> {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return Err("Use the desktop app.".into());
    }
    if subject.is_empty() || subject.len() > 16384 {
        return Err("Invalid installation.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app
            .path()
            .app_local_data_dir()
            .map_err(|e| e.to_string())?
            .join("app-clients");
        let file = dir.join(format!("{:x}.json", Sha256::digest(subject.as_bytes())));
        match action.as_str() {
            "choose" => {
                let Some(chosen) = app
                    .dialog()
                    .file()
                    .set_title("Choose a trusted installed program")
                    .blocking_pick_file()
                else {
                    return Ok(None);
                };
                let path = chosen.into_path().map_err(|e| e.to_string())?;
                select_program(&app, &subject, path, false).map(Some)
            }
            "forget" => {
                if file.exists() {
                    fs::remove_file(file).map_err(|e| e.to_string())?;
                }
                Ok(None)
            }
            "read" | "launch" => {
                if action == "read" && !file.exists() {
                    return Ok(None);
                }
                let client: Client = serde_json::from_slice(
                    &fs::read(file).map_err(|_| "Choose the program again.")?,
                )
                .map_err(|_| "Choose the program again.")?;
                if action == "launch" {
                    if Some(&client.digest) != expected.as_ref() {
                        return Err("The selected program changed.".into());
                    }
                    let mut command = program(&client, port, scheme.as_deref(), route.as_deref())?;
                    if let Some(slots) = services {
                        command.env("AMS_SERVICE_URLS", additional_services(&slots)?);
                    }
                    let mut child = command.spawn().map_err(|e| e.to_string())?;
                    std::thread::spawn(move || {
                        let _ = child.wait();
                    });
                }
                Ok(Some(client))
            }
            _ => Err("Unknown client action.".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn extra_services_are_bounded_local_endpoints_in_slot_order() {
        let slots = [
            None,
            Some(Service {
                scheme: "tcp".into(),
                port: 7032,
            }),
        ];
        assert_eq!(
            additional_services(&slots).unwrap(),
            r#"[null,"tcp://127.0.0.1:7032"]"#
        );
        assert!(additional_services(&[None, None, None, None, None]).is_err());
        assert!(additional_services(&[Some(Service {
            scheme: "file".into(),
            port: 33
        })])
        .is_err());
        assert!(additional_services(&[Some(Service {
            scheme: "http".into(),
            port: 0
        })])
        .is_err());
    }

    #[test]
    fn native_client_rejects_scripts_and_changed_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("test.exe");
        fs::write(&path, b"#!/bin/sh").unwrap();
        assert!(fingerprint(&path).is_err());
        let path = std::env::current_exe().unwrap();
        let client = Client {
            path,
            digest: "wrong".into(),
        };
        assert!(program(&client, None, None, None).is_err());
    }
    // Spawn this test executable as a harmless local client. Only the test
    // harness supplies these fixed selectors, never the real launcher.
    #[test]
    fn local_process_receives_service_and_route() {
        const CHILD: &str = "AMS_TEST_NATIVE_ROUTE_CHILD";
        if std::env::var_os(CHILD).is_some() {
            assert_eq!(std::env::var("AMS_APP_LINK").unwrap(), "cue/break");
            assert_eq!(
                std::env::var("AMS_SERVICE_URL").unwrap(),
                "http://127.0.0.1:5489"
            );
            return;
        }
        let path = std::env::current_exe().unwrap();
        let client = Client {
            digest: fingerprint(&path).unwrap(),
            path,
        };
        let result = program(&client, Some(5489), Some("http"), Some("cue/break"))
            .unwrap()
            .args([
                "--exact",
                "app_client::tests::local_process_receives_service_and_route",
            ])
            .env(CHILD, "1")
            .stdout(Stdio::piped())
            .output()
            .unwrap();
        assert!(result.status.success());
        assert!(String::from_utf8_lossy(&result.stdout).contains("1 passed"));
    }
    #[test]
    fn native_client_passes_only_bounded_data_without_arguments() {
        let path = std::env::current_exe().unwrap();
        let client = Client {
            digest: fingerprint(&path).unwrap(),
            path,
        };
        let cmd = program(&client, Some(4321), Some("http"), Some("album/12")).unwrap();
        assert_eq!(cmd.get_args().count(), 0);
        assert!(program(&client, Some(4321), Some("file"), None).is_err());
        assert!(cmd
            .get_envs()
            .any(|(k, v)| k == "AMS_APP_LINK" && v.unwrap() == "album/12"));
        assert!(program(&client, Some(0), Some("http"), None).is_err());
        assert!(program(&client, None, None, Some("../../file")).is_err());
    }
}
