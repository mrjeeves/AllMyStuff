//! CLI front end for the same unlocked app library used by Home.
//! Binary packages travel by local file reference, never in the command frame.
#[path = "app_bundle.rs"]
mod bundle;
use serde_json::{json, Value};
use std::io::Read;
use std::process::ExitCode;

#[path = "app_help.rs"]
mod help;

fn package(name: &str) -> Result<String, String> {
    let input: Box<dyn Read> = if name == "-" {
        Box::new(std::io::stdin())
    } else {
        let file = std::fs::File::open(name).map_err(|e| format!("Cannot open package: {e}"))?;
        if !file.metadata().is_ok_and(|m| m.is_file()) {
            return Err("Expected an app file or - for stdin".into());
        }
        Box::new(file)
    };
    let mut text = String::new();
    let limit = 2 * 1024 * 1024 + 256 * 1024;
    input
        .take(limit + 1)
        .read_to_string(&mut text)
        .map_err(|e| format!("Cannot read UTF-8 package: {e}"))?;
    if text.len() as u64 > limit {
        return Err("Package too large".into());
    }
    Ok(text.trim_start_matches('\u{feff}').to_owned())
}

fn parse(args: &[String]) -> Result<Value, String> {
    let mut words = args.iter().map(String::as_str).filter(|s| *s != "--json");
    let op = words.next().ok_or("Missing command")?;
    let mut req = json!({"op": op});
    let mut file = None;
    let mut positional = None;
    while let Some(word) = words.next() {
        let Some(flag) = word.strip_prefix("--") else {
            if positional.replace(word).is_some() {
                return Err("Too many arguments".into());
            }
            continue;
        };
        let repeat = matches!(flag, "extra-service" | "drive");
        if !repeat && !req[flag].is_null() {
            return Err(format!("Duplicate --{flag}"));
        }
        match flag {
            "stop-checks" if op == "catalog" => req[flag] = json!(true),
            "clean" if op == "storage" => req[flag] = json!(true),
            "dry-run" => req[flag] = json!(true),
            "yes"
                if matches!(
                    op,
                    "remove"
                        | "share"
                        | "program"
                        | "setup"
                        | "receive"
                        | "install"
                        | "storage"
                        | "sync"
                        | "data"
                        | "room"
                        | "window"
                        | "catalog"
                        | "make-mine"
                ) =>
            {
                req[flag] = json!(true)
            }
            "clear-folder" if matches!(op, "bind" | "edit" | "update") => req[flag] = json!(true),
            "grant" if op == "share" => req[flag] = json!(true),
            "connect" if op == "launch" => req[flag] = json!(true),
            _ => {
                let value = words
                    .next()
                    .filter(|v| !v.is_empty() && !v.starts_with("--"))
                    .ok_or_else(|| format!("Missing value for --{flag}"))?;
                match (op, flag) {
                    ("inbox", "before")
                    | ("template" | "pack" | "export", "out")
                    | ("pack", "html" | "dir" | "icon")
                    | ("storage", "limit-mib")
                    | ("data", "action" | "limit-mib" | "mode" | "use" | "path" | "out" | "file")
                    | ("sync", "mode" | "use")
                    | ("live", "action" | "session" | "data")
                    | ("window", "action" | "tab")
                    | ("widget", "size" | "snapshot")
                    | (
                        "catalog",
                        "action" | "fleet" | "request" | "mode" | "url" | "library" | "path"
                        | "review" | "file",
                    )
                    | ("make-mine", "name" | "publisher" | "tags" | "icon")
                    | ("template" | "pack" | "create" | "make-mine", "visibility" | "desktop")
                    | (
                        "room",
                        "action" | "request" | "code" | "data" | "fleet" | "group" | "mode",
                    ) => req[flag] = json!(value),
                    ("update" | "edit", "file") if file.is_none() => file = Some(value),
                    ("program", "file") => req["file"] = json!(value),
                    ("launch", "link")
                    | ("share", "fleet" | "mode")
                    | ("bind" | "create" | "install" | "edit" | "update", "service" | "folder") => {
                        req[flag] = json!(value)
                    }
                    (
                        "bind" | "create" | "install" | "edit" | "update",
                        "extra-service" | "drive",
                    ) => {
                        if req[flag].is_null() {
                            req[flag] = json!([]);
                        }
                        req[flag].as_array_mut().unwrap().push(json!(value));
                    }
                    _ => return Err(format!("Unexpected --{flag} for {op}")),
                }
            }
        }
    }
    match op {
        "window" => {
            let action = req["action"].as_str().unwrap_or(if positional.is_some() {
                "status"
            } else {
                "list"
            });
            let valid = match action {
                "list" => positional.is_none(),
                "open" | "settings" | "status" | "focus" | "refresh" | "minimize" | "maximize"
                | "fullscreen" | "restore" | "close" => positional.is_some(),
                _ => false,
            };
            let preview = req["dry-run"] == true;
            let confirmed = req["yes"] == true;
            if !valid
                || (req["tab"].is_string()
                    && (action != "open"
                        || !matches!(positional, Some("settings" | "builtin:settings"))))
                || (confirmed && (preview || action != "close"))
            {
                return Err("Check target and action. See apps window --help.".into());
            }
            if action == "close" && !preview && !confirmed {
                return Err("Preview close with --dry-run or confirm with --yes.".into());
            }
            req["action"] = json!(action);
            if let Some(id) = positional {
                req["id"] = json!(id);
            }
        }
        "catalog" => {
            let action = req["action"].as_str().unwrap_or("browse");
            if req["stop-checks"] == true && action != "remove-library" {
                return Err("Use --stop-checks when removing a library.".into());
            }
            if ["url", "library", "path", "review", "file"]
                .iter()
                .any(|f| req[*f].is_string())
                || matches!(
                    action,
                    "domains" | "add" | "remove-library" | "unfollow" | "follow" | "link"
                )
            {
                let sources = ["url", "library", "file"]
                    .iter()
                    .filter(|k| req[**k].is_string())
                    .count();
                if sources > 1
                    || req["request"].is_string()
                    || req["review"].is_string()
                        && (sources != 0
                            || positional.is_some()
                            || req["yes"] != true
                            || req["path"].is_string()
                            || req["stop-checks"] == true)
                    || req["fleet"].is_string()
                    || req["mode"].is_string()
                    || req["yes"] == true && req["dry-run"] == true
                {
                    return Err(
                        "Choose a domain library or a fleet, and only one confirmation mode."
                            .into(),
                    );
                }
                if let Some(id) = positional {
                    req["id"] = json!(id);
                }
                if let Some(path) = req["file"].as_str() {
                    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
                    let mut body = String::new();
                    file.take(262145)
                        .read_to_string(&mut body)
                        .map_err(|e| e.to_string())?;
                    if body.len() > 262144 {
                        return Err("Choose an .amslib under 256 KiB.".into());
                    }
                    req["file"] = json!(body);
                }
                req["domain"] = json!(true);
                return Ok(req);
            }
            let fleet = req["fleet"].is_string();
            let ticket = req["request"].is_string();
            if action != "alerts" && !req["mode"].is_null() {
                return Err("Only catalog --action alerts takes --mode.".into());
            }
            let valid = match action {
                "alerts" => {
                    positional.is_none()
                        && !ticket
                        && !fleet
                        && match req["mode"].as_str() {
                            None => req["yes"].is_null(),
                            Some("on" | "off") => req["yes"] == true || req["dry-run"] == true,
                            _ => false,
                        }
                }
                "preview" => positional.is_none() && !ticket && !fleet && req["yes"].is_null(),
                "browse" | "updates" | "status" => {
                    positional.is_none()
                        && !ticket
                        && req["yes"].is_null()
                        && (!fleet || action != "status")
                }
                "get" | "request" => positional.is_some() && fleet && !ticket,
                "approve" | "decline" | "install" | "retry" | "dismiss" | "read" => {
                    positional.is_none() && !fleet && ticket
                }
                _ => false,
            };
            if !valid {
                return Err("Check catalog arguments. See apps catalog --help.".into());
            }
            if let Some(id) = positional {
                req["id"] = json!(id);
            }
        }
        "live" if positional.is_none() => {
            if ["action", "session", "data"]
                .iter()
                .any(|key| !req[*key].is_null())
            {
                return Err("Choose an app ID for a live action.".into());
            }
        }
        "list" | "library" | "storage" | "resources" | "fleets" | "inbox"
            if positional.is_none() => {}
        "create" | "install" | "validate" | "pack" => {
            file = Some(positional.ok_or("Expected a package file")?)
        }
        "inspect" | "widget" | "cache" | "bind" | "launch" | "share" | "update" | "edit"
        | "hide" | "show" | "remove" | "program" | "template" | "setup" | "room" | "export"
        | "receive" | "sync" | "data" | "make-mine" | "live" => {
            let missing = match op {
                "receive" => "Use a card key from apps inbox.",
                "template" => "Supply a template name. See apps help template.",
                "widget" | "hide" | "show" => "Use an ID from apps library.",
                _ => "Use an installed app ID from apps list.",
            };
            req["id"] = json!(positional.ok_or(missing)?);
        }
        _ => {
            return Err("Unknown command or unexpected argument. See allmystuff apps --help".into())
        }
    }
    if op == "data" {
        let action = req["action"].as_str().unwrap_or("status");
        let fields = &["limit-mib", "mode", "use", "path", "out", "file"];
        let allowed: &[&str] = match action {
            "status" => &[],
            "cache" => &["path"],
            "quota"
                if req["limit-mib"].as_str().is_some_and(|n| {
                    n == "auto" || n.parse::<u64>().is_ok_and(|v| v > 0 && v < (1 << 33))
                }) =>
            {
                &["limit-mib"]
            }
            "sync"
                if matches!(req["mode"].as_str(), Some("on" | "off"))
                    && (req["mode"] == "on" || req["use"].is_null()) =>
            {
                &["mode", "use"]
            }
            "remove" if req["path"].is_string() => &["path"],
            "export" if req["path"].is_string() && req["out"].is_string() => &["path", "out"],
            "import" if req["path"].is_string() && req["file"].is_string() => &["path", "file"],
            _ => return Err("Check data arguments. See apps data --help.".into()),
        };
        if fields
            .iter()
            .any(|f| !allowed.contains(f) && !req[*f].is_null())
        {
            return Err("Unexpected app data argument.".into());
        }
        if action != "status" && req["dry-run"] != true && req["yes"] != true {
            return Err("Review with --dry-run, then confirm with --yes".into());
        }
    }
    let storage_change = op == "storage" && (req["clean"] == true || req["limit-mib"].is_string());
    if op == "storage" {
        if req["clean"] == true && req["limit-mib"].is_string() {
            return Err("Choose either --clean or --limit-mib.".into());
        }
        if let Some(limit) = req["limit-mib"].as_str() {
            if !limit
                .parse::<u64>()
                .is_ok_and(|n| n > 0 && n < (1_u64 << 33))
            {
                return Err("Use a positive whole number of MiB.".into());
            }
        }
    }
    if op == "widget"
        && req["snapshot"]
            .as_str()
            .is_some_and(|s| !matches!(s, "on" | "off"))
    {
        return Err("Use --snapshot on or off.".into());
    }
    if op == "widget"
        && req["size"]
            .as_str()
            .is_some_and(|s| !matches!(s, "small" | "large"))
    {
        return Err("Use --size small or large.".into());
    }
    if op == "pack" {
        if req["dir"].is_string() == req["html"].is_string() {
            return Err("Supply either --dir FOLDER or --html FILE.".into());
        }
        if req["dir"].is_string() && req["out"].is_null() && req["dry-run"] != true {
            return Err("Give the folder package a new filename with --out FILE.amsapp.".into());
        }
    }
    if op == "share" {
        if req["fleet"].is_null()
            || !matches!(
                req["mode"].as_str(),
                Some("use-mine" | "run-their-own" | "join-me")
            )
        {
            return Err("Specify --fleet KEY and --mode use-mine, run-their-own or join-me".into());
        }
        if req["grant"] == true && req["mode"] != "use-mine" {
            return Err("A copy cannot grant access".into());
        }
    }
    if req["clear-folder"] == true && !req["folder"].is_null() {
        return Err("Choose a folder or clear its shortcut.".into());
    }
    if op == "program"
        && !req["file"]
            .as_str()
            .is_some_and(|s| std::path::Path::new(s).is_absolute())
    {
        return Err("Specify a trusted absolute local executable path with --file".into());
    }
    let sync_change = op == "sync" && !req["mode"].is_null();
    if op == "sync" {
        if sync_change && !matches!(req["mode"].as_str(), Some("on" | "off")) {
            return Err("Choose --mode on or off.".into());
        }
        if let Some(id) = req["use"].as_str() {
            if req["mode"] != "on" || id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err("Use --mode on with a save ID from apps sync ID.".into());
            }
        }
    }
    if op == "live" {
        let action = req["action"].as_str().unwrap_or("status");
        if action.len() > 40
            || !action.starts_with(|c: char| c.is_ascii_lowercase())
            || !action
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || b"_-".contains(&c))
        {
            return Err("Choose an action from apps live ID.".into());
        }
        if !matches!(action, "status" | "connect") && req["session"].is_null() {
            return Err("Supply --session from apps live ID --action connect.".into());
        }
        if let Some(data) = req["data"].as_str() {
            if matches!(action, "status" | "connect" | "stop")
                || data.len() > 16384
                || serde_json::from_str::<Value>(data).is_err()
            {
                return Err("Supply at most 16 KiB of JSON for an app action.".into());
            }
        }
    }
    if op == "room" {
        if let Some(group) = req["group"].as_str() {
            if req["action"] != "turns" || !group.starts_with("group:") || !req["fleet"].is_null() {
                return Err("Use --group KEY only with turns, in place of --fleet.".into());
            }
        }
        let request_id = req["request"].as_str().is_some_and(|s| {
            s.len() == 32
                && s.bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        });
        let action = req["action"].as_str().unwrap_or_default();
        let card = matches!(action, "join" | "decline")
            && req["request"].as_str().is_some_and(|s| {
                s.split_once(':').is_some_and(|(seq, id)| {
                    seq.parse::<u64>().is_ok_and(|n| n > 0)
                        && !id.is_empty()
                        && id.len() <= 128
                        && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
                })
            });
        let chat = matches!(action, "chat" | "game-chat");
        let talk = action == "voice" && req["mode"] == "talk";
        let social = chat || matches!(action, "voice" | "player" | "scene");
        if (social && req["dry-run"] != true && req["yes"] != true)
            || (social && req["dry-run"] == true && req["yes"] == true)
        {
            return Err("Use --dry-run to preview or --yes to confirm the room change.".into());
        }
        if (!matches!(action, "voice" | "player") && !req["mode"].is_null())
            || (!matches!(action, "turns" | "invite") && !req["fleet"].is_null())
            || (!matches!(action, "move" | "invite") && !card && !social && req["yes"] == true)
            || (!matches!(action, "send" | "scan" | "scene")
                && !chat
                && !talk
                && !req["data"].is_null())
            || (!matches!(
                action,
                "move" | "turns" | "choose" | "accept" | "decline" | "player"
            ) && !chat
                && !card
                && !req["request"].is_null())
            || ((action != "join" || card) && !req["code"].is_null())
        {
            return Err("Check room arguments. See apps room --help.".into());
        }
        match req["action"].as_str() {
            Some("invite")
                if req["fleet"]
                    .as_str()
                    .is_some_and(|s| s != "own" && !s.trim().is_empty()) => {}
            Some("join") if card => {}
            Some("chats" | "messages") => {}
            Some("chat" | "game-chat")
                if req["data"]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty() && s.encode_utf16().count() <= 500) => {}
            Some("voice") if talk => {
                let seconds = req["data"]
                    .as_str()
                    .and_then(|s| s.parse::<u8>().ok())
                    .filter(|n| (1..=30).contains(n))
                    .ok_or("Use --data with 1 to 30 seconds for timed talk.")?;
                req["data"] = json!(seconds);
            }
            Some("voice")
                if matches!(
                    req["mode"].as_str(),
                    Some("join" | "leave" | "unmute" | "mute" | "nearby" | "team" | "room")
                ) => {}
            Some("player")
                if req["request"].is_string()
                    && matches!(
                        req["mode"].as_str(),
                        Some("mute" | "unmute" | "block" | "unblock")
                    ) => {}
            Some("scene") => {
                let raw = req["data"]
                    .as_str()
                    .filter(|s| s.len() <= 8192)
                    .ok_or("Use --data with a scene JSON object or null.")?;
                let scene: Value = serde_json::from_str(raw).map_err(|_| "Invalid scene JSON.")?;
                if !scene.is_object() && !scene.is_null() {
                    return Err("Use a scene JSON object or null.".into());
                }
                req["data"] = scene;
            }
            Some("choose") if req["request"].is_string() => {}
            Some("scan") if req["data"].as_str().is_some_and(|s| s.len() <= 8192) => {}
            Some("turns")
                if (req["fleet"]
                    .as_str()
                    .is_some_and(|s| s.starts_with("fleet:"))
                    || req["group"].is_string())
                    && (req["request"].is_null() || request_id) => {}
            Some("move") if request_id => {}
            Some("join")
                if req["code"]
                    .as_str()
                    .is_some_and(|s| s.len() == 9 && s.bytes().all(|b| b.is_ascii_digit())) => {}
            Some("accept" | "decline") if req["request"].is_string() => {}
            Some(
                "host" | "match" | "leave" | "status" | "start" | "browse" | "nearby" | "local"
                | "offline-host" | "offline-join" | "show" | "rejoin" | "solo",
            ) => {}
            Some("send") => {
                let raw = req["data"]
                    .as_str()
                    .filter(|s| s.len() <= 4096)
                    .ok_or("Supply --data JSON up to 4096 bytes.")?;
                req["data"] = serde_json::from_str(raw).map_err(|_| "Invalid message JSON")?;
            }
            _ => return Err("Check --action, --code or --request. See apps --help.".into()),
        }
    }
    if !matches!(
        req["visibility"].as_str(),
        None | Some("private" | "requestable" | "public")
    ) {
        return Err("Choose private, requestable or public.".into());
    }
    if !matches!(
        req["desktop"].as_str(),
        None | Some("window" | "main-if-open")
    ) {
        return Err("Choose window or main-if-open for --desktop.".into());
    }
    if (matches!(op, "remove" | "program" | "setup" | "receive" | "make-mine")
        || req["grant"] == true
        || storage_change
        || (op == "room"
            && (matches!(req["action"].as_str(), Some("move" | "invite"))
                || (matches!(req["action"].as_str(), Some("join" | "decline"))
                    && req["request"].as_str().is_some_and(|s| s.contains(':')))))
        || sync_change)
        && req["yes"] != true
        && req["dry-run"] != true
    {
        return Err("Review with --dry-run, then confirm with --yes".into());
    }
    if matches!(op, "update" | "edit") && file.is_none() {
        return Err("Specify --file FILE".into());
    }
    if let Some(name) = file {
        if name != "-" && op != "pack" {
            if let Some((body, input)) = bundle::header(name)? {
                req["package"] = json!(body);
                req["bundleInput"] = input;
                return Ok(req);
            }
        }
        req["package"] = json!(package(name)?);
    }
    Ok(req)
}

