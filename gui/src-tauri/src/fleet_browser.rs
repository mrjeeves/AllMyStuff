//! Only local browsing keeps a profile. Fleet tabs share an off-the-record
//! context until the last tab closes. Remote input is
//! a small allowlist of tab actions. Never accept raw protocol calls, paths,
//! JavaScript, shell commands, file upload or requests to join another profile.
mod personal;
mod pipe;
use pipe::Pipe;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::LazyLock,
};
use tauri::{Manager, State, WebviewWindow};

type Reply = Result<Value, String>;
type Engines = HashMap<String, Engine>;
static ENGINES: LazyLock<parking_lot::Mutex<Engines>> = LazyLock::new(Default::default);
const MAX_TABS: usize = 12;
const MAX_FILE: u64 = 256 * 1024 * 1024;
struct Download {
    name: String,
    ready: bool,
}
struct Tab {
    session: String,
    installation: Option<(String, String)>,
    controller: Option<(String, std::time::Instant)>,
    width: u32,
    height: u32,
}
struct Engine {
    pipe: Pipe,
    context: Option<String>,
    tabs: HashMap<String, Tab>,
    downloads: HashMap<String, Download>,
    staging: tempfile::TempDir,
}
fn text<'a>(v: &'a Value, name: &str) -> Result<&'a str, String> {
    v[name]
        .as_str()
        .ok_or_else(|| "Missing browser field.".to_owned())
}
fn url(v: &Value) -> Result<String, String> {
    let s = text(v, "url")?;
    let u = reqwest::Url::parse(s).map_err(|_| "Enter a web address.")?;
    if s.len() > 4096
        || !matches!(u.scheme(), "http" | "https")
        || u.host().is_none()
        || !u.username().is_empty()
        || u.password().is_some()
        || s.contains('\\')
    {
        return Err("Only HTTP or HTTPS pages without embedded credentials are allowed.".into());
    }
    Ok(u.to_string())
}
fn display_url(raw: &str) -> String {
    if let Ok(mut address) = reqwest::Url::parse(raw) {
        if matches!(address.scheme(), "http" | "https")
            && address.username().is_empty()
            && address.password().is_none()
        {
            address.set_query(None);
            address.set_fragment(None);
            if address.as_str().len() <= 2048 {
                return address.to_string();
            }
        }
    }
    String::new()
}
fn filename(s: &str) -> String {
    let name: String = s
        .chars()
        .take(96)
        .map(|c| {
            if c.is_ascii_alphanumeric() || "_.- ".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let name = name.trim_matches([' ', '.']);
    let ext = name
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if matches!(
        ext.as_str(),
        "jpeg"
            | "jpg"
            | "png"
            | "webp"
            | "gif"
            | "txt"
            | "md"
            | "pdf"
            | "mp4"
            | "webm"
            | "wav"
            | "mp3"
            | "json"
            | "zip"
            | "csv"
    ) {
        format!("Browser-{name}")
    } else {
        format!("Browser-{name}.download")
    }
}
impl Engine {
    fn start(path: Option<&Path>, downloads: bool) -> Result<Self, String> {
        let staging = tempfile::Builder::new()
            .prefix("ams-browser-")
            .tempdir()
            .map_err(|_| "No temporary folder available.")?;
        let temp = staging.path().join("profile");
        let profile = path.unwrap_or(&temp);
        fs::create_dir_all(profile).map_err(|_| "Browser storage unavailable.")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(profile, fs::Permissions::from_mode(0o700))
                .map_err(|_| "Could not protect the browser profile.")?;
        }
        let mut pipe = Pipe::launch(profile)?;
        // A separate data directory keeps this engine away from local accounts.
        // Also use a real incognito context, including for tabs it opens.
        let context = if path.is_none() {
            let created = pipe.call(
                None,
                "Target.createBrowserContext",
                json!({"disposeOnDetach":true}),
            )?;
            Some(text(&created, "browserContextId")?.to_owned())
        } else {
            None
        };
        let mut policy = if downloads {
            json!({"behavior":"allowAndName","downloadPath":staging.path(),"eventsEnabled":true})
        } else {
            json!({"behavior":"deny"})
        };
        if let Some(id) = &context {
            policy["browserContextId"] = json!(id);
        }
        pipe.call(None, "Browser.setDownloadBehavior", policy)?;
        Ok(Self {
            pipe,
            context,
            staging,
            tabs: HashMap::new(),
            downloads: HashMap::new(),
        })
    }
    fn harvest(&mut self) {
        for msg in std::mem::take(&mut self.pipe.events) {
            let p = &msg["params"];
            let Some(guid) = p["guid"].as_str() else {
                continue;
            };
            if uuid::Uuid::parse_str(guid).is_err() || guid.len() != 36 {
                continue;
            }
            if msg["method"] == "Browser.downloadWillBegin" && self.downloads.len() < 16 {
                let name = filename(p["suggestedFilename"].as_str().unwrap_or("file"));
                self.downloads
                    .insert(guid.into(), Download { name, ready: false });
            }
            if !self.downloads.contains_key(guid)
                || p["receivedBytes"].as_f64().unwrap_or_default() > MAX_FILE as f64
                || p["totalBytes"].as_f64().unwrap_or_default() > MAX_FILE as f64
                || p["state"] == "canceled"
            {
                self.downloads.remove(guid);
                if p["state"] == "inProgress" || p["state"].is_null() {
                    let _ = self
                        .pipe
                        .call(None, "Browser.cancelDownload", json!({"guid":guid}));
                }
                let _ = fs::remove_file(self.staging.path().join(guid));
            } else if p["state"] == "completed" {
                if let Some(item) = self.downloads.get_mut(guid) {
                    item.ready = true
                }
            }
        }
    }
    fn save(&mut self, guid: &str, root: &Path) -> Reply {
        let item = self
            .downloads
            .get(guid)
            .filter(|d| d.ready)
            .ok_or("Choose a finished download.")?;
        let source = self.staging.path().join(guid);
        let meta = fs::symlink_metadata(&source).map_err(|_| "Download unavailable.")?;
        if !meta.is_file() || meta.len() > MAX_FILE {
            return Err("File too large or invalid.".into());
        }
        let input = fs::File::open(&source).map_err(|_| "Download unavailable.")?;
        let name = format!("{}-{}", &guid[..8], item.name);
        let dest = root.join(&name);
        let mut output =
            fs::File::create_new(&dest).map_err(|_| "Choose an available Fleetfiles Desktop.")?;
        if std::io::copy(&mut std::io::Read::take(input, MAX_FILE + 1), &mut output).ok()
            != Some(meta.len())
        {
            drop(output);
            let _ = fs::remove_file(dest);
            return Err("Couldn’t finish the download.".into());
        }
        drop(output);
        self.downloads.remove(guid);
        let _ = fs::remove_file(source);
        Ok(json!({"saved":name}))
    }
    fn list(&mut self) -> Reply {
        let mut tabs = Vec::new();
        let raw = self.pipe.call(None, "Target.getTargets", json!({}))?;
        for info in raw["targetInfos"].as_array().ok_or("Cannot read tabs.")? {
            if info["type"] != "page"
                || self
                    .context
                    .as_ref()
                    .is_some_and(|id| info["browserContextId"] != *id)
            {
                continue;
            }
            let id = text(info, "targetId")?;
            let address = display_url(text(info, "url")?);
            if !self.tabs.contains_key(id) {
                // Only follow a popup originating from an existing AMS tab.
                if self.tabs.len() >= MAX_TABS
                    || !info["openerId"]
                        .as_str()
                        .is_some_and(|opener| self.tabs.contains_key(opener))
                {
                    continue;
                }
                self.attach(id)?;
            }
            tabs.push(json!({"id":id,"url":address,"title":info["title"].as_str().unwrap_or_default().chars().take(120).collect::<String>()}));
        }
        self.tabs.retain(|k, _| tabs.iter().any(|t| t["id"] == *k));
        self.harvest();
        let downloads: Vec<_> = self
            .downloads
            .iter()
            .map(|(id, item)| json!({"id":id,"name":item.name,"ready":item.ready}))
            .collect();
        Ok(json!({"tabs":tabs,"downloads":downloads}))
    }
    fn attach(&mut self, id: &str) -> Result<(), String> {
        let reply = self.pipe.call(
            None,
            "Target.attachToTarget",
            json!({"targetId":id,"flatten":true}),
        )?;
        let session = text(&reply, "sessionId")?.to_owned();
        self.tabs.insert(
            id.to_owned(),
            Tab {
                session,
                installation: None,
                controller: None,
                width: 0,
                height: 0,
            },
        );
        Ok(())
    }
    // The tab itself arbitrates direct host use and network callers, including
    // different webviews. A disconnected viewer's lease needs no cleanup RPC.
    fn control(&mut self, viewer: &str, r: &Value, desktop: Option<&Path>) -> Reply {
        if let Some(tab) = r["id"].as_str().and_then(|id| self.tabs.get_mut(id)) {
            let now = std::time::Instant::now();
            if tab
                .controller
                .as_ref()
                .is_some_and(|(owner, end)| owner != viewer && now < *end)
                && r["action"] != "take"
            {
                return Err("Another device is using this tab.".into());
            }
            if r["action"] == "frame" || r["action"] == "take" {
                tab.controller = Some((viewer.to_owned(), now + std::time::Duration::from_secs(6)));
            }
            if r["action"] == "take" {
                return Ok(json!({"ok":true}));
            }
        }
        self.run(r, desktop)
    }
    fn run(&mut self, r: &Value, desktop: Option<&Path>) -> Reply {
        let action = text(r, "action")?;
        if action == "list" {
            return self.list();
        }
        if action == "save" {
            return self.save(text(r, "id")?, desktop.ok_or("Fleetfiles unavailable.")?);
        }
        if action == "new" {
            let address = url(r)?;
            let installation = r["installation"]
                .as_str()
                .filter(|id| !id.is_empty() && id.len() <= 128)
                .map(|id| (id.to_owned(), address.clone()));
            if installation.is_some() {
                self.list()?;
                if let Some((id, _)) = self
                    .tabs
                    .iter()
                    .find(|(_, t)| t.installation == installation)
                {
                    return Ok(json!({"id":id,"resumed":true}));
                }
            }
            if self.tabs.len() >= MAX_TABS {
                return Err("Close a tab first. The limit is 12.".into());
            }
            let mut params = json!({"url":"about:blank"});
            if let Some(context) = &self.context {
                params["browserContextId"] = json!(context);
            }
            let tab = self.pipe.call(None, "Target.createTarget", params)?;
            let id = text(&tab, "targetId")?;
            self.attach(id)?;
            self.tabs.get_mut(id).ok_or("The tab closed.")?.installation = installation;
            let session = &self.tabs[id].session;
            self.pipe
                .call(Some(session), "Page.navigate", json!({"url":address}))?;
            return Ok(json!({"id":id}));
        }
        let id = text(r, "id")?;
        let tab = self
            .tabs
            .get_mut(id)
            .ok_or("That tab closed. Refresh your tabs.")?;
        let session = Some(tab.session.as_str());
        match action {
            "close" => {
                self.pipe
                    .call(None, "Target.closeTarget", json!({"targetId":id}))?;
                self.tabs.remove(id);
            }
            "navigate" => {
                tab.installation = None;
                self.pipe
                    .call(session, "Page.navigate", json!({"url":url(r)?}))?;
            }
            "reload" => {
                self.pipe.call(session, "Page.reload", json!({}))?;
            }
            "back" | "forward" => {
                let h = self
                    .pipe
                    .call(session, "Page.getNavigationHistory", json!({}))?;
                let n = h["currentIndex"].as_i64().unwrap_or_default()
                    + if action == "back" { -1 } else { 1 };
                let entry = h["entries"]
                    .get(n as usize)
                    .and_then(|e| e["id"].as_i64())
                    .ok_or("No further history.")?;
                self.pipe.call(
                    session,
                    "Page.navigateToHistoryEntry",
                    json!({"entryId":entry}),
                )?;
            }
            "frame" => {
                let w = r["width"].as_u64().unwrap_or(960).clamp(320, 1440) as u32;
                let h = r["height"].as_u64().unwrap_or(650).clamp(200, 1080) as u32;
                if (w, h) != (tab.width, tab.height) {
                    self.pipe.call(
                        session,
                        "Emulation.setDeviceMetricsOverride",
                        json!({"width":w,"height":h,"mobile":false,"deviceScaleFactor":1}),
                    )?;
                    (tab.width, tab.height) = (w, h);
                }
                let info = self
                    .pipe
                    .call(None, "Target.getTargetInfo", json!({"targetId":id}))?;
                let page = &info["targetInfo"];
                let url = display_url(text(page, "url")?);
                if url.is_empty() && page["url"] != "about:blank" {
                    return Err("This page requires your system browser.".into());
                }
                let mut data = self.pipe.call(
                    session,
                    "Page.captureScreenshot",
                    json!({"format":"jpeg","quality":62,"captureBeyondViewport":false}),
                )?;
                if text(&data, "data")?.len() > 1_200_000 {
                    return Err("Resize the browser to stream this page.".into());
                }
                data["url"] = json!(url);
                data["title"] = json!(page["title"]
                    .as_str()
                    .unwrap_or("")
                    .chars()
                    .take(120)
                    .collect::<String>());
                self.harvest();
                data["downloads"] = json!(self.downloads.len());
                return Ok(data);
            }
            "text" => {
                let value = text(r, "text")?;
                if value.len() > 4096 {
                    return Err("Insert less text at a time.".into());
                }
                self.pipe
                    .call(session, "Input.insertText", json!({"text":value}))?;
            }
            "key" => {
                let key = text(r, "key")?;
                let code = match key {
                    "Backspace" => 8,
                    "Tab" => 9,
                    "Enter" => 13,
                    "Escape" => 27,
                    "PageUp" => 33,
                    "PageDown" => 34,
                    "End" => 35,
                    "Home" => 36,
                    "ArrowLeft" => 37,
                    "ArrowUp" => 38,
                    "ArrowRight" => 39,
                    "ArrowDown" => 40,
                    "Delete" => 46,
                    _ => return Err("Unsupported key.".into()),
                };
                for kind in ["keyDown", "keyUp"] {
                    self.pipe.call(session,"Input.dispatchKeyEvent",json!({"type":kind,"key":key,"code":key,"windowsVirtualKeyCode":code,"text":if code==13 && kind=="keyDown"{"\r"}else{""},"modifiers":if r["shift"]==true{8}else{0}}))?;
                }
            }
            "down" | "up" | "move" | "scroll" => {
                let x =
                    r["x"].as_f64().ok_or("Missing position.")?.clamp(0., 1.) * tab.width as f64;
                let y =
                    r["y"].as_f64().ok_or("Missing position.")?.clamp(0., 1.) * tab.height as f64;
                let kind = match action {
                    "down" => "mousePressed",
                    "up" => "mouseReleased",
                    "scroll" => "mouseWheel",
                    _ => "mouseMoved",
                };
                let mut p = json!({"type":kind,"x":x,"y":y,"buttons":if action=="down" || (action=="move"&& r["drag"]==true){1}else{0}});
                if action == "scroll" {
                    p["deltaX"] = json!(r["dx"].as_f64().unwrap_or(0.).clamp(-2000., 2000.));
                    p["deltaY"] = json!(r["dy"].as_f64().unwrap_or(0.).clamp(-2000., 2000.));
                } else if action != "move" {
                    p["button"] = json!("left");
                    p["clickCount"] = json!(1);
                }
                self.pipe.call(session, "Input.dispatchMouseEvent", p)?;
            }
            _ => return Err("Unknown tab action.".into()),
        }
        Ok(json!({"ok":true}))
    }
}

pub fn shutdown() {
    personal::shutdown();
    ENGINES.lock().clear();
}
pub fn end_private() {
    ENGINES.lock().retain(|key, _| !key.starts_with("private-"));
}
#[tauri::command]
pub async fn browser_tab(
    window: WebviewWindow,
    state: State<'_, super::AppState>,
    scope: String,
    mode: String,
    viewer: String,
    request: Value,
) -> Reply {
    if !matches!(window.label(), "main" | "ams-app-browser")
        || !matches!(mode.as_str(), "local" | "private" | "host")
        || scope.len() > 512
        || viewer.is_empty()
        || viewer.len() > 256
        || request.to_string().len() > 16_384
        || (mode == "host" && scope.is_empty())
    {
        return Err("Invalid browser session.".into());
    }
    if request["action"] == "probe" {
        let desktop = mode == "host" && personal::installed();
        return Ok(json!({"available":pipe::executable().is_ok() || desktop, "desktop":desktop}));
    }
    if mode == "host" && text(&request, "action")?.starts_with("desktop-") {
        return tauri::async_runtime::spawn_blocking(move || {
            personal::dispatch(&scope, &viewer, &request)
        })
        .await
        .map_err(|_| "The virtual desktop closed.")?;
    }
    if mode == "host" && request["action"] == "stop" {
        personal::shutdown();
    }
    let desk = if request["action"] == "save" {
        if mode == "private" || scope.is_empty() {
            return Err("Use your fleet browser to save a download.".into());
        }
        let info = state
            .node
            .request("fleetfiles_local_desktop", json!({}))
            .await
            .map_err(|_| "Fleetfiles unavailable.")?;
        if info["namespace"] != format!("fleetfiles:{scope}") {
            return Err("Fleet changed.".into());
        }
        Some(PathBuf::from(text(&info, "path")?))
    } else {
        None
    };
    let key = format!("{mode}-{:x}", Sha256::digest(scope.as_bytes()));
    let root = window
        .app_handle()
        .path()
        .app_local_data_dir()
        .map_err(|_| "Browser data unavailable.")?
        .join("browser")
        .join(&key);
    tauri::async_runtime::spawn_blocking(move || {
        let mut engines = ENGINES.lock();
        session(
            &mut engines,
            &key,
            &mode,
            &viewer,
            &request,
            &root,
            desk.as_deref(),
        )
    })
    .await
    .map_err(|_| "The browser closed.")?
}

fn session(
    engines: &mut Engines,
    key: &str,
    mode: &str,
    viewer: &str,
    request: &Value,
    root: &Path,
    desk: Option<&Path>,
) -> Reply {
    let action = text(request, "action")?;
    let temporary = mode != "local";
    if action == "stop" {
        engines.remove(key);
        return Ok(json!({"ok":true}));
    }
    if let Some(engine) = engines.get_mut(key) {
        // A page can close itself between requests. Never reuse its cookies
        // or pending downloads for the first tab of the next session.
        if engine.pipe.dead()
            || (temporary && action == "new" && {
                engine.list()?;
                engine.tabs.is_empty()
            })
        {
            engines.remove(key);
        }
    }
    if !engines.contains_key(key) {
        if action == "list" {
            return Ok(json!({"tabs":[],"downloads":[]}));
        }
        if action != "new" {
            return Err("That session ended. Open another tab.".into());
        }
        url(request)?;
        engines.retain(|k, _| !k.starts_with(&format!("{mode}-")));
        engines.insert(
            key.to_owned(),
            Engine::start((!temporary).then_some(root), mode != "private")?,
        );
    }
    let engine = engines.get_mut(key).ok_or("Browser unavailable.")?;
    let res = engine.control(viewer, request, desk);
    if engine.tabs.is_empty() && (temporary || (action == "close" && engine.downloads.is_empty())) {
        engines.remove(key);
        if action == "list" {
            return Ok(json!({"tabs":[],"downloads":[]}));
        }
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn urls_and_filenames() {
        for addr in [
            "javascript:alert(1)",
            "file:///C:/x",
            "data:text/html,x",
            "https://user:secret@site.test",
            "chrome://settings/",
        ] {
            assert!(url(&json!({"url":addr})).is_err());
        }
        assert_eq!(
            display_url("https://example.org/work?q=sensitive#token"),
            "https://example.org/work"
        );
        assert_eq!(filename("../.test.cmd"), "Browser-_.test.cmd.download");
        assert!(!filename("evil:foo/\\test.exe").contains([':', '/', '\\']));
    }
    #[test]
    #[ignore = "requires a local Chromium installation"]
    fn download_requires_explicit_save_and_never_replaces_a_file() {
        use std::io::{Read, Write};
        let temp = tempfile::tempdir().unwrap();
        let desktop = temp.path().join("Desktop");
        fs::create_dir(&desktop).unwrap();
        let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/file", socket.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut client, _) = socket.accept().unwrap();
            let mut buf = [0; 4096];
            let _ = client.read(&mut buf);
            client.write_all(b"HTTP/1.1 200 OK\r\nContent-Disposition: attachment; filename=test.txt\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nBrowser download").unwrap();
        });
        let mut e = Engine::start(None, true).unwrap();
        e.run(&json!({"action":"new","url":address}), None).unwrap();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(6);
        let item = loop {
            let item = e.list().unwrap()["downloads"][0].clone();
            if item["ready"] == true {
                break item;
            }
            assert!(std::time::Instant::now() < until);
            std::thread::sleep(std::time::Duration::from_millis(40));
        };
        let guid = item["id"].as_str().unwrap();
        assert_eq!(fs::read_dir(&desktop).unwrap().count(), 0);
        assert!(e.save("../secret", &desktop).is_err());
        let dest = desktop.join(format!("{}-Browser-test.txt", &guid[..8]));
        fs::write(&dest, b"keep").unwrap();
        assert!(e.save(guid, &desktop).is_err());
        assert_eq!(fs::read(&dest).unwrap(), b"keep");
        let output = temp.path().join("empty");
        fs::create_dir(&output).unwrap();
        let result = e.save(guid, &output).unwrap();
        assert_eq!(
            fs::read(output.join(result["saved"].as_str().unwrap())).unwrap(),
            b"Browser download"
        );
        assert!(e.save(guid, &output).is_err());
    }
    #[test]
    #[ignore = "requires a local Chromium installation"]
    fn hosted_session_lasts_exactly_until_the_last_tab_closes() {
        use std::io::{Read, Write};
        let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = socket.local_addr().unwrap();
        let address = format!("http://{origin}/");
        // A local test origin marks this session using both a cookie and site storage.
        let (stop, done) = std::sync::mpsc::channel::<()>();
        let server = std::thread::spawn(move || {
            for client in socket.incoming().flatten() {
                if done.try_recv().is_ok() {
                    break;
                }
                std::thread::spawn(move || {
                    let mut client = client;
                    client
                        .set_read_timeout(Some(std::time::Duration::from_secs(2)))
                        .unwrap();
                    let mut buf = [0; 4096];
                    let _ = client.read(&mut buf);
                    let _ = client.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n<script>document.title = document.cookie && localStorage.seen ? 'Continuing' : !document.cookie && !localStorage.seen ? 'Fresh' : 'Partial';document.cookie='test=yes';localStorage.seen='yes'</script>");
                });
            }
        });
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("never-persist-hosted-tabs");
        let mut engines = Engines::new();
        let mut call = |viewer: &str, request: Value| {
            session(
                &mut engines,
                "host-test",
                "host",
                viewer,
                &request,
                &root,
                None,
            )
            .unwrap()
        };
        let launch = json!({"action":"new","url":address});
        let mut tabs = vec![];
        for (device, expected) in [
            ("phone", "Fresh"),
            ("desk", "Continuing"),
            ("laptop", "Continuing"),
            ("phone", "Fresh"),
        ] {
            let id = call(device, launch.clone())["id"].clone();
            let until = std::time::Instant::now() + std::time::Duration::from_secs(6);
            loop {
                let state = call("other", json!({"action":"list"}));
                let current = state["tabs"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|t| t["id"] == id)
                    .unwrap();
                if current["title"] == expected {
                    break;
                }
                assert!(
                    std::time::Instant::now() < until,
                    "Expected {expected}, got {current}"
                );
                std::thread::sleep(std::time::Duration::from_millis(40));
            }
            tabs.push(id);
            if device == "desk" {
                call("laptop", json!({"action":"close","id":tabs.remove(0)}));
            } else if device == "laptop" {
                for tab in tabs.drain(..) {
                    call("phone", json!({"action":"close","id":tab}));
                }
                assert_eq!(
                    call("desk", json!({"action":"list"})),
                    json!({"tabs":[],"downloads":[]})
                );
            }
        }
        assert!(!root.exists());
        let staging = engines["host-test"].staging.path().to_owned();
        session(
            &mut engines,
            "host-test",
            "host",
            "desk",
            &json!({"action":"close","id":tabs[0]}),
            &root,
            None,
        )
        .unwrap();
        assert!(engines.is_empty());
        assert!(!staging.exists());
        stop.send(()).unwrap();
        let _ = std::net::TcpStream::connect(origin);
        server.join().unwrap();
    }
    #[test]
    #[ignore = "requires a local Chromium installation"]
    fn tab_survives_client_handoff() {
        use std::io::{Read, Write};
        let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/work", socket.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut client, _) = socket.accept().unwrap();
            let mut buf = [0; 4096];
            let _ = client.read(&mut buf);
            client.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\n\r\n<title>Ready</title><input autofocus oninput='document.title=this.value'>").unwrap();
        });
        let mut e = Engine::start(None, true).unwrap();
        let launch = json!({"action":"new","url":address,"installation":"fleet-test"});
        let id = e.run(&launch, None).unwrap()["id"].clone();
        let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while e.list().unwrap()["tabs"][0]["title"] != "Ready" {
            assert!(std::time::Instant::now() < until);
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        let frame = e
            .run(
                &json!({"action":"frame","id":id,"width":420,"height":600}),
                None,
            )
            .unwrap();
        assert!(frame["data"].as_str().unwrap().starts_with("/9j/"));
        for action in ["down", "up"] {
            e.run(&json!({"action":action,"id":id,"x":0.08,"y":0.03}), None)
                .unwrap();
        }
        e.run(&json!({"action":"text","id":id,"text":"Unfinished"}), None)
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(100));
        let resumed = e.run(&launch, None).unwrap()["id"].clone();
        assert_eq!(resumed, id);
        e.control("desk", &json!({"action":"take","id":id}), None)
            .unwrap();
        assert!(e
            .control(
                "phone",
                &json!({"action":"text","text":"wrong","id":id}),
                None
            )
            .is_err());
        e.control("phone", &json!({"action":"take","id":id}), None)
            .unwrap();
        assert!(e
            .control("desk", &json!({"action":"close","id":id}), None)
            .is_err());
        let next = e
            .control(
                "phone",
                &json!({"action":"frame","id":resumed,"width":980,"height":540}),
                None,
            )
            .unwrap();
        assert_eq!(next["title"], "Unfinished");
        assert!(e
            .run(&json!({"action":"Runtime.evaluate","id":id}), None)
            .is_err());
        e.run(&json!({"action":"close","id":id}), None).unwrap();
        assert!(e
            .run(&json!({"action":"frame","id":resumed}), None)
            .is_err());
    }
}
