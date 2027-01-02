//! Disposable Windows runner only. Exercise machine DPAPI across the actual
//! SCM account boundary, without opening a socket or touching a desktop.
#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() -> anyhow::Result<()> {
    use std::env;
    match env::args().nth(1).as_deref() {
        Some("--state-home") => scm::dispatch(),
        Some("identity") => scm::paired_probe(),
        None if env::var("GITHUB_ACTIONS").as_deref() == Ok("true")
            && env::var("RUNNER_ENVIRONMENT").as_deref() == Ok("github-hosted")
            && env::var("AMS_TEST_SCM").as_deref() == Ok("1") =>
        {
            scm::exercise()
        }
        _ => {
            println!("SCM integration skipped outside dedicated hosted CI");
            Ok(())
        }
    }
}

#[cfg(windows)]
mod scm {
    use allmystuff_node::{daemon_spawn, ownership::Ownership};
    use anyhow::{ensure, Context, Result};
    use myownmesh_secrets::{
        service::{self, Service::AllMyStuff, Trial},
        Store,
    };
    use std::{
        env,
        ffi::OsString,
        fs,
        path::PathBuf,
        time::{Duration, Instant},
    };
    use windows_service::{
        define_windows_service,
        service::{
            Service, ServiceAccess, ServiceControlAccept, ServiceErrorControl, ServiceExitCode,
            ServiceInfo, ServiceStartType, ServiceState, ServiceStatus, ServiceType,
        },
        service_control_handler::{self, ServiceControlHandlerResult},
        service_dispatcher,
        service_manager::{ServiceManager, ServiceManagerAccess},
    };

    const NAME: &str = "AllMyStuff";
    define_windows_service!(service_entry, service_main);

    pub fn dispatch() -> Result<()> {
        service_dispatcher::start(NAME, service_entry)?;
        Ok(())
    }

    // A separate child speaks the narrow verification command using the
    // pinned MoM library. No daemon download or network service is required.
    pub fn paired_probe() -> Result<()> {
        ensure!(env::args().nth(2).as_deref() == Some("verify-service"));
        let dir = PathBuf::from(env::var("MYOWNMESH_HOME")?).join(".secrets");
        let trial = Trial::begin(&dir, AllMyStuff)?.context("missing probe")?;
        println!("{}", trial.confirmation());
        Ok(())
    }

    fn load_profile() -> Result<()> {
        let home = PathBuf::from(env::args_os().nth(2).context("no profile")?);
        let profile = home.join(".myownmesh");
        let secrets = profile.join(".secrets");
        env::set_var("MYOWNMESH_HOME", &profile);
        env::set_var("MYOWNMESH_BIN", env::current_exe()?);
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?;
        let lease = runtime.block_on(daemon_spawn::verify_service_storage(&secrets))?;
        ensure!(lease.is_some() == service::pending(&secrets)?);
        let owner = Ownership::try_load()?;
        ensure!(owner.owner().as_deref() == Some("fixture-owner") && !owner.claimable());
        ensure!(owner.fleet_key().as_deref() == Some("fixture-fleet"));
        Ok(())
    }

    fn service_main(_: Vec<OsString>) {
        let handle =
            service_control_handler::register(NAME, |_| ServiceControlHandlerResult::NoError)
                .unwrap();
        let mut status = ServiceStatus {
            service_type: ServiceType::OWN_PROCESS,
            current_state: ServiceState::Running,
            controls_accepted: ServiceControlAccept::empty(),
            exit_code: ServiceExitCode::NO_ERROR,
            checkpoint: 0,
            wait_hint: Duration::ZERO,
            process_id: None,
        };
        handle.set_service_status(status.clone()).unwrap();
        if let Err(err) = load_profile() {
            let home = PathBuf::from(env::args_os().nth(2).unwrap());
            let _ = fs::write(home.join("failure"), format!("{err:#}"));
            status.exit_code = ServiceExitCode::ServiceSpecific(1);
        }
        status.current_state = ServiceState::Stopped;
        handle.set_service_status(status).unwrap();
    }

    struct Fixture(Service);
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = self.0.delete();
        }
    }
    impl Fixture {
        fn start_and_wait(&self, home: &std::path::Path) -> Result<()> {
            self.0.start::<&str>(&[])?;
            let start = Instant::now();
            loop {
                let status = self.0.query_status()?;
                if status.current_state == ServiceState::Stopped {
                    ensure!(
                        status.exit_code == ServiceExitCode::NO_ERROR,
                        "service failed {:?} {}",
                        status.exit_code,
                        fs::read_to_string(home.join("failure")).unwrap_or_default()
                    );
                    return Ok(());
                }
                ensure!(start.elapsed() < Duration::from_secs(40), "service timeout");
                std::thread::sleep(Duration::from_millis(100));
            }
        }
    }

    pub fn exercise() -> Result<()> {
        let temp = tempfile::Builder::new().prefix("AMS CI ").tempdir()?;
        let home = temp.path();
        let profile = home.join(".myownmesh");
        let secrets = profile.join(".secrets");
        let ownership = profile.join("allmystuff-ownership.json");
        fs::create_dir_all(&secrets)?;
        fs::write(
            secrets.join("identity.json"),
            br#"{"version":1,"public_key":"fixture-device"}"#,
        )?;
        fs::write(
            &ownership,
            br#"{"owner":"fixture-owner","fleet_key":"fixture-fleet"}"#,
        )?;
        let manager = ServiceManager::local_computer(
            None::<&str>,
            ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE,
        )?;
        // Creation fails if the name is taken. Never open, stop or replace
        // a pre-existing installation.
        let fixture = Fixture(manager.create_service(
            &ServiceInfo {
                name: NAME.into(),
                display_name: "AMS disposable credential test".into(),
                service_type: ServiceType::OWN_PROCESS,
                start_type: ServiceStartType::OnDemand,
                error_control: ServiceErrorControl::Normal,
                executable_path: env::current_exe()?,
                launch_arguments: vec!["--state-home".into(), home.into()],
                dependencies: vec![],
                account_name: None,
                account_password: None,
            },
            ServiceAccess::START | ServiceAccess::QUERY_STATUS | ServiceAccess::DELETE,
        )?);
        Store::provision(
            &secrets,
            "auto",
            &home.join("recovery"),
            b"temporary fixture passphrase",
        )?;
        ensure!(service::pending(&secrets)? && !Store::load(&secrets)?.protected());
        ensure!(
            Trial::begin(&secrets, AllMyStuff).is_err(),
            "desktop acknowledged trial"
        );
        fixture
            .start_and_wait(home)
            .context("verify both service readers")?;
        ensure!(service::verified(&secrets)? && !Store::load(&secrets)?.protected());
        service::finish(&secrets)?;
        ensure!(Store::load(&secrets)?.provider() == "windows-machine");
        fixture
            .start_and_wait(home)
            .context("convert fleet ownership")?;
        let sealed = fs::read(&ownership)?;
        ensure!(Store::is_record(&sealed));
        fixture
            .start_and_wait(home)
            .context("reopen after service restart")?;
        ensure!(fs::read(&ownership)? == sealed);
        println!(
            "LocalSystem verified enrollment and reopened the same protected fleet after restart"
        );
        Ok(())
    }
}
