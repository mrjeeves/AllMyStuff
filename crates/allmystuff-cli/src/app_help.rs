//! One command index drives the overview, focused help and agent discovery.
//! Help is entirely local, even for commands which need an unlocked desktop.
use serde_json::{json, Value};
use std::fmt::Write;

type Entry = (&'static str, &'static str);
type Section = (&'static str, &'static [Entry]);

const SECTIONS: &[Section] = &[
    ("Find an app", &[
        ("browser [ID] [--action status|open|desktop|tabs|new|resume|navigate|reload|back|forward|close|bookmarks|bookmark|history|forget|clear-history|sync|services|service|downloads|save|default|stop] [--device DEVICE] [--url URL] [--mode on|off] [--dry-run|--yes]", "Browse locally or on a fleet computer, resume live tabs and save downloads."),
        ("list", "Find installed app IDs, versions, origins and delivery options."),
        ("inspect ID", "Check the definition, bindings, selected program and launch issues."),
        ("library", "Find Home IDs including built-ins, hidden icons, widgets and Quick launch."),
        ("catalog [ID] [--action browse|updates|get|request|status|approve|decline|install|retry|dismiss|alerts|read] [--fleet KEY] [--request TOKEN] [--mode on|off] [--yes]", "Browse online fleets, manage App Library alerts and exchange portable apps with no resource grants."),
    ]),
    ("Build offline", &[
        ("template NAME [--out FILE]", "Start from page, high-tide, last-light, davinci-server or davinci-client."),
        ("pack MANIFEST (--html FILE | --dir FOLDER) [--icon PNG] --out FILE", "Compress a single page or a folder with index.html at its root."),
    ]),
    ("Install or receive", &[
        ("validate FILE", "Check a complete package or portable invitation without installing."),
        ("create FILE [connections]", "Add your original to your fleet."),
        ("web URL|ID [--action install|check|update|network|resume|save-page|open-page|clear-page]", "Install a website, update a cached PWA or continue on another computer."),
        ("install FILE [connections] [--yes]", "Install a received file. Confirm a replacement with --yes."),
        ("inbox [--before SEQ]", "Find original Chat cards and their keys."),
        ("receive CARD --yes", "Install or update from the original Chat card."),
    ]),
    ("Connect and launch", &[
        ("resources", "Find exact service and folder keys."),
        ("bind ID [connections]", "Select existing resources for an original or independent copy."),
        ("program ID --file PATH --yes", "Select a trusted executable on this device."),
        ("setup ID --yes", "Remember local connection and launch choices on this device."),
        ("launch ID [--link AMS_LINK] [--connect]", "Open the app or a destination. --connect prepares mappings this time."),
    ]),
    ("Share or play", &[
        ("fleets", "Find recipient keys and verified fleet conversations."),
        ("share ID --fleet KEY --mode use-mine|run-their-own|join-me [--grant --yes]", "Send an invitation in Chat. Preview the audience with --dry-run."),
        ("room ID --action invite|status|start|join|decline|leave|messages|chat|game-chat|voice|player|scene|chats|turns|move [options]", "Play with a Chat friend or find a match. See apps room --help for all actions."),
    ]),
    ("Maintain an installation", &[
        ("edit ID --file FILE [connections]", "Revise an original or independent copy at a newer version."),
        ("make-mine ID [--name NAME] [--publisher NAME] [--tags LIST] [--icon KEY] [--visibility private|requestable|public] [--dry-run|--yes]", "Make my own. Start a separate app at version 1.0.0 with credit to the original."),
        ("update ID --file FILE [connections]", "Replace an owned original in place."),
        ("export ID [--out FILE]", "Save a portable copy when allowed. Packages with assets need --out."),
        ("remove ID --yes", "Uninstall across the fleet. Data and resource grants remain."),
    ]),
    ("Home and local storage", &[
        ("sync ID [--mode on|off] [--use SAVE]", "Manage this app's small localStorage checkpoint."),
        ("data ID [--action status|quota|sync|cache|import|export|remove]", "Manage private app files and databases. See apps data --help."),
        ("widget ID [--size small|large] [--snapshot on|off]", "Make or resize a widget. Web app snapshots update on this device. Off clears the image."),
        ("hide ID", "Hide the icon in this layout and clear its Quick launch slot."),
        ("show ID", "Restore a hidden Home icon in this layout."),
        ("cache ID", "Fetch the installed package for offline use on this device."),
        ("storage [--limit-mib N | --clean] [--yes]", "Check local space, set the limit or clear unused versions."),
    ]),
];

