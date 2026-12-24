use super::{Evidence, Link, ELECTION, PORT};
use mdns_sd::{ServiceDaemon, ServiceEvent, VERIFY_TIMEOUT_DEFAULT};
use std::{collections::BTreeMap, net::Ipv4Addr};

pub(super) fn valid_id(id: &str) -> bool {
    id.len() == 16
        && id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

// Two-point bands prevent tiny differences from moving the bridge. Discount
// the first day's samples so a newly opened laptop doesn't start at 100%.
pub(super) fn rank(sample: Evidence, wired: bool) -> u32 {
    let confidence = (sample.hours / 24.).clamp(0., 1.);
    let quality = sample.availability.clamp(0., 1.) * confidence + 0.5 * (1. - confidence);
    (quality * 50.).round() as u32 * 4 + u32::from(sample.always_on) * 2 + u32::from(wired)
}

#[derive(Default)]
pub(super) struct Election {
    peers: BTreeMap<String, (u32, Ipv4Addr)>,
    leader: String,
}
impl Election {
    pub fn observe(&mut self, event: ServiceEvent, link: Link, me: &str) {
        match event {
            ServiceEvent::ServiceResolved(s) => {
                let Some(id) = s
                    .get_fullname()
                    .strip_suffix(ELECTION)
                    .and_then(|s| s.strip_suffix('.'))
                else {
                    return;
                };
                if !valid_id(id)
                    || id == me
                    || s.get_port() != PORT
                    || s.get_property_val_str("v") != Some("1")
                    || s.get_hostname() != format!("ams-{id}.local.")
                {
                    return;
                }
                let Some(ip) = s
                    .get_addresses_v4()
                    .into_iter()
                    .filter(|ip| link.contains((*ip).into()))
                    .min()
                else {
                    return;
                };
                if let Some(value) = s
                    .get_property_val_str("rank")
                    .and_then(|s| s.parse::<u32>().ok())
                    .filter(|n| *n <= 203)
                {
                    if self.peers.len() < 128 || self.peers.contains_key(id) {
                        self.peers.insert(id.to_owned(), (value, ip));
                    }
                }
            }
            ServiceEvent::ServiceRemoved(_, name) => {
                if let Some((id, _)) = name.split_once('.') {
                    self.peers.remove(id);
                }
            }
            _ => {}
        }
    }
    pub fn winner(&mut self, id: &str, rank: u32) -> &str {
        // A common total order converges after simultaneous startup or healed partitions.
        let mut best = (rank, id);
        for (key, (score, _)) in &self.peers {
            best = best.max((*score, key.as_str()));
        }
        self.leader = best.1.to_owned();
        &self.leader
    }
    pub fn address(&self, local: Ipv4Addr) -> Ipv4Addr {
        self.peers.get(&self.leader).map_or(local, |p| p.1)
    }
    pub fn verify(&self, daemon: &ServiceDaemon) {
        // Keep failure detection independent from the 30-minute rank refresh.
        if self.peers.contains_key(&self.leader) {
            let _ = daemon.verify(
                format!("{}.{ELECTION}", self.leader),
                VERIFY_TIMEOUT_DEFAULT,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stable_ranking_and_takeover() {
        let mature = Evidence {
            availability: 0.99,
            hours: 100.,
            always_on: false,
        };
        let fresh = Evidence {
            availability: 1.,
            hours: 0.1,
            always_on: true,
        };
        let a = rank(mature, false);
        assert!(rank(fresh, true) < a);
        assert!(
            rank(
                Evidence {
                    always_on: true,
                    ..mature
                },
                false
            ) > rank(mature, true)
        );
    }

    #[test]
    fn election_tracks_rank_changes_and_withdrawal_on_this_link_only() {
        let me = "aaaaaaaaaaaaaaaa";
        let other = "bbbbbbbbbbbbbbbb";
        let link = Link {
            ip: Ipv4Addr::new(192, 168, 1, 10),
            mask: Ipv4Addr::new(255, 255, 255, 0),
            wired: true,
        };
        let remote = Ipv4Addr::new(192, 168, 1, 11);
        let record = |ip, rank: &str| {
            let peer = Link { ip, ..link };
            let info = peer
                .service(
                    ELECTION,
                    other,
                    &format!("ams-{other}.local."),
                    PORT,
                    &[("v", "1"), ("rank", rank)],
                )
                .unwrap();
            ServiceEvent::ServiceResolved(Box::new(info.as_resolved_service()))
        };
        let mut election = Election::default();
        election.observe(record(Ipv4Addr::new(192, 168, 2, 11), "203"), link, me);
        election.observe(record(remote, "204"), link, me);
        assert_eq!(election.winner(me, 150), me);
        election.observe(record(remote, "150"), link, me);
        assert_eq!(election.winner(me, 150), other);
        assert_eq!(election.address(link.ip), remote);
        election.observe(record(remote, "120"), link, me);
        assert_eq!(election.winner(me, 150), me);
        assert_eq!(election.winner(me, 100), other);
        election.observe(
            ServiceEvent::ServiceRemoved(ELECTION.into(), format!("{other}.{ELECTION}")),
            link,
            me,
        );
        assert_eq!(election.winner(me, 100), me);
        assert_eq!(election.address(link.ip), link.ip);
    }
}
