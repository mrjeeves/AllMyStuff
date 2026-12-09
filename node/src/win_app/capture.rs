//! Captures an application window and its verified native popups.
use std::collections::HashMap;
use std::io::{self, BufReader, Read, Write};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::sync::{Arc, Once};
use std::time::Duration;

use parking_lot::Mutex;
use windows::core::{factory, Interface};
use windows::Graphics::Capture::{
    Direct3D11CaptureFrame, Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
};
use windows::Graphics::DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat};
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::{HMODULE, HWND};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_CPU_ACCESS_READ,
    D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION,
    D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::LibraryLoader::{GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_PIN};
use windows::Win32::System::WinRT::{
    Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
    Graphics::Capture::IGraphicsCaptureItemInterop,
    RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED,
};
use windows_sys::Win32::Foundation::RECT;
use windows_sys::Win32::System::Threading::{TerminateProcess, WaitForSingleObject};
use xcap::image::RgbaImage;

use super::{
    frame,
    popups::{PopupImage, Popups, MAX_POPUP_PIXELS},
    Identity, Target, WindowFrame,
};

const WORKER: &str = "--capture-application-window";
const FORMAT: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;
const MAX_FRAME_BYTES: usize = 256 * 1024 * 1024;
const MAX_ERROR_BYTES: usize = 4096;
static KEEP_CAPTURE_LOADED: Once = Once::new();

pub(super) enum Capture {
    InProcess(Box<Compositor>),
    Desktop(DesktopCapture),
}

impl Capture {
    pub(super) fn open(target: &Target) -> Result<Self, String> {
        use crate::win_privilege::{current_posture, Integrity};
        if current_posture().integrity == Integrity::System {
            DesktopCapture::open(target).map(Self::Desktop)
        } else {
            Compositor::open(target).map(|capture| Self::InProcess(Box::new(capture)))
        }
    }

    pub(super) fn next(&mut self) -> Result<Option<RgbaImage>, String> {
        match self {
            Self::InProcess(capture) => capture.next(),
            Self::Desktop(capture) => capture.next(),
        }
    }
}

struct Apartment;
impl Apartment {
    fn initialize() -> windows::core::Result<Self> {
        // This worker owns its MTA reference until the capture objects close.
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() };
    }
}

pub(super) struct Compositor {
    window: HWND,
    identity: Identity,
    surface: WindowSurface,
    popup_surfaces: HashMap<usize, Option<WindowSurface>>,
    device: CaptureDevice,
    popup_painted: bool,
    _apartment: Apartment,
}

struct CaptureDevice {
    runtime_device: IDirect3DDevice,
    device: ID3D11Device,
    context: ID3D11DeviceContext,
}

impl CaptureDevice {
    fn open() -> windows::core::Result<Self> {
        let mut device = None;
        let mut context = None;
        unsafe {
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
        }
        let device = device.ok_or_else(windows::core::Error::empty)?;
        let context = context.ok_or_else(windows::core::Error::empty)?;
        let dxgi = device.cast::<IDXGIDevice>()?;
        let runtime_device = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)? }.cast()?;
        Ok(Self {
            runtime_device,
            device,
            context,
        })
    }
}

struct WindowSurface {
    session: GraphicsCaptureSession,
    pool: Direct3D11CaptureFramePool,
    staging: Option<ID3D11Texture2D>,
    size: SizeInt32,
    byte_limit: usize,
}

impl Compositor {
    fn open(target: &Target) -> Result<Self, String> {
        Self::open_inner(HWND(target.hwnd()), target.identity)
            .map_err(|e| format!("Windows could not start application window capture: {e}"))
    }

    fn open_inner(window: HWND, identity: Identity) -> windows::core::Result<Self> {
        let apartment = Apartment::initialize()?;
        let device = CaptureDevice::open()?;
        let surface = WindowSurface::open(window, &device, MAX_FRAME_BYTES)?;
        // Windows can still have compositor callbacks queued after the
        // session closes. Keep their code mapped past the last WinRT object.
        KEEP_CAPTURE_LOADED.call_once(|| {
            let mut module = HMODULE::default();
            let result = unsafe {
                GetModuleHandleExW(
                    GET_MODULE_HANDLE_EX_FLAG_PIN,
                    windows::core::w!("GraphicsCapture.dll"),
                    &mut module,
                )
            };
            if let Err(error) = result {
                tracing::debug!(%error, "could not retain the Windows capture module");
            }
        });
        Ok(Self {
            window,
            identity,
            device,
            surface,
            popup_surfaces: HashMap::new(),
            popup_painted: false,
            _apartment: apartment,
        })
    }

    fn next(&mut self) -> Result<Option<RgbaImage>, String> {
        self.next_inner()
            .map_err(|error| format!("Windows could not read the application frame: {error}"))
    }

