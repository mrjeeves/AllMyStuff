//! An additional layer around already PIN-encrypted records. Only this GUI
//! user's OS credential store ever holds the device wrapping key.
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM},
    rand::{SecureRandom, SystemRandom},
};
use zeroize::Zeroizing;

const ERR: &str = "Unlock the system credential store to use Fleet Authenticator.";
const INVALID: &str = "This device could not open its protected authenticator data.";

#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
fn device_key(create: bool) -> Result<Zeroizing<Vec<u8>>, &'static str> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().map_err(|_| ERR)?;
    let entry = keyring::Entry::new("works.allmystuff.fleet-authenticator", "device-v1")
        .map_err(|_| ERR)?;
    let secret = match entry.get_secret() {
        Ok(v) => Zeroizing::new(v),
        Err(keyring::Error::NoEntry) if create => {
            let mut bytes = Zeroizing::new(vec![0u8; 32]);
            SystemRandom::new().fill(&mut bytes).map_err(|_| ERR)?;
            entry.set_secret(&bytes).map_err(|_| ERR)?;
            let saved = Zeroizing::new(entry.get_secret().map_err(|_| ERR)?);
            if saved != bytes {
                return Err(ERR);
            }
            saved
        }
        _ => return Err(ERR),
    };
    if secret.len() != 32 {
        return Err(ERR);
    }
    Ok(secret)
}
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
fn device_key(_create: bool) -> Result<Zeroizing<Vec<u8>>, &'static str> {
    Err(ERR)
}

fn protect(secret: &[u8], slot: &str, value: &str, seal: bool) -> Result<String, &'static str> {
    let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, secret).map_err(|_| INVALID)?);
    let aad = Aad::from(slot.as_bytes());
    if seal {
        let mut iv = [0u8; 12];
        SystemRandom::new().fill(&mut iv).map_err(|_| INVALID)?;
        let mut data = value.as_bytes().to_vec();
        key.seal_in_place_append_tag(Nonce::assume_unique_for_key(iv), aad, &mut data)
            .map_err(|_| INVALID)?;
        Ok(STANDARD.encode([iv.as_slice(), &data].concat()))
    } else {
        let mut bytes = STANDARD.decode(value).map_err(|_| INVALID)?;
        if bytes.len() < 28 {
            return Err(INVALID);
        }
        let (iv, data) = bytes.split_at_mut(12);
        let nonce = Nonce::try_assume_unique_for_key(iv).map_err(|_| INVALID)?;
        let plain = key.open_in_place(nonce, aad, data).map_err(|_| INVALID)?;
        String::from_utf8(plain.to_vec()).map_err(|_| INVALID)
    }
}

#[tauri::command]
pub async fn credential_wrap(slot: String, value: String, seal: bool) -> Result<String, String> {
    if !slot.starts_with("ams.owner.v1.") || slot.len() > 600 || value.len() > 8192 {
        return Err(INVALID.into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let key = device_key(seal)?;
        protect(&key, &slot, &value, seal)
    })
    .await
    .map_err(|_| ERR.to_string())?
    .map_err(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encrypted_records_are_device_and_slot_bound() {
        let key = [7; 32];
        let encrypted = protect(&key, "slot", "test", true).unwrap();
        assert_eq!(protect(&key, "slot", &encrypted, false).unwrap(), "test");
        assert!(protect(&key, "other", &encrypted, false).is_err());
        assert!(protect(&[9; 32], "slot", &encrypted, false).is_err());
        assert!(protect(&key, "slot", "broken", false).is_err());
    }
}
