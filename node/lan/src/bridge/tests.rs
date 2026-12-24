use super::*;
use ed25519_dalek::{Signer, SigningKey};
use tokio_tungstenite::{client_async, tungstenite::client::IntoClientRequest};

fn test_hub() -> Arc<Hub> {
    Arc::new(Hub {
        link: Link {
            ip: [127, 0, 0, 1].into(),
            mask: [255, 0, 0, 0].into(),
            wired: false,
        },
        host: "test.local.".into(),
        port: 0,
        dns: None,
        room: "local-claim-test".into(),
        state: Mutex::default(),
    })
}
fn request(path: &str, origin: &str) -> Request {
    let mut req = format!("ws://ams.local:{PORT}{path}")
        .into_client_request()
        .unwrap();
    req.headers_mut().insert("origin", origin.parse().unwrap());
    req
}
const APP: &str = "https://allmystuff.works";
const DISCOVERY: &str = "/ams/local/v1";

#[test]
fn scoped_to_known_origins_routes_and_the_current_link() {
    assert!(endpoint(&request(DISCOVERY, APP)).is_some());
    assert!(endpoint(&request(DISCOVERY, "null")).is_none());
    assert!(endpoint(&request(DISCOVERY, "https://other.invalid")).is_none());
    assert!(endpoint(&request("/ams/local/v1?network=private", APP)).is_none());
    assert!(endpoint(&request("/ams/rooms/v1/amsapp-ab", APP)).is_none());
    let mut req = request(DISCOVERY, APP);
    req.headers_mut()
        .insert("host", "another.local:47837".parse().unwrap());
    assert!(endpoint(&req).is_none());
    let link = Link {
        ip: [192, 168, 1, 4].into(),
        mask: [255, 255, 255, 0].into(),
        wired: true,
    };
    assert!(allowed(link, "192.168.1.9:3211".parse().unwrap()));
    for addr in [
        "192.168.2.1:3000",
        "127.0.0.1:4000",
        "8.8.8.8:3000",
        "192.168.1.5:80",
        "192.168.1.255:4000",
        "192.168.1.9:47837",
    ] {
        assert!(!allowed(link, addr.parse().unwrap()));
    }
}

async fn pair(hub: Arc<Hub>, path: &str) -> Socket {
    let accept = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let stream = TcpStream::connect(accept.local_addr().unwrap())
        .await
        .unwrap();
    let (inbound, _) = accept.accept().await.unwrap();
    tokio::spawn(web(inbound, hub));
    client_async(request(path, APP), stream).await.unwrap().0
}
async fn receive(ws: &mut Socket) -> Value {
    timeout(Duration::from_secs(3), async {
        loop {
            if let Message::Text(data) = ws.next().await.unwrap().unwrap() {
                return serde_json::from_str(&data).unwrap();
            }
        }
    })
    .await
    .expect("timed out waiting for a local message")
}
fn proof(challenge: &str, key: &SigningKey) -> Value {
    let device = BASE32_NOPAD
        .encode(key.verifying_key().as_bytes())
        .to_ascii_lowercase();
    let signature =
        key.sign(format!("allmystuff/local-discovery/v1|{challenge}|{device}").as_bytes());
    json!({"device":device,"signature":BASE32_NOPAD.encode(&signature.to_bytes()).to_ascii_lowercase()})
}

async fn browser(hub: &Arc<Hub>, seed: u8) -> (Socket, String) {
    let mut ws = pair(hub.clone(), DISCOVERY).await;
    let challenge = receive(&mut ws).await;
    let msg = proof(
        challenge["challenge"].as_str().unwrap(),
        &SigningKey::from_bytes(&[seed; 32]),
    );
    assert!(authenticate("old", &msg.to_string()).is_err());
    send(&mut ws, msg.to_string()).await.unwrap();
    assert_eq!(receive(&mut ws).await["ready"], LOCAL_CLAIM_NETWORK_ID);
    (ws, msg["device"].as_str().unwrap().to_owned())
}

#[tokio::test]
async fn separate_browser_identities_exchange_only_directed_signaling() {
    let hub = test_hub();
    let (mut a, alice) = browser(&hub, 1).await;
    let (mut b, bob) = browser(&hub, 2).await;
    send(&mut b, json!({"kind":"announce"}).to_string())
        .await
        .unwrap();
    assert_eq!(receive(&mut a).await["from"], bob);
    assert_eq!(receive(&mut b).await["from"], alice);
    send(
        &mut a,
        json!({"kind":"offer","to":bob,"peer_id":bob,"from":bob,"sdp":"offer","offer_id":"1"})
            .to_string(),
    )
    .await
    .unwrap();
    let offer = receive(&mut b).await;
    assert_eq!(offer["from"], alice);
    assert_eq!(offer["peer_id"], alice);
    assert_eq!(offer["sdp"], "offer");
    assert!(hub
        .route(
            &alice,
            json!({"kind":"grant","to":bob}),
            &mut JoinSet::new()
        )
        .is_err());
}