fn page_icon(path: &str) -> Result<String, String> {
    use base64::Engine;
    use image::{imageops::FilterType, ImageFormat, ImageReader, Limits};
    let mut reader = ImageReader::open(path).map_err(|e| e.to_string())?;
    reader.set_format(ImageFormat::Png);
    let mut limits = Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(96 * 1024 * 1024);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|e| format!("Cannot read PNG icon: {e}"))?;
    for edge in [192, 160, 128, 96, 64] {
        let icon = image
            .resize_to_fill(edge, edge, FilterType::Lanczos3)
            .to_rgba8();
        let mut output = std::io::Cursor::new(Vec::new());
        icon.write_to(&mut output, ImageFormat::Png)
            .map_err(|e| e.to_string())?;
        if output.get_ref().len() <= 32 * 1024 {
            return Ok(format!(
                "data:image/png;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(output.into_inner())
            ));
        }
    }
    Err("Choose a simpler PNG icon.".into())
}

const NEW_APP_VISIBILITY: &str = "requestable";

// Inline pages and portable archives use exactly the same authoring defaults.
// Receiving or inspecting an existing package never comes through here.
fn page_manifest(req: &Value) -> Result<Value, String> {
    let mut app: Value = serde_json::from_str(req["package"].as_str().unwrap_or_default())
        .map_err(|e| e.to_string())?;
    if app["format"] != "ams.app/v1"
        || app["view"] != "page"
        || !(app["page"].is_object() || app["page"].is_null())
    {
        return Err("Expected an ams.app/v1 page definition.".into());
    }
    if req["visibility"].is_string() || app.get("visibility").is_none() {
        app["visibility"] = json!(req["visibility"].as_str().unwrap_or(NEW_APP_VISIBILITY));
    }
    if req["desktop"].is_string() || app.get("desktop").is_none() {
        app["desktop"] = json!(req["desktop"].as_str().unwrap_or("window"));
    }
    if !matches!(app["desktop"].as_str(), Some("window" | "main-if-open")) {
        return Err("Expected window or main-if-open for desktop.".into());
    }
    if let Some(path) = req["icon"].as_str() {
        app["icon"] = json!(page_icon(path)?);
    }
    Ok(app)
}

