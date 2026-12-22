//! Detach bytes *after* the file/SMB route has prepared the event, and
//! restore them before the usual receiving handlers. Headers, sequence
//! numbers, route authorization, EOF and ordering stay on the media channel.
use super::{
    ClipboardEvent, ClipboardFrame, FileEvent, FileFrame, MediaPayload, SiteEvent, SiteFrame, Value,
};
use crate::control_client::MAX_CHANNEL_BYTES;

fn file_body(frame: &mut FileFrame) -> Option<&mut Vec<u8>> {
    match &mut frame.event {
        FileEvent::Chunk { data, .. }
        | FileEvent::Write { data, .. }
        | FileEvent::WriteRange { data, .. } => Some(data),
        _ => None,
    }
}

fn site_body(frame: &mut SiteFrame) -> Option<&mut Vec<u8>> {
    match &mut frame.event {
        SiteEvent::Data { data, .. } => Some(data),
        _ => None,
    }
}

fn clipboard_body(frame: &mut ClipboardFrame) -> Option<&mut Vec<u8>> {
    match &mut frame.event {
        ClipboardEvent::Chunk { data, .. } => Some(data),
        _ => None,
    }
}

fn detach(body: Option<&mut Vec<u8>>) -> Vec<u8> {
    body.filter(|bytes| bytes.len() <= MAX_CHANNEL_BYTES)
        .map(std::mem::take)
        .unwrap_or_default()
}

pub(super) fn file(mut frame: FileFrame) -> Result<(Value, Vec<u8>), String> {
    let data = detach(file_body(&mut frame));
    Ok((
        serde_json::to_value(frame).map_err(|e| e.to_string())?,
        data,
    ))
}

pub(super) fn site(mut frame: SiteFrame) -> Result<(Value, Vec<u8>), String> {
    let data = detach(site_body(&mut frame));
    Ok((
        serde_json::to_value(frame).map_err(|e| e.to_string())?,
        data,
    ))
}

pub(super) fn clipboard(mut frame: ClipboardFrame) -> Result<(Value, Vec<u8>), String> {
    let data = detach(clipboard_body(&mut frame));
    Ok((
        serde_json::to_value(frame).map_err(|e| e.to_string())?,
        data,
    ))
}

pub(super) fn decode(payload: Value, data: Vec<u8>) -> Option<MediaPayload> {
    let mut media = MediaPayload::decode(payload)?;
    if !data.is_empty() {
        let slot = match &mut media {
            MediaPayload::File(frame) => file_body(frame)?,
            MediaPayload::Site(frame) => site_body(frame)?,
            MediaPayload::Clipboard(frame) => clipboard_body(frame)?,
            _ => return None,
        };
        if !slot.is_empty() || data.len() > MAX_CHANNEL_BYTES {
            return None;
        }
        *slot = data;
    }
    Some(media)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes() -> Vec<u8> {
        (0..=255).cycle().take(40 * 1024).collect()
    }

    #[test]
    fn download_upload_and_range_preserve_metadata_and_legacy_input() {
        for event in [
            FileEvent::Chunk {
                req: 5,
                data: bytes(),
                total: 40960,
                eof: true,
            },
            FileEvent::Write {
                req: 6,
                path: "demo".into(),
                data: bytes(),
                append: false,
                create_new: true,
                eof: false,
            },
            FileEvent::WriteRange {
                req: 7,
                path: "demo".into(),
                offset: 99,
                data: bytes(),
                truncate: false,
            },
        ] {
            let frame = FileFrame::new("drive", 2, event);
            let legacy = serde_json::to_value(&frame).unwrap();
            let (header, raw) = file(frame.clone()).unwrap();
            assert_eq!(raw, bytes());
            assert_eq!(header["data"], "");
            assert_eq!(decode(header, raw), Some(MediaPayload::File(frame.clone())));
            assert_eq!(decode(legacy, vec![]), Some(MediaPayload::File(frame)));
        }
    }

    #[test]
    fn clipboard_file_chunks_preserve_transfer_and_item() {
        let frame = ClipboardFrame::new(
            "paste",
            9,
            ClipboardEvent::Chunk {
                transfer: 4,
                item: 2,
                data: bytes(),
            },
        );
        let (header, raw) = clipboard(frame.clone()).unwrap();
        assert_eq!(raw, bytes());
        assert_eq!(header["data"], "");
        assert_eq!(decode(header, raw), Some(MediaPayload::Clipboard(frame)));
    }

    #[test]
    fn smb_tunnel_keeps_the_same_connection_and_sequence() {
        let frame = SiteFrame::new(
            "smb",
            33,
            SiteEvent::Data {
                conn: 4,
                data: bytes(),
            },
        );
        let (header, raw) = site(frame.clone()).unwrap();
        assert_eq!(raw, bytes());
        assert_eq!(header["data"], "");
        assert_eq!(decode(header, raw), Some(MediaPayload::Site(frame)));
    }

    #[test]
    fn empty_eof_and_metadata_stay_json_and_cannot_smuggle_another_body() {
        let empty = FileFrame::new(
            "r",
            1,
            FileEvent::Chunk {
                req: 1,
                data: vec![],
                total: 0,
                eof: true,
            },
        );
        let (header, raw) = file(empty.clone()).unwrap();
        assert!(raw.is_empty());
        assert_eq!(decode(header, raw), Some(MediaPayload::File(empty)));
        let (header, raw) = file(FileFrame::new("r", 2, FileEvent::Ok { req: 1 })).unwrap();
        assert!(raw.is_empty());
        assert!(decode(header, vec![1]).is_none());
        let frame = SiteFrame::new(
            "r",
            3,
            SiteEvent::Data {
                conn: 5,
                data: vec![1],
            },
        );
        assert!(decode(serde_json::to_value(frame).unwrap(), vec![2]).is_none());
    }
}
