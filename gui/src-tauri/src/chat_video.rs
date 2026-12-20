//! Give the media element a seekable, webview-local handle to a verified
//! attachment. Never put a filesystem path in a URL or enable asset access.
use parking_lot::Mutex;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
    sync::Arc,
};
use tauri::http::{header, Method, Request, Response, StatusCode};

const CHUNK: u64 = 2 * 1024 * 1024;
type Reply = Response<Vec<u8>>;

struct Video {
    owner: String,
    file: Mutex<File>,
    mime: &'static str,
    size: u64,
    modified: Option<std::time::SystemTime>,
}

#[derive(Default)]
pub struct Players(Mutex<HashMap<String, Arc<Video>>>);

impl Players {
    fn forget(&self, label: &str) {
        self.0.lock().retain(|_, v| v.owner != label);
    }

    fn lookup(&self, owner: &str, token: &str) -> Option<Arc<Video>> {
        self.0
            .lock()
            .get(token)
            .filter(|v| v.owner == owner)
            .cloned()
    }
}

fn verify(owner: String, path: &Path, size: u64, sha256: &str) -> Result<Video, String> {
    static TYPES: std::sync::LazyLock<HashMap<String, String>> = std::sync::LazyLock::new(|| {
        serde_json::from_str(allmystuff_node::files::CHAT_VIDEO_TYPES).expect("bundled video types")
    });
    let mime = path
        .extension()
        .and_then(|s| s.to_str())
        .and_then(|ext| TYPES.get(&ext.to_ascii_lowercase()))
        .ok_or("Unsupported video format.")?
        .as_str();
    let changed = "This video has changed since it was downloaded.";
    if size == 0 || sha256.len() != 64 || !path.is_file() {
        return Err("The video is missing or empty.".into());
    }
    let file = File::open(path).map_err(|e| e.to_string())?;
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() != size {
        return Err(changed.into());
    }
    // Hash the same open file the player will read, with bounded memory.
    let mut hash = Sha256::new();
    let n = std::io::copy(&mut (&file).take(size.saturating_add(1)), &mut hash)
        .map_err(|e| e.to_string())?;
    if n != size || format!("{:x}", hash.finalize()) != sha256 {
        return Err(changed.into());
    }
    Ok(Video {
        owner,
        file: Mutex::new(file),
        mime,
        size,
        modified: metadata.modified().ok(),
    })
}

#[tauri::command]
pub async fn open_chat_video(
    window: tauri::WebviewWindow,
    players: tauri::State<'_, Players>,
    path: String,
    size: u64,
    sha256: String,
) -> Result<String, String> {
    let label = window.label().to_owned();
    let video = tauri::async_runtime::spawn_blocking(move || {
        verify(label, Path::new(&path), size, &sha256)
    })
    .await
    .map_err(|e| e.to_string())??;
    let mut open = players.0.lock();
    if open.len() >= 16 {
        return Err("Close another video before opening this one.".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    open.insert(id.clone(), Arc::new(video));
    Ok(id)
}

#[tauri::command]
pub fn close_chat_video(
    window: tauri::WebviewWindow,
    players: tauri::State<'_, Players>,
    id: String,
) {
    let mut open = players.0.lock();
    if open.get(&id).is_some_and(|v| v.owner == window.label()) {
        open.remove(&id);
    }
}

pub fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    use tauri::Manager;
    builder
        .manage(Players::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<Players>().forget(window.label());
            }
        })
        .register_asynchronous_uri_scheme_protocol("ams-video", |ctx, request, responder| {
            let id = request.uri().path().trim_start_matches('/');
            let video = ctx
                .app_handle()
                .state::<Players>()
                .lookup(ctx.webview_label(), id);
            tauri::async_runtime::spawn_blocking(move || {
                let response = match video {
                    Some(video) => serve(&video, &request),
                    None => Err(StatusCode::NOT_FOUND),
                };
                responder.respond(response.unwrap_or_else(|status| {
                    Response::builder().status(status).body(Vec::new()).unwrap()
                }));
            });
        })
}

// Media engines probe the beginning, seek to the index near EOF and then
// request open-ended ranges. Bound every response, including the first.
fn byte_range(value: &str, size: u64) -> Option<(u64, u64)> {
    let (from, to) = value.strip_prefix("bytes=")?.split_once('-')?;
    let (start, end) = if from.is_empty() {
        (size.saturating_sub(to.parse().ok()?), size - 1)
    } else {
        (
            from.parse().ok()?,
            if to.is_empty() {
                size - 1
            } else {
                to.parse::<u64>().ok()?.min(size - 1)
            },
        )
    };
    (start <= end).then(|| (start, end.min(start.saturating_add(CHUNK - 1))))
}