fn bundled(req: &Value) -> Result<Value, String> {
    let examples = |name: &str| -> Result<Value, String> {
        let source = match name {
            "davinci-server" => {
                include_str!("../../../gui/examples/ecosystem/davinci-server.amsapp")
            }
            "davinci-client" => {
                include_str!("../../../gui/examples/ecosystem/davinci-client.amsapp")
            }
            "high-tide" => include_str!("../../../gui/examples/ecosystem/high-tide.json"),
            "last-light" => include_str!("../../../gui/examples/ecosystem/last-light.json"),
            "page" => {
                return Ok(
                    json!({"format":"ams.app/v1","view":"page","id":"my.page","name":"My page","version":"1.0.0","page":{"html":"<h1>Hello!</h1>","multiplayer":false}}),
                )
            }
            _ => return Err("Unknown template. See apps --help.".into()),
        };
        let mut app: Value = serde_json::from_str(source).map_err(|e| e.to_string())?;
        let page = match name {
            "high-tide" => Some(include_str!(
                "../../../gui/examples/ecosystem/high-tide.html"
            )),
            "last-light" => Some(include_str!(
                "../../../gui/examples/ecosystem/last-light.html"
            )),
            _ => None,
        };
        if let Some(html) = page {
            app["page"]["html"] = json!(html.replace("\r\n", "\n"));
        }
        Ok(app)
    };
    let result = if req["op"] == "template" {
        let mut app = examples(req["id"].as_str().unwrap_or_default())?;
        app["desktop"] = json!(req["desktop"].as_str().unwrap_or("window"));
        app["visibility"] = json!(req["visibility"].as_str().unwrap_or(NEW_APP_VISIBILITY));
        app
    } else {
        let mut app = page_manifest(req)?;
        let html = package(req["html"].as_str().ok_or("Supply --html FILE.")?)?;
        if html.trim().is_empty() {
            return Err("The page is empty.".into());
        }
        if html.len() > 1024 * 1024 {
            return Err("Inline JSON holds up to 1 MiB of HTML. Use --out FILE.amsapp for a compressed package.".into());
        }
        if let Some(page) = app["page"].as_object_mut() {
            page.remove("bundle");
        }
        app["page"]["html"] = json!(html);
        app
    };
    let mut metadata = result.clone();
    if metadata["view"] == "page" {
        metadata["page"]["html"] = json!("");
    }
    if metadata["icon"]
        .as_str()
        .is_some_and(|s| s.starts_with("data:image/png;base64,"))
    {
        metadata["icon"] = json!("");
    }
    if metadata.to_string().len() > 6144 || result.to_string().len() > 2 * 1024 * 1024 + 256 * 1024
    {
        return Err("Package too large. Keep metadata within 6 KiB.".into());
    }
    Ok(result)
}

