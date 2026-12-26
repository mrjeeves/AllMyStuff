//! Only a managed fleet's signer can ask its pinned gateway for delivery.
//! No traversal, roster reads, device sessions or reverse delegation.
use super::*;

#[derive(Serialize, Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub(in crate::mesh) enum Delivery {
    Mailbox,
    Prepare,
    Subscribe { endpoint: String, public: String },
    Unsubscribe,
    Deposit { packets: Vec<Value>, notify: bool },
}

impl Link {
    pub(super) fn active_delivery(&self) -> bool {
        self.device_access
            && self.moving.is_none()
            && self.bridge == Mode::On
            && self.contact.valid()
            && valid_id(&self.id)
    }

    fn offers_delivery(&self, roles: &Roles) -> bool {
        self.active_delivery()
            && role(roles, &self.issuer) == Some("owner")
            && (!self.pin.manager || self.include)
    }
}

impl Mesh {
    pub(super) fn delivery_bridge(&self, network: &str, peer: &str, id: &str) -> bool {
        bridge::bridge(network)
            && self.manager_mesh_peer(network, peer)
            && self.manager_home().and_then(|h| load(&h)).is_ok_and(|b| {
                b.destinations.iter().any(|l| {
                    l.id == id
                        && l.contact.peer == peer
                        && l.active_delivery()
                        && l.network() == network
                })
            })
    }

    // Only emit a public device key, a label and a binding to the current
    // generation. Never send a management link ID to a browser.
    pub(in crate::mesh) async fn delivery_choices(
        &self,
        phone: &str,
    ) -> Result<Vec<Value>, String> {
        let home = self.manager_home()?;
        let book = load(&home)?;
        if book.grants.is_empty() {
            return Ok(Vec::new());
        }
        let roles = self.manager_roles(&home).await?;
        if !roles.contains_key(phone) {
            return Err(DENIED.into());
        }
        Ok(book
            .grants
            .iter()
            .filter(|l| l.offers_delivery(&roles))
            .map(|l| json!({"peer":l.contact.peer,"name":l.contact.name,"bridge":l.network()}))
            .collect())
    }

    pub(in crate::mesh) async fn delegate_delivery(
        self: &Arc<Self>,
        phone: &str,
        gateway: &str,
        binding: &str,
        request: Delivery,
    ) -> Answer {
        let home = self.manager_home()?;
        let roles = self.manager_roles(&home).await?;
        if !valid_device(phone)
            || !roles.contains_key(phone)
            || !(self.fleet_authorized.lock().contains(phone)
                || (phone == home.peer && matches!(request, Delivery::Mailbox)))
        {
            return Err(DENIED.into());
        }
        let grant = load(&home)?
            .grants
            .into_iter()
            .find(|l| {
                l.contact.peer == gateway && l.network() == binding && l.offers_delivery(&roles)
            })
            .ok_or(DENIED)?;
        if !self.manager_mesh_peer(binding, gateway) {
            return Err(DENIED.into());
        }
        self.call_manager(
            gateway,
            RequestBody::Delivery {
                id: grant.id,
                phone: phone.into(),
                request,
            },
        )
        .await
    }

    pub(super) async fn receive_delivery(
        self: &Arc<Self>,
        home: &Contact,
        from: &str,
        id: &str,
        phone: &str,
        request: Delivery,
    ) -> Answer {
        let roles = self.manager_roles(home).await?;
        let controller = manager(&roles, &home.peer)?;
        if !valid_device(phone)
            || phone == home.peer
            || (phone == from && !matches!(request, Delivery::Mailbox))
            || roles.contains_key(phone)
        {
            return Err(DENIED.into());
        }
        let link = load(home)?
            .destinations
            .into_iter()
            .find(|l| {
                l.id == id
                    && l.contact.peer == from
                    && l.active_delivery()
                    && l.routable(controller)
            })
            .ok_or(DENIED)?;
        if !self.manager_mesh_peer(&link.network(), from) {
            return Err(DENIED.into());
        }
        self.accept_delivery(&link.network(), from, phone, request)
            .await
    }

    pub(in crate::mesh) async fn delivery_provider(&self, from: &str, binding: &str) -> bool {
        let Ok(home) = self.manager_home() else {
            return false;
        };
        let Ok(roles) = self.manager_roles(&home).await else {
            return false;
        };
        let Ok(controller) = manager(&roles, &home.peer) else {
            return false;
        };
        self.manager_mesh_peer(binding, from)
            && load(&home).is_ok_and(|b| {
                b.destinations.iter().any(|l| {
                    l.contact.peer == from
                        && l.active_delivery()
                        && l.routable(controller)
                        && l.network() == binding
                })
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_current_enabled_direct_grants_offer_delivery() {
        let mut link = Link {
            id: random_id().unwrap(),
            contact: Contact {
                peer: "p".repeat(52),
                fleet: "c".repeat(64),
                name: "Pc".into(),
            },
            issuer: "owner".into(),
            include: false,
            bridge: Mode::On,
            device_access: true,
            pin: Pin::default(),
            moving: None,
        };
        let mut roles = Roles::from([("owner".into(), "owner".into())]);
        assert!(link.offers_delivery(&roles));
        link.pin.manager = true;
        assert!(!link.offers_delivery(&roles));
        link.include = true;
        assert!(link.offers_delivery(&roles));
        link.device_access = false;
        assert!(!link.offers_delivery(&roles));
        link.device_access = true;
        for state in [Mode::Off, Mode::Deleted] {
            link.bridge = state;
            assert!(!link.offers_delivery(&roles));
        }
        link.bridge = Mode::On;
        roles.clear();
        assert!(!link.offers_delivery(&roles));
        link.issuer.clear();
        assert!(!link.offers_delivery(&roles));
    }
}
