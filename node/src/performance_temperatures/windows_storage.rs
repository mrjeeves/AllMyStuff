use std::fs::OpenOptions;
use std::mem::{offset_of, size_of};
use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};

use windows_sys::Win32::Storage::FileSystem::{FILE_SHARE_READ, FILE_SHARE_WRITE};
use windows_sys::Win32::System::Ioctl::{
    PropertyStandardQuery, StorageAdapterTemperatureProperty, StorageDeviceTemperatureProperty,
    IOCTL_STORAGE_QUERY_PROPERTY, STORAGE_PROPERTY_ID, STORAGE_PROPERTY_QUERY,
    STORAGE_TEMPERATURE_DATA_DESCRIPTOR, STORAGE_TEMPERATURE_INFO,
};
use windows_sys::Win32::System::IO::DeviceIoControl;

use super::{Kind, Temperature};

pub(super) fn sample() -> Vec<Temperature> {
    let mut disks = allmystuff_inventory::windows_disk_models();
    if disks.is_empty() {
        // WMI may be denied even when the class driver can answer.
        disks = (0..16).map(|id| (id, format!("Disk {id}"))).collect();
    }
    disks
        .into_iter()
        .filter_map(|(id, label)| {
            let disk = OpenOptions::new()
                .access_mode(0)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .open(format!(r"\\.\PhysicalDrive{id}"))
                .ok()?;
            let celsius = read(&disk, StorageDeviceTemperatureProperty)
                .or_else(|| read(&disk, StorageAdapterTemperatureProperty))?;
            Some(Temperature {
                label,
                celsius,
                kind: Kind::Storage,
                source: "Windows storage driver",
            })
        })
        .collect()
}

fn read(disk: &std::fs::File, property: STORAGE_PROPERTY_ID) -> Option<f32> {
    let query = STORAGE_PROPERTY_QUERY {
        PropertyId: property,
        QueryType: PropertyStandardQuery,
        ..Default::default()
    };
    let mut buffer = [0u8; 512];
    let mut written = 0;
    // Only read the documented temperature property. The input and output
    // buffers live for the whole synchronous call on an owned disk handle.
    let ok = unsafe {
        DeviceIoControl(
            disk.as_raw_handle(),
            IOCTL_STORAGE_QUERY_PROPERTY,
            std::ptr::from_ref(&query).cast(),
            size_of::<STORAGE_PROPERTY_QUERY>() as u32,
            buffer.as_mut_ptr().cast(),
            buffer.len() as u32,
            &mut written,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return None;
    }
    describe(&buffer[..(written as usize).min(buffer.len())])
}

fn describe(data: &[u8]) -> Option<f32> {
    let read_u16 = |offset| {
        data.get(offset..offset + 2)
            .map(|v| u16::from_le_bytes([v[0], v[1]]))
    };
    let count = read_u16(offset_of!(STORAGE_TEMPERATURE_DATA_DESCRIPTOR, InfoCount))? as usize;
    let offset = offset_of!(STORAGE_TEMPERATURE_DATA_DESCRIPTOR, TemperatureInfo);
    let records = data
        .get(offset..)?
        .chunks_exact(size_of::<STORAGE_TEMPERATURE_INFO>());
    let mut hottest = None;
    for (n, _) in records.take(count).enumerate() {
        let item = offset + n * size_of::<STORAGE_TEMPERATURE_INFO>();
        let index = read_u16(item + offset_of!(STORAGE_TEMPERATURE_INFO, Index))?;
        let value = read_u16(item + offset_of!(STORAGE_TEMPERATURE_INFO, Temperature))? as i16;
        if value == 0 || !(-40..=150).contains(&value) {
            continue;
        }
        if index == 0 {
            return Some(f32::from(value));
        }
        hottest = Some(hottest.map_or(value, |old: i16| old.max(value)));
    }
    hottest.map(f32::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_composite_and_ignores_invalid_or_truncated_records() {
        let offset = offset_of!(STORAGE_TEMPERATURE_DATA_DESCRIPTOR, TemperatureInfo);
        let count = offset_of!(STORAGE_TEMPERATURE_DATA_DESCRIPTOR, InfoCount);
        let stride = size_of::<STORAGE_TEMPERATURE_INFO>();
        let mut data = vec![0; offset + 2 * stride];
        data[count..count + 2].copy_from_slice(&2u16.to_le_bytes());
        data[offset..offset + 2].copy_from_slice(&1u16.to_le_bytes());
        data[offset + 2..offset + 4].copy_from_slice(&51i16.to_le_bytes());
        data[offset + stride + 2..offset + stride + 4].copy_from_slice(&34i16.to_le_bytes());
        assert_eq!(describe(&data), Some(34.0));
        assert_eq!(describe(&data[..offset + stride + 3]), Some(51.0));
        assert_eq!(describe(&data[..offset]), None);
    }
}