    fn next_inner(&mut self) -> windows::core::Result<Option<RgbaImage>> {
        let fresh = self.surface.update_texture(&self.device)?;
        let popups = Popups::find(self.window.0);
        self.popup_surfaces.retain(|&hwnd, _| {
            popups
                .as_ref()
                .is_some_and(|popups| popups.has_window(hwnd))
        });
        // Popups can open, change highlights or close without producing a
        // new compositor frame. Reuse the last clean texture in that case.
        if !fresh && popups.is_none() && !self.popup_painted {
            return Ok(None);
        }
        // A Control Panel window can navigate while keeping the same HWND.
        // Hold frames while its shell view changes or leaves the allowed scope.
        if !self.identity.still_matches(self.window.0) {
            return Ok(None);
        }
        let Some(window) = WindowFrame::read(self.window.0) else {
            return Ok(None);
        };
        let capture_size = (self.surface.size.Width, self.surface.size.Height);
        let origin = if frame::size(window.visible) == capture_size {
            window.visible
        } else if frame::size(window.outer) == capture_size {
            window.outer
        } else {
            // DWM and the frame pool can report different resize generations.
            return Ok(None);
        };
        let bounds = window.captured();
        if bounds.left < origin.left
            || bounds.top < origin.top
            || bounds.right > origin.right
            || bounds.bottom > origin.bottom
        {
            return Ok(None);
        }
        let mut image = self.surface.read(&self.device, origin, bounds)?;
        self.popup_painted = popups.zip(image.as_mut()).is_some_and(|(popups, image)| {
            let device = &self.device;
            let surfaces = &mut self.popup_surfaces;
            popups.paint(bounds, image, |window, rect| {
                capture_popup(device, surfaces, HWND(window), rect)
            })
        });
        Ok(image.filter(|_| self.identity.still_matches(self.window.0)))
    }
}

fn capture_popup(
    device: &CaptureDevice,
    surfaces: &mut HashMap<usize, Option<WindowSurface>>,
    window: HWND,
    rect: RECT,
) -> Option<PopupImage> {
    // Capture an exact, verified popup through the compositor. PrintWindow
    // can be refused when the Toolbox app runs as the Always On service user.
    let surface = surfaces
        .entry(window.0 as usize)
        .or_insert_with(|| WindowSurface::open(window, device, MAX_POPUP_PIXELS * 4).ok())
        .as_mut()?;
    surface.update_texture(device).ok()?;
    let dimensions = (surface.size.Width, surface.size.Height);
    let origin = if frame::size(rect) == dimensions {
        rect
    } else {
        frame::visible_bounds(window.0).filter(|rect| frame::size(*rect) == dimensions)?
    };
    Some(PopupImage {
        rect: origin,
        pixels: surface.read(device, origin, origin).ok()??,
    })
}