#[tokio::test]
async fn native_wire_round_trip_is_bound_to_the_local_claim_network() {
    let hub = test_hub();
    let (mut ws, id) = browser(&hub, 3).await;
    let native = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let peer = BASE32_NOPAD.encode(&[9; 32]).to_ascii_lowercase();
    let advert = |host: &str| {
        let name = wire::instance_name(&hub.room, &peer);
        let txt = wire::txt_properties(&hub.room, &peer);
        let props: Vec<_> = txt.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
        let info = hub
            .link
            .service(
                wire::SERVICE_TYPE,
                &name,
                host,
                native.local_addr().unwrap().port(),
                &props,
            )
            .unwrap();
        ServiceEvent::ServiceResolved(Box::new(info.as_resolved_service()))
    };
    hub.observe(advert("ams-0123456789abcdef.local."));
    assert!(hub.state.lock().unwrap().native.is_empty());
    hub.observe(advert("native.local."));
    assert_eq!(receive(&mut ws).await["from"], peer);
    send(
        &mut ws,
        json!({"kind":"offer","to":peer,"offer_id":"2","sdp":"offer"}).to_string(),
    )
    .await
    .unwrap();
    let (stream, _) = timeout(DEADLINE, native.accept()).await.unwrap().unwrap();
    let mut r = BufReader::new(stream);
    let offer = timeout(DEADLINE, read_frame(&mut r))
        .await
        .unwrap()
        .unwrap();
    assert!(wire::frame_is_for_us(&offer, &hub.room, &peer));
    assert_eq!(offer.from, id);
    let mut frame = wire::Frame {
        v: wire::PROTOCOL_VERSION,
        room: "wrong".into(),
        from: peer.clone(),
        to: id,
        msg: SignalingMessage::Answer {
            peer_id: peer,
            offer_id: "2".into(),
            sdp: "answer".into(),
        },
    };
    assert!(!hub.deliver(&frame));
    frame.room = hub.room.clone();
    r.get_mut()
        .write_all(format!("{}\n", wire::encode_frame(&frame)).as_bytes())
        .await
        .unwrap();
    assert_eq!(receive(&mut ws).await["sdp"], "answer");
}

#[tokio::test]
async fn game_match_uses_signed_volatile_venue_without_device_registration() {
    use myownmesh_protocol::venue::Venue;
    let hub = test_hub();
    let network = format!("amsapp-{}", "d".repeat(48));
    let path = format!("/ams/rooms/v1/{network}");
    let id = |letter: char| letter.to_string().repeat(36);
    let alice = Venue::new(&network, id('a'));
    let mut bob = Venue::new(&network, id('b'));
    let mut a = pair(hub.clone(), &path).await;
    let mut b = pair(hub.clone(), &path).await;
    for frame in bob.subscriptions(15, false) {
        send(&mut b, frame).await.unwrap();
    }
    for frame in alice.subscriptions(15, false) {
        send(&mut a, frame).await.unwrap();
    }
    let msg = SignalingMessage::Announce {
        peer_id: id('a'),
        caps: vec![],
    };
    let mut c = pair(hub.clone(), &path.replace("dddd", "eeee")).await;
    let other = Venue::new(&network.replace("dddd", "eeee"), id('c'));
    for frame in other.subscriptions(15, false) {
        send(&mut c, frame).await.unwrap();
    }
    for _ in 0..3 {
        send(&mut a, alice.publish(None, msg.clone(), 15).unwrap())
            .await
            .unwrap();
        if let Ok(raw) = timeout(Duration::from_millis(300), receive(&mut b)).await {
            assert_eq!(bob.receive(&raw.to_string(), 15).unwrap().from, id('a'));
            assert!(hub.state.lock().unwrap().browsers.is_empty());
            assert!(timeout(Duration::from_millis(150), receive(&mut c))
                .await
                .is_err());
            return;
        }
    }
    panic!("no local match");
}

// Optional loopback fixture for the two-PWA smoke test. No mDNS or real node.
#[tokio::test]
#[ignore]
async fn browser_fixture() {
    let listener = TcpListener::bind(("127.0.0.1", PORT)).await.unwrap();
    let hub = test_hub();
    let mut sessions = JoinSet::new();
    println!("fixture ready");
    let deadline = tokio::time::sleep(Duration::from_secs(100));
    tokio::pin!(deadline);
    loop {
        tokio::select! {
            _=&mut deadline=>break,
            Ok((stream,_))=listener.accept()=>{sessions.spawn(web(stream,hub.clone()));}
            _=sessions.join_next(),if !sessions.is_empty()=>{}
        }
    }
}
