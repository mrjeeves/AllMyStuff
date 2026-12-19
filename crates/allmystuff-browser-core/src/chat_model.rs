// Serialized in declaration order for desktop Chat v2 signatures.
use std::collections::BTreeMap;
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
struct Group {
    host: String,
    title: String,
    members: BTreeSet<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    policy: Option<Policy>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
struct Card {
    kind: String,
    device: String,
    item: String,
    title: String,
}
impl Card {
    fn valid(&self) -> bool {
        matches!(
            self.kind.as_str(),
            "device" | "folder" | "drive" | "site" | "screen" | "control" | "terminal" | "support"
        ) && self.device.len() == 52
            && self
                .device
                .bytes()
                .all(|x| x.is_ascii_lowercase() || (b'2'..=b'7').contains(&x))
            && self.title.len() <= 200
            && !self.title.trim().is_empty()
            && self.item.len() <= 512
            && !self
                .item
                .chars()
                .chain(self.title.chars())
                .any(char::is_control)
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub(crate) struct Line {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    signature: String,
    #[serde(default, skip_serializing_if = "is_false")]
    leave: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    card: Option<Card>,
    id: String,
    thread: String,
    at: u64,
    author: String,
    name: String,
    device: Option<String>,
    text: String,
    group: Option<Group>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    attachment: Option<Attachment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    withdrawn: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reply: Option<String>,
    // Only populated in flight to a signed sibling. Never archive a delivery instruction.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    handoff: Vec<String>,
    // Hop-scoped fleet attestation, stripped before archiving.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    relay: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Attachment {
    name: String,
    size: u64,
    sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    preview: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
struct Transfer {
    revision: u64,
    from: String,
    to: String,
    public: String,
    successor: String,
    signature: String,
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
struct Policy {
    // A later invitee can verify the owner even if they missed the handover.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    transfers: Vec<Transfer>,
    pub rev: u64,
    pub issuer: String,
    pub signers: BTreeMap<String, String>,
    pub removed: BTreeSet<String>,
    pub notice: String,
    pub signature: String,
}

fn notice(l: &Line) -> bool {
    l.group
        .as_ref()
        .and_then(|g| g.policy.as_ref())
        .is_some_and(|p| p.notice == l.id && p.issuer == l.author)
}

fn is_false(v: &bool) -> bool {
    !*v
}
