//! Windows Security Center category health. This reads OS verdicts without
//! initiating a scan or exposing notification content or threat names.
use super::{now, Check, CheckDetail, State};
use std::sync::OnceLock;
use windows::core::{s, w};
use windows::Win32::Foundation::FreeLibrary;
use windows::Win32::System::LibraryLoader::{
    GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32,
};
use windows_sys::Win32::System::SecurityCenter::{
    WSC_SECURITY_PROVIDER_ANTIVIRUS, WSC_SECURITY_PROVIDER_FIREWALL, WSC_SECURITY_PROVIDER_HEALTH,
    WSC_SECURITY_PROVIDER_HEALTH_GOOD, WSC_SECURITY_PROVIDER_HEALTH_NOTMONITORED,
    WSC_SECURITY_PROVIDER_HEALTH_POOR, WSC_SECURITY_PROVIDER_HEALTH_SNOOZE,
};

type ReadHealth = unsafe extern "system" fn(u32, *mut WSC_SECURITY_PROVIDER_HEALTH) -> i32;
static READ_HEALTH: OnceLock<Option<ReadHealth>> = OnceLock::new();

pub(super) fn read_categories() -> Vec<CheckDetail> {
    // Windows Security exposes protection and account advisories together.
    // Request only the protection categories this check reports.
    let providers = [
        ("Antivirus", WSC_SECURITY_PROVIDER_ANTIVIRUS),
        ("Firewall", WSC_SECURITY_PROVIDER_FIREWALL),
    ];
    providers
        .into_iter()
        .map(|(label, provider)| category(label, read(provider as u32)))
        .collect()
}

fn read(provider: u32) -> Option<WSC_SECURITY_PROVIDER_HEALTH> {
    let read = READ_HEALTH
        .get_or_init(|| unsafe {
            // Security Center is optional on some Windows installations. Keep
            // a successful system DLL load for this process, as with DXCore.
            let library =
                LoadLibraryExW(w!("wscapi.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?;
            let Some(symbol) = GetProcAddress(library, s!("WscGetSecurityProviderHealth")) else {
                let _ = FreeLibrary(library);
                return None;
            };
            Some(std::mem::transmute::<
                unsafe extern "system" fn() -> isize,
                ReadHealth,
            >(symbol))
        })
        .as_ref()?;
    let mut health = WSC_SECURITY_PROVIDER_HEALTH_NOTMONITORED;
    // The stopped Security Center service returns S_FALSE with POOR in the
    // output parameter. That is an unavailable reading, not a protection failure.
    (unsafe { read(provider, &mut health) } == 0).then_some(health)
}

fn category(label: &'static str, health: Option<WSC_SECURITY_PROVIDER_HEALTH>) -> CheckDetail {
    let (state, value) = match health {
        Some(WSC_SECURITY_PROVIDER_HEALTH_GOOD) => (State::Passed, "Healthy"),
        Some(WSC_SECURITY_PROVIDER_HEALTH_POOR) => (State::Issue, "Action needed"),
        Some(WSC_SECURITY_PROVIDER_HEALTH_SNOOZE) => (State::Attention, "Paused"),
        Some(WSC_SECURITY_PROVIDER_HEALTH_NOTMONITORED) => (State::Unknown, "Not monitored"),
        _ => (State::Unknown, "Unavailable"),
    };
    CheckDetail {
        label,
        value: value.into(),
        state,
    }
}

pub(super) fn check(mut details: Vec<CheckDetail>, defender_active_threats: Option<u32>) -> Check {
    let has = |state| details.iter().any(|detail| detail.state == state);
    let (state, summary) = if defender_active_threats == Some(1) {
        (State::Issue, "Microsoft Defender reports an active threat.")
    } else if defender_active_threats.is_some_and(|count| count > 1) {
        (State::Issue, "Microsoft Defender reports active threats.")
    } else if has(State::Issue) {
        (State::Issue, "Windows Security reports a protection issue.")
    } else if has(State::Attention) {
        (
            State::Attention,
            "Windows Security reports that a protection is paused.",
        )
    } else if has(State::Passed) && has(State::Unknown) {
        (
            State::Unknown,
            "Windows Security Center reported only part of the protection status.",
        )
    } else if has(State::Passed) {
        (
            State::Passed,
            "No alerts reported by the monitored protection categories.",
        )
    } else {
        (
            State::Unknown,
            "Windows Security Center did not report protection status.",
        )
    };
    if let Some(count) = defender_active_threats {
        details.push(CheckDetail {
            label: "Defender active threats",
            value: count.to_string(),
            state: if count > 0 {
                State::Issue
            } else {
                State::Passed
            },
        });
    }
    let mut check = Check::new("windows_security", "Windows Security", state, summary)
        .action("windows_security", "Open Windows Security");
    if state != State::Unknown {
        check.checked_at = Some(now());
    }
    check.details = details;
    check
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_security_alerts_and_unavailable_provider_data() {
        let categories = |antivirus| {
            vec![
                category("Antivirus", antivirus),
                category("Firewall", Some(WSC_SECURITY_PROVIDER_HEALTH_NOTMONITORED)),
            ]
        };
        assert_eq!(check(categories(None), Some(0)).state, State::Unknown);
        assert_eq!(
            check(categories(Some(WSC_SECURITY_PROVIDER_HEALTH_SNOOZE)), None).state,
            State::Attention
        );
        assert_eq!(
            check(categories(Some(WSC_SECURITY_PROVIDER_HEALTH_POOR)), None).state,
            State::Issue
        );
        assert_eq!(
            check(categories(Some(WSC_SECURITY_PROVIDER_HEALTH_GOOD)), Some(2)).state,
            State::Issue
        );
        let partial = check(categories(Some(WSC_SECURITY_PROVIDER_HEALTH_GOOD)), None);
        assert_eq!(partial.state, State::Unknown);
        assert_eq!(partial.details[1].value, "Not monitored");
    }
}
