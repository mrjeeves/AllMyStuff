//! The number directory handles introductions only. Joining a fleet requires
//! a separate, local decision on the unowned device. A contact file can
//! only put an introduction in the coordinator's inbox.
use super::*;

const FILE_KIND: &str = "ams-contact-v1";
const FILE_LIFE: u64 = 600;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ContactFile {
    kind: String,
    coordinator: String,
    token: String,
    expires: u64,
}

impl ContactFile {
    fn valid(&self, now: u64) -> bool {
        self.kind == FILE_KIND
            && valid_key(&self.coordinator)
            && valid_id(&self.token)
            && self.expires > now
            && self.expires <= now + FILE_LIFE + 30
    }
}

#[derive(Default)]
pub(super) struct Introductions {
    // Ephemeral. Replacing the file or restarting AMS invalidates it.
    file: Option<ContactFile>,
    // Bound the number of unsolicited prompts, including after a decline.
    recent: HashMap<String, u64>,
    pub(super) notice: String,
}

impl Introductions {
    pub(super) fn expires(&self, now: u64) -> Option<u64> {
        self.file
            .as_ref()
            .filter(|f| f.valid(now))
            .map(|f| f.expires)
    }
    pub(super) fn cancel(&mut self) {
        self.file = None;
    }
    pub(super) fn consume(&mut self, token: &str, now: u64) -> bool {
        if !self
            .file
            .as_ref()
            .is_some_and(|f| f.valid(now) && f.token == token)
        {
            return false;
        }
        self.file = None;
        true
    }
    pub(super) fn check(&mut self, p: &Pending, now: u64) -> Result<(), String> {
        if p.inbound && matches!(p.preview["intent"].as_str(), Some("claim" | "ask")) {
            self.recent.retain(|_, expires| *expires > now);
            if self.recent.len() >= 5 || self.recent.contains_key(&p.peer) {
                return Err("Please wait before requesting again.".into());
            }
            self.recent.insert(p.peer.clone(), now + 30);
        }
        self.notice.clear();
        Ok(())
    }
}

impl Connections {
    // No Sharing verification codes or contact tokens in the headless inbox.
    pub(super) fn fleet_invitations(&self, now: u64) -> Value {
        let state = self.inner.lock();
        Value::Array(
            state
                .pending
                .iter()
                .filter(|p| p.inbound && p.expires > now && p.preview["intent"] == "claim")
                .map(|p| {
                    json!({
                        "device": p.preview["device"],
                        "connectNumber": support_id_from_device(&p.peer),
                        "fleet": p.preview["name"],
                        "expires": p.expires,
                        "ticket": p.ticket,
                    })
                })
                .collect(),
        )
    }

    // Consume a request only for the locally selected action, never as a
    // Sharing connection or a response to an unrelated ticket.
    pub(super) fn take_device(
        &self,
        ticket: &str,
        intent: &str,
        from: Option<&str>,
        now: u64,
    ) -> Option<Pending> {
        let mut state = self.inner.lock();
        let index = state.pending.iter().position(|p| {
            p.preview["intent"] == intent
                && p.matches(from.unwrap_or(&p.peer), ticket, from.is_none(), now)
        })?;
        Some(state.pending.remove(index))
    }
    pub(super) fn introduced_peer(&self, ticket: Option<&str>) -> Result<Option<String>, String> {
        ticket
            .map(|id| {
                let now = crate::cec::now_secs();
                self.take_device(id, "contact", None, now)
                    .or_else(|| self.take_device(id, "ask", None, now))
                    .map(|p| p.peer)
                    .ok_or_else(|| "That introduction expired.".to_owned())
            })
            .transpose()
    }
}

impl Mesh {
    pub(super) async fn create_contact(self: &Arc<Self>) -> Result<Value, String> {
        self.cec_online().await?;
        let file = ContactFile {
            kind: FILE_KIND.into(),
            coordinator: self.direct_me()?,
            token: token()?,
            expires: crate::cec::now_secs() + FILE_LIFE,
        };
        let value = json!(file);
        self.direct.inner.lock().introductions.file = Some(file);
        self.emit_snapshot();
        Ok(value)
    }

    pub(super) async fn request_contact(self: &Arc<Self>, data: &Value) -> Result<(), String> {
        let file: ContactFile =
            serde_json::from_value(data.clone()).map_err(|_| "Invalid AMS contact file.")?;
        if !file.valid(crate::cec::now_secs()) || file.coordinator == self.direct_me()? {
            return Err("Invalid or expired contact file. Request a new one.".into());
        }
        self.cec_online().await?;
        let peer = file.coordinator;
        let msg = Wire::Contact {
            ticket: token()?,
            token: file.token,
            device: label(&self.profile_label().unwrap_or_default()),
        };
        // Only use the standard AMS room for the supplied public identity.
        // A local file can never select a URL, role, owner, or fleet.
        let result = self
            .send_intro(&support_id_from_device(&peer), &peer, &msg)
            .await;
        self.release_intro(&peer).await;
        result
    }

    pub(super) fn queue_device(
        self: &Arc<Self>,
        peer: &str,
        ticket: String,
        preview: Value,
        expires: u64,
    ) {
        let p = Pending {
            peer: peer.into(),
            ticket: ticket.clone(),
            inbound: true,
            local: None,
            accepting: None,
            received: false,
            preview,
            expires,
        };
        if self.direct.queue(p).is_ok() {
            self.direct_expiry(ticket);
            self.emit_snapshot();
        } else {
            self.emit_snapshot();
            self.direct_background(
                room(&self.direct_me().unwrap_or_default()),
                peer.into(),
                Wire::Decline { ticket },
            );
        }
    }

