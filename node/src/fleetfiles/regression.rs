use super::*;
use sha2::{Digest, Sha256};
use std::fs;
use tempfile::TempDir;
const FILE: &str = "Desktop/example.txt";
fn digest(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}
fn new_replica(allocated: bool) -> (TempDir, FleetfilesReplica) {
    let t = tempfile::tempdir().unwrap();
    let root = t.path().join("work");
    fs::create_dir_all(root.join("Desktop")).unwrap();
    let r = FleetfilesReplica::memory(root);
    if allocated {
        r.set_storage_allocations(
            vec![StorageAllocationRoot {
                id: "vol".into(),
                root: t.path().join("store"),
                quota_bytes: 1000000,
            }],
            "pc".into(),
            30,
        );
    }
    (t, r)
}
fn save(r: &FleetfilesReplica, bytes: &[u8]) -> LocalMutation {
    let f = r.root().join(FILE);
    fs::write(&f, bytes).unwrap();
    r.capture(&f, "pc").unwrap().unwrap()
}
fn stamp(n: u64) -> VersionStamp {
    VersionStamp {
        counter: n,
        actor: "laptop".into(),
    }
}
fn metadata(n: u64, data: &[u8]) -> FleetfilesMetadata {
    FleetfilesMetadata {
        operation: format!("op{n}"),
        version: stamp(n),
        path: FILE.into(),
        kind: "file".into(),
        size: data.len() as u64,
        sha256: Some(digest(data)),
        tombstone: false,
    }
}
fn deliver(r: &FleetfilesReplica, n: u64, data: &[u8]) {
    let m = metadata(n, data);
    assert!(r
        .begin_file(
            "laptop",
            m.operation.clone(),
            m.version,
            m.path,
            (m.size, m.sha256.unwrap()),
            false
        )
        .unwrap());
    r.write_chunk("laptop", &m.operation, 0, data).unwrap();
    r.commit_file("laptop", &m.operation).unwrap();
}
#[test]
fn retry_reports_when_no_scanner_is_available() {
    let (_tmp, r) = new_replica(false);
    assert!(r.rescan().is_err());
    assert!(!r.recovery.scanning.load(Ordering::Acquire));
}

#[test]
fn three_trashed_folders_stay_deleted_after_offline_peer_catches_up() {
    let (_a, pc) = new_replica(false);
    let (_b, laptop) = new_replica(false);
    let folders = ["Desktop/Amber", "Desktop/Green", "Desktop/Violet"];
    for folder in folders {
        let path = pc.root().join(folder);
        fs::create_dir(&path).unwrap();
        pc.capture(&path, "pc").unwrap();
        fs::create_dir(laptop.root().join(folder)).unwrap();
    }
    let old = pc.ledger_page(None, 32).unwrap().entries;
    for entry in &old {
        laptop.apply_metadata(entry).unwrap();
    }
    for folder in folders {
        fs::remove_dir(pc.root().join(folder)).unwrap();
        pc.record_trashed(folder, "pc").unwrap();
    }
    // A reconnect can deliver the new ledger before the old listings,
    // while the other desktop still has the previous physical directories.
    for entry in pc
        .ledger_page(None, 32)
        .unwrap()
        .entries
        .iter()
        .rev()
        .chain(&old)
    {
        laptop.apply_metadata(entry).unwrap();
    }
    for folder in folders {
        let path = laptop.root().join(folder);
        assert!(path.is_dir());
        assert!(laptop
            .reconcile_local_path(&path, "laptop")
            .unwrap()
            .is_none());
    }
    assert!(laptop.pending_local().unwrap().is_empty());
    assert!(laptop
        .list_directory("Desktop", None, 32)
        .unwrap()
        .entries
        .is_empty());
    assert_eq!(pc.ledger_digest().unwrap(), laptop.ledger_digest().unwrap());
}

#[test]
fn trash_commits_descendants_even_if_watcher_only_saw_the_parent() {
    let (_tmp, r) = new_replica(false);
    let folder = "Desktop/To remove";
    let path = r.root().join(folder);
    fs::create_dir(&path).unwrap();
    r.capture(&path, "pc").unwrap();
    let mut child = metadata(12, b"online");
    child.path = format!("{folder}/child");
    r.apply_metadata(&child).unwrap();
    assert!(r.record_trashed(folder, "pc").is_err());
    assert!(r.record_trashed("Desktop/Attachments", "pc").is_err());
    fs::remove_dir(&path).unwrap();
    r.capture(&path, "pc").unwrap();
    r.record_trashed(folder, "pc").unwrap();
    r.record_trashed(folder, "pc").unwrap();
    assert!(r
        .list_directory("Desktop", None, 10)
        .unwrap()
        .entries
        .is_empty());
    assert!(r
        .list_directory(folder, None, 10)
        .unwrap()
        .entries
        .is_empty());
    let removed = r
        .pending_local()
        .unwrap()
        .into_iter()
        .filter(|m| matches!(m, LocalMutation::Delete { .. }))
        .count();
    assert_eq!(removed, 2);
}

