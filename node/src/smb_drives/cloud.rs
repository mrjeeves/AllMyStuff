//! Windows source side of an ordinary mapped drive. Only an authorized SMB
//! data read may request content from a Cloud Files sync provider. Directory
//! enumeration, metadata probes, and named streams never fetch the main stream.
use crate::win_privilege::{current_posture, interactive_user_call, Integrity};
use async_trait::async_trait;
use cap_std::fs::{Dir, OpenOptionsExt};
use smb_server::{
    BackendCapabilities, Bytes, DirEntry, DirWatch, Ea, FileInfo, FileTimes, Handle,
    LocalFsBackend, OpenAction, OpenOptions, ShareBackend, SmbPath, SmbResult, StreamInfo,
    StreamName, VolumeInfo,
};
use std::fs::File;
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::sync::{OnceCell, Semaphore};
use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
use windows_sys::Win32::Storage::{CloudFilters::*, FileSystem::*};

pub(super) struct DriveBackend {
    inner: LocalFsBackend,
    root: Arc<Dir>,
}

impl DriveBackend {
    pub(super) fn new(root: &Path) -> io::Result<Self> {
        Ok(Self {
            inner: LocalFsBackend::new(root)?,
            root: Arc::new(Dir::open_ambient_dir(root, cap_std::ambient_authority())?),
        })
    }
}

// LocalFsBackend reports Windows attributes in FileInfo. OFFLINE on the
// source would tell some SMB clients to skip the file without trying a read.
// Suppress it only for recallable files. Never change the source attributes.
fn present(info: &mut FileInfo) {
    if !info.is_directory
        && info.file_attributes & (FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | FILE_ATTRIBUTE_UNPINNED)
            != 0
    {
        info.file_attributes &= !FILE_ATTRIBUTE_OFFLINE;
    }
}

fn candidate(info: &FileInfo) -> bool {
    !info.is_directory
        && info.file_attributes
            & (FILE_ATTRIBUTE_OFFLINE
                | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS
                | FILE_ATTRIBUTE_RECALL_ON_OPEN
                | FILE_ATTRIBUTE_UNPINNED
                | FILE_ATTRIBUTE_REPARSE_POINT)
            != 0
}

struct ReadHandle {
    inner: Box<dyn Handle>,
    root: Arc<Dir>,
    path: SmbPath,
    // SMB CREATE already calls stat. Do no additional I/O on ordinary reads.
    candidate: OnceLock<Option<u64>>,
    source: OnceCell<Option<Arc<File>>>,
}

fn file_info(handle: &impl AsRawHandle) -> io::Result<BY_HANDLE_FILE_INFORMATION> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the borrowed handle and output buffer live through this call.
    if unsafe { GetFileInformationByHandle(handle.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(info)
}

// LocalFsBackend doesn't expose its raw handle. Resolve the SMB components
// through cap-std again, without data access, then match the open SMB file's
// NTFS identity before using the handle. Never follow an absolute peer path.
fn scoped_file(root: &Dir, path: &SmbPath, index: u64) -> io::Result<File> {
    let relative: PathBuf = path.components().iter().collect();
    let mut options = cap_std::fs::OpenOptions::new();
    options.access_mode(FILE_READ_ATTRIBUTES);
    let file = root.open_with(relative, &options)?.into_std();
    let info = file_info(&file)?;
    let actual = (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow);
    if index == 0
        || index != actual
        || info.dwVolumeSerialNumber != file_info(root)?.dwVolumeSerialNumber
        || info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0
    {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "mapped file identity changed",
        ));
    }
    Ok(file)
}

// Query CFAPI itself. An offline bit or a reparse point alone is not proof
// that the file belongs to a Cloud Files provider. Metadata compatibility
// modes can also hide a cloud reparse tag from an application.
fn needs_recall(file: &File) -> bool {
    let state = crate::windows_cloud_files::placeholder_state(file);
    if state & CF_PLACEHOLDER_STATE_PLACEHOLDER != 0 {
        // A fully available file (including local edits the provider has
        // not uploaded yet) stays readable even if the provider is offline.
        return state & CF_PLACEHOLDER_STATE_PARTIAL != 0;
    }
    let mut buffer = [0u64;
        (size_of::<CF_PLACEHOLDER_BASIC_INFO>() + CF_PLACEHOLDER_MAX_FILE_IDENTITY_LENGTH as usize)
            .div_ceil(8)];
    // SAFETY: the handle is open for attributes and the aligned output
    // covers the variable-size identity. No provider data is consumed.
    unsafe {
        CfGetPlaceholderInfo(
            file.as_raw_handle(),
            CF_PLACEHOLDER_INFO_BASIC,
            buffer.as_mut_ptr().cast(),
            size_of_val(&buffer) as u32,
            std::ptr::null_mut(),
        ) >= 0
    }
}

