//! Encrypt the dedicated attachment download stream. Each fetch requests
//! a fresh key inside a signed hybrid envelope bound to its route + request.
//! No keys or unverified file paths cross the GUI bridge.
use super::*;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use sha2::{Digest, Sha256};

pub(in crate::mesh) struct Stream {
    secret: LessSafeKey,
    index: u64,
    expected: Option<(u64, String)>,
    hash: Sha256,
}
impl Stream {
    fn new(key: &[u8; 32], expected: Option<(u64, String)>) -> Self {
        Self {
            secret: LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key).expect("32 byte key")),
            index: 0,
            expected,
            hash: Sha256::new(),
        }
    }
    fn aad(&mut self, total: u64, eof: bool) -> Aad<[u8; 17]> {
        let mut data = [0u8; 17];
        data[..8].copy_from_slice(&self.index.to_be_bytes());
        data[8..16].copy_from_slice(&total.to_be_bytes());
        data[16] = u8::from(eof);
        self.index += 1;
        Aad::from(data)
    }
    pub(in crate::mesh) fn seal(&mut self, data: &mut Vec<u8>, total: u64, eof: bool) -> bool {
        let aad = self.aad(total, eof);
        let nonce = rand::random::<[u8; 12]>();
        if self
            .secret
            .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), aad, data)
            .is_err()
        {
            return false;
        }
        data.extend(nonce);
        true
    }
    pub(in crate::mesh) fn decrypt(
        &mut self,
        bytes: &[u8],
        total: u64,
        eof: bool,
    ) -> std::io::Result<Vec<u8>> {
        let bad = || {
            std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "Attachment failed authentication",
            )
        };
        let (size, _) = self.expected.as_ref().ok_or_else(bad)?;
        if bytes.len() < 28 || total != *size {
            return Err(bad());
        }
        let (cipher, nonce) = bytes.split_at(bytes.len() - 12);
        let mut data = cipher.to_vec();
        let aad = self.aad(total, eof);
        let n = self
            .secret
            .open_in_place(
                Nonce::try_assume_unique_for_key(nonce).map_err(|_| bad())?,
                aad,
                &mut data,
            )
            .map_err(|_| bad())?
            .len();
        data.truncate(n);
        self.hash.update(&data);
        if eof && format!("{:x}", self.hash.clone().finalize()) != self.expected.as_ref().unwrap().1
        {
            return Err(bad());
        }
        Ok(data)
    }
}

pub(super) fn fetch_token(
    db: &Connection,
    book: &Book,
    peer: &str,
    route: &str,
    req: u64,
    line: &Line,
    forwarded: bool,
) -> anyhow::Result<(String, Stream)> {
    let file = line
        .attachment
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("Missing attachment"))?;
    anyhow::ensure!(
        book.peers.contains_key(peer) && secure::signing(db, book, peer)?.is_some(),
        "Update the sending device for encrypted downloads"
    );
    let key = rand::random::<[u8; 32]>();
    let packet = secure::seal(
        db,
        book,
        peer,
        &format!("attachment/{route}/{req}"),
        &Wire::Fetch {
            id: line.id.clone(),
            key,
            origin: forwarded.then(|| line.author.clone()),
        },
    )?;
    Ok((
        format!("chat:{}", serde_json::to_string(&packet)?),
        Stream::new(&key, Some((file.size, file.sha256.clone()))),
    ))
}

