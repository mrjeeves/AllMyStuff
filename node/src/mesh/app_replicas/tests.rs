use super::*;
use crate::canvas::CanvasStamp;
use crate::fleetfiles::{FleetfilesReplica, StorageAllocationRoot};
use crate::mesh::tests::NoopSink;
use crate::mesh::{ControlClient, Ownership, Session, StoragePlanStore};

const INSTANCE: &str = "ef34a712-2adf-4fb3-9343-ffdb430f5bcb";
fn record(id: &str, actor: &str, value: Value) -> CanvasRecord {
    CanvasRecord {
        id: id.into(),
        kind: "preference".into(),
        value: Some(value),
        stamp: CanvasStamp {
            actor: actor.into(),
            counter: 1,
        },
        deleted: false,
    }
}
fn example() -> Vec<CanvasRecord> {
    let actor = &hash("phone")[..24];
    let path = "edits.yjs";
    let base = format!(
        "{PREFIX}home.calendar/{INSTANCE}/data/{actor}/{}",
        hash(path)
    );
    let blocks = [hash("meeting")];
    vec![
        record(
            "home.calendar",
            "phone",
            json!({"instance":INSTANCE,"app":{"id":"home.calendar","format":"ams.app/v1","page":{"html":"","bundle":{"sha256":hash("zip"),"bytes":3}}}}),
        ),
        record(
            &base,
            "phone",
            json!({"path":path,"clock":{(actor):1},"bytes":7,"count":1,"removed":false,"at":1,"digest":hash(&json!([7,false,blocks]).to_string())}),
        ),
        record(&format!("{base}/0"), "phone", json!({"blocks":blocks})),
    ]
}
fn store(limit: u64) -> (tempfile::TempDir, FleetfilesReplica, StorageAllocationRoot) {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("visible");
    std::fs::create_dir_all(root.join("Desktop")).unwrap();
    let replica = FleetfilesReplica::memory(root);
    let a = StorageAllocationRoot {
        id: "disk".into(),
        root: dir.path().join("allocation"),
        quota_bytes: limit,
    };
    replica.set_storage_allocations(vec![a.clone()], "host".into(), 30);
    (dir, replica, a)
}
fn save() -> Object {
    catalog(&example())
        .into_values()
        .find(|o| o.area.is_some())
        .unwrap()
}
#[test]
fn catalog_rejects_unpublished_cross_install_and_incomplete_files() {
    let mut rows = example();
    assert_eq!(catalog(&rows).len(), 2);
    assert_eq!(catalog(&rows[..2]).len(), 1);
    rows[2].stamp.actor = "other".into();
    assert_eq!(catalog(&rows).len(), 1);
    rows[2].stamp.actor = "phone".into();
    rows[2].value = Some(json!({"blocks":[hash("corrupt")]}));
    assert_eq!(catalog(&rows).len(), 1);
    rows = example();
    rows[0].value.as_mut().unwrap()["instance"] = json!("another");
    assert_eq!(catalog(&rows).len(), 1);
    rows[0].deleted = true;
    assert!(catalog(&rows).is_empty());
}
#[test]
fn concurrent_delete_keeps_a_conflict_but_a_causal_delete_expires_the_body() {
    let mut rows = example();
    let actor = &hash("pc")[..24];
    let base = rows[1].id.replace(&hash("phone")[..24], actor);
    rows.push(record(&base,"pc",json!({"path":"edits.yjs","clock":{(actor):1},"bytes":0,"removed":true,"count":0,"at":2,"digest":hash("[0,true,[]]")})));
    assert_eq!(catalog(&rows).len(), 2);
    rows[3].value.as_mut().unwrap()["clock"][&hash("phone")[..24]] = json!(1);
    assert_eq!(catalog(&rows).len(), 1);
}
#[test]
fn reservations_share_disk_budget_without_becoming_files() {
    let (_tmp, r, a) = store(10);
    let obj = save();
    let path = r.root().join("Desktop/doc");
    std::fs::write(&path, b"1234").unwrap();
    let mutation = r.capture(&path, "host").unwrap().unwrap();
    let mut w = r.app_begin("one", &obj).unwrap();
    assert!(r.persist_mutation_content(&mutation).is_err());
    assert!(r.app_read("one", &obj, None).is_err());
    w.append(0, b"corrupt").unwrap();
    assert!(r.app_finish(w).is_err());
    assert!(r.app_read("one", &obj, None).is_err());
    assert!(r.persist_mutation_content(&mutation).unwrap());
    assert!(r.app_begin("one", &obj).is_err());
    r.set_storage_allocations(
        vec![StorageAllocationRoot {
            quota_bytes: 11,
            ..a.clone()
        }],
        "host".into(),
        30,
    );
    let mut w = r.app_begin("one", &obj).unwrap();
    w.append(0, b"meeting").unwrap();
    r.app_finish(w).unwrap();
    assert_eq!(r.local_content_bytes(), Some(11));
    assert_eq!(r.logical_used_bytes(), 4);
    assert_eq!(r.app_read("one", &obj, Some(0)).unwrap(), b"meeting");
    assert!(r.app_read("two", &obj, None).is_err());
    assert!(r
        .app_read(
            "one",
            &Object {
                area: None,
                ..obj.clone()
            },
            None
        )
        .is_err());
    r.app_sweep("two", &HashSet::new(), u64::MAX).unwrap();
    assert!(r.app_read("one", &obj, None).is_ok());
    r.app_sweep("one", &HashSet::new(), u64::MAX).unwrap();
    assert!(r.app_read("one", &obj, None).is_err());
    assert_eq!(r.local_content_bytes(), Some(4));
}
#[test]
fn partial_archive_resumes_only_on_an_enabled_allocation() {
    let (_tmp, r, a) = store(100000);
    let bytes = "z".repeat(CHUNK as usize + 7);
    let obj = Object {
        hash: hash(&bytes),
        area: None,
        bytes: bytes.len() as u64,
    };
    let mut w = r.app_begin("fleet", &obj).unwrap();
    assert!(w.append(1, b"bad").is_err());
    w.append(0, &bytes.as_bytes()[..CHUNK as usize]).unwrap();
    drop(w);
    assert!(r.app_read("fleet", &obj, None).is_err());
    let mut w = r.app_begin("fleet", &obj).unwrap();
    assert_eq!(w.next(), 1);
    w.append(1, b"zzzzzzz").unwrap();
    r.set_storage_allocations(vec![], "host".into(), 30);
    assert!(r.app_finish(w).is_err());
    assert!(r.app_begin("fleet", &obj).is_err());
    r.set_storage_allocations(vec![a], "host".into(), 30);
    assert!(r.app_read("fleet", &obj, None).is_err());
}
#[test]
fn replica_policy_counts_distinct_hosts() {
    let host = |name: &str, role, room| Host {
        device: name.to_owned(),
        role,
        room,
    };
    use DeviceServiceRole::*;
    let mut hosts = vec![
        host("pc", Automatic, 1024),
        host("nas", AlwaysOn, 1024),
        host("nas", AlwaysOn, 1024),
        host("travel", Personal, 1024),
    ];
    let obj = save();
    assert!(selected("nas", &hosts, 1, &obj));
    assert!(!selected("pc", &hosts, 1, &obj));
    assert!(selected("pc", &hosts, 2, &obj));
    assert!(!selected("travel", &hosts, 2, &obj));
    hosts[0].room = 1;
    assert!(selected("travel", &hosts, 2, &obj));
    assert!(!selected("phone", &hosts, 5, &obj));
}

