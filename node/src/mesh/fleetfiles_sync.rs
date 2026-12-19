//! Fleetfiles transport orchestration. Capture only writes the local outbox.
//! Presence, the recovery worker and manual retry share the same drain.
use super::*;

pub(super) fn protected_capacity(budgets: Vec<u128>, copies: u8, reserve: u8) -> u64 {
    let mut high = budgets.iter().sum::<u128>() / u128::from(copies.max(1));
    let mut low = 0;
    // No device can supply two independent copies of the same byte.
    while low < high {
        let mid = low + (high - low).div_ceil(2);
        if budgets.iter().map(|v| mid.min(*v)).sum::<u128>() >= mid * u128::from(copies) {
            low = mid;
        } else {
            high = mid - 1
        }
    }
    (low * u128::from(100u8.saturating_sub(reserve)) / 100).min(u128::from(u64::MAX)) as u64
}

impl Mesh {
    pub(super) fn start_fleetfiles_repair(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        crate::spawn(async move {
            let mut next = Instant::now();
            let mut review = next + Duration::from_secs(90);
            while let Some(mesh) = weak.upgrade() {
                if Instant::now() >= next {
                    next = Instant::now() + Duration::from_secs(30);
                    mesh.fleetfiles.sweep();
                    if Instant::now() >= review {
                        review = Instant::now() + Duration::from_secs(900);
                        if let Err(e) = mesh.repair_placements().await {
                            tracing::debug!("Fleetfiles placement review deferred: {e}");
                        }
                    }
                    if mesh.fleetfiles.take_overflow() {
                        let _ = mesh.fleetfiles.rescan();
                    }
                    let online = mesh.service_profiles.snapshot();
                    for peer in mesh.fleetfiles.queued_targets().unwrap_or_default() {
                        if mesh.peer_supports_feature(&peer, FEATURE_FLEETFILES_LEDGER)
                            && online
                                .iter()
                                .any(|p| same_node(&p.peer, &peer) && p.state == "online")
                        {
                            mesh.schedule_fleetfiles_drain(&peer);
                        }
                    }
                }
                let replica = mesh.fleetfiles.clone();
                let batch = tokio::task::spawn_blocking(move || replica.pending_local()).await;
                match batch {
                    Ok(Ok(changes)) => {
                        let full = changes.len() == 32;
                        let mut failed = false;
                        for change in changes {
                            let metadata = FleetfilesMetadata::from_mutation(&change);
                            if let Err(e) = mesh.publish_fleetfiles_change(change).await {
                                mesh.fleetfiles.issue(&metadata.path, &e);
                                failed = true;
                            }
                        }
                        if full && !failed {
                            tokio::task::yield_now().await;
                            continue;
                        }
                    }
                    Ok(Err(e)) => mesh.fleetfiles.issue("Pending changes", &e),
                    Err(_) => break,
                }
                tokio::select! {
                    _=tokio::time::sleep(next.saturating_duration_since(Instant::now()))=>{},
                    _=mesh.fleetfiles_repair.notified()=>{}
                }
            }
        });
        let weak = Arc::downgrade(self);
        crate::spawn(async move {
            let mut cursor = String::new();
            while let Some(mesh) = weak.upgrade() {
                let page = mesh.fleetfiles.pin_page(&cursor).unwrap_or_default();
                for path in &page {
                    cursor.clone_from(path);
                    if mesh.fleetfiles.needs_pin(path).unwrap_or(false) {
                        if let Err(e) = mesh.fleetfiles_materialize(path.clone()).await {
                            mesh.fleetfiles.issue(path, &e);
                        }
                    }
                }
                if page.len() < 64 {
                    cursor.clear();
                    tokio::select! {
                        _=tokio::time::sleep(Duration::from_secs(60))=>{},
                        _=mesh.fleetfiles.pins_changed().notified()=>{}
                    }
                } else {
                    tokio::task::yield_now().await
                }
            }
        });
    }

    fn storage_devices(&self) -> (String, Vec<String>, u8) {
        let plan = self.storage_plan.snapshot();
        let local = self.local_node_id().unwrap_or_default();
        let devices = plan
            .allocations
            .iter()
            .filter(|a| a.enabled)
            .map(|a| pubkey_part(&a.device).to_owned())
            .collect();
        (
            pubkey_part(&local).to_owned(),
            devices,
            plan.policy.value.replicas.max(1),
        )
    }

