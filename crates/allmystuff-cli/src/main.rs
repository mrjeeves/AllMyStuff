//! `allmystuff` — the CLI half of the app.
//!
//! A bare `allmystuff` opens the desktop app (`allmystuff-gui`). The
//! subcommands are for headless boxes, scripts, and CI: scan the machine,
//! show what it would expose on the mesh, or self-update.
//!
//! ```text
//! allmystuff                 # open the desktop app
//! allmystuff serve           # run this machine on the mesh, headless (no GUI)
//! allmystuff service install # keep the node running across reboots (systemd/launchd)
//! allmystuff scan            # pretty inventory of this machine
//! allmystuff scan --json     # the same, as JSON
//! allmystuff capabilities    # what this machine would expose on the mesh
//! allmystuff update          # update to the latest release
//! ```

mod apps;
mod gui_launch;
mod serve;

use std::process::ExitCode;

use allmystuff_graph::{Catalog, MeshNode, NodeId, Relationship};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // A sibling updater may hold pending.lock while asking for our version.
    if matches!(
        args.first().map(String::as_str),
        Some("-V" | "--version" | "version")
    ) {
        println!("allmystuff {}", env!("CARGO_PKG_VERSION"));
        return ExitCode::SUCCESS;
    }
    allmystuff_updater::apply_pending_if_any();

    let Some(cmd) = args.first().map(String::as_str) else {
        // No subcommand → open the desktop app.
        return gui_launch::launch();
    };

    match cmd {
        "-h" | "--help" | "help" => {
            print_help();
            ExitCode::SUCCESS
        }
        "apps" => apps::run(&args[1..]),
        "connect" | "meshes" | "devices" => serve::run(&args),
        "serve" => serve::run(&args[1..]),
        "service" => run_service(&args[1..]),
        "scan" => {
            let json = args.iter().any(|a| a == "--json");
            run_scan(json)
        }
        "capabilities" | "caps" | "graph" => run_capabilities(),
        "update" => run_update(&args[1..]),
        other => {
            eprintln!("allmystuff: unknown command `{other}`\n");
            print_help();
            ExitCode::FAILURE
        }
    }
}

/// `allmystuff update [check|apply|status|enable|disable] [--json]` —
/// self-update, mirroring `myownmesh update`. A bare `update` fetches the
/// latest release and updates both binaries in one shot.
fn run_update(args: &[String]) -> ExitCode {
    let json = args.iter().any(|a| a == "--json");
    let sub = args
        .first()
        .map(String::as_str)
        .filter(|s| !s.starts_with('-'));

    let rt = match tokio::runtime::Runtime::new() {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("allmystuff: couldn't start async runtime: {e}");
            return ExitCode::FAILURE;
        }
    };

    let result: Result<(), String> = rt.block_on(async {
        match sub {
            None => {
                let outcome = allmystuff_updater::update_now()
                    .await
                    .map_err(|e| e.to_string())?;
                match outcome {
                    allmystuff_updater::UpdateNowOutcome::PackageManager => println!(
                        "Installed by a package manager — use it to update (brew/apt/winget)."
                    ),
                    allmystuff_updater::UpdateNowOutcome::UpToDate { current, .. } => {
                        println!("Already up to date (v{current}).")
                    }
                    allmystuff_updater::UpdateNowOutcome::Updated { to, components } => println!(
                        "Updated to v{to} ({}). Restart to run the new version.",
                        components.join(" + ")
                    ),
                }
                Ok(())
            }
            Some("check") => {
                let outcome = allmystuff_updater::check_now(true)
                    .await
                    .map_err(|e| e.to_string())?;
                if json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&outcome).unwrap_or_default()
                    );
                } else {
                    println!("{outcome:?}");
                }
                Ok(())
            }
            Some("apply") => {
                match allmystuff_updater::apply_now().map_err(|e| e.to_string())? {
                    Some(v) => println!("Applied v{v}. Restart to run it."),
                    None => println!("No staged update to apply."),
                }
                Ok(())
            }
            Some("status") => {
                let st = allmystuff_updater::status().map_err(|e| e.to_string())?;
                if json {
                    println!("{}", serde_json::to_string_pretty(&st).unwrap_or_default());
                } else {
                    println!("version    {}", st.current_version);
                    println!("install    {:?}", st.install_kind);
                    println!(
                        "auto       {} ({}, every {}h)",
                        st.enabled, st.auto_apply, st.check_interval_hours
                    );
                    println!("channel    {}", st.channel);
                    println!("feed       {}", st.release_url);
                    if let Some(v) = st.staged_version {
                        println!("staged     v{v} (applies on next launch)");
                    }
                }
                Ok(())
            }
            Some("enable") | Some("disable") => {
                let on = sub == Some("enable");
                allmystuff_updater::set_enabled(on).map_err(|e| e.to_string())?;
                println!("Automatic updates {}.", if on { "on" } else { "off" });
                Ok(())
            }
            Some(other) => Err(format!("unknown update subcommand `{other}`")),
        }
    });

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("allmystuff update: {e}");
            ExitCode::FAILURE
        }
    }
}