#[tokio::test]
async fn headless_host_serves_after_sender_leaves_and_rechecks_access() {
    let (_tmp, store, a) = store(128);
    let mut mesh = Mesh::new(Arc::new(ControlClient::new().unwrap()), Arc::new(NoopSink));
    let m = Arc::get_mut(&mut mesh).unwrap();
    m.ownership = Arc::new(Ownership::memory());
    m.ownership.start_fleet("host", "Host", "Test").unwrap();
    let scope = m.ownership.fleet_network_id().unwrap();
    m.state.lock().session = Some(Session::new("host"));
    m.storage_plan = StoragePlanStore::memory();
    m.storage_plan
        .set_allocation("host", "host".into(), "disk".into(), 128, true)
        .unwrap();
    m.fleetfiles = Arc::new(store);
    m.fleet_authorized
        .lock()
        .extend(["host".to_string(), "other".to_string()]);
    *m.app_replicas.catalog.lock() = Some((scope.clone(), Arc::new(catalog(&example()))));
    let obj = save();
    let (tx, mut rx) = mpsc::channel(8);
    let id = "fleet-store/fixture";
    let mut ready = packet(&obj, id, -1);
    ready["data"] = json!("ready");
    let mut data = packet(&obj, id, 0);
    data["data"] = json!(STANDARD.encode("meeting"));
    tx.try_send(("host".into(), ready)).unwrap();
    tx.try_send(("host".into(), data)).unwrap();
    drop(tx);
    m.receive_body(&scope, "host", &obj, id, &mut rx)
        .await
        .unwrap();
    let check =
        json!({"id":"status","index":-1,"area":obj.area,"checkStorage":[obj.hash,hash("other")]});
    let status = m.replica_answer(&scope, "other", &check).await.unwrap();
    assert_eq!(status["verified"], json!([obj.hash]));
    let ask = packet(&obj, "restore", -1);
    assert_eq!(
        m.replica_answer(&scope, "other", &ask).await.unwrap()["stored"],
        true
    );
    let read = packet(&obj, "restore", 0);
    let reply = m.replica_answer(&scope, "other", &read).await.unwrap();
    assert_eq!(reply["data"], STANDARD.encode("meeting"));
    assert!(m.replica_answer(&scope, "guest", &read).await.is_none());
    assert!(m.replica_answer("another", "other", &read).await.is_none());
    m.fleet_limited.lock().insert("other".into());
    assert!(m.replica_answer(&scope, "other", &read).await.is_none());
    m.fleet_limited.lock().clear();
    m.fleetfiles
        .set_storage_allocations(Vec::new(), "host".into(), 30);
    assert!(m.replica_answer(&scope, "other", &read).await.is_none());
    m.fleetfiles
        .set_storage_allocations(vec![a], "host".into(), 30);
    *m.app_replicas.catalog.lock() = Some((scope.clone(), Arc::new(Catalog::new())));
    assert!(m.replica_answer(&scope, "other", &read).await.is_none());
}
