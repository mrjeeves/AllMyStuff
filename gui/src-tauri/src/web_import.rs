//! User-initiated import of a public web app. No browser profile, proxies,
//! redirects, ambient credentials or second DNS lookup after validation.
use std::{net::IpAddr, time::Duration};

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, c, _] = v.octets();
            !matches!(
                (a, b, c),
                (0 | 10 | 127 | 224..=255, _, _)
                    | (100, 64..=127, _)
                    | (169, 254, _)
                    | (172, 16..=31, _)
                    | (192, 0, 0 | 2)
                    | (192, 168, _)
                    | (192, 88, 99)
                    | (198, 18 | 19, _)
                    | (198, 51, 100)
                    | (203, 0, 113)
            )
        }
        IpAddr::V6(v) => {
            let [a, b, ..] = v.segments();
            (0x2000..0x4000).contains(&a)
                && a != 0x2002
                && a != 0x3fff
                && !(a == 0x2001 && (b <= 0x1ff || b == 0xdb8))
        }
    }
}

#[tauri::command]
pub async fn web_import_asset(url: String, limit: usize) -> Result<tauri::ipc::Response, String> {
    tokio::time::timeout(Duration::from_secs(10), read_public(url, limit))
        .await
        .map_err(|_| "The website timed out.".to_owned())?
}

async fn read_public(url: String, limit: usize) -> Result<tauri::ipc::Response, String> {
    let invalid = "Use a public HTTPS address without credentials, parameters or fragments.";
    if url.len() > 2048
        || url.contains(['?', '#', '\\', '@'])
        || limit == 0
        || limit > 16 * 1024 * 1024
    {
        return Err(invalid.into());
    }
    let target = reqwest::Url::parse(&url).map_err(|_| invalid)?;
    let host = target.domain().ok_or(invalid)?;
    if target.scheme() != "https"
        || target.port().is_some()
        || !host.contains('.')
        || matches!(
            host.rsplit('.').next(),
            Some("localhost" | "lan" | "internal" | "home" | "arpa" | "local" | "")
        )
    {
        return Err(invalid.into());
    }
    let addresses: Vec<_> = tokio::net::lookup_host((host, 443))
        .await
        .map_err(|_| "Website unavailable.")?
        .collect();
    if addresses.is_empty() || addresses.iter().any(|address| !public(address.ip())) {
        return Err(invalid.into());
    }
    let client = reqwest::Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .resolve_to_addrs(host, &addresses)
        .build()
        .map_err(|_| invalid)?;
    let mut response = client
        .get(target)
        .send()
        .await
        .map_err(|_| "Website unavailable.")?;
    if response.status() != reqwest::StatusCode::OK {
        return Err("Use the final address of a publicly readable page.".into());
    }
    let large = "The web file exceeds the import limit.";
    if response.content_length().unwrap_or(0) > limit as u64 {
        return Err(large.into());
    }
    let mut bytes = Vec::new();
    while let Some(part) = response
        .chunk()
        .await
        .map_err(|_| "Download interrupted.")?
    {
        if bytes.len() + part.len() > limit {
            return Err(large.into());
        }
        bytes.extend_from_slice(&part);
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn web_import_is_public_only() {
        for ip in [
            "127.0.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "10.0.0.1",
            "172.31.0.1",
            "::1",
            "::ffff:10.0.0.1",
            "2002:7f00:1::1",
            "fd00::1",
            "fe80::1",
            "64:ff9b::1",
        ] {
            assert!(!public(ip.parse().unwrap()), "{ip}");
        }
        assert!(public("1.1.1.1".parse().unwrap()));
        assert!(public("2606:4700:4700::1111".parse().unwrap()));
    }
}
