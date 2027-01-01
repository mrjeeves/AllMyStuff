//! Keep a single usable fallback in the updater's own download cache.
//! Called with pending.lock held. A download starts before it publishes its
//! manifest, so it also holds a shared lease until the manifest is written.
use super::{compare_semver, platform_asset, ArtifactKind, ALL_ARTIFACTS};
use fs2::FileExt;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::Path;

const STARTED: &str = ".ams-started";

fn lease(root: &Path) -> io::Result<File> {
    OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join("staging.lock"))
}

pub(super) fn staging(root: &Path) -> io::Result<File> {
    let file = lease(root)?;
    FileExt::lock_shared(&file)?;
    Ok(file)
}

// compare_semver is deliberately forgiving. Cleanup must be much stricter.
fn release_name(name: &str) -> bool {
    let (core, pre) = name
        .split_once('-')
        .map_or((name, None), |(v, p)| (v, Some(p)));
    let parts = core.split('.').collect::<Vec<_>>();
    parts.len() == 3
        && parts
            .iter()
            .all(|v| v.parse::<u64>().is_ok_and(|n| n.to_string() == *v))
        && pre.is_none_or(|s| {
            s.split('.')
                .all(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-'))
        })
}

fn plain(path: &Path) -> io::Result<fs::Metadata> {
    let meta = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    let linked = {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0 // FILE_ATTRIBUTE_REPARSE_POINT, including junctions
    };
    #[cfg(not(windows))]
    let linked = meta.is_symlink();
    if linked {
        return Err(io::Error::other("linked update cache entry"));
    }
    Ok(meta)
}

fn populated(path: &Path) -> bool {
    plain(path).is_ok_and(|m| m.is_file() && m.len() != 0)
}

fn assets(kind: ArtifactKind) -> (String, &'static str) {
    (platform_asset(kind.asset_stem()), kind.bin_name())
}

// An archive alone might just be a download that was never applied. On
// macOS the GUI is extracted elsewhere and replaced as a signed .app.
fn complete(dir: &Path, kinds: &[ArtifactKind]) -> bool {
    kinds.iter().all(|&kind| {
        if cfg!(target_os = "macos")
            && kind == ArtifactKind::Gui
            && populated(&dir.join(platform_asset("allmystuff-gui-bundle")))
        {
            return true;
        }
        let (archive, binary) = assets(kind);
        populated(&dir.join(archive)) && populated(&dir.join(binary))
    })
}

fn known(name: &str) -> bool {
    name == STARTED
        || (cfg!(target_os = "macos") && name == platform_asset("allmystuff-gui-bundle"))
        || ALL_ARTIFACTS.iter().any(|&kind| {
            let (archive, binary) = assets(kind);
            name == archive || name == binary
        })
}

// Compare only fixed artifact names. Never open a path supplied by a receipt.
fn fingerprints(dir: &Path, kinds: &[ArtifactKind]) -> io::Result<Vec<u8>> {
    let mut hashes = String::new();
    for &kind in kinds {
        let (archive, binary) = assets(kind);
        let bundle = platform_asset("allmystuff-gui-bundle");
        if cfg!(target_os = "macos") && kind == ArtifactKind::Gui && populated(&dir.join(&bundle)) {
            hashes.push_str(&super::sha256_file(&dir.join(bundle))?);
        } else {
            hashes.push_str(&super::sha256_file(&dir.join(archive))?);
            hashes.push_str(&super::sha256_file(&dir.join(binary))?);
        }
    }
    Ok(hashes.into_bytes())
}

fn retire(dir: &Path) -> io::Result<()> {
    // Never recurse. Leave mixed-use directories completely alone.
    if !plain(dir)?.is_dir() {
        return Ok(());
    }
    let mut files = Vec::new();
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if !path.file_name().and_then(|s| s.to_str()).is_some_and(known) || !plain(&path)?.is_file()
        {
            return Ok(());
        }
        files.push(path);
    }
    if files.is_empty() {
        return Ok(());
    }
    for path in files {
        fs::remove_file(path)?;
    }
    fs::remove_dir(dir)
}

pub(super) fn on_start(root: &Path, running: &str) -> io::Result<()> {
    prune(root, running, || {
        // This is the *new* executable starting. A swap alone, or a mix of
        // versions after a partial update, must not advance retention.
        let mut installed = Vec::new();
        for kind in ALL_ARTIFACTS {
            if super::artifact_target_path(kind).is_some() {
                if super::installed_artifact_version(kind).as_deref() != Some(running) {
                    return None;
                }
                installed.push(kind);
            }
        }
        Some(installed)
    })
}

