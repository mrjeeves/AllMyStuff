//! Replicate edits over the verified fleet mesh. The public profile
//! contains only the subject's current artwork, never the fleet register.
use super::*;

const BATCH: usize = 32;
const MAX_REV: u64 = (1 << 53) - 1; // must round-trip exactly through JS
const MAX_STYLES: usize = 4096;

use allmystuff_protocol::app::DeviceArt;

// A reset is a new version with a null value. Use the same total order as
// browser-device-styles.ts, so concurrent offline edits converge without clocks.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Style {
    revision: u64,
    writer: String,
    art: Option<DeviceArt>,
}
pub(super) type Styles = std::collections::BTreeMap<String, Style>;

fn merge(current: &mut Styles, changes: Styles) -> Result<Styles, String> {
    let mut delta = Styles::new();
    for (id, next) in changes {
        if current.get(&id).is_none_or(|old| old < &next) {
            if !current.contains_key(&id) && current.len() >= MAX_STYLES {
                return Err("This fleet has reached the device icon limit".into());
            }
            current.insert(id.clone(), next.clone());
            delta.insert(id, next);
        }
    }
    Ok(delta)
}

impl Connections {
    fn update_styles(
        &self,
        scope: &str,
        me: &str,
        edit: impl FnOnce(&Styles) -> Result<Styles, String>,
    ) -> Result<Styles, String> {
        let mut st = self.inner.lock();
        let mut next = st.saved.clone();
        let current = next.styles.entry(scope.to_string()).or_default();
        let changes = edit(current)?;
        let delta = merge(current, changes)?;
        if !delta.is_empty() {
            // Keep just this machine's look when it joins or leaves a fleet.
            // Do not copy another member or the fleet's revision history.
            if let Some(style) = delta.get(me).filter(|_| scope != "solo") {
                let personal = Style {
                    revision: 1,
                    writer: me.to_owned(),
                    art: style.art.clone(),
                };
                next.styles
                    .entry("solo".into())
                    .or_default()
                    .insert(me.to_owned(), personal);
            }
            self.save(&next)?;
            st.saved = next;
        }
        Ok(delta)
    }
}

impl Mesh {
    fn style_scope(&self) -> String {
        let fleet = self.ownership.fleet_display_id();
        if fleet.is_empty() {
            "solo".into()
        } else {
            fleet
        }
    }

    pub(in crate::mesh) fn public_art(&self, id: &str) -> Option<DeviceArt> {
        let scope = self.style_scope();
        let st = self.direct.inner.lock();
        st.saved
            .styles
            .get(&scope)
            .and_then(|styles| styles.get(pubkey_part(id)))
            .or_else(|| st.saved.styles.get("solo")?.get(pubkey_part(id)))?
            .art
            .clone()
    }

    pub(in crate::mesh) fn device_styles(&self, me: &str) -> Value {
        let scope = self.style_scope();
        let st = self.direct.inner.lock();
        let mut items = serde_json::Map::new();
        let me = pubkey_part(me);
        if let Some(own) = st
            .saved
            .styles
            .get("solo")
            .and_then(|styles| styles.get(me))
        {
            items.insert(me.to_owned(), json!(own.art));
        }
        if let Some(styles) = st.saved.styles.get(&scope) {
            for (id, style) in styles {
                items.insert(id.clone(), json!(style.art));
            }
        }
        json!({"scope":scope,"items":items})
    }

    pub(super) async fn change_style(self: &Arc<Self>, args: &Value) -> Result<Value, String> {
        let writer = self.direct_me()?;
        let network = self.fleet_network_id();
        let scope = self.style_scope();
        if scope.is_empty() || args["scope"] != scope || !valid_key(&writer) {
            return Err("Your fleet changed. Reopen the icon picker.".into());
        }
        let id = pubkey_part(args["device"].as_str().unwrap_or_default());
        if id != writer && (network.is_none() || !self.fleet_authorized.lock().contains(id)) {
            return Err("Choose a device in your fleet".into());
        }
        let art: Option<DeviceArt> =
            serde_json::from_value(args.get("art").ok_or("Missing icon")?.clone())
                .map_err(|_| "Invalid device icon")?;
        if !valid_key(id) || art.as_ref().is_some_and(|v| !v.valid()) {
            return Err("Invalid device or icon".into());
        }
        let import = args["import"].as_bool().unwrap_or(false);
        let delta = self.direct.update_styles(&scope, &writer, |current| {
            let old = current.get(id);
            if old.is_some_and(|s| import || s.art == art) {
                return Ok(Styles::new());
            }
            // Legacy picks start below any explicit edit, even if two
            // viewers import different picks while disconnected.
            let revision = if import {
                1
            } else {
                old.map_or(1, |s| s.revision) + 1
            };
            if revision > MAX_REV {
                return Err("Device icon revision limit reached".into());
            }
            Ok(Styles::from([(
                id.to_owned(),
                Style {
                    revision,
                    writer: writer.clone(),
                    art,
                },
            )]))
        })?;
        if let Some(network) = network {
            self.forward_styles(&network, &writer, &delta);
        }
        self.styles_changed(&delta).await;
        Ok(self.device_styles(&writer))
    }