    pub(super) async fn approve_device(self: &Arc<Self>, ticket: &str) -> Result<(), String> {
        let p = self
            .direct
            .take_device(ticket, "claim", None, crate::cec::now_secs())
            .ok_or("Request unavailable.")?;
        self.emit_snapshot();
        let network = room(&self.direct_me()?);
        let until = std::time::Instant::now() + Duration::from_secs(90);
        if !self.ownership.offer_to(Some(p.peer.clone()), until) {
            return Err("This device is already claimed or offering another invitation.".into());
        }
        let result = async {
            if !self.publish_timed_offer(until).await? {
                return Err("Invitation closed.".into());
            }
            let code = self
                .ownership
                .approved_code(&p.peer, until)
                .ok_or("Invitation expired.")?;
            self.direct_send(
                &network,
                &p.peer,
                &Wire::DeviceReady {
                    ticket: p.ticket,
                    code,
                },
            )
            .await
        }
        .await;
        if result.is_err() && self.ownership.cancel_approved_offer(until) {
            self.publish_claim_state().await;
        }
        result
    }

    pub(super) async fn complete_device(
        self: &Arc<Self>,
        peer: &str,
        ticket: &str,
        code: String,
        now: u64,
    ) {
        if code.len() != 26
            || !code
                .bytes()
                .all(|b| b.is_ascii_lowercase() || (b'2'..=b'7').contains(&b))
        {
            return;
        }
        let Some(p) = self.direct.take_device(ticket, "claim", Some(peer), now) else {
            return;
        };
        let Some(local) = p.local else { return };
        let mesh = self.clone();
        self.direct.inner.lock().introductions.notice = "Adding device…".into();
        self.emit_snapshot();
        // Continue processing incoming presence and ownership messages while waiting.
        crate::spawn(async move {
            mesh.release_intro(&p.peer).await;
            let result = async {
                let _guard = mesh.acquire_claim().await?;
                let fleet = mesh.ownership.fleet_display_id();
                let current = mesh.direct_side().await?;
                if current.key != local.key
                    || current.anchor != local.anchor
                    || current.name != local.name
                {
                    return Err("The selected fleet changed. Start a new request.".into());
                }
                let network = claim_code_network_id(&code);
                mesh.open_claim_network(&network).await;
                let result = mesh
                    .claim_via_code_inner(&network, &fleet, None, Some(&p.peer))
                    .await;
                mesh.close_claim_network(&network).await;
                result
            }
            .await;
            mesh.direct.inner.lock().introductions.notice = match result {
                Ok(()) => "Device added to your fleet.".into(),
                Err(reason) => reason,
            };
            mesh.emit_snapshot();
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn introduction_cannot_be_listed_or_approved_as_a_fleet_request() {
        let inbox = Connections {
            path: None,
            inner: Default::default(),
            publish: Default::default(),
        };
        let peer = "a".repeat(52);
        let ticket = "b".repeat(32);
        let now = crate::cec::now_secs();
        let request = |intent: &str| Pending {
            peer: peer.clone(),
            ticket: ticket.clone(),
            inbound: true,
            local: None,
            accepting: None,
            received: false,
            preview: json!({"intent":intent, "device":"Desk", "name":"Family"}),
            expires: now + 60,
        };
        for intent in ["ask", "contact"] {
            inbox.queue(request(intent)).unwrap();
            assert_eq!(inbox.fleet_invitations(now), json!([]));
            assert!(inbox.take_device(&ticket, "claim", None, now).is_none());
            assert_eq!(
                inbox.introduced_peer(Some(&ticket)).unwrap(),
                Some(peer.clone())
            );
            assert!(inbox.introduced_peer(Some(&ticket)).is_err());
        }
        // A second unsolicited request from this peer is throttled.
        assert!(inbox.queue(request("ask")).is_err());
        inbox.inner.lock().introductions.recent.clear();
        inbox.queue(request("claim")).unwrap();
        let shown = inbox.fleet_invitations(now);
        assert_eq!(shown[0]["connectNumber"], support_id_from_device(&peer));
        assert_eq!(shown[0]["fleet"], "Family");
        assert_eq!(shown[0]["ticket"], ticket);
        assert!(shown[0].get("code").is_none());
        assert_eq!(inbox.fleet_invitations(now + 60), json!([]));
        assert!(inbox.take_device(&ticket, "claim", None, now).is_some());
        assert!(inbox.take_device(&ticket, "claim", None, now).is_none());
    }

    #[test]
    fn contact_is_one_time_expires_and_cannot_authorize_a_join() {
        let mut state = Introductions::default();
        let file = || ContactFile {
            kind: FILE_KIND.into(),
            coordinator: "a".repeat(52),
            token: "b".repeat(32),
            expires: 401,
        };
        let mut extra = json!(file());
        extra["owner"] = json!("someone");
        assert!(serde_json::from_value::<ContactFile>(extra).is_err());
        state.file = Some(file());
        assert!(!state.consume("wrong", 400));
        assert!(state.consume(&"b".repeat(32), 400));
        assert!(!state.consume(&"b".repeat(32), 400));
        state.file = Some(file());
        assert!(!state.consume(&"b".repeat(32), 401));
        state.cancel();
        assert!(!state.consume(&"b".repeat(32), 400));
    }
}