/// `allmystuff service [--system] <install|start|stop|restart|status|uninstall>
/// [--log FILTER] [--json]` — manage the OS background service (systemd on
/// Linux, launchd on macOS, the Service Control Manager on Windows), mirroring
/// `myownmesh service`. The node it runs supervises the myownmesh daemon, so
/// one service brings up both.
fn run_service(args: &[String]) -> ExitCode {
    let system = args.iter().any(|a| a == "--system");
    let json = args.iter().any(|a| a == "--json");
    // First non-flag token is the action.
    let action = args
        .iter()
        .map(String::as_str)
        .find(|a| !a.starts_with('-'));
    let cmd = match action {
        Some("install") => allmystuff_service::ServiceCmd::Install {
            log: flag_value(args, "--log"),
        },
        Some("start") => allmystuff_service::ServiceCmd::Start,
        Some("stop") => allmystuff_service::ServiceCmd::Stop,
        Some("restart") => allmystuff_service::ServiceCmd::Restart,
        // `status --json` emits a stable one-line object for the desktop app's
        // "Always On" tab; the bare form prints the human read-out.
        Some("status") if json => {
            return match allmystuff_service::print_status_json(system) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => {
                    eprintln!("allmystuff service: {e:#}");
                    ExitCode::FAILURE
                }
            };
        }
        Some("status") => allmystuff_service::ServiceCmd::Status,
        Some("uninstall") | Some("remove") => allmystuff_service::ServiceCmd::Uninstall,
        Some(other) => {
            eprintln!("allmystuff service: unknown subcommand `{other}`\n");
            print_service_help();
            return ExitCode::FAILURE;
        }
        None => {
            print_service_help();
            return ExitCode::FAILURE;
        }
    };
    match allmystuff_service::run(system, cmd) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("allmystuff service: {e:#}");
            ExitCode::FAILURE
        }
    }
}

/// The value following `flag` in argv (`--log <FILTER>`), if present.
fn flag_value(args: &[String], flag: &str) -> Option<String> {
    args.iter()
        .position(|a| a == flag)
        .and_then(|i| args.get(i + 1))
        .filter(|v| !v.starts_with('-'))
        .cloned()
}

fn print_service_help() {
    eprintln!(
        "Usage: allmystuff service [--system] <install|start|stop|restart|status|uninstall> [--log FILTER] [--json]

  install     install + start the service, and start it on its own — at login
              (per-user) or at boot (--system)
  start       start the installed service now
  stop        stop it (stays installed)
  restart     restart it
  status      show installed / enabled / running  (add --json for a machine-readable line)
  uninstall   stop, disable, and remove it

  --system    manage the system-wide service (root, starts at boot) instead of
              the per-user one (no root, starts at login)
  --log F     (install) bake an ALLMYSTUFF_LOG filter into the service, e.g.
              --log info,allmystuff_node=debug
  --json      (status) print {{ installed, running, enabled, … }} as one JSON line

Backends: systemd (Linux), launchd (macOS), the Service Control Manager (Windows).
Windows services are system-wide (LocalSystem, start at boot), so --system is
implied there and installing/controlling them needs an elevated (Administrator)
prompt. The service runs the node, which spawns the myownmesh daemon itself —
so one service runs both, and it keeps every half up to date on its own."
    );
}

fn run_scan(json: bool) -> ExitCode {
    let inv = allmystuff_inventory::scan();
    if json {
        match serde_json::to_string_pretty(&inv) {
            Ok(s) => {
                println!("{s}");
                ExitCode::SUCCESS
            }
            Err(e) => {
                eprintln!("allmystuff: failed to serialize inventory: {e}");
                ExitCode::FAILURE
            }
        }
    } else {
        print!("{}", allmystuff_inventory::report::render(&inv));
        ExitCode::SUCCESS
    }
}

