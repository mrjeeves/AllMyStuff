use std::collections::BTreeMap;
use std::mem::{size_of, MaybeUninit};
use std::time::{Duration, Instant};
use windows::core::{w, PCWSTR};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
};
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
    PdhOpenQueryW, PDH_CSTATUS_NEW_DATA, PDH_CSTATUS_VALID_DATA, PDH_FMT_COUNTERVALUE_ITEM_W,
    PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY, PDH_MORE_DATA,
};

use super::{Adapter, Engine, Sample};

struct Query {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
}

// PDH queries can be collected on any thread. The performance sampler mutex
// serializes calls on these two handles and owns their lifetime.
unsafe impl Send for Query {}

impl Query {
    fn open() -> Option<Self> {
        let mut query = PDH_HQUERY::default();
        // SAFETY: The output handles are writable and the counter path is
        // a static, NUL-terminated UTF-16 string.
        unsafe {
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            let mut handles = Self {
                query,
                counter: PDH_HCOUNTER::default(),
            };
            if PdhAddEnglishCounterW(
                query,
                w!(r"\GPU Engine(*)\Utilization Percentage"),
                0,
                &mut handles.counter,
            ) != 0
            {
                return None;
            }
            Some(handles)
        }
    }

    fn sample(&self) -> Option<Vec<(String, f64)>> {
        // SAFETY: The query and its counter remain live until Drop.
        (unsafe { PdhCollectQueryData(self.query) } == 0)
            .then(|| read_counter(self.counter))
            .flatten()
    }
}

impl Drop for Query {
    fn drop(&mut self) {
        // SAFETY: The query is uniquely owned and closes its counters too.
        unsafe { PdhCloseQuery(self.query) };
    }
}

pub(crate) fn read_counter(counter: PDH_HCOUNTER) -> Option<Vec<(String, f64)>> {
    // Instance churn between the size and data calls is expected.
    for _ in 0..2 {
        let (mut bytes, mut count) = (0, 0);
        // SAFETY: Size probe with no destination buffer.
        let status = unsafe {
            PdhGetFormattedCounterArrayW(counter, PDH_FMT_DOUBLE, &mut bytes, &mut count, None)
        };
        if status != PDH_MORE_DATA || bytes == 0 || bytes > 8 * 1024 * 1024 {
            return None;
        }
        let mut buffer = vec![
            MaybeUninit::<PDH_FMT_COUNTERVALUE_ITEM_W>::uninit();
            (bytes as usize).div_ceil(size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>())
        ];
        // SAFETY: Aligned storage of at least the length passed to PDH.
        let status = unsafe {
            PdhGetFormattedCounterArrayW(
                counter,
                PDH_FMT_DOUBLE,
                &mut bytes,
                &mut count,
                Some(buffer.as_mut_ptr().cast()),
            )
        };
        if status == PDH_MORE_DATA {
            continue;
        }
        if status != 0 || count as usize > buffer.len() {
            return None;
        }
        let mut values = Vec::new();
        for item in &buffer[..count as usize] {
            // SAFETY: On success PDH initializes the reported items and
            // their NUL-terminated names in the still-live output buffer.
            let item = unsafe { item.assume_init_ref() };
            if !matches!(
                item.FmtValue.CStatus,
                PDH_CSTATUS_VALID_DATA | PDH_CSTATUS_NEW_DATA
            ) || item.szName.is_null()
            {
                continue;
            }
            let name = unsafe { item.szName.to_string() }.ok()?;
            // SAFETY: We requested PDH_FMT_DOUBLE.
            let value = unsafe { item.FmtValue.Anonymous.doubleValue };
            if value.is_finite() && value >= 0.0 {
                values.push((name, value));
            }
        }
        return Some(values);
    }
    None
}

#[derive(Default)]
pub(crate) struct Sampler {
    query: Option<Query>,
    next_open: Option<Instant>,
    // A known software adapter has no hardware GPU to report.
    names: BTreeMap<String, Option<String>>,
    named_at: Option<Instant>,
}

impl Sampler {
    pub(crate) fn sample(&mut self, now: Instant, targets: &[(u32, u64)]) -> Sample {
        if self.query.is_none() && self.next_open.is_none_or(|at| now >= at) {
            self.query = Query::open();
            self.next_open = Some(now + Duration::from_secs(60));
        }
        let Some(rows) = self.query.as_ref().and_then(Query::sample) else {
            return Sample::default();
        };
        if self
            .named_at
            .is_none_or(|at| now.duration_since(at) >= Duration::from_secs(30))
        {
            self.names = adapter_names();
            self.named_at = Some(now);
        }
        summarize(rows, targets, &self.names)
    }
}

