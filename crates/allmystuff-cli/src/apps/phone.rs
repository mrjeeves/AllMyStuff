//! Assemble a static public player using an explicitly selected, trusted
//! browser build. This command never starts AMS, accesses a fleet or uploads.
use serde_json::{json, Value};
use std::{fs, path::Path, time::SystemTime};

const SHELL: &str = include_str!("../../../../gui/phone/index.html");
const WORKER: &str = include_str!("../../../../gui/phone/worker.js");
const PLAYER: [&str; 3] = [
    "player.js",
    "ams-browser-core.js",
    "ams-browser-core_bg.wasm",
];

fn read(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > limit {
        return Err(format!(
            "Expected an ordinary file up to {limit} bytes: {}",
            path.display()
        ));
    }
    fs::read(path).map_err(|e| e.to_string())
}

pub(super) fn build(req: &Value) -> Result<Value, String> {
    let def: Value = serde_json::from_str(req["package"].as_str().unwrap_or_default())
        .map_err(|e| e.to_string())?;
    let id = def["id"].as_str().unwrap_or_default();
    let name = def["name"].as_str().unwrap_or_default().trim();
    let page = &def["page"];
    let body = serde_json::to_vec(&def).map_err(|e| e.to_string())?;
    if def["format"] != "ams.app/v1"
        || def["visibility"] != "public"
        || def["view"] != "page"
        || page["html"].as_str().is_none_or(|s| s.trim().is_empty())
        || body.len() > 6144
        || name.is_empty()
        || name.chars().count() > 48
        || name.chars().any(char::is_control)
        || id.len() > 80
        || !id.starts_with(|c: char| c.is_ascii_lowercase())
        || id.split('.').any(|s| {
            s.is_empty()
                || !s
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_-".contains(&b))
        })
        || [
            "setup",
            "client",
            "binding",
            "attachments",
            "folder",
            "audience",
        ]
        .iter()
        .any(|k| def.get(k).is_some())
        || def
            .get("requests")
            .is_some_and(|v| !v.as_object().is_some_and(|o| o.is_empty()))
    {
        return Err("Use a validated public, self-contained page up to 6 KiB.".into());
    }
    let runtime = Path::new(
        req["runtime"]
            .as_str()
            .ok_or("Supply --runtime from a trusted AMS browser build.")?,
    );
    let out = Path::new(
        req["out"]
            .as_str()
            .ok_or("Choose a new output folder with --out.")?,
    );
    if out.try_exists().map_err(|e| e.to_string())? {
        return Err("Choose a new output directory.".into());
    }
    let (icon, small) = match (req["icon"].as_str(), req["small-icon"].as_str()) {
        (Some(large), Some(small)) => (
            read(Path::new(large), 2 * 1024 * 1024)?,
            read(Path::new(small), 2 * 1024 * 1024)?,
        ),
        (None, None) if id == "ams.examples.high-tide" => (
            include_bytes!("../../../../gui/examples/ecosystem/high-tide-icon.png").to_vec(),
            include_bytes!("../../../../gui/examples/ecosystem/high-tide-icon-192.png").to_vec(),
        ),
        _ => return Err("Supply 512 and 192 pixel PNGs with --icon and --small-icon.".into()),
    };
    if !small.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\0\xc0\0\0\0\xc0") {
        return Err("Expected a 192 by 192 PNG for --small-icon.".into());
    }
    if !icon.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x02\0\0\0\x02\0") {
        return Err("Expected a 512 by 512 PNG icon.".into());
    }
    let files = PLAYER
        .iter()
        .map(|file| read(&runtime.join(file), 16 * 1024 * 1024))
        .collect::<Result<Vec<_>, _>>()?;
    let title = name
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;");
    let html = SHELL
        .replace("__PAGE_ID__", id)
        .replace("__PAGE_TITLE__", &title);
    let manifest = json!({"name":name,"short_name":name,"id":"./","scope":"./","start_url":"./",
        "display":"standalone","theme_color":"#092533","background_color":"#092533",
        "icons":[{"src":"./icon.png","type":"image/png","sizes":"512x512"},
            {"src":"./icon-192.png","type":"image/png","sizes":"192x192"}]});
    let stamp = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos()
        .to_string();
    let preview = req["dry-run"] == true;
    if !preview {
        fs::create_dir(out).map_err(|e| e.to_string())?;
        let write =
            |path: &str, data: &[u8]| fs::write(out.join(path), data).map_err(|e| e.to_string());
        fs::create_dir(out.join("runtime")).map_err(|e| e.to_string())?;
        for (file, data) in PLAYER.iter().zip(files) {
            write(&format!("runtime/{file}"), &data)?;
        }
        write("app.amsapp", &body)?;
        write("icon.png", &icon)?;
        write("icon-192.png", &small)?;
        write("manifest.webmanifest", manifest.to_string().as_bytes())?;
        write("worker.js", WORKER.replace("__BUILD__", &stamp).as_bytes())?;
        write("index.html", html.as_bytes())?;
    }
    Ok(json!({"ok":true,"command":"phone","dryRun":preview,
        "result":{"id":id,"name":name,"installUrl":page["installUrl"],"published":false},
        "output":{"path":out,"written":!preview}}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_only_a_public_page_without_touching_existing_files() {
        let root = tempfile::tempdir().unwrap();
        for file in PLAYER {
            fs::write(root.path().join(file), "fixture").unwrap();
        }
        let output = root.path().join("public");
        let mut def = super::super::bundled(&json!({"op":"template","id":"high-tide"})).unwrap();
        let mut req =
            json!({"package":def.to_string(),"runtime":root.path(),"out":output,"dry-run":true});
        build(&req).unwrap();
        assert!(!output.exists());
        req["dry-run"] = json!(false);
        def["visibility"] = json!("private");
        req["package"] = json!(def.to_string());
        assert!(build(&req).is_err());
        assert!(!output.exists());
        def["visibility"] = json!("public");
        def["name"] = json!("<Game & friends>");
        req["package"] = json!(def.to_string());
        build(&req).unwrap();
        let html = fs::read_to_string(output.join("index.html")).unwrap();
        assert!(html.contains("&lt;Game &amp; friends&gt;"));
        assert!(!html.contains("__PAGE_"));
        assert!(build(&req).is_err());
    }
}