fn run_capabilities() -> ExitCode {
    let inv = allmystuff_inventory::scan();
    let me = NodeId::this();
    let caps = allmystuff_bridge::capabilities_from_inventory(&inv, &me);

    // The presence advert this node would broadcast to peers (see
    // `allmystuff_protocol::NodeProfile`).
    let summary = allmystuff_bridge::node_summary(&inv);
    println!(
        "Presence advert  ·  {}  ·  {}  ·  {} devices\n",
        summary.os, summary.cpu, summary.device_count
    );

    println!(
        "This machine would expose {} capabilities on the mesh:\n",
        caps.len()
    );
    for c in &caps {
        let arrow = match c.flow {
            allmystuff_graph::Flow::Source => "→ out",
            allmystuff_graph::Flow::Sink => "in  →",
            allmystuff_graph::Flow::Duplex => "↔",
        };
        let def = if c.default { "  ★ default" } else { "" };
        println!(
            "  {:<7} {:<8} {arrow:<6}  {}  [{}]{def}",
            c.media.label(),
            c.origin,
            c.label,
            c.id
        );
    }

    // Tiny live demo of the model on real data: stand up a one-node
    // catalog and show that two of your own devices connect freely while
    // the same wire to a *shared* person is gated until you grant it.
    let mut cat = Catalog::new();
    cat.nodes.push(MeshNode::this(&inv.host.hostname));
    cat.capabilities = caps.clone();

    println!("\nThe graph in action (on this machine's real devices):");
    let mic = cat
        .capabilities
        .iter()
        .find(|c| c.origin == "microphone")
        .map(|c| c.id.clone());
    let sys = cat
        .capabilities
        .iter()
        .find(|c| c.origin == "system")
        .map(|c| c.id.clone());
    match (mic, sys) {
        (Some(mic), Some(sys)) => match cat.propose_route(&mic, &sys) {
            Ok(r) => println!("  ✓ {} → {}  ({})", r.from, r.to, r.media.label()),
            Err(e) => println!("  · couldn't wire mic → system audio: {e}"),
        },
        _ => println!(
            "  · no microphone detected here, so there's nothing to route — \
             plug one in and re-run, or try this on your laptop."
        ),
    }

    // Show authorization gating with a synthetic shared peer.
    cat.nodes.push(MeshNode {
        id: "friend".into(),
        label: "A friend's laptop".into(),
        kind: allmystuff_graph::NodeKind::Machine,
        relationship: Relationship::Shared(allmystuff_graph::Share {
            person: allmystuff_graph::Person {
                id: "person:friend".into(),
                name: "your friend".into(),
            },
            grants: vec![],
        }),
        online: false,
    });
    cat.capabilities.push(allmystuff_graph::Capability::new(
        "friend",
        "friend:screen-in",
        "Their screen",
        allmystuff_graph::MediaKind::Display,
        allmystuff_graph::Flow::Sink,
        "display",
    ));
    if let Err(e) = cat.propose_route(&format!("{}:screen", me).into(), &"friend:screen-in".into())
    {
        println!("  ✓ casting your screen to a friend is blocked until you allow it:");
        println!("      {e}");
    }

    ExitCode::SUCCESS
}

fn print_help() {
    println!(
        "allmystuff {ver} — map all your stuff.

USAGE:
    allmystuff [COMMAND]

    With no command, opens the desktop app (allmystuff-gui).

COMMANDS:
    serve           Run this machine on the mesh, headless (no GUI). Serves its
                    screen/camera/audio/terminal/files to peers, and spawns the
                    myownmesh daemon itself.
    service         Install/manage serve as a background OS service so it
                    survives reboots — systemd / launchd / Windows SCM (install |
                    start | stop | restart | status | uninstall; --system for a
                    boot service). One service runs both.
    scan            Pretty inventory of this machine
    scan --json     Inventory as JSON
    capabilities    Capabilities this machine would expose on the mesh graph
    apps            Build, install, share and maintain apps (apps --help)
    connect         Request an introduction or review local fleet requests (connect --help)
    meshes          Save or delete a fleet mesh, list or toggle one device's meshes
    devices         List fleet devices, manage roles, refresh details or forget a node
    update          Update to the latest release (check | apply | status | enable | disable)
    version         Print version
    help            Show this help",
        ver = env!("CARGO_PKG_VERSION")
    );
}