fn byte_range(offset: u64, len: u32, size: u64) -> Option<(i64, i64)> {
    let end = size.min(i64::MAX as u64);
    let count = end.saturating_sub(offset).min(u64::from(len));
    (count != 0).then_some((offset as i64, count as i64))
}

fn fetch(file: &File, offset: i64, count: i64) -> io::Result<()> {
    // Obtain read access under the provider user's token, even if SYSTEM
    // opened the attribute handle. ReOpenFile keeps the verified identity.
    // SAFETY: file remains live and we take ownership of the new handle.
    let handle = unsafe {
        ReOpenFile(
            file.as_raw_handle(),
            FILE_READ_ATTRIBUTES | FILE_READ_DATA,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            FILE_FLAG_OPEN_REPARSE_POINT,
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: successful ReOpenFile returns an independent owned handle.
    let source = unsafe { File::from_raw_handle(handle) };
    // SAFETY: synchronous call with a checked range and a live file handle.
    let hr = unsafe {
        CfHydratePlaceholder(
            source.as_raw_handle(),
            offset,
            count,
            CF_HYDRATE_FLAG_NONE,
            std::ptr::null_mut(),
        )
    };
    if hr < 0 {
        return Err(io::Error::other(format!(
            "Cloud Files fetch failed (0x{:08x})",
            hr as u32
        )));
    }
    Ok(())
}

// One validated interval covering the request is enough. A fragmented
// response or an unavailable range query falls back to CFAPI, which only
// retrieves missing content and leaves the pin state alone.
fn resident(file: &File, offset: i64, count: i64) -> bool {
    let mut range = CF_FILE_RANGE::default();
    let mut returned = 0;
    // SAFETY: the borrowed handle and the single range outlive this query.
    let hr = unsafe {
        CfGetPlaceholderRangeInfo(
            file.as_raw_handle(),
            CF_PLACEHOLDER_RANGE_INFO_VALIDATED,
            offset,
            count,
            (&mut range as *mut CF_FILE_RANGE).cast(),
            size_of_val(&range) as u32,
            &mut returned,
        )
    };
    hr >= 0
        && returned as usize == size_of_val(&range)
        && range.StartingOffset <= offset
        && range.StartingOffset.saturating_add(range.Length) >= offset + count
}

fn prepare(file: Arc<File>, offset: u64, len: u32) -> io::Result<()> {
    let info = file_info(file.as_ref())?;
    let size = (u64::from(info.nFileSizeHigh) << 32) | u64::from(info.nFileSizeLow);
    let Some((offset, count)) = byte_range(offset, len, size) else {
        return Ok(());
    };
    if resident(&file, offset, count) {
        return Ok(());
    }
    if current_posture().integrity == Integrity::System {
        interactive_user_call("ams-drive-cloud-read", move || {
            fetch(&file, offset, count).map_err(|e| e.to_string())
        })
        .map_err(io::Error::other)
    } else {
        fetch(&file, offset, count)
    }
}

// Keep slow providers off the async executor. A timed-out or disconnected
// request still owns its permit until the blocking Windows call returns.
async fn on_worker<T: Send + 'static>(
    operation: impl FnOnce() -> io::Result<T> + Send + 'static,
) -> io::Result<T> {
    static SLOTS: Semaphore = Semaphore::const_new(8);
    let slot = SLOTS.acquire().await.map_err(io::Error::other)?;
    tokio::task::spawn_blocking(move || {
        let _slot = slot;
        operation()
    })
    .await
    .map_err(io::Error::other)?
}

impl ReadHandle {
    async fn ensure_data(&self, offset: u64, len: u32) -> SmbResult<()> {
        if len == 0 {
            return Ok(());
        }
        if self.candidate.get().is_none() {
            self.stat().await?;
        }
        let Some(&Some(index)) = self.candidate.get() else {
            return Ok(());
        };
        tokio::time::timeout(Duration::from_secs(45), async {
            let file = self
                .source
                .get_or_try_init(|| {
                    let root = self.root.clone();
                    let path = self.path.clone();
                    on_worker(move || {
                        let file = scoped_file(&root, &path, index)?;
                        Ok(needs_recall(&file).then(|| Arc::new(file)))
                    })
                })
                .await?;
            if let Some(file) = file.clone() {
                on_worker(move || prepare(file, offset, len)).await?;
            }
            Ok::<_, io::Error>(())
        })
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "Cloud Files read timed out"))??;
        Ok(())
    }
}