#[cfg(test)]
pub(super) fn capture_native_popup(window: HWND, rect: RECT) -> PopupImage {
    let _apartment = Apartment::initialize().unwrap();
    let device = CaptureDevice::open().unwrap();
    let mut surfaces = HashMap::new();
    surfaces.insert(
        window.0 as usize,
        Some(WindowSurface::open(window, &device, MAX_POPUP_PIXELS * 4).unwrap()),
    );
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    loop {
        if let Some(image) = capture_popup(&device, &mut surfaces, window, rect) {
            return image;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "capture native popup pixels"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

impl WindowSurface {
    fn open(
        window: HWND,
        device: &CaptureDevice,
        byte_limit: usize,
    ) -> windows::core::Result<Self> {
        let interop = factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
        let item: GraphicsCaptureItem = unsafe { interop.CreateForWindow(window)? };
        let size = item.Size()?;
        if !Self::valid_size(size, byte_limit) {
            return Err(windows::core::Error::empty());
        }
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &device.runtime_device,
            FORMAT,
            2,
            size,
        )?;
        let session = pool.CreateCaptureSession(&item)?;
        // Capture the host pointer when it is over this exact window.
        let _ = session.SetIsCursorCaptureEnabled(true);
        session.StartCapture()?;
        Ok(Self {
            session,
            pool,
            staging: None,
            size,
            byte_limit,
        })
    }

    fn valid_size(size: SizeInt32, byte_limit: usize) -> bool {
        frame_bytes(size.Width as u32, size.Height as u32).is_some_and(|bytes| bytes <= byte_limit)
    }

    fn read(
        &self,
        device: &CaptureDevice,
        origin: RECT,
        bounds: RECT,
    ) -> windows::core::Result<Option<RgbaImage>> {
        let Some(staging) = &self.staging else {
            return Ok(None);
        };
        let (width, height) = frame::size(bounds);
        let (width, height) = (width as u32, height as u32);
        let bytes = frame_bytes(width, height).ok_or_else(windows::core::Error::empty)?;
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        let mut rgba = Vec::with_capacity(bytes);
        // The mapped bytes are read only until we unmap on this same thread.
        unsafe {
            device
                .context
                .Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
            let stride = mapped.RowPitch as usize;
            let pixels = std::slice::from_raw_parts(
                mapped.pData.cast::<u8>(),
                stride * self.size.Height as usize,
            );
            let offset = (bounds.top - origin.top) as usize * stride
                + (bounds.left - origin.left) as usize * 4;
            allmystuff_pixels::bgra_to_rgba_into(
                &pixels[offset..],
                stride,
                width as usize,
                height as usize,
                &mut rgba,
            );
            device.context.Unmap(staging, 0);
        }
        Ok(RgbaImage::from_raw(width, height, rgba))
    }

    fn update_texture(&mut self, device: &CaptureDevice) -> windows::core::Result<bool> {
        // The pool has two slots. Take the newest frame if the window produced
        // two since our last tick, keeping both latency and retries bounded.
        let Some(mut frame) = self.pending_frame()? else {
            return Ok(false);
        };
        if let Some(newer) = self.pending_frame()? {
            frame = newer;
        }
        let size = frame.0.ContentSize()?;
        if !Self::valid_size(size, self.byte_limit) {
            return Err(windows::core::Error::empty());
        }
        // A resize can leave a frame whose content exceeds its old texture.
        if size.Width != self.size.Width || size.Height != self.size.Height {
            drop(frame);
            self.pool
                .Recreate(&device.runtime_device, FORMAT, 2, size)?;
            self.staging = None;
            self.size = size;
            return Ok(false);
        }
        let width = u32::try_from(size.Width).unwrap_or(0);
        let height = u32::try_from(size.Height).unwrap_or(0);
        let access = frame.0.Surface()?.cast::<IDirect3DDxgiInterfaceAccess>()?;
        let source = unsafe { access.GetInterface::<ID3D11Texture2D>()? };
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { source.GetDesc(&mut desc) };
        if desc.Width != width || desc.Height != height {
            return Ok(false);
        }
        // The staging texture has the exact source dimensions and format.
        unsafe {
            if self.staging.is_none() {
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                desc.MiscFlags = 0;
                device
                    .device
                    .CreateTexture2D(&desc, None, Some(&mut self.staging))?;
            }
            let staging = self
                .staging
                .as_ref()
                .ok_or_else(windows::core::Error::empty)?;
            device.context.CopyResource(staging, &source);
        }
        Ok(true)
    }

    fn pending_frame(&self) -> windows::core::Result<Option<Frame>> {
        // WinRT returns success with a null frame when the window is static.
        // The generated Rust wrapper maps that null to an unspecified error.
        unsafe {
            let mut frame = std::ptr::null_mut();
            (self.pool.vtable().TryGetNextFrame)(self.pool.as_raw(), &mut frame).ok()?;
            Ok((!frame.is_null()).then(|| Frame(Direct3D11CaptureFrame::from_raw(frame))))
        }
    }
}

struct Frame(Direct3D11CaptureFrame);
impl Drop for Frame {
    fn drop(&mut self) {
        let _ = self.0.Close();
    }
}

impl Drop for WindowSurface {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

fn frame_bytes(width: u32, height: u32) -> Option<usize> {
    (width as usize)
        .checked_mul(height as usize)?
        .checked_mul(4)
        .filter(|length| (4..=MAX_FRAME_BYTES).contains(length))
}

type Latest = Arc<Mutex<Option<Result<RgbaImage, String>>>>;

/// Always On is in the physical desktop session but keeps a LocalSystem token.
/// Run only the compositor capture under the desktop user's token, using the
/// same executable and a private inherited pipe for the selected window.
pub(super) struct DesktopCapture {
    child: OwnedHandle,
    latest: Latest,
}

impl DesktopCapture {
    fn open(target: &Target) -> Result<Self, String> {
        let (reader, writer) = io::pipe().map_err(|error| error.to_string())?;
        let exe = std::env::current_exe().map_err(|error| error.to_string())?;
        #[cfg(test)]
        let exe =
            std::env::var_os("AMS_WINDOWS_APP_TEST_EXE").map_or(exe, std::path::PathBuf::from);
        let child = crate::win_privilege::launch_capture_as_signed_in_user(
            &exe,
            &[
                WORKER,
                &target.hwnd.to_string(),
                &target.pid.to_string(),
                &target.identity.argument(),
            ],
            &writer,
            &target.process,
        )
        .map_err(|error| {
            format!("Starting application capture in the signed-in session: {error}")
        })?;
        drop(writer);
        let latest: Latest = Arc::default();
        let observer = latest.clone();
        let capture = Self { child, latest };
        std::thread::Builder::new()
            .name("application-frame-reader".into())
            .spawn(move || {
                let mut reader = BufReader::new(reader);
                loop {
                    match read_frame(&mut reader) {
                        Ok(Some(frame)) => *observer.lock() = Some(Ok(frame)),
                        Ok(None) => {}
                        Err(error) => {
                            *observer.lock() = Some(Err(error.to_string()));
                            break;
                        }
                    }
                }
            })
            .map_err(|error| error.to_string())?;
        Ok(capture)
    }

    fn next(&mut self) -> Result<Option<RgbaImage>, String> {
        self.latest.lock().take().transpose()
    }
}

impl Drop for DesktopCapture {
    fn drop(&mut self) {
        // Only ever terminate our own capture child. It does not own the
        // application, node or user session. Closing its pipe wakes the reader.
        unsafe {
            TerminateProcess(self.child.as_raw_handle(), 0);
            WaitForSingleObject(self.child.as_raw_handle(), 100);
        }
    }
}

fn read_frame(reader: &mut impl Read) -> io::Result<Option<RgbaImage>> {
    let mut header = [0; 8];
    reader.read_exact(&mut header).map_err(|error| {
        if error.kind() == io::ErrorKind::UnexpectedEof {
            io::Error::new(error.kind(), "application window capture stopped.")
        } else {
            error
        }
    })?;
    let width = u32::from_le_bytes(header[..4].try_into().unwrap());
    let height = u32::from_le_bytes(header[4..].try_into().unwrap());
    if width == 0 {
        if height == 0 {
            return Ok(None);
        }
        if height as usize > MAX_ERROR_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Invalid capture error length.",
            ));
        }
        let mut error = vec![0; height as usize];
        reader.read_exact(&mut error)?;
        return Err(io::Error::other(
            String::from_utf8_lossy(&error).into_owned(),
        ));
    }
    let length = frame_bytes(width, height).ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidData, "Invalid window capture size.")
    })?;
    let mut rgba = vec![0; length];
    reader.read_exact(&mut rgba)?;
    Ok(RgbaImage::from_raw(width, height, rgba))
}