fn prune(
    root: &Path,
    running: &str,
    installed: impl FnOnce() -> Option<Vec<ArtifactKind>>,
) -> io::Result<()> {
    if !release_name(running) || !plain(root)?.is_dir() || root.join("pending.json").try_exists()? {
        return Ok(());
    }
    let lock = lease(root)?;
    if FileExt::try_lock_exclusive(&lock).is_err() {
        return Ok(());
    }
    let current = root.join(running);
    if !plain(&current).is_ok_and(|m| m.is_dir()) {
        return Ok(());
    }
    let mut older = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if release_name(&name)
            && compare_semver(&name, running).is_lt()
            && plain(&entry.path()).is_ok_and(|m| m.is_dir())
        {
            older.push((name, entry.path()));
        }
    }
    let stamp = current.join(STARTED);
    if older.len() <= 1 && populated(&stamp) {
        return Ok(());
    }
    let Some(kinds) = installed() else {
        return Ok(());
    };
    if kinds.is_empty() || !complete(&current, &kinds) {
        return Ok(());
    }
    if !populated(&stamp) {
        use std::io::Write;
        let mut temp = tempfile::NamedTempFile::new_in(root)?;
        temp.write_all(&fingerprints(&current, &kinds)?)?;
        temp.persist_noclobber(&stamp)?;
    }
    if older.len() < 2 {
        return Ok(());
    }
    older.sort_by(|a, b| compare_semver(&b.0, &a.0));
    // Older releases predate start receipts. During migration, take the
    // newest complete extracted set only if there is no confirmed start.
    let Some((_, keep)) = older
        .iter()
        .find(|(_, dir)| {
            let receipt = dir.join(STARTED);
            plain(&receipt).is_ok_and(|m| m.is_file() && m.len() <= 512)
                && complete(dir, &kinds)
                && fingerprints(dir, &kinds)
                    .is_ok_and(|hashes| fs::read(receipt).is_ok_and(|v| v == hashes))
        })
        .or_else(|| {
            older.iter().find(|(_, dir)| {
                fs::symlink_metadata(dir.join(STARTED))
                    .is_err_and(|e| e.kind() == io::ErrorKind::NotFound)
                    && complete(dir, &kinds)
            })
        })
    else {
        return Ok(());
    };
    for (_, dir) in &older {
        if dir != keep {
            if let Err(error) = retire(dir) {
                tracing::debug!("self-update: retry cache cleanup later: {error}");
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn release(root: &Path, name: &str) -> PathBuf {
        let dir = root.join(name);
        fs::create_dir(&dir).unwrap();
        for kind in ALL_ARTIFACTS {
            let (archive, binary) = assets(kind);
            fs::write(dir.join(archive), "zip").unwrap();
            fs::write(dir.join(binary), "exe").unwrap();
        }
        dir
    }

    fn ready() -> Option<Vec<ArtifactKind>> {
        Some(ALL_ARTIFACTS.to_vec())
    }

    #[test]
    fn corrupted_cache_does_not_displace_a_usable_previous_version() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let first = release(root, "1.0.0");
        prune(root, "1.0.0", ready).unwrap();
        let second = release(root, "1.0.1");
        prune(root, "1.0.1", ready).unwrap();
        fs::write(second.join(ArtifactKind::Gui.bin_name()), "bad").unwrap();
        release(root, "1.0.2");
        prune(root, "1.0.2", ready).unwrap();
        assert!(first.exists() && !second.exists());
    }

    #[test]
    fn migrates_old_caches_then_rotates_only_after_start() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for n in 1..=10 {
            release(root, &format!("0.6.{n}"));
        }
        let current = release(root, "0.6.11");
        let future = release(root, "0.6.14");
        prune(root, "0.6.11", ready).unwrap();
        assert!(!root.join("0.6.9").exists());
        assert!(root.join("0.6.10").exists() && future.exists());
        assert_eq!(
            fs::read_dir(root)
                .unwrap()
                .filter(|e| e.as_ref().unwrap().path().is_dir())
                .count(),
            3
        );
        prune(root, "0.6.11", || panic!("must not rehash a clean cache")).unwrap();
        let skipped = release(root, "0.6.12");
        release(root, "0.6.13");
        prune(root, "0.6.13", ready).unwrap();
        assert!(current.exists() && future.exists());
        assert!(!skipped.exists() && !root.join("0.6.10").exists());
    }

    #[test]
    fn protects_pending_downloading_partial_and_unverified_updates() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let old = release(root, "1.0.0");
        let partial = release(root, "1.1.0");
        fs::remove_file(partial.join(ArtifactKind::Gui.bin_name())).unwrap();
        let current = release(root, "1.2.0");
        let pending = root.join("pending.json");
        fs::write(&pending, "not readable").unwrap();
        prune(root, "1.2.0", ready).unwrap();
        assert!(partial.exists() && !current.join(STARTED).exists());
        fs::remove_file(pending).unwrap();
        let download = staging(root).unwrap();
        prune(root, "1.2.0", ready).unwrap();
        assert!(partial.exists() && !current.join(STARTED).exists());
        drop(download);
        prune(root, "1.2.0", || None).unwrap();
        assert!(partial.exists() && !current.join(STARTED).exists());
        prune(root, "1.2.0", ready).unwrap();
        assert!(old.exists() && !partial.exists());
    }

    #[test]
    fn protects_unrelated_content_and_never_prunes_without_a_fallback() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let old = release(root, "1.0.0");
        let binary = ArtifactKind::Cli.bin_name();
        fs::write(old.join(binary), "").unwrap();
        release(root, "1.2.0");
        let other = release(root, "0.2.0");
        fs::write(other.join(binary), "").unwrap();
        prune(root, "1.2.0", ready).unwrap();
        assert!(old.exists() && other.exists());
        release(root, "1.1.0");
        let mixed = release(root, "0.1.0");
        fs::write(mixed.join("my notes"), "hello").unwrap();
        let unrelated = release(root, "0.1.3 copy");
        #[cfg(unix)]
        let linked = {
            let outside = release(root, "outside");
            std::os::unix::fs::symlink(&outside, root.join("0.1.4")).unwrap();
            outside
        };
        prune(root, "1.2.0", ready).unwrap();
        assert!(!old.exists() && !other.exists());
        assert!(complete(&mixed, &ALL_ARTIFACTS) && complete(&unrelated, &ALL_ARTIFACTS));
        #[cfg(unix)]
        assert!(complete(&linked, &ALL_ARTIFACTS));
    }
}
