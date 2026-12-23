//! CLI front end for the same unlocked app library used by Home.
//! Only this process reads a package path. The desktop receives UTF-8 data.
use serde_json::{json, Value};
use std::io::Read;
use std::process::ExitCode;

const HELP: &str = "\
allmystuff apps COMMAND [--json] [--dry-run]

  list                             Installed fleet apps
  inspect ID                       Definition, bindings, access and readiness
  resources                        Services and folders with stable keys
  fleets                           Available fleet chats with stable keys
  validate FILE                    Check an .amsapp or portable invitation
  create FILE [connections]        Install your own original definition
  install FILE [connections]       Install a copy or a public invitation
  update ID --file FILE            Replace your own definition, keeping its ID
  bind ID [connections]            Configure existing resources (no grants)
  program ID --file PATH --yes     Choose a trusted local executable on this device
  launch ID [--link AMS_LINK]      Launch using approved connections
            [--allow PERMISSION]   Allow a requested permission once (repeatable)
            [--connect]            Prepare allowed service and drive mappings
  share ID --fleet KEY --mode use-mine|run-their-own [--grant --yes]
  remove ID --yes                  Remove from fleet, keep grants and data

Connections: --service KEY for the primary server, --extra-service KEY and
--drive KEY in setup order (repeat per slot), --folder KEY for a shortcut.
Use an exact unique label or key from resources or fleets. Use - for stdin.
--dry-run previews without applying, launching or sending. Sharing sends an
encrypted invitation only unless --grant --yes is explicit. Use --json for
one compact JSON response. Requires the updated, unlocked AMS desktop.";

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
    let limit = 256 * 1024;
    input
        .take(limit + 1)
        .read_to_string(&mut text)
        .map_err(|e| format!("Cannot read UTF-8 package: {e}"))?;
    if text.len() as u64 > limit {
        return Err("Package too large".into());
    }
    Ok(text.trim_start_matches('\u{feff}').trim().to_owned())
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
        let repeat = matches!(flag, "extra-service" | "drive" | "allow");
        if !repeat && !req[flag].is_null() {
            return Err(format!("Duplicate --{flag}"));
        }
        match flag {
            "dry-run" => req[flag] = json!(true),
            "yes" if matches!(op, "remove" | "share" | "program") => req[flag] = json!(true),
            "grant" if op == "share" => req[flag] = json!(true),
            "connect" if op == "launch" => req[flag] = json!(true),
            _ => {
                let value = words
                    .next()
                    .filter(|v| !v.is_empty() && !v.starts_with("--"))
                    .ok_or_else(|| format!("Missing value for --{flag}"))?;
                match (op, flag) {
                    ("update", "file") if file.is_none() => file = Some(value),
                    ("program", "file") => req["file"] = json!(value),
                    ("launch", "link")
                    | ("share", "fleet" | "mode")
                    | ("bind" | "create" | "install", "service" | "folder") => {
                        req[flag] = json!(value)
                    }
                    ("launch", "allow")
                    | ("bind" | "create" | "install", "extra-service" | "drive") => {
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
        "list" | "resources" | "fleets" if positional.is_none() => {}
        "create" | "install" | "validate" => {
            file = Some(positional.ok_or("Expected a package file")?)
        }
        "inspect" | "bind" | "launch" | "share" | "update" | "remove" | "program" => {
            req["id"] = json!(positional.ok_or("Expected an installed app ID")?);
        }
        _ => {
            return Err("Unknown command or unexpected argument. See allmystuff apps --help".into())
        }
    }
    if op == "share" {
        if req["fleet"].is_null()
            || !matches!(req["mode"].as_str(), Some("use-mine" | "run-their-own"))
        {
            return Err("Specify --fleet KEY and --mode use-mine or run-their-own".into());
        }
        if req["grant"] == true && req["mode"] != "use-mine" {
            return Err("A copy cannot grant access".into());
        }
    }
    if op == "program"
        && !req["file"]
            .as_str()
            .is_some_and(|s| std::path::Path::new(s).is_absolute())
    {
        return Err("Specify a trusted absolute local executable path with --file".into());
    }
    if (matches!(op, "remove" | "program") || req["grant"] == true)
        && req["yes"] != true
        && req["dry-run"] != true
    {
        return Err("Review with --dry-run, then confirm with --yes".into());
    }
    if op == "update" && file.is_none() {
        return Err("Specify --file FILE".into());
    }
    if let Some(name) = file {
        req["package"] = json!(package(name)?);
    }
    Ok(req)
}

fn execute(args: &[String]) -> Result<Value, String> {
    let request = parse(args)?;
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
    let help = args.is_empty()
        || args.iter().any(|s| matches!(s.as_str(), "-h" | "--help"))
        || args.first().is_some_and(|s| s == "help");
    let response = if help {
        if !compact {
            println!("{HELP}");
            return ExitCode::SUCCESS;
        }
        json!({"ok":true,"help":HELP})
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
    fn command(line: &str) -> Result<Value, String> {
        parse(
            &line
                .split_whitespace()
                .map(String::from)
                .collect::<Vec<_>>(),
        )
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
        assert!(command("share app --fleet t --mode use-mine --grant --dry-run").is_ok());
    }
    #[test]
    fn structured_request_preserves_slot_order() {
        assert_eq!(
            command("--json bind x --drive a --drive b --service tcp:10").unwrap(),
            json!({"op":"bind","id":"x","drive":["a","b"],"service":"tcp:10"})
        );
        let file = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(file.path(), "\u{feff}{}\n").unwrap();
        assert_eq!(package(file.path().to_str().unwrap()).unwrap(), "{}");
    }
}