// Keep the offline publisher and the reader in lockstep. Run only sources
// embedded at compile time. Catalog text and paths are never executable code.
fn domain(args: &[String]) -> Result<Value, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let icons = include_str!("../../../gui/src/app-icon-format.ts");
    let format = include_str!("../../../gui/src/domain-format.ts");
    let (_, format) = format
        .split_once("from \"./app-icon-format.ts\";")
        .ok_or("Library format is missing the shared icon import.")?;
    let blocks = include_str!("../../../gui/src/bundle-blocks.ts");
    let (_, blocks) = blocks
        .split_once("from \"./app-bundle\";")
        .ok_or("Publisher is missing the shared block index import.")?;
    let publisher = include_str!("../../../gui/src/domain-publisher.ts");
    let (_, publisher) = publisher
        .split_once("from \"./domain-format\";")
        .ok_or("Publisher is missing the shared format import.")?;
    let script = include_str!("domain-publisher.mjs");
    let mut child = Command::new("node")
        .args([
            "--experimental-strip-types",
            "--input-type=module-typescript",
            "-",
        ])
        .args(args)
        .env_remove("NODE_OPTIONS")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| "Install Node.js 22.18+ to publish a domain library.")?;
    let mut input = child.stdin.take().ok_or("Publisher input unavailable.")?;
    writeln!(input, "{icons}\n{format}\n{blocks}\n{publisher}\n{script}")
        .map_err(|e| e.to_string())?;
    drop(input);
    let result = child.wait_with_output().map_err(|e| e.to_string())?;
    serde_json::from_slice(&result.stdout)
        .map_err(|_| "Publisher failed. Check Node.js 22.18+ and publisher arguments.".into())
}

