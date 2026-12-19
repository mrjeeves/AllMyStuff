//! Optional live quorum for *reading* one directly managed roster.
//! An owner enrolls a fixed set on the granting side. The normal signer is
//! the only writer. If absent, enough of the other devices must independently
//! agree on the grant generation and signed roles for each read. No leases.
use super::*;
use futures_util::{stream::FuturesUnordered, StreamExt};
use sha2::{Digest, Sha256};

pub(super) const SINGLE: &str =
    "Turn off roster failover on the granting fleet before moving or changing this bridge.";
const PENDING: &str =
    "Roster withdrawal pending. Bring the enrolled devices online and retry in External managers.";
const NO_QUORUM: &str =
    "The bridge host is offline and there are not enough matching live roster confirmations.";
const MAX_BACKUPS: usize = 6;

pub(super) fn eligible(roles: &Roles, peer: &str, managers: bool) -> bool {
    matches!(roles.get(peer).map(String::as_str), Some("owner"))
        || managers && roles.get(peer).is_some_and(|r| r == "controller")
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Group {
    fleet: String,
    host: String,
    issuer: String,
    gateway: String,
    managers: bool,
    token: String,
    peers: Vec<String>,
}

impl Group {
    // The primary is a voter. Never shrink the denominator during an outage.
    fn majority(&self) -> usize {
        self.peers.len().div_ceil(2) + 1
    }
    fn valid(&self) -> bool {
        let valid_peer = |id: &str| {
            Contact {
                peer: id.into(),
                fleet: self.fleet.clone(),
                name: String::new(),
            }
            .valid()
        };
        valid_id(&self.token)
            && valid_peer(&self.host)
            && valid_peer(&self.issuer)
            && valid_peer(&self.gateway)
            && self.host != self.gateway
            && (2..=MAX_BACKUPS).contains(&self.peers.len())
            && self.peers.windows(2).all(|pair| pair[0] < pair[1])
            && self
                .peers
                .iter()
                .all(|p| valid_peer(p) && p != &self.host && p != &self.gateway)
    }
    fn allows(&self, home: &Contact, roles: &Roles, manager: bool) -> bool {
        self.fleet == home.fleet
            && self.peers.contains(&home.peer)
            && eligible(roles, &home.peer, self.managers)
            && (!manager || self.managers)
            && role(roles, &self.host) == Some("owner")
            && role(roles, &self.issuer) == Some("owner")
    }
    fn listed(&self, rows: &[Value], peer: &str) -> bool {
        rows.iter().any(|row| {
            row["id"] == peer
                && row["fixed"] == false
                && (row["role"] == "owner" || self.managers && row["role"] == "controller")
        })
    }
    fn room(&self, id: &str) -> String {
        bridge::room("ams-mgr-", &format!("roster/{}/{id}", self.token))
    }
    fn matches_route(&self, link: &Link, peer: &str) -> bool {
        self.gateway == peer
            && self.host == link.contact.peer
            && self.fleet == link.contact.fleet
            && link.bridge == Mode::On
            && link.moving.is_none()
            && (!link.pin.manager || self.managers)
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub(super) struct State {
    // Grant IDs never go to replicas. Replicas hold only read policies.
    active: BTreeMap<String, Group>,
    preparing: BTreeMap<String, Group>,
    retiring: BTreeMap<String, Group>,
    // Keep only outstanding cleanup deliveries after the old generation
    // can no longer form a majority. Retries are driven by peer presence.
    outbox: BTreeMap<String, HashSet<String>>,
    replicas: BTreeMap<String, Group>,
    withdrawn: HashSet<String>,
    routes: BTreeMap<String, Group>,
}
#[derive(Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub(super) enum Local {
    Enroll {
        group: Group,
    },
    Withdraw {
        token: String,
    },
    Confirm {
        token: String,
        digest: String,
        manager: bool,
    },
}

fn digest(group: &Group, roles: &Roles) -> Result<String, String> {
    // The roles map is ordered. Different signed membership views cannot vote
    // together. Labels and presence are intentionally outside the decision.
    Ok(URL_SAFE_NO_PAD.encode(Sha256::digest(
        serde_json::to_vec(&(group, roles)).map_err(|_| STALE)?,
    )))
}

impl State {
    pub(super) fn configured(&self, id: &str) -> bool {
        self.active.contains_key(id)
            || self.preparing.contains_key(id)
            || self.retiring.contains_key(id)
    }
    pub(super) fn settings(&self) -> Value {
        json!({"groups":self.active.iter().map(|(k,v)|(k.clone(),v.peers.clone())).collect::<BTreeMap<_,_>>(),
            "pending":self.retiring.keys().chain(self.preparing.keys()).collect::<Vec<_>>()})
    }
    pub(super) fn advertise(&self, link: &Link, page: &mut Value) {
        if let Some(g) = self.active.get(&link.id) {
            page["roster_group"] = json!(g);
        }
    }
    pub(super) fn forget(&mut self, id: &str) {
        self.routes.remove(id);
    }
    pub(super) fn routes(&self, book: &Book) -> HashMap<String, String> {
        let mut out = HashMap::new();
        for g in self.replicas.values() {
            out.insert(g.room(&book.peer), g.gateway.clone());
        }
        for link in &book.destinations {
            if let Some(g) = self
                .routes
                .get(&link.id)
                .filter(|g| g.matches_route(link, &book.peer))
            {
                for peer in &g.peers {
                    out.insert(g.room(peer), peer.clone());
                }
            }
        }
        out
    }
    pub(super) fn dial(&self, network: &str, peer: &str) -> bool {
        self.routes
            .values()
            .any(|g| g.peers.iter().any(|p| p == peer) && g.room(peer) == network)
    }
    fn key(peer: &str, token: &str) -> String {
        format!("{peer}/{token}")
    }
    fn enroll(
        &mut self,
        home: &Contact,
        roles: &Roles,
        from: &str,
        g: Group,
    ) -> Result<(), String> {
        if from != g.host
            || !g.valid()
            || !g.allows(home, roles, false)
            || self.withdrawn.contains(&Self::key(from, &g.token))
            || self.replicas.len() >= MAX_LINKS
            || self.replicas.get(&g.token).is_some_and(|old| *old != g)
        {
            return Err(DENIED.into());
        }
        self.replicas.insert(g.token.clone(), g);
        Ok(())
    }
    fn confirms(
        &self,
        home: &Contact,
        roles: &Roles,
        from: &str,
        token: &str,
        expected: &str,
        manager: bool,
    ) -> bool {
        self.replicas.get(token).is_some_and(|g| {
            from != home.peer
                && g.allows(home, roles, manager)
                && g.peers.iter().any(|p| p == from)
                && eligible(roles, from, g.managers)
                && digest(g, roles).is_ok_and(|actual| actual == expected)
        })
    }
    fn withdraw(&mut self, from: &str, token: &str) -> Result<(), String> {
        if !valid_id(token) || self.replicas.get(token).is_some_and(|g| g.host != from) {
            return Err(DENIED.into());
        }
        self.replicas.remove(token);
        self.withdrawn.insert(Self::key(from, token));
        Ok(())
    }
    pub(super) fn retire(&mut self, id: &str) {
        if let Some(g) = self.active.remove(id).or_else(|| self.preparing.remove(id)) {
            self.outbox
                .insert(g.token.clone(), g.peers.iter().cloned().collect());
            self.retiring.insert(id.to_string(), g);
        }
    }
    fn acknowledged(&mut self, token: &str, peer: &str) {
        let Some(peers) = self.outbox.get_mut(token) else {
            return;
        };
        peers.remove(peer);
        // Even if all remaining backups are partitioned together, they
        // cannot answer once fewer than a full majority remain.
        self.retiring
            .retain(|_, g| g.token != token || peers.len() >= g.majority());
        if peers.is_empty() {
            self.outbox.remove(token);
        }
    }
    pub(super) fn pending_peers(&self) -> HashSet<String> {
        self.outbox.values().flatten().cloned().collect()
    }
}

impl Mesh {
    pub(super) async fn local_roster(
        self: &Arc<Self>,
        home: &Contact,
        from: &str,
        op: Local,
    ) -> Answer {
        let guard = self.management.edit.lock().await;
        let roles = self.manager_roles(home).await?;
        let mut book = load(home)?;
        match op {
            Local::Enroll { group } => book.roster.enroll(home, &roles, from, group)?,
            Local::Withdraw { token } => {
                if !book.roster.replicas.contains_key(&token) && role(&roles, from) != Some("owner")
                {
                    return Err(DENIED.into());
                }
                book.roster.withdraw(from, &token)?;
            }
            Local::Confirm {
                token,
                digest: expected,
                manager,
            } => {
                if !book
                    .roster
                    .confirms(home, &roles, from, &token, &expected, manager)
                {
                    return Err(DENIED.into());
                }
                return Ok(Value::Bool(true));
            }
        }
        save(&book)?;
        drop(guard);
        self.restore_manager_bridges().await?;
        Ok(Value::Bool(true))
    }

    // A new, authenticated request nonce is bound to each individual reply
    // by call_manager. Only one vote per fixed peer can enter the tally.
    async fn ask_group(
        self: &Arc<Self>,
        home: &Contact,
        g: &Group,
        op: impl Fn() -> Local,
        need: usize,
    ) -> bool {
        let mut calls = FuturesUnordered::new();
        for peer in &g.peers {
            if *peer != home.peer {
                calls.push(self.call_manager(peer, RequestBody::RosterLocal { op: op() }));
            }
        }
        let mut count = 0;
        while let Some(reply) = calls.next().await {
            if matches!(reply, Ok(Value::Bool(true))) {
                count += 1;
            }
            if count >= need {
                return true;
            }
        }
        false
    }

    pub(super) async fn configure_roster(
        self: &Arc<Self>,
        home: &Contact,
        from: &str,
        id: String,
        mut peers: Vec<String>,
    ) -> Answer {
        peers.sort();
        let guard = self.management.edit.lock().await;
        let roles = self.manager_roles(home).await?;
        if manager(&roles, from)? || manager(&roles, &home.peer)? {
            return Err(DENIED.into());
        }
        let mut book = load(home)?;
        if peers.is_empty() {
            book.roster.retire(&id);
            save(&book)?;
            *self.management.withdrawals.lock() = book.roster.pending_peers();
            drop(guard);
            return self.withdraw_roster(home, &id).await;
        }
        let link = book
            .grants
            .iter()
            .find(|l| l.id == id)
            .ok_or(STALE)?
            .clone();
        let group = Group {
            fleet: home.fleet.clone(),
            host: home.peer.clone(),
            issuer: link.issuer.clone(),
            gateway: link.contact.peer.clone(),
            managers: link.include,
            token: random_id()?,
            peers,
        };
        if !group.valid()
            || link.moving.is_some()
            || link.bridge != Mode::On
            || book.roster.configured(&id)
            || role(&roles, &link.issuer) != Some("owner")
            || link.pin.manager && !link.include
            || group
                .peers
                .iter()
                .any(|p| !eligible(&roles, p, link.include))
        {
            return Err(
                "Choose two to six other eligible devices for this active owner bridge.".into(),
            );
        }
        // Reserve the generation before contacting anyone. A crash or a
        // partially successful enrollment can only leave cleanup pending.
        book.roster.preparing.insert(id.clone(), group.clone());
        save(&book)?;
        drop(guard);
        let all = self
            .ask_group(
                home,
                &group,
                || Local::Enroll {
                    group: group.clone(),
                },
                group.peers.len(),
            )
            .await;
        let guard = self.management.edit.lock().await;
        let mut book = load(home)?;
        if !all
            || !book.grants.contains(&link)
            || self.manager_roles(home).await? != roles
            || book.roster.preparing.get(&id) != Some(&group)
        {
            if book.roster.preparing.get(&id) == Some(&group) {
                book.roster.retire(&id);
                save(&book)?;
                *self.management.withdrawals.lock() = book.roster.pending_peers();
            }
            drop(guard);
            self.withdraw_roster(home, &id).await?;
            return Err(
                "Enrollment incomplete. Bring every selected device online and update AMS.".into(),
            );
        }
        book.roster.preparing.remove(&id);
        book.roster.active.insert(id, group);
        save(&book)?;
        Ok(Value::Null)
    }

    pub(super) async fn withdraw_roster(self: &Arc<Self>, home: &Contact, id: &str) -> Answer {
        let Some(group) = load(home)?.roster.retiring.get(id).cloned() else {
            return Ok(Value::Null);
        };
        let pending = load(home)?
            .roster
            .outbox
            .remove(&group.token)
            .unwrap_or_default();
        let mut calls = FuturesUnordered::new();
        for peer in &pending {
            calls.push(self.deliver_withdrawal(home, peer, &group.token));
        }
        while calls.next().await.is_some() {}
        let book = load(home)?;
        if book.roster.retiring.contains_key(id) {
            return Err(PENDING.into());
        }
        Ok(Value::Null)
    }

    async fn deliver_withdrawal(self: &Arc<Self>, home: &Contact, peer: &str, token: &str) {
        let op = Local::Withdraw {
            token: token.into(),
        };
        if let Ok(Value::Bool(true)) = self
            .call_manager(peer, RequestBody::RosterLocal { op })
            .await
        {
            let _guard = self.management.edit.lock().await;
            let Ok(mut book) = load(home) else {
                return;
            };
            if self.manager_home().as_ref() != Ok(home) {
                return;
            }
            book.roster.acknowledged(token, peer);
            if let Err(e) = save(&book) {
                tracing::warn!("Saving roster withdrawal: {e}");
            }
            *self.management.withdrawals.lock() = book.roster.pending_peers();
        }
    }

    pub(in crate::mesh) fn retry_roster_withdrawals(self: &Arc<Self>, peer: &str) {
        let peer = pubkey_part(peer).to_owned();
        if !self.management.withdrawals.lock().remove(&peer) {
            return;
        }
        let mesh = self.clone();
        crate::spawn(async move {
            let Ok(home) = mesh.manager_home() else {
                return;
            };
            let Ok(book) = load(&home) else {
                return;
            };
            for (token, peers) in book.roster.outbox {
                if peers.contains(&peer) {
                    mesh.deliver_withdrawal(&home, &peer, &token).await;
                }
            }
            let _guard = mesh.management.edit.lock().await;
            if let Ok(book) = load(&home) {
                *mesh.management.withdrawals.lock() = book.roster.pending_peers();
            }
        });
    }

    pub(super) async fn replica_read(
        self: &Arc<Self>,
        home: &Contact,
        from: &str,
        token: &str,
        manager: bool,
    ) -> Answer {
        let g = load(home)?.roster.replicas.remove(token).ok_or(DENIED)?;
        let roles = self.manager_roles(home).await?;
        if g.gateway != from || !g.allows(home, &roles, manager) {
            return Err(DENIED.into());
        }
        let expected = digest(&g, &roles)?;
        let majority = self
            .ask_group(
                home,
                &g,
                || Local::Confirm {
                    token: g.token.clone(),
                    digest: expected.clone(),
                    manager,
                },
                g.majority() - 1,
            )
            .await;
        if !majority {
            return Err(NO_QUORUM.into());
        }
        let page = self
            .manage_roster(home, &roles, &Book::default(), Task::Probe, false)
            .await?;
        let _guard = self.management.edit.lock().await;
        if self.manager_roles(home).await? != roles
            || load(home)?.roster.replicas.get(token) != Some(&g)
        {
            return Err(STALE.into());
        }
        let rows: Vec<_> = page["devices"]
            .as_array()
            .ok_or(STALE)?
            .iter()
            .filter(|d| d["id"].as_str().is_some_and(|id| roles.contains_key(id)))
            .collect();
        Ok(json!(rows))
    }

    async fn learn_roster(
        self: &Arc<Self>,
        home: &Contact,
        link: &Link,
        page: &mut Value,
    ) -> Result<(), String> {
        let proposed = page
            .as_object_mut()
            .and_then(|obj| obj.remove("roster_group"))
            .and_then(|raw| serde_json::from_value::<Group>(raw).ok())
            .filter(|g| {
                g.valid()
                    && g.matches_route(link, &home.peer)
                    && page["home"]["fleet"] == g.fleet
                    && page["home"]["peer"] == g.host
                    && page["devices"]
                        .as_array()
                        .is_some_and(|rows| g.peers.iter().all(|peer| g.listed(rows, peer)))
            });
        let guard = self.management.edit.lock().await;
        let mut book = load(home)?;
        if !book.destinations.contains(link) {
            return Err(STALE.into());
        }
        if book.roster.routes.get(&link.id) == proposed.as_ref() {
            return Ok(());
        }
        if let Some(g) = proposed {
            book.roster.routes.insert(link.id.clone(), g);
        } else {
            book.roster.forget(&link.id);
        }
        save(&book)?;
        drop(guard);
        let mesh = self.clone();
        crate::spawn(async move {
            if let Err(e) = mesh.restore_manager_bridges().await {
                tracing::warn!("Roster routes: {e}");
            }
        });
        Ok(())
    }

    pub(super) async fn direct_roster(
        self: &Arc<Self>,
        home: &Contact,
        link: &Link,
        actor: &str,
        as_manager: bool,
        browse: bool,
    ) -> Answer {
        let request = |task| RequestBody::Forward {
            fleet: link.contact.fleet.clone(),
            via: vec![home.fleet.clone()],
            id: link.id.clone(),
            manager: as_manager,
            route: vec![],
            task,
        };
        let group = load(home)?
            .roster
            .routes
            .remove(&link.id)
            .filter(|g| g.matches_route(link, &home.peer) && (!as_manager || g.managers));
        let first = if browse && group.is_none() {
            Task::Browse
        } else {
            Task::Probe
        };
        // Never try a backup after a denial. A transport miss is different.
        match self.call_manager(&link.contact.peer, request(first)).await {
            Ok(mut page) => {
                self.learn_roster(home, link, &mut page).await?;
                return Ok(page);
            }
            Err(e) if e == NO_LIVE && group.is_some() => {}
            Err(e) => return Err(e),
        }
        let g = group.ok_or(STALE)?;
        // One responder collects the live confirmations on its closed fleet.
        // Skip unreachable routes without dialing or walking the user's meshes.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        for peer in &g.peers {
            let read = self.call_manager(
                peer,
                RequestBody::ReadRoster {
                    token: g.token.clone(),
                    manager: as_manager,
                },
            );
            let Ok(reply) = tokio::time::timeout_at(deadline, read).await else {
                break;
            };
            match reply {
                // A reachable backup can still be partitioned from its own
                // peers. A different one may see a matching live majority.
                Err(e) if e == NO_LIVE || e == NO_QUORUM => continue,
                Ok(Value::Array(rows)) => {
                    let roles = self.manager_roles(home).await?;
                    let book = load(home)?;
                    if (manager(&roles, actor)? || manager(&roles, &home.peer)?) && !g.managers
                        || !g.listed(&rows, peer)
                        || book.roster.routes.get(&link.id) != Some(&g)
                        || !book.destinations.contains(link)
                    {
                        return Err(STALE.into());
                    }
                    return roster_page(link, peer, rows);
                }
                Err(e) => return Err(e),
                _ => return Err(STALE.into()),
            }
        }
        if !browse {
            return Err(NO_QUORUM.into());
        }
        // Explicit browsing keeps the normal pinned-host rendezvous fallback.
        let mut result = self
            .call_manager(&link.contact.peer, request(Task::Browse))
            .await?;
        self.learn_roster(home, link, &mut result).await?;
        Ok(result)
    }
}

fn roster_page(link: &Link, peer: &str, rows: Vec<Value>) -> Answer {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for row in &rows {
        let id = row["id"].as_str().ok_or(STALE)?;
        if !matches!(
            row["role"].as_str(),
            Some("owner" | "controller" | "member")
        ) || !seen.insert(id)
            || id.len() != 52
            || !row["label"].is_string()
        {
            return Err(STALE.into());
        }
        out.push(
            json!({"id":id,"label":row["label"],"role":row["role"],"fixed":row["fixed"]==true,
            "signer":id==link.contact.peer,"device_access":false}),
        );
    }
    Ok(
        json!({"home":link.contact,"validator":peer,"devices":out,"destinations":[],"device_access":false}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (Contact, Group, Roles) {
        let home = Contact {
            peer: "b".repeat(52),
            fleet: "1".repeat(64),
            name: "Fleet".into(),
        };
        let g = Group {
            fleet: home.fleet.clone(),
            host: "a".repeat(52),
            issuer: "a".repeat(52),
            gateway: "z".repeat(52),
            token: random_id().unwrap(),
            managers: false,
            peers: vec![home.peer.clone(), "c".repeat(52)],
        };
        let roles = Roles::from([
            (g.host.clone(), "owner".into()),
            (home.peer.clone(), "owner".into()),
            (g.peers[1].clone(), "owner".into()),
        ]);
        (home, g, roles)
    }

    #[test]
    fn fixed_electorate_excludes_duplicates_and_never_shrinks() {
        let (_, mut g, _) = fixture();
        assert!(g.valid());
        assert_eq!(g.majority(), 2);
        g.peers.pop();
        assert!(!g.valid());
        g.peers.push(g.peers[0].clone());
        assert!(!g.valid());
        g.peers[1] = g.gateway.clone();
        assert!(!g.valid());
        g.peers[1] = "c".repeat(52);
        for (id, q) in [("d", 3), ("e", 3), ("f", 4), ("g", 4)] {
            g.peers.push(id.repeat(52));
            assert!(g.valid());
            assert_eq!(g.majority(), q);
        }
        g.peers.push("h".repeat(52));
        assert!(!g.valid());
    }

    #[test]
    fn votes_are_bound_to_the_current_policy_and_signed_roles() {
        let (home, mut g, mut r) = fixture();
        let first = digest(&g, &r).unwrap();
        assert!(g.allows(&home, &r, false));
        assert!(!g.allows(&home, &r, true));
        r.insert(home.peer.clone(), "controller".into());
        assert!(!g.allows(&home, &r, false));
        assert_ne!(first, digest(&g, &r).unwrap());
        g.managers = true;
        assert!(g.allows(&home, &r, true));
        let second = digest(&g, &r).unwrap();
        g.token = random_id().unwrap();
        assert_ne!(second, digest(&g, &r).unwrap());
        g.issuer = g.peers[1].clone();
        r.remove(&g.issuer);
        assert!(!g.allows(&home, &r, false));
    }

    #[test]
    fn removal_blocks_reordered_enrollment_across_restart() {
        let (home, g, r) = fixture();
        let mut s = State::default();
        assert!(s.enroll(&home, &r, &g.gateway, g.clone()).is_err());
        s.enroll(&home, &r, &g.host, g.clone()).unwrap();
        assert!(s.withdraw(&g.gateway, &g.token).is_err());
        s.withdraw(&g.host, &g.token).unwrap();
        let mut saved: State = serde_json::from_value(json!(s)).unwrap();
        assert!(saved.replicas.is_empty());
        assert!(saved.enroll(&home, &r, &g.host, g.clone()).is_err());
        saved.withdraw(&g.host, &g.token).unwrap();
    }

    #[test]
    fn revocation_disables_a_majority_before_clearing_pending() {
        let (_, mut g, _) = fixture();
        g.peers.extend(["d".repeat(52), "e".repeat(52)]);
        let mut s = State::default();
        s.active.insert("link".into(), g.clone());
        s.retire("link");
        assert!(s.active.is_empty());
        s.acknowledged(&g.token, &g.peers[0]);
        s.acknowledged(&g.token, &g.peers[0]);
        assert!(s.configured("link"));
        s.acknowledged(&g.token, &g.peers[1]);
        assert!(!s.configured("link"));
        assert_eq!(s.pending_peers().len(), 2);
        for peer in &g.peers {
            s.acknowledged(&g.token, peer);
        }
        assert!(s.outbox.is_empty());
    }

    #[test]
    fn three_computers_need_two_live_matching_votes_after_a_restart() {
        let (b, g, roles) = fixture();
        let c = Contact {
            peer: g.peers[1].clone(),
            ..b.clone()
        };
        let mut b_state = State::default();
        let mut c_state = State::default();
        b_state.enroll(&b, &roles, &g.host, g.clone()).unwrap();
        c_state.enroll(&c, &roles, &g.host, g.clone()).unwrap();
        let mut c_state: State = serde_json::from_value(json!(c_state)).unwrap();
        let expected = digest(&b_state.replicas[&g.token], &roles).unwrap();
        // A is offline. B can count itself once. Only C can give the
        // second vote, for this generation and exactly this signed roster.
        assert!(!b_state.confirms(&b, &roles, &b.peer, &g.token, &expected, false));
        assert!(!c_state.confirms(&c, &roles, &g.gateway, &g.token, &expected, false));
        assert!(c_state.confirms(&c, &roles, &b.peer, &g.token, &expected, false));
        let mut changed = roles.clone();
        changed.insert("d".repeat(52), "member".into());
        assert!(!c_state.confirms(&c, &changed, &b.peer, &g.token, &expected, false));
        c_state.withdraw(&g.host, &g.token).unwrap();
        assert!(!c_state.confirms(&c, &roles, &b.peer, &g.token, &expected, false));
    }

    #[test]
    fn standby_page_cannot_grant_access_or_redirect_a_bridge() {
        let (home, g, _) = fixture();
        let mut link = Link {
            id: random_id().unwrap(),
            contact: Contact {
                peer: g.host.clone(),
                ..home.clone()
            },
            issuer: String::new(),
            include: false,
            bridge: Mode::On,
            device_access: true,
            pin: Pin::default(),
            moving: None,
        };
        assert!(g.matches_route(&link, &g.gateway));
        assert!(!g.matches_route(&link, &home.peer));
        let row = json!({"role":"owner","id":home.peer,"label":"test","signer":true,"device_access":true,"bridge_target":true});
        let page = roster_page(&link, &home.peer, vec![row.clone()]).unwrap();
        assert_eq!(page["device_access"], false);
        assert_eq!(page["devices"][0]["device_access"], false);
        assert_eq!(page["devices"][0]["signer"], false);
        assert!(page["devices"][0].get("bridge_target").is_none());
        assert_eq!(page["destinations"], json!([]));
        assert!(roster_page(&link, &home.peer, vec![row.clone(), row]).is_err());
        link.bridge = Mode::Off;
        assert!(!g.matches_route(&link, &g.gateway));
    }
}