    async fn styles_changed(self: &Arc<Self>, delta: &Styles) {
        if delta.is_empty() {
            return;
        }
        let Ok(me) = self.direct_me() else { return };
        if delta.contains_key(&me) {
            self.refresh_profile_ownership().await;
        } else {
            self.emit_snapshot();
        }
        // Only the manager that made a direct connection can publish the
        // roster to that fleet. No need to reissue grants or refresh shares.
        if self.direct.links().iter().any(|l| l.local.anchor == me) {
            let mesh = self.clone();
            crate::spawn(async move {
                mesh.direct_refresh().await;
            });
        }
    }

    fn send_styles(&self, network: &str, peer: &str, changes: &Styles) {
        let mut remaining = changes.iter().peekable();
        while remaining.peek().is_some() {
            let changes = remaining
                .by_ref()
                .take(BATCH)
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            self.direct_background(network.into(), peer.into(), Wire::DeviceStyles { changes });
        }
    }

    fn forward_styles(&self, network: &str, except: &str, changes: &Styles) {
        if changes.is_empty() || !self.is_fleet_network(network) {
            return;
        }
        let Ok(me) = self.direct_me() else { return };
        for peer in self.fleet_authorized.lock().clone() {
            if peer != except && peer != me {
                self.send_styles(network, &peer, changes);
            }
        }
    }

    // The existing private preferences handshake already asks every
    // verified sibling for current state on connect. Empty maps cost no frames.
    pub(super) fn send_saved_styles(&self, network: &str, peer: &str) {
        if !self.is_fleet_network(network) || !self.fleet_authorized.lock().contains(peer) {
            return;
        }
        let scope = self.ownership.fleet_display_id();
        let styles = self.direct.inner.lock().saved.styles.get(&scope).cloned();
        if let Some(mut styles) = styles {
            let Ok(me) = self.direct_me() else { return };
            {
                let members = self.fleet_authorized.lock();
                styles.retain(|id, _| id == &me || members.contains(id));
            }
            self.send_styles(network, peer, &styles);
        }
    }