const CONNECTIONS: &str = "Connections
  --service KEY        Primary service from apps resources
  --extra-service KEY  Additional service, repeat in setup order
  --drive KEY          Mapped folder, repeat in setup order
  --folder KEY         Files shortcut
  --clear-folder       Remove a shortcut with bind, edit or update
Supply the full list for each changed group of slots. Binding grants no access.";

fn guidance(name: &str) -> &'static str {
    match name {
        "browser" => "Run apps browser --json and choose a computer from hosts. Use --action new --device HOST_ID --url URL or --action tabs --device HOST_ID then TAB --action resume --device HOST_ID. Use --device host to host here, or local for this computer's own tabs. Your whole fleet can use hosted tabs and sign-ins while AMS is unlocked. Closing the last hosted tab or running stop on the host clears the session and unsaved downloads. Supply URLs without secrets, query or fragment. Use --action default --device system to restore the regular browser. Sync shares local addresses. Save copies a completed download into the host’s Fleetfiles. Preview changes with --dry-run and confirm with --yes. Local Private tabs are excluded.",
        "web" => "Use apps web https://example.org/ --mode online|offline --dry-run. Online opens the live site in your browser. Offline captures compatible static apps. Add --sync only to an offline install to sync saves and files on this device. Confirm the reviewed content with --digest HASH --yes.\n  apps web ID --action check checks the origin for updates. Use --action update --digest HASH --yes to apply.\n  --action network --mode on|off lets this offline version read public files at its original site on this device. --action resume --dry-run finds the last desktop. --action resume --device DEVICE --yes opens full Remote Control. Use --action save-page --url URL for a same-site link. Review --action open-page or --action clear-page and pin the returned --url for confirmation. Review changes with --dry-run and apply with --yes.",
        "list" | "inspect" => "Read result.record.app from inspect for the definition. Check record.source and canMakeMine. Run catalog first to refresh newerOriginal. Use library for built-in IDs.",
        "make-mine" => "Choose your own original or an installed public copy. Defaults to private. Tags use commas and --icon takes a key like game:lagoon. No saves or connections transfer. Preview with --dry-run. Confirm with --yes and keep the returned record.app.id for your own updates. The preview ID is provisional.",
        "library" | "hide" | "show" | "widget" => "Use an ID from apps library. Verify the layout there after saving. Choose Make Widget on the Home icon for interactive placement.",
        "template" => "Choose a stable ID, name, version and visibility in the manifest before creating an original. Check for an existing ID first.\n  allmystuff apps template page --out game.json",
        "pack" => "Put only shareable files in the folder and keep output outside it. Use a static build and relative paths. Save the original sources for updates. With --out, both inputs produce an AMSAPP2 binary file. Without --out, a small single HTML page can still return legacy inline JSON.\n  allmystuff apps pack game.json --dir ./game --out game.amsapp\n  allmystuff apps pack game.json --html game.html --icon icon.png --out game.amsapp",
        "create" | "install" | "validate" => "Use create for your own work, install for received files and receive for Chat cards. Installation syncs to your fleet. Check issues and connections before launch.\n  allmystuff apps validate game.amsapp --json",
        "inbox" | "receive" => "Use the exact key from inbox. Preview may download the attachment. Verify the sender, destination and any replacement of edits. Receiving does not launch the app.\n  allmystuff apps receive CARD --dry-run --json",
        "resources" | "bind" => "Confirm the host and resource before binding. A Files shortcut opens a folder. A drive slot makes it available to a native client. Sender-connected installations retain their bindings.",
        "program" | "setup" | "launch" => "Choose the executable by absolute local path on the device running the client. Review local setup before saving. A service or folder still needs existing access. Check the actual program and endpoint after launching.",
        "fleets" | "share" => "use-mine keeps the sender's connections. run-their-own sends an independent copy. join-me includes a live room. Without --dry-run this sends immediately. Only use-mine can add access with --grant --yes for the whole receiving fleet. If delivery fails, check Sharing and Chat before retrying.\n  allmystuff apps share ID --fleet KEY --mode run-their-own --dry-run --json",
        "sync" => "Off by default. Sync shares this installation’s localStorage across the fleet. For files and databases use apps data. Close the app before choosing progress. Preview --mode on or off with --dry-run, then confirm with --yes. For conflicts, choose --mode on --use SAVE from choices. Disabling preserves existing copies.",
        "data" => "Use apps data ID --json for file paths, bytes cached, quota, pending uploads and conflicts. Changes require --dry-run or --yes. Close the game before replacing data.\n  --action quota --limit-mib N|auto\n  --action sync --mode on|off [--use VERSION] shares files and databases with the fleet. Turning off preserves copies.\n  --action cache [--path PATH] downloads for offline use.\n  --action import --file FILE --path PATH replaces one file.\n  --action export --path PATH --out NEWFILE saves a local copy.\n  --action remove --path PATH deletes the file and syncs deletion when enabled.",
        "room" => "Use apps list and apps fleets to pick a multiplayer game and a Chat friend. Room membership grants no fleet access.\n  allmystuff apps room ID --action invite --fleet KEY --dry-run --json\n  Replace --dry-run with --yes to host privately and send the game. Repeat for more friends. Use status for waiting, players, lobby and connected. Use start only for a waiting lobby. With dropIn, play immediately and follow session.phase, session.host and session.players in status. Use leave to disconnect.\n  Get CARD from apps inbox. Use join or decline with --request CARD --dry-run, then --yes. Review any required install or update with apps receive first.\n  Use host for a code, join --code NUMBER to enter. Use browse or nearby then choose --request ID from status.available. Use match for automatic pairing, local for LAN only. For offline-host or offline-join exchange qr.show using scan --data TEXT in both directions.\n  For manual approval use accept or decline --request ID from status. Use send --data JSON up to 4096 bytes.\n  Live rooms: status lists player IDs and social state. Use messages for recent room chat. Preview writes with --dry-run and confirm with --yes.\n  chat --data TEXT [--request PLAYER|team] sends to everyone by default. game-chat also delivers to game code. Limit 500 characters.\n  voice --mode join|leave|mute|unmute|room|team|nearby. Use voice --mode talk --data SECONDS for a 1 to 30 second limit. Join starts muted. Unmute only with explicit consent. Changing audience mutes.\n  player --request PLAYER --mode mute|unmute|block|unblock affects local room communication. scene --data JSON supplies local team, position, radius and players for five seconds.\n  Use --action chats for keys, then --action turns --fleet KEY or --action turns --group KEY. Add --request GAME to resume. Each fleet shares one seat. Everyone in that Chat can read the board. Check status for the game's proposal. Preview move --request REQUEST --dry-run and confirm the same request with --yes.",
        "edit" | "update" => "Keep the ID and increase the version. For a metadata edit, use record.app from inspect with the exact installed page.bundle. Repack changed files. For a received update, use receive or install. Compare previous with record before saving.",
        "export" => "Use a fresh filename. A portable export omits device settings, connections and saves. Validate the saved file. For editable metadata use record.app from inspect.",
        "remove" => "Use hide for a layout change. Use remove only to uninstall a user app everywhere. Preview before confirming with --yes.",
        "cache" | "storage" => "Keep AMS open on a fleet device with this version for first download. Check storage before changing the limit. The limit covers total compressed storage and each expanded app. Use --yes for a storage change. Cleaning preserves installed versions and saves.",
        "catalog" => "Browse with apps catalog --json or check for newer copies from original senders with catalog --action updates. Use catalog ID --fleet KEY --action get for public apps or request for requestable ones.\n  --action status lists all live requests and downloads, even if alerts are off. Use --request TOKEN with approve, decline, install, retry (new request) or dismiss (cancel or discard a download).\n  --action alerts lists local App Library notifications. Add --mode on|off to change this category. Use --action read --request ALERT_ID to mark one read without deciding it.\nPreview each change with --dry-run then confirm with --yes.",
        _=>"",
    }
}