fn parse_instance(name: &str) -> Option<(u32, &str, &str, &str)> {
    let (pid, adapter_engine) = name.strip_prefix("pid_")?.split_once("_luid_")?;
    let (adapter, physical) = adapter_engine.split_once("_phys_")?;
    let (engine, kind) = physical.split_once("_engtype_")?;
    let kind = kind.split('#').next().filter(|kind| !kind.is_empty())?;
    Some((pid.parse().ok()?, adapter, engine, kind))
}

fn engine_name(kind: &str) -> &str {
    match kind {
        "VideoEncode" => "Video encode",
        "VideoDecode" => "Video decode",
        "VideoProcessing" => "Video processing",
        _ => kind,
    }
}

fn summarize(
    rows: Vec<(String, f64)>,
    targets: &[(u32, u64)],
    names: &BTreeMap<String, Option<String>>,
) -> Sample {
    let mut by_adapter = BTreeMap::<String, BTreeMap<String, Engine>>::new();
    let mut processes = BTreeMap::<u32, Vec<Engine>>::new();
    // Wildcard PDH covers all processes if valid samples are present. A
    // tracked process with no engine instance in that sample was idle.
    for (instance, percent) in rows {
        let Some((pid, adapter, physical_engine, kind)) = parse_instance(&instance) else {
            continue;
        };
        let adapter = adapter.to_ascii_lowercase();
        if matches!(names.get(&adapter), Some(None)) {
            continue;
        }
        let id = format!("{adapter}_{physical_engine}");
        let name = engine_name(kind);
        let total = by_adapter
            .entry(adapter)
            .or_default()
            .entry(id.clone())
            .or_insert_with(|| Engine {
                id: id.clone(),
                name: name.to_owned(),
                percent: 0.0,
            });
        total.percent += percent;
        if targets.iter().any(|(target, _)| *target == pid) {
            processes.entry(pid).or_default().push(Engine {
                id,
                name: name.to_owned(),
                percent: percent.min(100.0),
            });
        }
    }
    if !by_adapter.is_empty() {
        for &(pid, _) in targets {
            processes.entry(pid).or_default();
        }
    }
    let adapters = by_adapter
        .into_iter()
        .enumerate()
        .filter_map(|(index, (id, engines))| {
            let peak = engines
                .into_values()
                .max_by(|a, b| a.percent.total_cmp(&b.percent))?;
            Some(Adapter {
                name: names
                    .get(&id)
                    .cloned()
                    .flatten()
                    .unwrap_or_else(|| format!("GPU {index}")),
                id,
                percent: peak.percent.min(100.0),
                engine: Some(peak.name),
            })
        })
        .collect();
    Sample {
        adapters,
        processes,
    }
}

fn adapter_names() -> BTreeMap<String, Option<String>> {
    // SAFETY: DXGI returns owned COM references and initialized descriptors.
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return BTreeMap::new();
        };
        (0..32)
            .map_while(|index| factory.EnumAdapters1(index).ok())
            .filter_map(|adapter| {
                let desc = adapter.GetDesc1().ok()?;
                let luid = desc.AdapterLuid;
                let key = format!("0x{:08x}_0x{:08x}", luid.HighPart as u32, luid.LowPart);
                let name = (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 == 0).then(|| {
                    String::from_utf16_lossy(&desc.Description)
                        .trim_end_matches('\0')
                        .to_owned()
                });
                Some((key, name))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_each_adapter_and_attributes_only_tracked_processes() {
        let rows = [
            ("pid_10_luid_0x0_0x1A_phys_0_eng_0_engtype_3D", 30.0),
            ("pid_99_luid_0x0_0x1A_phys_0_eng_0_engtype_3D", 25.0),
            ("pid_10_luid_0x0_0x1A_phys_0_eng_1_engtype_Copy", 40.0),
            ("pid_99_luid_0x0_0x2_phys_0_eng_0_engtype_VideoDecode", 60.0),
            ("pid_10_luid_0x0_0x3_phys_0_eng_0_engtype_3D", 99.0),
        ]
        .map(|(name, percent)| (name.to_owned(), percent))
        .to_vec();
        let names = BTreeMap::from([
            ("0x0_0x1a".to_string(), Some("Test GPU".to_string())),
            ("0x0_0x3".to_string(), None),
        ]);
        let sample = summarize(rows, &[(10, 1), (20, 2)], &names);
        assert_eq!(sample.adapters[0].name, "Test GPU");
        assert_eq!(sample.adapters[0].percent, 55.0);
        assert_eq!(sample.adapters[1].percent, 60.0);
        assert_eq!(sample.adapters.len(), 2);
        assert_eq!(sample.processes[&10].len(), 2);
        assert!(sample.processes[&20].is_empty());
        assert!(!sample.processes.contains_key(&99));
    }
}