fn execute(args: &[String]) -> Result<Value, String> {
    if args.first().is_some_and(|v| v == "domain") {
        return domain(&args[1..]);
    }
    let mut request = parse(args)?;
    let out = request.as_object_mut().unwrap().remove("out");
    let preview = request["dry-run"] == true;
    if request["op"] == "pack" {
        let dest = out.as_ref().and_then(Value::as_str);
        // --out selects a portable binary package for either input. Preserve
        // the single-file JSON stdout workflow for existing automation.
        if dest.is_none()
            && request["html"]
                .as_str()
                .and_then(|path| std::fs::metadata(path).ok())
                .is_some_and(|m| m.len() > 1024 * 1024)
        {
            if preview {
                return bundle::pack(&request, None, true);
            }
            return Err("Save this page as a compressed package with --out FILE.amsapp.".into());
        }
        if request["dir"].is_string() || dest.is_some() {
            return bundle::pack(&request, dest, preview);
        }
    }
    let data_export = request["op"] == "data" && request["action"] == "export";
    let mut staged = None;
    if request["op"] == "data" && request["action"] == "import" {
        use std::io::Write;
        let mut file = std::fs::File::open(request["file"].as_str().ok_or("Missing input.")?)
            .map_err(|e| e.to_string())?;
        let meta = file.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Err("Choose a regular input file.".into());
        }
        request["file"] = Value::Null;
        request["bytes"] = json!(meta.len());
        if !preview {
            // Reuse the existing read-only package bridge. It only opens
            // magic-prefixed files. Remove our wrapper after the command.
            let mut temp = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
            temp.write_all(b"AMSAPP2\n").map_err(|e| e.to_string())?;
            if std::io::copy(&mut file, &mut temp).map_err(|e| e.to_string())? != meta.len() {
                return Err("Input changed.".into());
            }
            temp.flush().map_err(|e| e.to_string())?;
            request["inputPath"] = json!(temp.path());
            staged = Some(temp);
        }
    }
    if request["op"] == "export" || data_export {
        if let Some(path) = out.as_ref().and_then(Value::as_str) {
            let absolute = std::path::absolute(path).map_err(|e| e.to_string())?;
            request["outputPath"] = json!(absolute);
            request["withFile"] = json!(true);
        }
    }
    let mut response = if matches!(request["op"].as_str(), Some("template" | "pack")) {
        json!({"ok":true,"command":request["op"],"dryRun":preview,"result":bundled(&request)?})
    } else {
        desktop(request)?
    };
    drop(staged);
    if let Some(path) = out
        .as_ref()
        .and_then(Value::as_str)
        .filter(|_| response["ok"] == true)
    {
        if data_export || response["result"]["page"]["bundle"].is_object() {
            if !preview && !response["exportBytes"].is_u64() {
                return Err("Incomplete app export.".into());
            }
            response["output"] =
                json!({"path":path,"bytes":response["exportBytes"],"written":!preview});
            return Ok(response);
        }
        use std::io::Write;
        let bytes = serde_json::to_vec(&response["result"]).map_err(|e| e.to_string())?;
        if !preview {
            let mut file = std::fs::File::create_new(path)
                .map_err(|e| format!("Choose a new output file: {e}"))?;
            file.write_all(&bytes).map_err(|e| e.to_string())?;
        }
        response["output"] = json!({"path":path,"bytes":bytes.len(),"written":!preview});
    }
    Ok(response)
}

fn desktop(request: Value) -> Result<Value, String> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?;
    runtime
        .block_on(allmystuff_service::app_channel::request(request))
        .map_err(|e| e.to_string())
}