impl Mesh {
    pub(in crate::mesh) fn prepare_chat_download(
        &self,
        route: &str,
        from: &str,
        req: u64,
        id: &str,
    ) -> Result<String, String> {
        // The preview flag is local. Peers still receive an ordinary encrypted
        // Fetch for the original message ID, including on older versions.
        let preview = id.strip_prefix("preview:");
        let id = preview.unwrap_or(id);
        let b = self.chat_book()?;
        let peer = pubkey_part(from);
        let (file, request, stream) = self.chat.with(|db| {
            let line = attachments::transferable(db, &b, id)?
                .ok_or_else(|| anyhow::anyhow!("This attachment is no longer available"))?;
            let (request, stream) = fetch_token(db, &b, peer, route, req, &line, false)?;
            Ok((line.attachment.unwrap(), request, stream))
        })?;
        let mut downloads = self.downloads.lock();
        if preview.is_some() {
            let dest = attachments::photo_path(&b, id, &file)?;
            if downloads.contains_key(&(route.into(), req))
                || downloads.values().any(|sink| sink.completed_path == dest)
            {
                return Err("This download is already running".into());
            }
            downloads.insert((route.into(), req), attachments::create_preview_sink(dest)?);
        }
        let sink = downloads
            .get_mut(&(route.into(), req))
            .ok_or("Register the Chat download first")?;
        sink.chat_stream = Some(stream);
        Ok(request)
    }

    pub(super) fn read_fetch(
        &self,
        route: &str,
        from: &str,
        req: u64,
        token: &str,
    ) -> Option<(String, Stream, Option<String>)> {
        if token.len() > 10000 {
            return None;
        }
        let b = self.chat_book().ok()?;
        let peer = pubkey_part(from);
        if !b.peers.contains_key(peer) {
            return None;
        }
        let secure::Packet::SealedV2 {
            enc,
            body,
            signature,
        } = serde_json::from_str(token).ok()?
        else {
            return None;
        };
        let Wire::Fetch { id, key, origin } = self
            .chat
            .with(|db| {
                secure::open(
                    db,
                    &b,
                    peer,
                    &format!("attachment/{route}/{req}"),
                    &enc,
                    &body,
                    &signature,
                )
            })
            .ok()?
        else {
            return None;
        };
        Some((id, Stream::new(&key, None), origin))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preview_cache_only_publishes_authenticated_complete_originals() {
        let temp = tempfile::tempdir().unwrap();
        let mesh = Mesh::new(
            Arc::new(ControlClient::new().unwrap()),
            Arc::new(crate::mesh::tests::NoopSink),
        );
        for valid in [false, true] {
            let path = temp.path().join("preview/photo.png");
            let key = [42; 32];
            let mut sink = attachments::create_preview_sink(path.clone()).unwrap();
            let mut sender = Stream::new(&key, None);
            sink.chat_stream = Some(Stream::new(
                &key,
                Some((6, format!("{:x}", Sha256::digest(b"abcdef")))),
            ));
            mesh.downloads.lock().insert(("test".into(), 1), sink);
            let mut chunk = |plaintext: &[u8], eof: bool| {
                let mut data = plaintext.to_vec();
                assert!(sender.seal(&mut data, 6, eof));
                assert!(mesh.feed_download(
                    "test",
                    1,
                    &FileEvent::Chunk {
                        req: 1,
                        data,
                        total: 6,
                        eof
                    }
                ));
            };
            chunk(b"abc", false);
            assert!(!path.exists());
            chunk(if valid { b"def" } else { b"xxx" }, true);
            assert!(!path.with_file_name(".allmystuff.part").exists());
            assert_eq!(path.exists(), valid);
            if valid {
                assert_eq!(std::fs::read(path).unwrap(), b"abcdef");
            }
        }
    }

    #[test]
    fn chunks_bind_order_size_ending_and_digest() {
        let key = [4; 32];
        let mut sender = Stream::new(&key, None);
        let decrypt = || Stream::new(&key, Some((6, format!("{:x}", Sha256::digest(b"abcdef")))));
        let (mut first, mut end) = (b"abc".to_vec(), b"def".to_vec());
        assert!(sender.seal(&mut first, 6, false));
        assert!(sender.seal(&mut end, 6, true));
        assert!(decrypt().decrypt(&end, 6, true).is_err());
        assert!(decrypt().decrypt(&first, 7, false).is_err());
        assert!(decrypt().decrypt(&first, 6, true).is_err());
        let mut reader = decrypt();
        assert_eq!(reader.decrypt(&first, 6, false).unwrap(), b"abc");
        assert_eq!(reader.decrypt(&end, 6, true).unwrap(), b"def");
        first[0] ^= 1;
        assert!(decrypt().decrypt(&first, 6, false).is_err());
    }
}
