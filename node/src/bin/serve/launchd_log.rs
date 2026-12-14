//! launchd holds the service log open in append mode across writes from both
//! stdout and stderr. Renaming it would leave both streams on the old inode.

use std::fs::File;
use std::io::{self, Write};
use std::os::fd::AsFd;
use std::os::unix::fs::{FileExt, MetadataExt};
use std::path::Path;
use std::time::Duration;

const LIMIT: u64 = 64 * 1024 * 1024;
const TAIL: usize = 64 * 1024;

pub(super) fn start() {
    if std::env::var("XPC_SERVICE_NAME").as_deref() != Ok("com.allmystuff.daemon") {
        return;
    }
    let Ok(fd) = io::stdout().as_fd().try_clone_to_owned() else {
        return;
    };
    let file = File::from(fd);
    let mut paths = vec![std::path::PathBuf::from("/Library/Logs/allmystuff.log")];
    if let Some(home) = dirs::home_dir() {
        paths.push(home.join("Library/Logs/allmystuff.log"));
    }
    let Some(path) = paths.into_iter().find(|path| matches_log(&file, path)) else {
        return;
    };
    tokio::spawn(async move {
        loop {
            if let Err(err) = trim(&file, &path, LIMIT) {
                eprintln!("Could not trim the AllMyStuff service log: {err}");
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    });
}

// Never open a path for writing. Only touch our inherited descriptor if
// it still matches the single, regular file created for this launchd job.
fn matches_log(file: &File, path: &Path) -> bool {
    let (Ok(fd), Ok(entry)) = (file.metadata(), path.symlink_metadata()) else {
        return false;
    };
    entry.is_file() && fd.nlink() == 1 && fd.dev() == entry.dev() && fd.ino() == entry.ino()
}

fn trim(mut file: &File, path: &Path, limit: u64) -> io::Result<()> {
    let len = file.metadata()?.len();
    if len < limit || !matches_log(file, path) {
        return Ok(());
    }
    // Retain recent diagnostics when launchd gave us a readable descriptor.
    // A write-only descriptor must still be able to reclaim space.
    let mut tail = vec![0; TAIL];
    let n = file
        .read_at(&mut tail, len.saturating_sub(TAIL as u64))
        .unwrap_or(0);
    file.set_len(0)?;
    writeln!(file, "AllMyStuff trimmed the service log at {len} bytes")?;
    file.write_all(&tail[..n])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::OpenOptions;

    #[test]
    fn trim_keeps_the_tail_and_inherited_writers_can_continue() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("allmystuff.log");
        let mut out = OpenOptions::new()
            .create_new(true)
            .read(true)
            .append(true)
            .open(&path)?;
        let mut err = OpenOptions::new().append(true).open(&path)?;
        let limit = 2 * TAIL as u64;
        out.write_all(b"small")?;
        trim(&out, &path, limit)?;
        assert_eq!(std::fs::read(&path)?, b"small");
        out.set_len(limit)?;
        err.write_all(b"last line\n")?;
        trim(&out, &path, limit)?;
        err.write_all(b"new line\n")?;
        assert!(out.metadata()?.len() < limit);
        assert!(std::fs::read(&path)?.ends_with(b"last line\nnew line\n"));
        Ok(())
    }

    #[test]
    fn unrelated_replaced_or_linked_file_is_left_alone() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("allmystuff.log");
        let other = dir.path().join("other");
        let mut file = File::create(&other)?;
        file.write_all(b"keep")?;
        std::fs::write(&path, b"different")?;
        trim(&file, &path, 1)?;
        assert_eq!(std::fs::read(&other)?, b"keep");
        std::fs::remove_file(&path)?;
        std::os::unix::fs::symlink(&other, &path)?;
        trim(&file, &path, 1)?;
        assert_eq!(std::fs::read(&other)?, b"keep");
        std::fs::remove_file(&path)?;
        std::fs::hard_link(&other, &path)?;
        trim(&file, &path, 1)?;
        assert_eq!(std::fs::read(&other)?, b"keep");
        Ok(())
    }
}
