//! AMSAPP2 wire format. Keep in sync with gui/src/app-bundle.ts.
//! Compress to an unnamed temporary file so large assets never enter IPC.
use flate2::{write::GzEncoder, Compression};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Seek, Write},
    path::{Path, PathBuf},
};
const MAGIC: &[u8] = b"AMSAPP2\n";
const HEADER: u64 = 128 * 1024;

fn invalid(s: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, s)
}
fn local(path: &Path) -> io::Result<fs::Metadata> {
    let meta = path.symlink_metadata()?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(invalid("Reparse points cannot be packaged."));
        }
    }
    if meta.file_type().is_symlink() || !(meta.is_dir() || meta.is_file()) {
        return Err(invalid("Use local files without links."));
    }
    Ok(meta)
}

pub(super) fn header(name: &str) -> Result<Option<(String, Value)>, String> {
    fn read(path: &Path) -> io::Result<Option<(String, Value)>> {
        let meta = local(path)?;
        if !meta.is_file() {
            return Err(invalid("Expected a package file."));
        }
        let mut file = BufReader::new(File::open(path)?);
        if !file.fill_buf()?.starts_with(MAGIC) {
            return Ok(None);
        }
        file.consume(MAGIC.len());
        let mut line = String::new();
        file.take(HEADER + 1).read_line(&mut line)?;
        if line.pop() != Some('\n') {
            return Err(invalid("Invalid app header."));
        }
        Ok(Some((
            line,
            json!({"path":std::path::absolute(path)?,"size":meta.len()}),
        )))
    }
    read(Path::new(name)).map_err(|e| e.to_string())
}
type Sources = Vec<(String, PathBuf)>;
fn collect(dir: &Path, prefix: &str, files: &mut Sources) -> io::Result<()> {
    for entry in dir.read_dir()? {
        let item = entry?;
        let name = item
            .file_name()
            .into_string()
            .map_err(|_| invalid("Expected UTF-8 asset name."))?;
        let path = format!("{prefix}{name}");
        if path.encode_utf16().count() > 1024
            || name.starts_with('.')
            || name.ends_with(['.', ' '])
            || name.chars().any(|c| c < ' ' || "\\:?*\"#%<>|".contains(c))
        {
            return Err(invalid(&format!(
                "Move hidden files and unsafe asset names out of the app folder: {path}"
            )));
        }
        if local(&item.path())?.is_dir() {
            collect(&item.path(), &format!("{path}/"), files)?;
        } else {
            if files.len() >= 65535 {
                return Err(invalid("Too many assets."));
            }
            files.push((path, item.path()));
        }
    }
    Ok(())
}

