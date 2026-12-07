use std::collections::{BTreeMap, BTreeSet};
use std::ffi::{c_char, CStr};
use std::ptr;
use std::time::Instant;

use core_foundation::array::CFArray;
use core_foundation::base::{CFAllocatorRef, CFType, CFTypeRef, TCFType};
use core_foundation::data::CFData;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef, CFMutableDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};

use super::{percent_from_time, Adapter, Engine, Sample};

#[link(name = "IOKit", kind = "framework")]
extern "C" {
    fn IOServiceMatching(name: *const c_char) -> CFMutableDictionaryRef;
    fn IOServiceGetMatchingServices(port: u32, matching: CFDictionaryRef, iter: *mut u32) -> i32;
    fn IORegistryEntryGetChildIterator(entry: u32, plane: *const c_char, iter: *mut u32) -> i32;
    fn IORegistryEntryGetRegistryEntryID(entry: u32, id: *mut u64) -> i32;
    fn IORegistryEntryCreateCFProperty(
        entry: u32,
        key: CFStringRef,
        allocator: CFAllocatorRef,
        options: u32,
    ) -> CFTypeRef;
    fn IOIteratorNext(iter: u32) -> u32;
    fn IOObjectRelease(object: u32) -> i32;
}

struct RegistryObject(u32);

impl RegistryObject {
    fn id(&self) -> Option<u64> {
        let mut id = 0;
        // SAFETY: This object is live and id is writable.
        (unsafe { IORegistryEntryGetRegistryEntryID(self.0, &mut id) } == 0).then_some(id)
    }

    fn property(&self, name: &str) -> Option<CFType> {
        let key = CFString::new(name);
        // SAFETY: The registry object and key are live. A non-null result is
        // an owned Core Foundation object returned under the create rule.
        unsafe {
            let value =
                IORegistryEntryCreateCFProperty(self.0, key.as_concrete_TypeRef(), ptr::null(), 0);
            (!value.is_null()).then(|| CFType::wrap_under_create_rule(value))
        }
    }

    fn children(&self) -> Option<Self> {
        let mut iter = 0;
        // SAFETY: This object is live and iter is writable.
        (unsafe { IORegistryEntryGetChildIterator(self.0, c"IOService".as_ptr(), &mut iter) } == 0)
            .then(|| Self(iter))
    }
}

impl Iterator for RegistryObject {
    type Item = Self;

    fn next(&mut self) -> Option<Self> {
        // SAFETY: Iterator objects returned by IOKit remain live until Drop.
        let entry = unsafe { IOIteratorNext(self.0) };
        (entry != 0).then(|| Self(entry))
    }
}

impl Drop for RegistryObject {
    fn drop(&mut self) {
        // SAFETY: Each wrapper owns one object reference from IOKit.
        unsafe { IOObjectRelease(self.0) };
    }
}

fn matching(class: &CStr) -> Option<RegistryObject> {
    // SAFETY: The class is NUL-terminated. GetMatchingServices consumes the
    // matching dictionary and returns an owned iterator on success.
    unsafe {
        let query = IOServiceMatching(class.as_ptr());
        if query.is_null() {
            return None;
        }
        let mut iter = 0;
        (IOServiceGetMatchingServices(0, query, &mut iter) == 0).then(|| RegistryObject(iter))
    }
}

fn value(dict: &CFDictionary, name: &str) -> Option<CFType> {
    let key = CFString::new(name);
    let item = dict.find(key.as_CFTypeRef())?;
    // SAFETY: The dictionary retains the returned value until it is wrapped
    // under the get rule, which takes a reference of its own.
    Some(unsafe { CFType::wrap_under_get_rule(*item) })
}