#[test]
fn stale_directory_does_not_undo_peer_deletion_on_scan() {
    let (_tmp, r) = new_replica(false);
    let folder = "Desktop/Deleted";
    let path = r.root().join(folder);
    fs::create_dir(&path).unwrap();
    r.capture(&path, "pc").unwrap();
    r.apply_metadata(&FleetfilesMetadata {
        kind: "delete".into(),
        path: folder.into(),
        size: 0,
        sha256: None,
        tombstone: true,
        ..metadata(10, b"")
    })
    .unwrap();
    assert!(r.reconcile_local_path(&path, "pc").unwrap().is_none());
    assert!(r
        .list_directory("Desktop", None, 10)
        .unwrap()
        .entries
        .is_empty());
    fs::remove_dir(&path).unwrap();
    fs::create_dir(&path).unwrap();
    assert!(r.capture(&path, "pc").unwrap().is_some());
}

#[test]
fn old_working_copy_is_not_marked_materialized_after_remote_update() {
    let (_t, r) = new_replica(false);
    save(&r, b"old");
    r.apply_metadata(&metadata(2, b"new")).unwrap();
    let row = &r.list_directory("Desktop", None, 10).unwrap().entries[0];
    assert_eq!(row.sha256, Some(digest(b"new")));
    assert!(!row.materialized);
    assert_eq!(fs::read(r.root().join(FILE)).unwrap(), b"old");
    assert_eq!(r.materialize(FILE).unwrap(), None);
}
#[test]
fn startup_does_not_republish_unchanged_older_bytes_over_remote_update() {
    let (_t, r) = new_replica(false);
    save(&r, b"old");
    r.apply_metadata(&metadata(2, b"new")).unwrap();
    assert!(r
        .reconcile_local_path(&r.root().join(FILE), "pc")
        .unwrap()
        .is_none());
    assert_eq!(
        r.current_file_version(FILE).unwrap().unwrap().2,
        digest(b"new")
    );
}
#[test]
fn incoming_commit_preserves_edit_before_watcher_capture() {
    let (_t, r) = new_replica(true);
    let a = save(&r, b"old");
    r.persist_mutation_content(&a).unwrap();
    fs::write(r.root().join(FILE), b"unsaved-to-ledger").unwrap();
    deliver(&r, 2, b"new");
    assert_eq!(fs::read(r.root().join(FILE)).unwrap(), b"new");
    assert!(r
        .version_history(FILE, None, 8)
        .unwrap()
        .entries
        .iter()
        .all(|v| v.sha256 != Some(digest(b"unsaved-to-ledger"))));
    assert!(fs::read_dir(r.root().join("Desktop"))
        .unwrap()
        .flatten()
        .any(|e| fs::read(e.path()).unwrap() == b"unsaved-to-ledger"));
}
#[test]
fn outbound_snapshot_can_supply_exact_body() {
    let (_t, r) = new_replica(false);
    let a = save(&r, b"local");
    r.queue_for("other", &a).unwrap();
    let m = FleetfilesMetadata::from_mutation(&a);
    let LocalMutation::File { source, .. } = &r.pending_for("other", 8).unwrap()[0] else {
        panic!()
    };
    assert_eq!(fs::read(source).unwrap(), b"local");
    assert!(r.materialize(FILE).unwrap().is_some());
    assert!(r
        .body_mutation("phone".into(), FILE, &m.version, 5, &digest(b"local"))
        .is_ok());
}
#[test]
fn removed_allocation_is_unavailable_in_history() {
    let (_t, r) = new_replica(true);
    let a = save(&r, b"test");
    r.persist_mutation_content(&a).unwrap();
    r.published(&FleetfilesMetadata::from_mutation(&a)).unwrap();
    let p = r.local_body_source(&digest(b"test"), 4).unwrap().unwrap();
    fs::remove_file(p).unwrap();
    fs::remove_file(r.root().join(FILE)).unwrap();
    assert!(!r.version_history(FILE, None, 8).unwrap().entries[0].content_available);
    assert!(!r.has_body(&digest(b"test"), 4));
    assert_eq!(r.materialize(FILE).unwrap(), None);
}
#[test]
fn damaged_stored_copy_permits_refetch() {
    let (_t, r) = new_replica(true);
    let a = save(&r, b"test");
    r.persist_mutation_content(&a).unwrap();
    r.published(&FleetfilesMetadata::from_mutation(&a)).unwrap();
    let p = r.local_body_source(&digest(b"test"), 4).unwrap().unwrap();
    let modified = p.metadata().unwrap().modified().unwrap();
    fs::write(&p, b"junk").unwrap();
    // Reproduce a same-tick write deterministically on fast and slow filesystems.
    fs::OpenOptions::new()
        .write(true)
        .open(&p)
        .unwrap()
        .set_modified(modified)
        .unwrap();
    fs::remove_file(r.root().join(FILE)).unwrap();
    assert!(!r.has_body(&digest(b"test"), 4));
    assert!(r.materialize(FILE).unwrap().is_none());
}
#[test]
fn working_file_rewrite_with_unchanged_timestamp_is_reverified() {
    let (_t, r) = new_replica(false);
    let path = r.root().join(FILE);
    let data = vec![1; 1024 * 1024 + 1];
    let hash = digest(&data);
    let size = data.len() as u64;
    fs::write(&path, &data).unwrap();
    let file = fs::OpenOptions::new().write(true).open(&path).unwrap();
    let when = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
    file.set_modified(when).unwrap();
    assert!(r.verify(&path, size, &hash));
    fs::write(&path, vec![2; data.len()]).unwrap();
    file.set_modified(when).unwrap();
    assert!(!r.verify(&path, size, &hash));
}
#[test]
fn interrupted_publish_recovers_immutable_version() {
    let (_t, r) = new_replica(true);
    save(&r, b"test");
    assert!(r
        .reconcile_local_path(&r.root().join(FILE), "pc")
        .unwrap()
        .is_none());
    assert!(r.pending_for("laptop", 8).unwrap().is_empty());
    fs::write(r.root().join(FILE), b"other").unwrap();
    let changes = r.pending_local().unwrap();
    assert_eq!(changes.len(), 1);
    let LocalMutation::File { source, .. } = &changes[0] else {
        panic!()
    };
    assert_eq!(fs::read(source).unwrap(), b"test");
}
#[test]
fn abandoned_transfers_consume_all_slots() {
    let (_t, r) = new_replica(false);
    for i in 0..32 {
        assert!(r
            .begin_file(
                "gone",
                format!("a{i}"),
                stamp(i + 1),
                format!("Desktop/{i}"),
                (3, digest(b"xyz")),
                true
            )
            .unwrap())
    }
    r.expire(std::time::Duration::ZERO);
    let result = r.begin_file(
        "available",
        "real".into(),
        stamp(1),
        FILE.into(),
        (3, digest(b"xyz")),
        true,
    );
    assert!(result.unwrap());
}
#[test]
#[cfg(windows)]
fn move_carries_receipts_to_new_version() {
    let (_t, r) = new_replica(true);
    let a = save(&r, b"test");
    r.persist_mutation_content(&a).unwrap();
    for d in ["pc", "laptop"] {
        r.record_replica_receipt(d, &a).unwrap()
    }
    let (v, _, _) = r.current_file_version(FILE).unwrap().unwrap();
    assert_eq!(r.replica_count(FILE, &v), 2);
    let to = "Desktop/renamed.txt";
    r.native_namespace_change(FILE, Some(to), "pc", &["laptop".into()])
        .unwrap();
    let (v, _, hash) = r.current_file_version(to).unwrap().unwrap();
    assert!(r.has_body(&hash, 4));
    assert_eq!(r.replica_count(to, &v), 2);
}
#[test]
fn exact_version_cache_only_download_can_open_without_an_allocation() {
    let (_t, r) = new_replica(false);
    let m = metadata(2, b"image");
    r.apply_metadata(&m).unwrap();
    assert!(r
        .begin_file(
            "laptop",
            "fetch".into(),
            m.version,
            m.path,
            (5, digest(b"image")),
            true
        )
        .unwrap());
    r.write_chunk("laptop", "fetch", 0, b"image").unwrap();
    r.commit_file("laptop", "fetch").unwrap();
    let p = r.materialize(FILE).unwrap().unwrap();
    assert_eq!(fs::read(p).unwrap(), b"image");
}
#[test]
fn deleting_a_parent_keeps_a_newer_child() {
    let (_t, r) = new_replica(false);
    let dir = r.root().join("Desktop/Projects");
    fs::create_dir(&dir).unwrap();
    r.capture(&dir, "pc").unwrap().unwrap();
    let child = dir.join("edit.txt");
    let m = metadata(7, b"local");
    let mut child_m = m.clone();
    child_m.path = "Desktop/Projects/edit.txt".into();
    r.apply_metadata(&child_m).unwrap();
    fs::write(&child, b"local").unwrap();
    assert!(!r.apply_delete(stamp(3), "Desktop/Projects").unwrap());
    assert!(child.exists());
    assert_eq!(
        r.current_file_version(&child_m.path)
            .unwrap()
            .unwrap()
            .0
            .counter,
        7
    );
}
#[test]
#[cfg(windows)]
fn windows_watch_without_provider_keeps_both_rename_paths() {
    let (_t, r) = new_replica(false);
    save(&r, b"before");
    let rx = r.start_watcher().unwrap();
    let mut initial = vec![];
    while let Ok(change) = rx.recv_timeout(std::time::Duration::from_millis(500)) {
        initial.push(change.path);
    }
    assert!(initial.contains(&r.root().join(FILE)));
    fs::rename(r.root().join(FILE), r.root().join("Desktop/renamed.txt")).unwrap();
    fs::write(r.root().join("Desktop/fresh.txt"), b"probe").unwrap();
    let mut seen = vec![];
    while let Ok(change) = rx.recv_timeout(std::time::Duration::from_millis(900)) {
        seen.push(change.path);
    }
    assert!(seen.contains(&r.root().join("Desktop/fresh.txt")));
    assert!(seen.contains(&r.root().join(FILE)));
    assert!(seen.contains(&r.root().join("Desktop/renamed.txt")));
}

