use super::*;
use std::fs;

#[test]
fn seek_ranges_are_exact_and_bounded_by_eof() {
    let offset = (1_u64 << 32) + 17;
    assert_eq!(
        byte_range(offset, 25, offset + 800),
        Some((offset as i64, 25))
    );
    assert_eq!(byte_range(offset, 25, offset + 3), Some((offset as i64, 3)));
    assert_eq!(byte_range(0, 0, 120), None);
    assert_eq!(byte_range(9, 1, 9), None);
    assert_eq!(byte_range(u64::MAX, 1, 0), None);
    assert_eq!(
        byte_range(i64::MAX as u64 - 1, u32::MAX, u64::MAX),
        Some((i64::MAX - 1, 1))
    );
}

#[test]
fn offline_metadata_is_normalized_only_for_recallable_files() {
    let mut info = FileInfo::new("clip.mov");
    info.file_attributes = FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_HIDDEN;
    present(&mut info);
    assert_eq!(
        info.file_attributes,
        FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_HIDDEN
    );
    info.file_attributes |= FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS;
    assert!(candidate(&info));
    present(&mut info);
    assert_eq!(
        info.file_attributes,
        FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS
    );
    info.file_attributes |= FILE_ATTRIBUTE_OFFLINE;
    info.is_directory = true;
    assert!(!candidate(&info));
    present(&mut info);
    assert_ne!(info.file_attributes & FILE_ATTRIBUTE_OFFLINE, 0);
}

#[tokio::test]
async fn ordinary_drive_keeps_reads_writes_and_directory_operations() {
    let tmp = tempfile::tempdir().unwrap();
    fs::write(tmp.path().join("clip"), b"0123456789").unwrap();
    let backend = DriveBackend::new(tmp.path()).unwrap();
    let path = SmbPath::root().join("clip").unwrap();
    let (dir, _) = backend
        .open(
            &SmbPath::root(),
            OpenOptions {
                directory: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(dir
        .list_dir(None)
        .await
        .unwrap()
        .iter()
        .any(|e| e.info.name == "clip" && e.info.end_of_file == 10));
    dir.close().await.unwrap();
    let (f, _) = backend
        .open(
            &path,
            OpenOptions {
                write: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(f.stat().await.unwrap().end_of_file, 10);
    assert_eq!(f.read(8, 6).await.unwrap().as_ref(), b"89");
    f.write(1, b"abc").await.unwrap();
    f.flush().await.unwrap();
    assert_eq!(f.read(0, 5).await.unwrap().as_ref(), b"0abc4");
    f.close().await.unwrap();
    let dest = "edited".parse().unwrap();
    backend.rename(&path, &dest, false).await.unwrap();
    backend.unlink(&dest).await.unwrap();
}

async fn handle(root: &Path) -> ReadHandle {
    let path = "clip".parse().unwrap();
    let backend = DriveBackend::new(root).unwrap();
    let (inner, _) = backend
        .inner
        .open(&path, OpenOptions::default())
        .await
        .unwrap();
    let index = inner.stat().await.unwrap().file_index;
    assert_ne!(index, 0);
    // Simulate an offline hint. The real Windows query still has to verify it.
    ReadHandle {
        inner,
        root: backend.root,
        path,
        candidate: OnceLock::from(Some(index)),
        source: OnceCell::new(),
    }
}

#[tokio::test]
async fn metadata_and_empty_reads_leave_cloud_files_alone() {
    let tmp = tempfile::tempdir().unwrap();
    fs::write(tmp.path().join("clip"), b"content").unwrap();
    let f = handle(tmp.path()).await;
    f.stat().await.unwrap();
    f.ensure_data(0, 0).await.unwrap();
    assert!(f.source.get().is_none());
    assert_eq!(f.read(1, 2).await.unwrap().as_ref(), b"on");
    assert!(
        matches!(f.source.get(), Some(None)),
        "ordinary file was mistaken for a placeholder"
    );
}

#[tokio::test]
async fn replacing_a_name_cannot_redirect_a_cloud_request() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("clip");
    fs::write(&path, b"original").unwrap();
    let f = handle(tmp.path()).await;
    fs::rename(&path, tmp.path().join("moved")).unwrap();
    fs::write(&path, b"different").unwrap();
    assert!(f.read(0, 1).await.is_err());
    assert!(f.source.get().is_none());
    assert_eq!(f.inner.read(0, 8).await.unwrap().as_ref(), b"original");
}

#[tokio::test]
async fn failed_recall_does_not_return_empty_or_unverified_bytes() {
    let tmp = tempfile::tempdir().unwrap();
    fs::write(tmp.path().join("clip"), b"content").unwrap();
    let f = handle(tmp.path()).await;
    let index = f.inner.stat().await.unwrap().file_index;
    let file = scoped_file(&f.root, &f.path, index).unwrap();
    // Model a provider removing its placeholder between detection and fetch.
    // CFAPI must reject this local file. EOF needs no retrieval at all.
    f.source.set(Some(Arc::new(file))).unwrap();
    f.ensure_data(7, 1).await.unwrap();
    assert!(f.read(0, 1).await.is_err());
    assert_eq!(f.inner.read(0, 1).await.unwrap().as_ref(), b"c");
}

// Invoked only by the opt-in native Cloud Files fixture on an isolated host.
pub(crate) async fn check_cloud_read(root: &Path) {
    let path: SmbPath = "mapped.txt".parse().unwrap();
    let backend = DriveBackend::new(root).unwrap();
    let (dir, _) = backend
        .open(
            &SmbPath::root(),
            OpenOptions {
                directory: true,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert!(dir
        .list_dir(None)
        .await
        .unwrap()
        .iter()
        .any(|e| e.info.name == "mapped.txt"));
    dir.close().await.unwrap();
    let (handle, _) = backend.open(&path, OpenOptions::default()).await.unwrap();
    let stat = handle.stat().await.unwrap();
    let file = scoped_file(&backend.root, &path, stat.file_index).unwrap();
    assert!(needs_recall(&file));
    assert!(!resident(&file, 10, 9), "metadata access fetched the file");
    assert_eq!(handle.read(10, 9).await.unwrap().as_ref(), b"the share");
    assert!(
        resident(&file, 10, 9),
        "the requested range was not materialized"
    );
    handle.close().await.unwrap();
}