    pub(crate) async fn fleetfiles_activity(&self, paths: Vec<String>) -> Result<Value, String> {
        if paths.len() > 1024 {
            return Err("Request at most 1024 items at once".into());
        }
        let (local, devices, copies) = self.storage_devices();
        let replica = self.fleetfiles.clone();
        let peers = self
            .service_profiles
            .snapshot()
            .into_iter()
            .filter(|p| p.state == "online")
            .map(|p| pubkey_part(&p.peer).to_string())
            .collect::<HashSet<_>>();
        tokio::task::spawn_blocking(move || {
            replica.activity(&paths, &local, &devices, copies, &peers)
        })
        .await
        .map_err(|e| e.to_string())?
    }

    pub(crate) async fn fleetfiles_storage_action(
        self: &Arc<Self>,
        paths: Vec<String>,
        action: String,
    ) -> Result<Value, String> {
        if !self.fleetfiles_available {
            return Err("Fleetfiles is unavailable on this device".into());
        }
        if action == "retry" {
            self.fleetfiles_retry.notify_one();
            self.fleetfiles_repair.notify_one();
            self.fleetfiles.pins_changed().notify_one();
            let scan = self.fleetfiles.rescan();
            for peer in self.fleetfiles.queued_targets()? {
                self.schedule_fleetfiles_drain(&peer);
            }
            self.repair_placements().await?;
            scan?;
            return Ok(json!({}));
        }
        if paths.is_empty() || paths.len() > 1024 {
            return Err("Select up to 1024 items".into());
        }
        if action == "dismissIssue" {
            // Acknowledge only this local warning. Never change a file,
            // cancel a transfer or discard a pending update on dismissal.
            if paths.len() != 1 {
                return Err("Choose one warning to dismiss".into());
            }
            self.fleetfiles.issue(&paths[0], "");
            return Ok(json!({}));
        }
        if action == "trashed" {
            let local = self
                .resolve_local_id()
                .await
                .ok_or("Fleetfiles identity is not ready")?;
            let replica = self.fleetfiles.clone();
            let result = tokio::task::spawn_blocking(move || {
                for path in paths {
                    replica.record_trashed(&path, pubkey_part(&local))?;
                }
                Ok::<_, String>(())
            })
            .await
            .map_err(|e| e.to_string())?;
            self.fleetfiles_repair.notify_one();
            result?;
            return Ok(json!({}));
        }
        if action == "pin" || action == "unpin" {
            let replica = self.fleetfiles.clone();
            tokio::task::spawn_blocking(move || replica.set_intent(&paths, action == "pin"))
                .await
                .map_err(|e| e.to_string())??;
            return Ok(json!({}));
        }
        if !matches!(action.as_str(), "free" | "download") {
            return Err("Unknown Fleetfiles action".into());
        }
        let mut failed = Vec::new();
        let mut done = 0;
        let (local, devices, _) = self.storage_devices();
        for path in self.fleetfiles.selected_files(&paths)? {
            let result = if action == "free" {
                let replica = self.fleetfiles.clone();
                let (path, local, devices) = (path.clone(), local.clone(), devices.clone());
                tokio::task::spawn_blocking(move || replica.free(&path, &local, &devices))
                    .await
                    .map_err(|e| e.to_string())?
            } else {
                self.fleetfiles_materialize(path.clone()).await.map(|_| ())
            };
            match result {
                Ok(()) => {
                    self.fleetfiles.clear_transient(&path);
                    done += 1;
                }
                Err(e) => {
                    self.fleetfiles.issue(&path, &e);
                    failed.push(format!("{path}: {e}"));
                }
            }
        }
        Ok(json!({"completed":done,"failed":failed}))
    }

    async fn repair_placements(self: &Arc<Self>) -> Result<(), String> {
        let (local, devices, copies) = self.storage_devices();
        if local.is_empty() {
            return Ok(());
        }
        self.reconcile_local_storage_allocations();
        let replica = self.fleetfiles.clone();
        let changes = tokio::task::spawn_blocking(move || {
            replica.repair_candidates(&local, &devices, copies)
        })
        .await
        .map_err(|e| e.to_string())??;
        for change in changes {
            self.publish_fleetfiles_change(change).await?;
        }
        Ok(())
    }
}

#[test]
fn fleetfiles_capacity_respects_device_boundaries() {
    assert_eq!(protected_capacity(vec![100, 1], 2, 0), 1);
    assert_eq!(protected_capacity(vec![100, 100, 100], 2, 10), 135);
    assert_eq!(protected_capacity(vec![100], 2, 0), 0);
}