#[test]
fn folder_pin_applies_to_future_children_and_protects_downloads() {
    let (_t, r) = new_replica(true);
    r.capture(&r.root().join("Desktop"), "pc").unwrap();
    r.set_intent(&["Desktop".into()], true).unwrap();
    let a = save(&r, b"data");
    assert!(!r.needs_pin(FILE).unwrap());
    assert!(r
        .free(FILE, "pc", &["pc".into()])
        .unwrap_err()
        .contains("offline"));
    r.apply_metadata(&metadata(5, b"new")).unwrap();
    assert!(r.needs_pin(FILE).unwrap());
    r.set_intent(&[FILE.into()], false).unwrap();
    assert!(!r.needs_pin(FILE).unwrap());
    assert!(r
        .materialize_version(FILE, Some(&FleetfilesMetadata::from_mutation(&a).version))
        .is_err());
}

#[test]
fn restart_recovers_snapshot_and_offline_preference() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("work");
    fs::create_dir_all(root.join("Desktop")).unwrap();
    let open = || {
        FleetfilesReplica::with_connection(
            root.clone(),
            Connection::open(temp.path().join("test.sqlite")).unwrap(),
        )
    };
    let r = open();
    let m = save(&r, b"first");
    r.queue_for("laptop", &m).unwrap();
    r.acknowledge("laptop", &m).unwrap();
    r.set_intent(&[FILE.into()], true).unwrap();
    drop(r);
    fs::remove_file(root.join(FILE)).unwrap();
    let r = open();
    assert!(r.needs_pin(FILE).unwrap());
    assert_eq!(r.pending_local().unwrap().len(), 1);
    let path = r.materialize(FILE).unwrap().unwrap();
    assert_eq!(fs::read(path).unwrap(), b"first");
    let activity = r
        .activity(&[FILE.into()], "pc", &["pc".into()], 2, &Default::default())
        .unwrap();
    assert_eq!(activity["items"][FILE]["state"], "pinned");
    assert_eq!(activity["items"][FILE]["copies"], 0);
    assert_eq!(activity["queued"], 1);
}