fn device_percent(service: &RegistryObject) -> Option<f64> {
    let stats = service
        .property("PerformanceStatistics")?
        .downcast_into::<CFDictionary>()?;
    [
        "Device Utilization %",
        "GPU Activity(%)",
        "GPU Core Utilization",
    ]
    .into_iter()
    .find_map(|key| {
        value(&stats, key)?
            .downcast_into::<CFNumber>()?
            .to_f64()
            .filter(|pct| (0.0..=100.0).contains(pct))
    })
}

fn device_name(service: &RegistryObject) -> Option<String> {
    let model = service.property("model")?;
    let name = if let Some(text) = model.downcast::<CFString>() {
        text.to_string()
    } else {
        let bytes = model.downcast::<CFData>()?;
        String::from_utf8_lossy(bytes.bytes())
            .trim_matches('\0')
            .to_owned()
    };
    (!name.is_empty()).then_some(name)
}

fn busy_time(client: &RegistryObject) -> Option<u64> {
    if let Some(array) = client
        .property("AppUsage")
        .and_then(CFType::downcast_into::<CFArray>)
    {
        return array
            .iter()
            .filter_map(|item| {
                // SAFETY: The array owns each element until we retain it.
                let queue = unsafe { CFType::wrap_under_get_rule(*item) }
                    .downcast_into::<CFDictionary>()?;
                let ns = value(&queue, "accumulatedGPUTime")?
                    .downcast_into::<CFNumber>()?
                    .to_i64()?;
                u64::try_from(ns).ok()
            })
            .reduce(u64::saturating_add);
    }
    let ns = client
        .property("accumulatedGPUTime")?
        .downcast_into::<CFNumber>()?
        .to_i64()?;
    u64::try_from(ns).ok()
}

#[derive(Default)]
pub(crate) struct Sampler {
    sampled_at: Option<Instant>,
    // Separate clients can open or close between samples.
    previous: BTreeMap<(u64, u64, u32, u64), u64>,
}

impl Sampler {
    pub(crate) fn sample(&mut self, now: Instant, targets: &[(u32, u64)]) -> Sample {
        let seconds = self
            .sampled_at
            .replace(now)
            .map(|at| now.duration_since(at).as_secs_f64());
        let mut totals = BTreeMap::new();
        let mut seen = BTreeSet::new();
        let mut sample = Sample::default();
        for service in [c"IOAccelerator", c"AGXAccelerator"]
            .into_iter()
            .filter_map(matching)
            .flatten()
            .take(32)
        {
            let Some(adapter) = service.id().filter(|&id| seen.insert(id)) else {
                continue;
            };
            let id = format!("mac/{adapter}");
            let name = device_name(&service).unwrap_or_else(|| format!("GPU {}", seen.len() - 1));
            if let Some(percent) = device_percent(&service) {
                sample.adapters.push(Adapter {
                    id: id.clone(),
                    name: name.clone(),
                    percent,
                    engine: None,
                });
            }
            for client in service.children().into_iter().flatten().take(4096) {
                let Some(creator) = client
                    .property("IOUserClientCreator")
                    .and_then(CFType::downcast_into::<CFString>)
                else {
                    continue;
                };
                let creator = creator.to_string();
                let Some(pid) = creator
                    .strip_prefix("pid ")
                    .and_then(|s| s.split(',').next())
                    .and_then(|s| s.trim().parse::<u32>().ok())
                else {
                    continue;
                };
                let Some((_, started_at)) = targets.iter().find(|(target, _)| *target == pid)
                else {
                    continue;
                };
                let (Some(client_id), Some(after)) = (client.id(), busy_time(&client)) else {
                    continue;
                };
                let key = (adapter, client_id, pid, *started_at);
                totals.insert(key, after);
                if let Some((seconds, before)) = seconds.zip(self.previous.get(&key)) {
                    if let Some(percent) = percent_from_time(after, *before, seconds, 1) {
                        sample.processes.entry(pid).or_default().push(Engine {
                            id: id.clone(),
                            name: name.clone(),
                            percent,
                        });
                    }
                }
            }
        }
        self.previous = totals;
        sample
    }
}
