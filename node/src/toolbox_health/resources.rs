//! Short, on-demand resource checks independent of the Performance polling rate.
use super::{now, Check, CheckDetail, State};
use std::time::Duration;

const GIB: u64 = 1024 * 1024 * 1024;
#[cfg(any(windows, target_os = "linux"))]
const DISK_INTERVAL: Duration = Duration::from_secs(2);

pub(super) async fn checks() -> [Check; 3] {
    let (temperatures, memory, disk) = tokio::join!(
        async {
            tokio::time::timeout(
                Duration::from_secs(5),
                tokio::task::spawn_blocking(temperatures),
            )
            .await
            .ok()
            .and_then(Result::ok)
            .unwrap_or_else(temperatures_unavailable)
        },
        async {
            tokio::task::spawn_blocking(memory)
                .await
                .unwrap_or_else(|_| memory_check(None))
        },
        async {
            tokio::time::timeout(Duration::from_secs(5), disk_activity())
                .await
                .ok()
                .flatten()
        },
    );
    [temperatures, memory, disk_check(disk)]
}

fn temperatures_unavailable() -> Check {
    Check::new(
        "temperatures",
        "Temperatures",
        State::Unknown,
        "No supported temperature readings are available.",
    )
}

fn temperatures() -> Check {
    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
    {
        use crate::performance_temperatures::{sample, Kind};
        let readings = sample(false);
        let peak = |kind| {
            readings
                .iter()
                .filter(|sensor| sensor.kind == kind)
                .map(|sensor| sensor.celsius)
                .max_by(f32::total_cmp)
        };
        // These review points match the default hot thresholds in Performance.
        temperature_check([
            (
                "CPU",
                peak(Kind::CpuPackage).or_else(|| peak(Kind::Cpu)),
                95.0,
            ),
            ("GPU", peak(Kind::Gpu), 85.0),
            ("Memory", peak(Kind::Memory), 75.0),
            ("Storage", peak(Kind::Storage), 70.0),
        ])
    }
    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
    temperatures_unavailable()
}