#[test]
fn missing_queue_body_does_not_starve_an_unrelated_file() {
    let (_t, r) = new_replica(false);
    let m = save(&r, b"broken");
    r.queue_for("peer", &m).unwrap();
    fs::remove_file(r.outbound_content_path(&digest(b"broken"))).unwrap();
    fs::remove_file(r.root().join(FILE)).unwrap();
    let p = r.root().join("Desktop/second.txt");
    fs::write(&p, b"next").unwrap();
    let change = r.capture(&p, "pc").unwrap().unwrap();
    r.queue_for("peer", &change).unwrap();
    assert_eq!(r.pending_for("peer", 8).unwrap().len(), 1);
    assert_eq!(r.pending_local().unwrap().len(), 1);
}

#[test]
fn releasing_a_dirty_or_only_copy_fails_closed() {
    let (_t, r) = new_replica(false);
    let m = save(&r, b"original");
    r.published(&FleetfilesMetadata::from_mutation(&m)).unwrap();
    assert!(r.free(FILE, "pc", &[]).is_err());
    fs::write(r.root().join(FILE), b"modified").unwrap();
    r.record_replica_receipt("laptop", &m).unwrap();
    assert!(r.free(FILE, "pc", &["laptop".into()]).is_err());
    assert_eq!(fs::read(r.root().join(FILE)).unwrap(), b"modified");
}