pub fn run(args: &[String]) -> ExitCode {
    let compact = args.iter().any(|s| s == "--json");
    let mut words = args
        .iter()
        .map(String::as_str)
        .filter(|s| !matches!(*s, "--json" | "-h" | "--help"));
    let first = words.next();
    let request_help = first.is_none()
        || first == Some("help")
        || args.iter().any(|s| matches!(s.as_str(), "-h" | "--help"));
    let response = if request_help {
        let topic = if first == Some("help") {
            words.next()
        } else {
            first
        };
        match help::render(topic) {
            Ok(output) if !compact => {
                println!("{}", output["help"].as_str().unwrap());
                return ExitCode::SUCCESS;
            }
            Ok(output) => output,
            Err(error) => json!({"ok":false,"error":error}),
        }
    } else {
        execute(args).unwrap_or_else(|error| json!({"ok":false,"error":error}))
    };
    if compact {
        println!("{response}");
    } else {
        println!("{response:#}");
    }
    if response["ok"] == true {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pack_preserves_page_text_and_fits_custom_artwork() {
        let dir = tempfile::tempdir().unwrap();
        let page = dir.path().join("Game page.html");
        let icon = dir.path().join("Game icon.png");
        let html = "🂡".repeat(75_000) + "\n";
        std::fs::write(&page, &html).unwrap();
        image::RgbaImage::new(320, 300).save(&icon).unwrap();
        let request = json!({"op":"pack", "html":page, "icon":icon,
            "package":json!({"format":"ams.app/v1","view":"page","id":"test.game","name":"Cards"}).to_string()});
        let app = bundled(&request).unwrap();
        assert_eq!(app["page"]["html"], html);
        assert!(app["icon"]
            .as_str()
            .unwrap()
            .starts_with("data:image/png;base64,"));
        std::fs::write(&page, vec![b'x'; 1024 * 1024 + 1]).unwrap();
        assert!(bundled(&request).is_err());
    }

    fn command(line: &str) -> Result<Value, String> {
        parse(
            &line
                .split_whitespace()
                .map(String::from)
                .collect::<Vec<_>>(),
        )
    }
    #[test]
    fn sync_checks_scope_and_confirmation() {
        assert!(command("sync cards").is_ok());
        assert!(command("sync cards --mode on --dry-run").is_ok());
        assert!(command("sync cards --mode off --yes").is_ok());
        let id = "ab".repeat(32);
        assert!(command(&format!("sync cards --mode on --use {id} --yes")).is_ok());
        for args in [
            "sync",
            "sync cards --mode on",
            "sync cards --mode off",
            "sync cards --mode all --yes",
            "sync cards --mode on --use stale --yes",
            "sync cards --mode off --use stale --yes",
            "sync cards --fleet other --yes",
        ] {
            assert!(command(args).is_err(), "{args}");
        }
    }
    #[test]
    fn catalog_alerts_are_local_and_changes_need_an_explicit_target() {
        for command_line in [
            "catalog --action alerts",
            "catalog --action alerts --mode off --dry-run",
            "catalog --action alerts --mode on --yes",
            "catalog --action retry --request job --dry-run",
            "catalog --action dismiss --request job --yes",
            "catalog --action read --request 123 --yes",
        ] {
            assert!(command(command_line).is_ok(), "{command_line}");
        }
        for command_line in [
            "catalog --action alerts --fleet f",
            "catalog --action alerts --mode off",
            "catalog --action alerts --mode all --yes",
            "catalog --action alerts --yes",
            "catalog --action approve --request token --mode on --yes",
            "catalog --action read --yes",
            "catalog --action retry --fleet f --yes",
            "catalog --action dismiss --yes",
        ] {
            assert!(command(command_line).is_err(), "{command_line}");
        }
    }
    #[test]
    fn pack_defaults_only_new_definitions_and_accepts_explicit_choices() {
        let mut app = json!({"format":"ams.app/v1","view":"page"});
        let manifest = |app: &Value| json!({"package": app.to_string()});
        assert_eq!(
            page_manifest(&manifest(&app)).unwrap()["visibility"],
            "requestable"
        );
        for choice in ["private", "public", "requestable"] {
            app["visibility"] = json!(choice);
            assert_eq!(
                page_manifest(&manifest(&app)).unwrap()["visibility"],
                choice
            );
        }
        let mut req = manifest(&app);
        req["visibility"] = json!("public");
        assert_eq!(page_manifest(&req).unwrap()["visibility"], "public");
        assert_eq!(page_manifest(&req).unwrap()["desktop"], "window");
        app["desktop"] = json!("main-if-open");
        let mut req = manifest(&app);
        assert_eq!(page_manifest(&req).unwrap()["desktop"], "main-if-open");
        req["desktop"] = json!("window");
        assert_eq!(page_manifest(&req).unwrap()["desktop"], "window");
        app["desktop"] = json!("tab");
        assert!(page_manifest(&manifest(&app)).is_err());
        assert!(command("template page --desktop tab").is_err());
        assert!(command("install example --desktop window").is_err());
        assert!(command("make-mine example.app --desktop main-if-open --dry-run").is_ok());
        assert!(command("template page --visibility typo").is_err());
        assert!(command("install example --visibility public").is_err());
    }

    #[test]
    fn domain_review_and_install_use_the_catalog_bridge() {
        for line in [
            "catalog --action domains",
            "catalog --action add --url https://example.org/apps.amslib",
            "catalog --action add --url https://example.org/apps.amslib --dry-run",
            "catalog --action add --review ticket --yes",
            "catalog --library studio --path games/cards",
            "catalog games.sunwake --action get --library studio --path games --dry-run",
            "catalog --action get --review ticket --yes",
            "catalog --action updates --library studio",
            "catalog games.sunwake --action unfollow --dry-run",
            "catalog --action remove-library --library studio --dry-run",
        ] {
            assert_eq!(command(line).unwrap()["domain"], true, "{line}");
        }
        assert!(command("catalog --action install --request domain-test --yes").is_ok());
        assert!(command("catalog --library studio --fleet team").is_err());
        assert!(command("catalog --library studio --yes --dry-run").is_err());
    }

    #[test]
    fn catalog_requires_the_right_fleet_or_ticket() {
        assert!(command("catalog").is_ok());
        assert!(command("catalog --action preview").is_ok());
        assert!(command("catalog --action preview --fleet team").is_err());
        assert!(command("catalog --action preview --yes").is_err());
        assert!(command("catalog --action status").is_ok());
        assert!(command("catalog --action updates --fleet team").is_ok());
        assert!(command("catalog --action updates --yes").is_err());
        assert!(command("catalog example.app --fleet team --action request --dry-run").is_ok());
        assert!(command("catalog example.app --fleet team --action get --yes").is_ok());
        assert!(command("catalog --action approve --request token --yes").is_ok());
        assert!(command("catalog --action install --request token --dry-run").is_ok());
        assert!(command("catalog --action approve --yes").is_err());
        assert!(command("catalog --action request --fleet team --yes").is_err());
        assert!(command("catalog example.app --action get --yes").is_err());
    }

    #[test]
    fn make_mine_requires_a_source_and_explicit_creation() {
        assert!(command("make-mine game --name Sky --publisher Studio --tags Games,Sky --visibility requestable --icon game:lagoon --dry-run").is_ok());
        assert!(command("make-mine game --yes").is_ok());
        assert!(command("make-mine game").is_err());
        assert!(command("make-mine --yes").is_err());
        assert!(command("make-mine game --visibility global --yes").is_err());
        assert!(command("make-mine game --service host --yes").is_err());
    }

    #[test]
    fn live_discovery_does_not_authorize_a_call() {
        assert!(command("live").unwrap().get("id").is_none());
        assert!(command("live home.notes").is_ok());
        assert!(command("live --action connect").is_err());
        assert!(command("live --session token").is_err());
        assert!(command("live --data {}").is_err());
        assert!(command("live home.notes --action append").is_err());
        assert!(command("live home.notes --action append --session token --data {}").is_ok());
    }

    #[test]
    fn desktop_window_commands() {
        assert_eq!(command("window").unwrap()["action"], "list");
        assert_eq!(command("window home").unwrap()["action"], "status");
        assert_eq!(
            command("window builtin:settings --action open --tab storage").unwrap()["tab"],
            "storage"
        );
        for action in [
            "open",
            "settings",
            "focus",
            "minimize",
            "maximize",
            "restore",
            "fullscreen",
            "refresh",
        ] {
            assert!(command(&format!("window games.sunwake --action {action}")).is_ok());
        }
        for args in [
            "window window:main --action close --dry-run",
            "window builtin:devices --action close --yes",
            "room a --action show",
            "room a --action rejoin",
            "room a --action solo",
        ] {
            assert!(command(args).is_ok(), "{args}");
        }
        for args in [
            "window --action close --yes",
            "window home --action close",
            "window home --action close --dry-run --yes",
            "window home --action refresh --yes",
            "window home --action open --tab apps",
            "window --action maximize",
            "window home --action list",
            "window home --action eval",
            "room a --action rejoin --code 123456789",
        ] {
            assert!(command(args).is_err(), "{args}");
        }
    }

    #[test]
    fn portable_examples_and_room_commands() {
        for name in [
            "high-tide",
            "last-light",
            "davinci-server",
            "davinci-client",
            "page",
        ] {
            let app = bundled(&command(&format!("template {name}")).unwrap()).unwrap();
            assert_eq!(app["format"], "ams.app/v1");
            assert_eq!(app["visibility"], "requestable");
            assert_eq!(app["desktop"], "window");
            let inline =
                bundled(&command(&format!("template {name} --desktop main-if-open")).unwrap())
                    .unwrap();
            assert_eq!(inline["desktop"], "main-if-open");
            let private =
                bundled(&command(&format!("template {name} --visibility private")).unwrap())
                    .unwrap();
            assert_eq!(private["visibility"], "private");
            assert!(app["binding"].is_null());
            if matches!(name, "high-tide" | "last-light") {
                assert!(app["page"]["html"].as_str().unwrap().contains("ams.send"));
            }
        }
        assert!(command("setup a").is_err());
        assert!(command("launch a --allow service.use").is_err());
        assert!(command("room a --action join --code 123").is_err());
        assert!(command("room a --action accept").is_err());
        assert!(command("room a --action join --code 123456789").is_ok());
        assert!(command("room a --action invite --fleet fleet:alex").is_err());
        assert!(command("room a --action invite --fleet fleet:alex --dry-run").is_ok());
        assert!(command("room a --action invite --fleet fleet:alex --yes").is_ok());
        assert!(command("room a --action join --request 32:abc --yes").is_ok());
        assert!(command("room a --action join --request 32:abc").is_err());
        assert!(command("room a --action decline --request 32:abc").is_err());
        assert!(command("room a --action decline --request 32:abc --yes").is_ok());
        assert!(command("room a --action decline --request player").is_ok());
        assert!(command("room a --action join --request 32:abc --code 123456789 --yes").is_err());
        assert!(command("room a --action choose --request abc").is_ok());
        assert!(command("room a --action start").is_ok());
        assert!(command("room a --action nearby").is_ok());
        assert!(command("data a --action quota --limit-mib auto --yes").is_ok());
        assert!(command("data a --action quota --limit-mib 0 --yes").is_err());
        assert!(command("data a --action sync --mode on --dry-run").is_ok());
        assert!(command("data a --action sync --mode off --use abc --yes").is_err());
        assert!(command("data a --action export --path planet --out world.dat --yes").is_ok());
        assert!(command("data a --action import --path planet --file world.dat --dry-run").is_ok());
        assert!(command("data a --action cache --yes").is_ok());
        assert!(command("data a --action remove --path world").is_err());
        assert!(command("data a --action status --out file").is_err());
        let request = "1234567890abcdef1234567890abcdef";
        assert!(command("room a --action turns --fleet fleet:table").is_ok());
        assert!(command("room a --action chats").is_ok());
        assert!(command("room a --action messages").is_ok());
        assert!(command("room a --action chat --data Hello --request team --dry-run").is_ok());
        assert!(command("room a --action game-chat --data Hello --yes").is_ok());
        assert!(command("room a --action chat --data Hello").is_err());
        assert!(command("room a --action chat --yes").is_err());
        assert!(command("room a --action voice --mode join --yes").is_ok());
        assert_eq!(
            command("room a --action voice --mode talk --data 5 --dry-run").unwrap()["data"],
            5
        );
        assert!(command("room a --action voice --mode talk --data 31 --yes").is_err());
        assert!(command("room a --action voice --mode talk --data 1").is_err());
        assert!(command("room a --action voice --mode unmute").is_err());
        assert!(command("room a --action voice --mode unmute --yes --dry-run").is_err());
        assert!(command("room a --action voice --mode team --dry-run").is_ok());
        assert!(command("room a --action player --mode block --yes").is_err());
        assert!(command("room a --action player --mode unblock --request p --yes").is_ok());
        assert!(command("room a --action scene --data null --yes").is_ok());
        assert!(command("room a --action scene --data bad --yes").is_err());
        assert!(command("room a --action status --mode room").is_err());
        assert!(command("room a --action turns --group group:abc:123").is_ok());
        assert!(command("room a --action turns --group group:abc:123 --fleet fleet:a").is_err());
        assert!(command("room a --action invite --group group:abc:123 --yes").is_err());
        assert!(command("room a --action turns --fleet own").is_err());
        assert!(command("room a --action move --request 123 --yes").is_err());
        assert!(command(&format!("room a --action move --request {request}")).is_err());
        assert!(command(&format!(
            "room a --action move --request {request} --dry-run"
        ))
        .is_ok());
        assert!(command(&format!("room a --action move --request {request} --yes")).is_ok());
        assert!(command("share a --mode join-me --fleet f --grant --yes").is_err());
    }
    #[test]
    fn reject_unsafe_or_incomplete_actions() {
        for s in [
            "share app --fleet t",
            "share app --fleet t --mode run-their-own --grant --yes",
            "share app --fleet t --mode use-mine --grant",
            "remove a",
            "remove a --dry-rnu",
            "bind a --service x --service y",
            "launch a --program path",
            "program a --file relative.exe --yes",
            "list a",
            "update a",
            "share a --fleet x --fleet y --mode use-mine",
        ] {
            assert!(command(s).is_err(), "{s}");
        }
        assert!(command("remove a --dry-run --json").is_ok());
        assert!(command("library --json").is_ok());
        assert!(command("hide builtin:library --dry-run").is_ok());
        assert!(command("show my.game").is_ok());
        assert!(command("edit game").is_err());
        assert!(command("bind game --folder f --clear-folder").is_err());
        assert_eq!(
            command("bind game --drive f --clear-folder").unwrap(),
            json!({"op":"bind","id":"game","drive":["f"],"clear-folder":true})
        );
        assert!(command("share app --fleet t --mode use-mine --grant --dry-run").is_ok());
        assert!(command("inbox --before 42").is_ok());
        assert!(command("receive 44:card --dry-run").is_ok());
        assert!(command("receive 44:card").is_err());
    }
    #[test]
    fn pack_keeps_inline_stdout_and_offers_binary_output_for_larger_pages() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("game.html");
        let manifest = dir.path().join("game.json");
        let out = dir.path().join("game.amsapp");
        let page = bundled(&command("template page").unwrap()).unwrap();
        std::fs::write(&manifest, page.to_string()).unwrap();
        std::fs::write(&source, "x".repeat(14_000)).unwrap();
        let mut args = vec![
            "pack".into(),
            manifest.to_str().unwrap().into(),
            "--html".into(),
            source.to_str().unwrap().into(),
        ];
        assert_eq!(
            execute(&args).unwrap()["result"]["page"]["html"]
                .as_str()
                .unwrap()
                .len(),
            14_000
        );
        std::fs::write(&source, "x".repeat(2_500_000)).unwrap();
        assert!(execute(&args).unwrap_err().contains("--out"));
        args.extend([
            "--out".into(),
            out.to_str().unwrap().into(),
            "--dry-run".into(),
        ]);
        let preview = execute(&args).unwrap();
        assert!(!out.exists());
        args.pop();
        let written = execute(&args).unwrap();
        assert_eq!(written["result"], preview["result"]);
        assert_eq!(written["result"]["page"]["bundle"]["unpacked"], 2_500_000);
        let input = parse(&["validate".into(), out.to_str().unwrap().into()]).unwrap();
        assert_eq!(input["bundleInput"]["size"], written["output"]["bytes"]);
    }

    #[test]
    fn home_and_storage_commands_check_inputs_offline() {
        for bad in [
            "widget a --size huge",
            "widget a --snapshot maybe",
            "storage --clean",
            "storage --limit-mib 5",
            "storage --limit-mib 1.5 --yes",
            "storage --limit-mib 10 --clean --yes",
            "pack missing --dir site --html file",
        ] {
            assert!(command(bad).is_err(), "{bad}");
        }
        assert!(command("widget a --size large --dry-run").is_ok());
        assert!(command("widget a --snapshot off --dry-run").is_ok());
        assert!(command("storage --limit-mib 2048 --dry-run").is_ok());
        assert!(command("storage --clean --yes").is_ok());
        assert!(command("cache a --dry-run").is_ok());
    }
    #[test]
    fn live_actions_require_a_session_and_valid_json() {
        assert!(command("live board").is_ok());
        assert!(command("live board --action connect").is_ok());
        assert!(command("live board --action score --session key --data {}").is_ok());
        assert!(command("live board --action score --data {}").is_err());
        assert!(command("live board --action score --session key --data broken").is_err());
        assert!(command("live board --action connect --data {}").is_err());
        assert!(command("live board --action stop --session key").is_ok());
    }
    #[test]
    fn structured_request_preserves_slot_order() {
        assert_eq!(
            command("--json bind x --drive a --drive b --service tcp:10").unwrap(),
            json!({"op":"bind","id":"x","drive":["a","b"],"service":"tcp:10"})
        );
        let file = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(file.path(), "\u{feff}{}\n").unwrap();
        assert_eq!(package(file.path().to_str().unwrap()).unwrap(), "{}\n");
    }
}