#[cfg(any(windows, target_os = "linux", target_os = "macos", test))]
fn temperature_check(values: [(&'static str, Option<f32>, f32); 4]) -> Check {
    if values.iter().all(|(_, reading, _)| reading.is_none()) {
        return temperatures_unavailable();
    }
    let details: Vec<_> = values
        .into_iter()
        .map(|(label, reading, hot)| {
            let (value, state) = match reading {
                Some(value) if value >= hot => (
                    format!("{value:.0} °C · review at {hot:.0} °C"),
                    State::Attention,
                ),
                Some(value) => (format!("{value:.0} °C"), State::Passed),
                None => ("Unavailable".into(), State::Unknown),
            };
            CheckDetail {
                label,
                value,
                state,
            }
        })
        .collect();
    let high = details.iter().any(|item| item.state == State::Attention);
    let (state, summary) = if high {
        (
            State::Attention,
            "A sensor is at or above its temperature review point.",
        )
    } else {
        (
            State::Passed,
            "Available sensors are within the review range.",
        )
    };
    let mut check = Check::new("temperatures", "Temperatures", state, summary);
    check.details = details;
    check.checked_at = Some(now());
    check
}

fn memory() -> Check {
    let system = sysinfo::System::new_with_specifics(
        sysinfo::RefreshKind::nothing()
            .with_memory(sysinfo::MemoryRefreshKind::nothing().with_ram()),
    );
    memory_check(Some((system.total_memory(), system.available_memory())))
}

fn memory_check(values: Option<(u64, u64)>) -> Check {
    let Some((total, available)) =
        values.filter(|(total, available)| *total > 0 && available <= total)
    else {
        return Check::new(
            "memory",
            "Memory usage",
            State::Unknown,
            "Memory statistics are unavailable.",
        );
    };
    let used = total - available;
    let percent = 100.0 * used as f64 / total as f64;
    let low = percent >= 90.0 && available < 2 * GIB;
    let summary = format!(
        "{:.1} GiB of {:.1} GiB in use ({percent:.0}%). {:.1} GiB available.",
        used as f64 / GIB as f64,
        total as f64 / GIB as f64,
        available as f64 / GIB as f64,
    );
    let state = if low { State::Attention } else { State::Passed };
    #[allow(unused_mut)]
    let mut check = Check::new("memory", "Memory usage", state, summary).meter(percent, "used");
    check.checked_at = Some(now());
    #[cfg(windows)]
    {
        check = check.action("task_manager", "Open Task Manager");
    }
    #[cfg(target_os = "linux")]
    {
        check = check.action("linux_system_monitor", "Inspect processes");
    }
    check
}

fn disk_check(reading: Option<(String, f64)>) -> Check {
    #[allow(unused_mut)]
    let mut check = match reading {
        Some((device, busy)) => {
            let state = if busy >= 95.0 {
                State::Attention
            } else {
                State::Passed
            };
            let summary = format!("{device} was the busiest drive at {busy:.0}% active time during a two-second sample.");
            let mut check = Check::new("disk_io", "Disk I/O", state, summary).meter(busy, "active");
            check.checked_at = Some(now());
            check
        }
        None if cfg!(target_os = "macos") => {
            let mut check = Check::new(
                "disk_io",
                "Disk I/O",
                State::Unknown,
                "Toolbox doesn’t measure disk active time on macOS.",
            );
            check.unsupported = true;
            check
        }
        None => Check::new(
            "disk_io",
            "Disk I/O",
            State::Unknown,
            "Disk active time is unavailable on this device.",
        ),
    };
    #[cfg(windows)]
    {
        check = check.action("resource_monitor", "Open Resource Monitor");
    }
    #[cfg(target_os = "linux")]
    {
        check = check.action("linux_disks", "Inspect drives");
    }
    check
}

#[cfg(windows)]
async fn disk_activity() -> Option<(String, f64)> {
    use crate::pdh::Query;
    use windows::core::w;

    let query = tokio::task::spawn_blocking(|| {
        let query = Query::open(w!(r"\PhysicalDisk(*)\% Idle Time"))?;
        query.collect().then_some(query)
    })
    .await
    .ok()??;
    tokio::time::sleep(DISK_INTERVAL).await;
    let rows = tokio::task::spawn_blocking(move || query.sample())
        .await
        .ok()??;
    rows.into_iter()
        .filter(|(name, _)| !name.eq_ignore_ascii_case("_Total"))
        .min_by(|(_, a), (_, b)| a.total_cmp(b))
        .map(|(name, idle)| {
            let label = match name.split_once(' ') {
                Some((disk, volumes)) if !volumes.trim().is_empty() => {
                    format!("Disk {disk} ({})", volumes.trim().to_ascii_uppercase())
                }
                _ => format!("Disk {name}"),
            };
            (label, 100.0 - idle.clamp(0.0, 100.0))
        })
}

#[cfg(target_os = "linux")]
async fn disk_activity() -> Option<(String, f64)> {
    use std::{collections::HashMap, fs, time::Instant};

    fn sample() -> Option<HashMap<String, u64>> {
        Some(
            fs::read_dir("/sys/block")
                .ok()?
                .filter_map(|entry| {
                    let entry = entry.ok()?;
                    let path = entry.path();
                    // A physical device may be virtio or USB. Skip loop devices,
                    // RAM disks and stacked aliases of the same physical drive.
                    if !path.join("device").exists() {
                        return None;
                    }
                    let stats = fs::read_to_string(path.join("stat")).ok()?;
                    let busy_ms = stats.split_ascii_whitespace().nth(9)?.parse().ok()?;
                    Some((entry.file_name().into_string().ok()?, busy_ms))
                })
                .collect(),
        )
    }

    let (before, at) = tokio::task::spawn_blocking(|| (sample(), Instant::now()))
        .await
        .ok()?;
    let before = before?;
    tokio::time::sleep(DISK_INTERVAL).await;
    let (after, end) = tokio::task::spawn_blocking(|| (sample(), Instant::now()))
        .await
        .ok()?;
    let elapsed_ms = end.duration_since(at).as_secs_f64() * 1000.0;
    after?
        .into_iter()
        .filter_map(|(name, busy)| {
            let elapsed_busy = busy.checked_sub(*before.get(&name)?)?;
            Some((name, (100.0 * elapsed_busy as f64 / elapsed_ms).min(100.0)))
        })
        .max_by(|(_, a), (_, b)| a.total_cmp(b))
}

#[cfg(not(any(windows, target_os = "linux")))]
async fn disk_activity() -> Option<(String, f64)> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unavailable_sensors_do_not_read_as_cool() {
        let empty = [("CPU", None, 95.0); 4];
        assert_eq!(temperature_check(empty).state, State::Unknown);
        let check = temperature_check([
            ("CPU", Some(54.0), 95.0),
            ("GPU", Some(88.0), 85.0),
            ("Memory", None, 75.0),
            ("Storage", Some(41.0), 70.0),
        ]);
        assert_eq!(check.state, State::Attention);
        assert_eq!(check.details[1].state, State::Attention);
        assert_eq!(check.details[2].state, State::Unknown);
    }

    #[test]
    fn unsupported_disk_activity_is_neutral_only_on_macos() {
        let unavailable = disk_check(None);
        let wire = serde_json::to_value(&unavailable).unwrap();
        assert_eq!(wire["state"], "unknown");
        assert_eq!(wire.get("unsupported").is_some(), cfg!(target_os = "macos"));
        assert_eq!(unavailable.needs_review(), !cfg!(target_os = "macos"));
        assert!(unavailable.automatic_steps().next().is_none());
        assert!(memory_check(None).needs_review());
        let busy = disk_check(Some(("Disk 0".into(), 95.0)));
        assert!(busy.needs_review());
        assert!(!busy.unsupported);
        assert!(!disk_check(Some(("Disk 0".into(), 0.0))).needs_review());
    }

    #[test]
    fn flags_low_memory_and_a_busy_drive_without_inventing_readings() {
        assert_eq!(memory_check(Some((16 * GIB, GIB))).state, State::Attention);
        assert_eq!(memory_check(Some((64 * GIB, 4 * GIB))).state, State::Passed);
        assert_eq!(memory_check(Some((0, 0))).state, State::Unknown);
        assert_eq!(
            disk_check(Some(("Disk 0".into(), 98.0))).state,
            State::Attention
        );
        let disk = disk_check(None);
        assert_eq!(disk.state, State::Unknown);
        assert!(disk.meter.is_none());
        assert_eq!(
            disk_check(Some(("Disk 0".into(), 0.0)))
                .meter
                .unwrap()
                .percent,
            0.0
        );
        assert_eq!(
            memory_check(Some((64 * GIB, 32 * GIB)))
                .meter
                .unwrap()
                .percent,
            50.0
        );
    }
}