// Preserve the backend's normal SMB semantics, including named streams,
// byte-range operations, file identity, change notifications and EAs.
#[async_trait]
impl ShareBackend for DriveBackend {
    async fn open(
        &self,
        path: &SmbPath,
        opts: OpenOptions,
    ) -> SmbResult<(Box<dyn Handle>, OpenAction)> {
        let (inner, action) = self.inner.open(path, opts).await?;
        Ok((
            Box::new(ReadHandle {
                inner,
                root: self.root.clone(),
                path: path.clone(),
                candidate: OnceLock::new(),
                source: OnceCell::new(),
            }),
            action,
        ))
    }
    async fn unlink(&self, path: &SmbPath) -> SmbResult<()> {
        self.inner.unlink(path).await
    }
    async fn rename(&self, from: &SmbPath, to: &SmbPath, replace: bool) -> SmbResult<()> {
        self.inner.rename(from, to, replace).await
    }
    fn capabilities(&self) -> BackendCapabilities {
        self.inner.capabilities()
    }
    async fn volume_info(&self) -> SmbResult<VolumeInfo> {
        self.inner.volume_info().await
    }
    async fn open_stream(
        &self,
        file: Box<dyn Handle>,
        path: &SmbPath,
        stream: &StreamName,
        opts: OpenOptions,
    ) -> SmbResult<(Box<dyn Handle>, OpenAction)> {
        self.inner.open_stream(file, path, stream, opts).await
    }
    async fn remove_stream(
        &self,
        path: &SmbPath,
        index: u64,
        stream: &StreamName,
    ) -> SmbResult<()> {
        self.inner.remove_stream(path, index, stream).await
    }
    async fn rename_stream(
        &self,
        path: &SmbPath,
        index: u64,
        from: Option<&StreamName>,
        to: Option<&StreamName>,
        replace: bool,
    ) -> SmbResult<()> {
        self.inner
            .rename_stream(path, index, from, to, replace)
            .await
    }
    async fn copy_range(
        &self,
        src: &dyn Handle,
        at: u64,
        dst: &dyn Handle,
        to: u64,
        len: u64,
    ) -> SmbResult<u64> {
        self.inner.copy_range(src, at, dst, to, len).await
    }
    async fn clone_range(
        &self,
        src: &dyn Handle,
        at: u64,
        dst: &dyn Handle,
        to: u64,
        len: u64,
    ) -> SmbResult<()> {
        self.inner.clone_range(src, at, dst, to, len).await
    }
}

#[async_trait]
impl Handle for ReadHandle {
    async fn read(&self, offset: u64, len: u32) -> SmbResult<Bytes> {
        if let Err(error) = self.ensure_data(offset, len).await {
            tracing::warn!(%error, offset, len, "mapped drive could not prepare cloud data");
            return Err(error);
        }
        self.inner.read(offset, len).await
    }
    async fn stat(&self) -> SmbResult<FileInfo> {
        let mut info = self.inner.stat().await?;
        self.candidate
            .get_or_init(|| candidate(&info).then_some(info.file_index));
        present(&mut info);
        Ok(info)
    }
    async fn list_dir(&self, pattern: Option<&str>) -> SmbResult<Vec<DirEntry>> {
        self.list_dir_sized(pattern, true).await
    }
    async fn list_dir_sized(
        &self,
        pattern: Option<&str>,
        ea_size: bool,
    ) -> SmbResult<Vec<DirEntry>> {
        let mut rows = self.inner.list_dir_sized(pattern, ea_size).await?;
        for row in &mut rows {
            present(&mut row.info)
        }
        Ok(rows)
    }
    async fn write(&self, offset: u64, data: &[u8]) -> SmbResult<u32> {
        self.inner.write(offset, data).await
    }
    async fn write_owned(&self, offset: u64, data: Vec<u8>) -> SmbResult<u32> {
        self.inner.write_owned(offset, data).await
    }
    async fn flush(&self) -> SmbResult<()> {
        self.inner.flush().await
    }
    async fn set_times(&self, times: FileTimes) -> SmbResult<()> {
        self.inner.set_times(times).await
    }
    async fn set_attributes(&self, attributes: u32) -> SmbResult<()> {
        self.inner.set_attributes(attributes).await
    }
    async fn truncate(&self, len: u64) -> SmbResult<()> {
        self.inner.truncate(len).await
    }
    async fn close(self: Box<Self>) -> SmbResult<()> {
        self.inner.close().await
    }
    async fn link_count(&self) -> SmbResult<u32> {
        self.inner.link_count().await
    }
    async fn dir_is_empty(&self) -> SmbResult<bool> {
        self.inner.dir_is_empty().await
    }
    async fn watch(&self) -> SmbResult<Option<Box<dyn DirWatch>>> {
        self.inner.watch().await
    }
    async fn streams(&self) -> SmbResult<Vec<StreamInfo>> {
        self.inner.streams().await
    }
    async fn peek_streams(
        &self,
        entries: &[(&str, &[(StreamName, u32)])],
    ) -> SmbResult<Vec<Vec<Option<(u64, Bytes)>>>> {
        self.inner.peek_streams(entries).await
    }
    async fn eas(&self) -> SmbResult<Vec<Ea>> {
        self.inner.eas().await
    }
    async fn set_eas(&self, eas: &[Ea]) -> SmbResult<()> {
        self.inner.set_eas(eas).await
    }
    fn as_any(&self) -> Option<&(dyn std::any::Any + Send + Sync)> {
        self.inner.as_any()
    }
}

#[cfg(test)]
pub(super) mod tests;
