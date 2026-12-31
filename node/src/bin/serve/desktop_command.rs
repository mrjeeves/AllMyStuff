//! A service-hosted PowerShell runs as SYSTEM. Launch a second copy of this
//! protected executable as the configured console user *before* resolving
//! the user's commands, current directory or App Library session.
use allmystuff_node::win_privilege::{
    current_posture, launch_terminal_command, Integrity, Posture,
};
use std::{
    io,
    os::windows::{io::AsRawHandle, process::CommandExt},
    process::Command,
};
use windows_sys::Win32::{
    Foundation::WAIT_OBJECT_0,
    System::Threading::{GetExitCodeProcess, WaitForSingleObject, CREATE_NO_WINDOW, INFINITE},
};

pub(super) fn dispatch() -> Option<i32> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let inner = match args.first()?.as_str() {
        "--desktop-command" => false,
        "--desktop-command-user" => true,
        _ => return None,
    };
    Some(
        run(&args[1..], inner, current_posture()).unwrap_or_else(|error| {
            eprintln!("AMS desktop command: {error}");
            1
        }),
    )
}

fn run(args: &[String], inner: bool, posture: Posture) -> Result<i32, String> {
    let [command, mode, cwd, tail @ ..] = args else {
        return Err("Missing command arguments".into());
    };
    if !matches!(command.as_str(), "amst" | "allmystuff")
        || !matches!(mode.as_str(), "closed" | "pipe")
    {
        return Err("Expected allmystuff or amst".into());
    }
    if inner {
        if posture != Posture::standard_user()
            || !allmystuff_node::win_privilege::standard_desktop_account()
        {
            return Err("A standard signed-in Windows account is required".into());
        }
        let path = allmystuff_updater::windows_tools::command_path(command)
            .ok_or("Install or update the desktop app for this user to get allmystuff and amst.")?;
        let exit = Command::new(path)
            .args(tail)
            .current_dir(cwd)
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| format!("Starting {command} in the desktop account: {e}"))?;
        return Ok(exit.code().unwrap_or(1));
    }
    if posture.integrity != Integrity::System {
        return Err("Only Always On can forward a desktop command".into());
    }
    let mut child_args = vec!["--desktop-command-user"];
    child_args.extend(args.iter().map(String::as_str));
    relay(&child_args, mode == "pipe").map_err(|e| e.to_string())
}

fn relay(args: &[&str], piped: bool) -> io::Result<i32> {
    let (input, mut send) = io::pipe()?;
    let (mut receive, output) = io::pipe()?;
    let (mut errors, error) = io::pipe()?;
    let child = launch_terminal_command(args, &input, &output, &error).map_err(io::Error::other)?;
    drop((input, output, error));
    if piped {
        // Never wait on a console read if the tool exits without reading.
        std::thread::spawn(move || {
            let _ = io::copy(&mut io::stdin().lock(), &mut send);
        });
    } else {
        drop(send);
    }
    let stderr = std::thread::spawn(move || io::copy(&mut errors, &mut io::stderr().lock()));
    io::copy(&mut receive, &mut io::stdout().lock())?;
    stderr
        .join()
        .map_err(|_| io::Error::other("Reading desktop command errors"))??;
    let mut code = 0;
    // SAFETY: child owns the process handle for both calls. code is writable.
    unsafe {
        if WaitForSingleObject(child.as_raw_handle(), INFINITE) != WAIT_OBJECT_0
            || GetExitCodeProcess(child.as_raw_handle(), &mut code) == 0
        {
            return Err(io::Error::last_os_error());
        }
    }
    Ok(code as i32)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_unsafe_targets_and_wrong_identity_before_launch() {
        let args = ["allmystuff", "closed", r"C:\", "apps", "list"].map(String::from);
        let user = Posture::standard_user();
        let system = Posture {
            integrity: Integrity::System,
            ..user
        };
        assert!(run(&args, false, user).is_err());
        assert!(run(&args, true, system).is_err());
        let mut other = args;
        other[0] = r"..\cmd".into();
        assert!(run(&other, false, system).is_err());
        assert!(run(&other, true, user).is_err());
    }
}
