//! Native Windows performance counter queries shared by GPU and disk sampling.
use std::mem::{size_of, MaybeUninit};
use windows::core::PCWSTR;
use windows::Win32::System::Performance::{
    PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW,
    PdhOpenQueryW, PDH_CSTATUS_NEW_DATA, PDH_CSTATUS_VALID_DATA, PDH_FMT_COUNTERVALUE_ITEM_W,
    PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY, PDH_MORE_DATA,
};

pub(crate) struct Query {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
}

// PDH queries can move between sampling threads. The owner serializes collection.
unsafe impl Send for Query {}

impl Query {
    pub(crate) fn open(path: PCWSTR) -> Option<Self> {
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
            if PdhAddEnglishCounterW(query, path, 0, &mut handles.counter) != 0 {
                return None;
            }
            Some(handles)
        }
    }

    pub(crate) fn collect(&self) -> bool {
        // SAFETY: The query and its counter remain live until Drop.
        unsafe { PdhCollectQueryData(self.query) == 0 }
    }

    pub(crate) fn sample(&self) -> Option<Vec<(String, f64)>> {
        self.collect().then(|| read_counter(self.counter)).flatten()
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