    pub(super) async fn receive_styles(
        self: &Arc<Self>,
        network: &str,
        peer: &str,
        mut changes: Styles,
    ) -> Result<(), String> {
        if !self.is_fleet_network(network)
            || !self.fleet_authorized.lock().contains(peer)
            || changes.is_empty()
            || changes.len() > BATCH
            || changes.iter().any(|(id, s)| {
                !valid_key(id)
                    || !valid_key(&s.writer)
                    || !(1..=MAX_REV).contains(&s.revision)
                    || s.art.as_ref().is_some_and(|a| !a.valid())
            })
        {
            return Ok(());
        }
        let scope = self.ownership.fleet_display_id();
        if scope.is_empty() {
            return Ok(());
        }
        let me = self.direct_me()?;
        {
            let members = self.fleet_authorized.lock();
            changes.retain(|id, _| id == &me || members.contains(id));
        }
        let delta = self.direct.update_styles(&scope, &me, |_| Ok(changes))?;
        if !delta.is_empty() {
            self.forward_styles(network, peer, &delta);
            self.styles_changed(&delta).await;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn simultaneous_changes_converge_and_resets_survive_replay() {
        let id = "a".repeat(52);
        let pick = Style {
            revision: 2,
            writer: id.clone(),
            art: Some(DeviceArt {
                icon: "cube".into(),
                color: Some("#001122".into()),
                trim: None,
            }),
        };
        let reset = Style {
            revision: 2,
            writer: "b".repeat(52),
            art: None,
        };
        let mut a = Styles::from([(id.clone(), pick)]);
        let mut b = Styles::from([(id.clone(), reset)]);
        let replay = a.clone();
        merge(&mut a, b.clone()).unwrap();
        merge(&mut b, replay.clone()).unwrap();
        assert_eq!(a, b);
        assert_eq!(a[&id].art, None);
        assert!(merge(&mut a, replay).unwrap().is_empty());
    }

    #[tokio::test]
    async fn private_edit_public_appearance_and_persistent_reset() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sharing-connections.json");
        let mut mesh = Mesh::new(
            Arc::new(ControlClient::new().unwrap()),
            Arc::new(crate::mesh::tests::NoopSink),
        );
        let me = "a".repeat(52);
        let sibling = "b".repeat(52);
        let m = Arc::get_mut(&mut mesh).unwrap();
        m.direct = Connections {
            path: Some(path.clone()),
            inner: Mutex::default(),
            publish: Default::default(),
        };
        m.ownership = Arc::new(Ownership::memory());
        m.ownership.start_fleet(&me, "Desktop", "Studio").unwrap();
        m.shares = Arc::new(Shares::load_at(None));
        m.state.lock().session = Some(Session::new(me.clone()));
        let network = m.fleet_network_id().unwrap();
        let scope = m.ownership.fleet_display_id();
        let art = json!({"icon":"tower", "color":"#123456", "trim":"#ffee00"});
        let mut edit = json!({"action":"device_style", "scope":scope, "device":sibling, "art":art});
        assert!(mesh.direct_action(&edit).await.is_err());
        edit["device"] = json!(me);
        edit["scope"] = json!("stale");
        assert!(mesh.direct_action(&edit).await.is_err());
        edit["scope"] = json!(scope);
        edit["art"] = json!({"icon":"go","color":"invalid"});
        assert!(mesh.direct_action(&edit).await.is_err());
        let wire = json!({"type":"device_styles","changes":{
            (me.clone()): {"art":art,"writer":sibling,"revision":3}
        }});
        mesh.receive_direct(network.clone(), sibling.clone(), wire.clone())
            .await;
        assert!(mesh.public_art(&me).is_none());
        mesh.fleet_authorized.lock().insert(sibling.clone());
        mesh.receive_direct("public".into(), sibling.clone(), wire.clone())
            .await;
        assert!(mesh.public_art(&me).is_none());
        let mut profile: NodeProfile = serde_json::from_value(json!({"node":me})).unwrap();
        profile.label = "Studio".into();
        mesh.state.lock().profile = Some(profile);
        mesh.receive_direct(network.clone(), sibling.clone(), wire.clone())
            .await;
        assert_eq!(mesh.snapshot()["device_styles"]["items"][&me], art);
        let public = serde_json::to_value(mesh.state.lock().profile.as_ref().unwrap()).unwrap();
        assert_eq!(public["art"], art);
        assert!(public["art"].get("writer").is_none());
        assert!(public.get("device_styles").is_none());
        assert!(mesh.public_art(&sibling).is_none());
        mesh.fleet_authorized.lock().clear();
        edit["art"] = Value::Null;
        mesh.direct_action(&edit).await.unwrap();
        edit["art"] = art;
        edit["import"] = json!(true);
        mesh.direct_action(&edit).await.unwrap();
        mesh.fleet_authorized.lock().insert(sibling.clone());
        mesh.receive_direct(network, sibling, wire).await;
        let saved: Saved = crate::persist::load_json(&path);
        assert_eq!(saved.styles[&scope][&me].revision, 4);
        assert_eq!(saved.styles[&scope][&me].art, None);
        assert_eq!(mesh.state.lock().profile.as_ref().unwrap().art, None);
        mesh.fleet_authorized.lock().clear();
        edit["import"] = json!(false);
        mesh.direct_action(&edit).await.unwrap();
        mesh.ownership.leave_fleet().unwrap();
        assert_eq!(mesh.device_styles(&me)["items"][&me], edit["art"]);
        mesh.ownership.start_fleet(&me, "Desktop", "New").unwrap();
        assert_ne!(mesh.style_scope(), scope);
        assert_eq!(json!(mesh.public_art(&me)), edit["art"]);
        assert!(mesh.direct_action(&edit).await.is_err());
    }
}
