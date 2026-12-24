//! WebView2's clipped DevTools screenshots can temporarily resize the live
//! surface. CapturePreview keeps the window at its normal size. Only the
//! cropped thumbnail may leave this command.
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::jpeg::JpegEncoder, imageops, GenericImageView};
use std::time::Duration;
use tauri::{PhysicalSize, WebviewWindow};
use webview2_com::{
    CapturePreviewCompletedHandler,
    Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG,
};
use windows::Win32::{
    System::Com::IStream,
    UI::Shell::{IStream_Read, IStream_Reset, IStream_Size, SHCreateMemStream},
};

struct Clip {
    size: PhysicalSize<u32>,
    left: u32,
    top: u32,
    width: u32,
    height: u32,
}

impl Clip {
    fn new(size: PhysicalSize<u32>, dpi: f64, [x, y, width, height]: [f64; 4]) -> Option<Self> {
        if ![x, y, width, height, dpi].iter().all(|n| n.is_finite())
            || dpi <= 0.0
            || x < 0.0
            || y < 0.0
            || width < 64.0
            || height < 64.0
            || x + width > f64::from(size.width) / dpi + 1.0
            || y + height > f64::from(size.height) / dpi + 1.0
            || u64::from(size.width) * u64::from(size.height) > 40 * 1024 * 1024
        {
            return None;
        }
        // Round inwards so fractional CSS edges don't include the app bar.
        let left = (x * dpi).ceil() as u32;
        let top = (y * dpi).ceil() as u32;
        let right = (((x + width) * dpi).floor() as u32).min(size.width);
        let bottom = (((y + height) * dpi).floor() as u32).min(size.height);
        (right > left && bottom > top).then(|| Self {
            size,
            left,
            top,
            width: right - left,
            height: bottom - top,
        })
    }

    fn thumbnail(self, bytes: &[u8]) -> Option<String> {
        let pixels = image::load_from_memory_with_format(bytes, image::ImageFormat::Jpeg)
            .ok()?
            .into_rgb8();
        // Ignore a late capture after a resize or a move between monitors.
        if pixels.dimensions() != (self.size.width, self.size.height) {
            return None;
        }
        let page = pixels.view(self.left, self.top, self.width, self.height);
        let scale = (480.0 / f64::from(self.width.max(self.height))).min(1.0);
        let scaled = |n| (f64::from(n) * scale).round().max(1.0) as u32;
        let small = imageops::thumbnail(&*page, scaled(self.width), scaled(self.height));
        let mut jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut jpeg, 76)
            .encode_image(&small)
            .ok()?;
        (jpeg.len() <= 120_000).then(|| STANDARD.encode(jpeg))
    }
}

fn read_preview(stream: &IStream) -> Option<Vec<u8>> {
    // SAFETY: this is the in-memory stream owned by the completion callback.
    // Use its exact length and don't expose the pointer outside the read.
    unsafe {
        let len = u32::try_from(IStream_Size(stream).ok()?).ok()?;
        if len == 0 || len > 32 * 1024 * 1024 {
            return None;
        }
        IStream_Reset(stream).ok()?;
        let mut bytes = vec![0u8; len as usize];
        IStream_Read(stream, bytes.as_mut_ptr().cast(), len).ok()?;
        Some(bytes)
    }
}

#[tauri::command]
pub async fn widget_snapshot(
    window: WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Option<String> {
    if !(window.label() == "main" || window.label().starts_with("ams-app-userApp-"))
        || !window.is_visible().ok()?
        || window.is_minimized().ok()?
        || !window.is_focused().ok()?
    {
        return None;
    }
    let clip = Clip::new(
        window.inner_size().ok()?,
        window.scale_factor().ok()?,
        [x, y, width, height],
    )?;
    let (send, receive) = tokio::sync::oneshot::channel();
    // SAFETY: WebView2 and its COM objects stay on their owning UI thread.
    window
        .with_webview(move |view| unsafe {
            let Ok(webview) = view.controller().CoreWebView2() else {
                return;
            };
            let Some(stream) = SHCreateMemStream(None) else {
                return;
            };
            let output = stream.clone();
            let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
                if result.is_ok() && !send.is_closed() {
                    if let Some(bytes) = read_preview(&output) {
                        let _ = send.send(bytes);
                    }
                }
                Ok(())
            }));
            let _ = webview.CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG,
                &stream,
                &handler,
            );
        })
        .ok()?;
    let bytes = tokio::time::timeout(Duration::from_secs(2), receive)
        .await
        .ok()?
        .ok()?;
    tokio::task::spawn_blocking(move || clip.thumbnail(&bytes))
        .await
        .ok()?
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

    #[test]
    fn thumbnail_excludes_the_header_and_rejects_a_resized_window() {
        let size = PhysicalSize::new(960, 600);
        let view = RgbImage::from_fn(size.width, size.height, |_, y| {
            if y < 96 {
                Rgb([255, 0, 255])
            } else {
                Rgb([0, 150, 80])
            }
        });
        let mut bytes = Vec::new();
        JpegEncoder::new(&mut bytes).encode_image(&view).unwrap();

        let clip = Clip::new(size, 1.25, [0.0, 76.5, 768.0, 403.5]).unwrap();
        assert_eq!(clip.top, 96);
        let encoded = clip.thumbnail(&bytes).unwrap();
        let shot = image::load_from_memory(&STANDARD.decode(encoded).unwrap())
            .unwrap()
            .into_rgb8();
        assert_eq!(shot.dimensions(), (480, 252));
        assert!(shot.pixels().all(|p| p[0] < 15 && p[1] > 130));

        let changed =
            Clip::new(PhysicalSize::new(960, 640), 1.0, [0.0, 96.0, 960.0, 544.0]).unwrap();
        assert!(changed.thumbnail(&bytes).is_none());
    }

    #[test]
    fn reject_invalid_or_out_of_bounds_frames_before_capture() {
        let size = PhysicalSize::new(960, 600);
        assert!(Clip::new(size, 1.0, [0.0, f64::NAN, 960.0, 500.0]).is_none());
        assert!(Clip::new(size, 1.0, [0.0, 100.0, 960.0, 600.0]).is_none());
        assert!(Clip::new(size, 1.0, [0.0, -1.0, 960.0, 600.0]).is_none());
    }
}