fn archive(req: &Value, mut app: Value, dest: Option<&str>, preview: bool) -> io::Result<Value> {
    let mut files = Sources::new();
    match (req["dir"].as_str(), req["html"].as_str()) {
        (Some(folder), None) => {
            let root = Path::new(folder);
            if !local(root)?.is_dir() {
                return Err(invalid("Expected an app folder."));
            }
            if let Some(out) = dest {
                let parent = std::path::absolute(out)?;
                if parent
                    .parent()
                    .ok_or(invalid("Expected output file."))?
                    .canonicalize()?
                    .starts_with(root.canonicalize()?)
                {
                    return Err(invalid("Save the package outside the source folder."));
                }
            }
            collect(root, "", &mut files)?;
            files.sort();
        }
        (None, Some(name)) => {
            if !local(Path::new(name))?.is_file() {
                return Err(invalid("Expected an HTML file."));
            }
            files.push(("index.html".into(), name.into()));
        }
        _ => return Err(invalid("Supply either --dir FOLDER or --html FILE.")),
    }
    if !files.iter().any(|(name, _)| name == "index.html") {
        return Err(invalid("Missing index.html at the root."));
    }
    let mut data = tempfile::tempfile()?;
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    let mut total = 0;
    for (name, path) in files {
        if !seen.insert(name.to_lowercase()) {
            return Err(invalid("Duplicate asset name."));
        }
        let start = data.stream_position()?;
        let mut zip = GzEncoder::new(&mut data, Compression::default());
        let mut input = File::open(path)?;
        let size = if name == "index.html" {
            let mut text = String::new();
            input.read_to_string(&mut text)?;
            if text.trim().is_empty() || text.contains('\0') {
                return Err(invalid("Expected a nonempty UTF-8 page."));
            }
            zip.write_all(text.as_bytes())?;
            text.len() as u64
        } else {
            io::copy(&mut input, &mut zip)?
        };
        let end = zip.finish()?.stream_position()?;
        total += size;
        rows.push((name, size, end - start));
    }
    let index = serde_json::to_vec(&rows)?;
    if index.len() > 8 * 1024 * 1024 {
        return Err(invalid("Asset index exceeds 8 MiB."));
    }
    let head = (index.len() as u32).to_be_bytes();
    let bytes = 4 + index.len() as u64 + data.stream_position()?;
    let mut digest = Sha256::new();
    digest.update(head);
    digest.update(&index);
    data.rewind()?;
    io::copy(&mut data, &mut digest)?;
    app["page"]["html"] = json!("");
    app["page"]["bundle"] = json!({"bytes":bytes,"sha256":format!("{:x}",digest.finalize()),"files":rows.len(),"unpacked":total});
    let body = serde_json::to_vec(&app)?;
    let mut info = app.clone();
    if info["icon"]
        .as_str()
        .is_some_and(|s| s.starts_with("data:image/png;base64,"))
    {
        info["icon"] = json!("");
    }
    if info.to_string().len() > 6144 || body.len() as u64 > HEADER {
        return Err(invalid("App metadata exceeds the launcher limit."));
    }
    if !preview {
        let mut out = File::create_new(dest.ok_or(invalid("Specify --out FILE.amsapp."))?)?;
        out.write_all(MAGIC)?;
        out.write_all(&body)?;
        out.write_all(b"\n")?;
        out.write_all(&head)?;
        out.write_all(&index)?;
        data.rewind()?;
        io::copy(&mut data, &mut out)?;
        out.flush()?;
    }
    Ok(
        json!({"ok":true,"command":"pack","dryRun":preview,"result":app,
        "output":{"path":dest,"bytes":bytes+(MAGIC.len()+body.len()+1) as u64,"written":!preview}}),
    )
}
pub(super) fn pack(req: &Value, dest: Option<&str>, preview: bool) -> Result<Value, String> {
    let mut app: Value = serde_json::from_str(req["package"].as_str().unwrap_or_default())
        .map_err(|e| e.to_string())?;
    if app["format"] != "ams.app/v1"
        || app["view"] != "page"
        || !(app["page"].is_object() || app["page"].is_null())
    {
        return Err("Expected an ams.app/v1 page definition.".into());
    }
    if let Some(path) = req["icon"].as_str() {
        app["icon"] = json!(super::page_icon(path)?);
    }
    archive(req, app, dest, preview).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pack_folder_and_read_header() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("assets");
        fs::create_dir(&dir).unwrap();
        let dest = root.path().join("app.amsapp");
        let output = dest.to_str();
        let request = json!({"dir":dir,"package":r#"{"format":"ams.app/v1","view":"page"}"#});
        assert!(pack(&request, output, true).is_err());
        fs::write(dir.join("index.html"), "<script src='game.js'></script>").unwrap();
        fs::write(dir.join("game.js"), vec![b' '; 2_000_000]).unwrap();
        assert_eq!(
            pack(&request, output, true).unwrap()["output"]["written"],
            false
        );
        assert!(!dest.exists());
        let result = pack(&request, output, false).unwrap();
        let (line, input) = header(output.unwrap()).unwrap().unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&line).unwrap(),
            result["result"]
        );
        assert_eq!(input["size"], result["output"]["bytes"]);
        assert_eq!(result["result"]["page"]["bundle"]["files"], 2);
        assert!(pack(&request, output, false).is_err());
        fs::write(dir.join(".env"), "private").unwrap();
        assert!(pack(&request, output, true).is_err());
    }
}