fn serve(video: &Video, request: &Request<Vec<u8>>) -> Result<Reply, StatusCode> {
    let size = video.size;
    let mut response = Response::builder()
        .header(header::CONTENT_TYPE, video.mime)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::ACCEPT_RANGES, "bytes");
    if request.method() == Method::HEAD {
        return Ok(response
            .header(header::CONTENT_LENGTH, size)
            .body(Vec::new())
            .unwrap());
    }
    if request.method() != Method::GET {
        return Err(StatusCode::METHOD_NOT_ALLOWED);
    }
    let range = request.headers().get(header::RANGE);
    let (start, end) = match range {
        Some(raw) => match raw.to_str().ok().and_then(|v| byte_range(v, size)) {
            Some(bounds) => bounds,
            None => {
                return Ok(response
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{size}"))
                    .body(Vec::new())
                    .unwrap())
            }
        },
        None => (0, size.min(CHUNK) - 1),
    };
    if range.is_some() || end + 1 < size {
        response = response
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{size}"));
    }
    let bytes = read_bytes(video, start, end + 1)?;
    Ok(response
        .header(header::CONTENT_LENGTH, bytes.len())
        .body(bytes)
        .unwrap())
}

// The compatibility reader uses the same handle as the native player.
// Avoid cross-origin fetch permissions or exposing paths to the browser.
fn read_bytes(video: &Video, start: u64, end: u64) -> Result<Vec<u8>, StatusCode> {
    if end <= start || end > video.size || end - start > CHUNK {
        return Err(StatusCode::RANGE_NOT_SATISFIABLE);
    }
    let mut file = video.file.lock();
    let meta = file.metadata().map_err(|_| StatusCode::GONE)?;
    if meta.len() != video.size || meta.modified().ok() != video.modified {
        return Err(StatusCode::GONE);
    }
    let mut bytes = vec![0; (end - start) as usize];
    file.seek(SeekFrom::Start(start))
        .and_then(|_| file.read_exact(&mut bytes))
        .map_err(|_| StatusCode::GONE)?;
    Ok(bytes)
}

#[tauri::command]
pub async fn read_chat_video(
    window: tauri::WebviewWindow,
    players: tauri::State<'_, Players>,
    id: String,
    start: u64,
    end: u64,
) -> Result<tauri::ipc::Response, String> {
    let video = players.lookup(window.label(), &id).ok_or("Video closed.")?;
    tauri::async_runtime::spawn_blocking(move || read_bytes(&video, start, end))
        .await
        .map_err(|err| err.to_string())?
        .map(tauri::ipc::Response::new)
        .map_err(|_| "Couldn’t read the video.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verified_video_is_scoped_and_seekable() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clip.MP4");
        let bytes = b"0123456789";
        let hash = format!("{:x}", Sha256::digest(bytes));
        std::fs::write(&path, bytes).unwrap();
        let open = |len, hash: &str| verify("main".into(), &path, len, hash);
        assert!(open(9, &hash).is_err());
        assert!(open(10, &"0".repeat(64)).is_err());
        let player = Arc::new(open(10, &hash).unwrap());
        let players = Players::default();
        players.0.lock().insert("test".into(), player.clone());
        assert!(players.lookup("other", "test").is_none());
        assert!(players.lookup("main", "test").is_some());
        let read = |range| {
            serve(
                &player,
                &Request::builder()
                    .header(header::RANGE, range)
                    .body(vec![])
                    .unwrap(),
            )
            .unwrap()
        };
        assert_eq!(read_bytes(&player, 3, 6).unwrap(), b"345");
        assert!(read_bytes(&player, 6, 3).is_err());
        assert!(read_bytes(&player, 0, 11).is_err());
        let first = read("bytes=0-1");
        assert_eq!(first.status(), 206);
        assert_eq!(first.headers()[header::CONTENT_RANGE], "bytes 0-1/10");
        assert_eq!(first.headers()[header::CONTENT_TYPE], "video/mp4");
        assert_eq!(first.body(), b"01");
        assert_eq!(read("bytes=-3").body(), b"789");
        assert_eq!(read("bytes=3-").body(), b"3456789");
        assert_eq!(read("bytes=10-").status(), 416);
        let head = serve(
            &player,
            &Request::builder()
                .method(Method::HEAD)
                .body(vec![])
                .unwrap(),
        )
        .unwrap();
        assert!(head.body().is_empty());
        assert_eq!(head.headers()[header::CONTENT_LENGTH], "10");
        std::fs::write(&path, b"changed").unwrap();
        let request = Request::builder().body(Vec::new()).unwrap();
        assert_eq!(serve(&player, &request).unwrap_err(), StatusCode::GONE);
        players.forget("main");
        assert!(players.lookup("main", "test").is_none());
    }

    #[test]
    fn video_ranges_are_bounded() {
        assert_eq!(byte_range("bytes=44-", u64::MAX), Some((44, 43 + CHUNK)));
        assert_eq!(byte_range("bytes=42-200", 50), Some((42, 49)));
        for bad in [
            "bytes=5-4",
            "bytes=-0",
            "bytes=0-1,3-5",
            "bytes=-",
            "other=2-",
        ] {
            assert_eq!(byte_range(bad, 50), None);
        }
    }
}