pub(super) fn render(topic: Option<&str>) -> Result<Value, String> {
    let mut text = String::new();
    let mut commands = json!({});
    if topic.is_none() {
        text.push_str("allmystuff apps COMMAND [--dry-run] [--json]\nUse allmystuff apps help COMMAND or allmystuff apps COMMAND --help for details.\n");
    }
    for &(section, entries) in SECTIONS {
        if topic.is_none() {
            writeln!(text, "\n{section}").unwrap();
        }
        for &(usage, summary) in entries {
            let name = usage.split_ascii_whitespace().next().unwrap();
            if topic.is_some_and(|target| target != name) {
                continue;
            }
            let offline = matches!(name, "template" | "pack");
            commands[name] = json!({"usage":usage,"summary":summary,"offline":offline});
            if topic.is_some() {
                writeln!(
                    text,
                    "allmystuff apps {usage} [--dry-run] [--json] [--help]\n\n{summary}\n{}",
                    guidance(name)
                )
                .unwrap();
            } else {
                writeln!(text, "  {usage}\n      {summary}").unwrap();
            }
        }
    }
    if let Some(name) = topic {
        if commands.get(name).is_none() {
            return Err(format!(
                "Unknown app command {name}. Run allmystuff apps --help."
            ));
        }
    }
    if matches!(
        topic,
        None | Some("bind" | "create" | "install" | "edit" | "update")
    ) {
        writeln!(text, "\n{CONNECTIONS}").unwrap();
    }
    if matches!(
        topic,
        None | Some(
            "pack" | "template" | "create" | "install" | "validate" | "edit" | "update" | "export"
        )
    ) {
        text.push_str("\nUse a new filename for --out. Use - for JSON input. Supply binary packages by path.\n");
    }
    if !matches!(topic, Some("template" | "pack")) {
        text.push_str(
            "\nTemplate and pack run without AMS. Other commands use the unlocked local desktop.\n",
        );
    }
    text.push_str("Preview changes with --dry-run. Where --yes is required, use it in place of --dry-run to apply.\nUse --json for one response. Check ok before reading result or error.");
    Ok(json!({"ok":true,"help":text,"commands":commands}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn documented_commands_and_options_are_discoverable() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../skills/allmystuff");
        let mut skill = std::fs::read_to_string(root.join("SKILL.md")).unwrap();
        for entry in std::fs::read_dir(root.join("references")).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_some_and(|ext| ext == "md") {
                skill.push('\n');
                skill.push_str(&std::fs::read_to_string(path).unwrap());
            }
        }
        let index = render(None).unwrap();
        let commands = index["commands"].as_object().unwrap();
        let mut documented = std::collections::BTreeSet::new();
        // Check inline examples as well as executable lines in code blocks.
        for fragment in skill.lines().flat_map(|line| line.split('`')) {
            let command = fragment.strip_prefix("allmystuff ").unwrap_or(fragment);
            let Some(rest) = command.strip_prefix("apps ") else {
                continue;
            };
            let mut words = rest.split_ascii_whitespace();
            let Some(name) = words.next() else {
                continue;
            };
            if name == "help" || name.starts_with('-') {
                continue;
            }
            let details =
                render(Some(name)).unwrap_or_else(|_| panic!("Unknown skill command: {command}"));
            let help = details["help"].as_str().unwrap();
            for flag in words.filter(|word| word.starts_with("--")) {
                assert!(help.contains(flag), "Missing {flag} in help for {name}");
            }
            documented.insert(name);
        }
        for name in commands.keys() {
            assert!(
                documented.contains(name.as_str()),
                "Missing skill guidance for {name}"
            );
        }
    }

    #[test]
    fn focused_help_and_discovery_agree() {
        let index = render(None).unwrap();
        let entries = index["commands"].as_object().unwrap();
        assert_eq!(entries.len(), 33);
        for (name, detail) in entries {
            let one = render(Some(name)).unwrap();
            assert_eq!(one["commands"][name], *detail);
            assert!(one["help"]
                .as_str()
                .unwrap()
                .contains(detail["usage"].as_str().unwrap()));
            assert!(!guidance(name).is_empty());
        }
        assert!(render(Some("missing")).is_err());
        assert_eq!(entries["pack"]["offline"], true);
        assert_eq!(entries["create"]["offline"], false);
    }
}