fn stream(target: &Target, output: &mut impl Write) -> Result<(), String> {
    let mut capture = Compositor::open(target)?;
    while target.alive() {
        let frame = capture.next()?.filter(|_| target.alive());
        let (width, height) = frame.as_ref().map_or((0, 0), RgbaImage::dimensions);
        output
            .write_all(&width.to_le_bytes())
            .and_then(|()| output.write_all(&height.to_le_bytes()))
            .map_err(|error| error.to_string())?;
        if let Some(frame) = frame {
            output
                .write_all(frame.as_raw())
                .map_err(|error| error.to_string())?;
        }
        // Keep a bound on GPU readback and wake up to check the lifeline even
        // for a static window. A zero-sized message just checks the pipe.
        std::thread::sleep(Duration::from_millis(66));
    }
    Ok(())
}

pub(crate) fn run_if_requested() -> Option<std::process::ExitCode> {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some(WORKER) {
        return None;
    }
    let mut run = || {
        let hwnd = args
            .next()?
            .parse::<usize>()
            .ok()
            .filter(|value| *value != 0)?;
        let pid = args
            .next()?
            .parse::<u32>()
            .ok()
            .filter(|value| *value != 0)?;
        let identity = match args.next()?.as_str() {
            "settings" => Identity::Settings,
            "control_panel" => Identity::ControlPanel,
            "reliability_monitor" => Identity::Reliability,
            "process" => Identity::Process,
            dialog => Identity::OwnedWindow(dialog.strip_prefix("dialog:")?.parse().ok()?),
        };
        let pipe = args
            .next()?
            .parse::<usize>()
            .ok()
            .filter(|value| *value != 0)?;
        let lifetime = args
            .next()?
            .parse::<usize>()
            .ok()
            .filter(|value| *value != 0 && *value != pipe)?;
        if args.next().is_some() {
            return None;
        }
        // The parent supplies only the output pipe and a wait-only handle to
        // the exact application process, including for elevated tools.
        let mut output = unsafe { std::fs::File::from_raw_handle(pipe as _) };
        let process = unsafe { OwnedHandle::from_raw_handle(lifetime as _) };
        let result = Target::with_process(pid, hwnd, identity, process)
            .and_then(|target| stream(&target, &mut output));
        if let Err(error) = result {
            let error = &error.as_bytes()[..error.len().min(MAX_ERROR_BYTES)];
            let _ = output
                .write_all(&0_u32.to_le_bytes())
                .and_then(|()| output.write_all(&(error.len() as u32).to_le_bytes()))
                .and_then(|()| output.write_all(error));
            return None;
        }
        Some(())
    };
    Some(if run().is_some() {
        std::process::ExitCode::SUCCESS
    } else {
        std::process::ExitCode::FAILURE
    })
}
