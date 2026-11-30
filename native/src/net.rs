use reqwest::blocking::{Client, Response};
use std::{
    io::Read,
    net::{IpAddr, ToSocketAddrs},
    time::{Duration, Instant},
};
use url::Url;

pub type Result<T> = std::result::Result<T, String>;
pub const TIMEOUT: Duration = Duration::from_secs(8);
pub const DESKTOP_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

pub fn valid_https(url: &Url) -> bool {
    url.scheme() == "https" && url.port().is_none() && valid_web(url)
}

pub fn valid_web(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && !url.host_str().unwrap_or_default().is_empty()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !matches!(
                (a, b, c),
                (0 | 10 | 127 | 224..=255, _, _)
                    | (100, 64..=127, _)
                    | (169, 254, _)
                    | (172, 16..=31, _)
                    | (192, 0, 0 | 2)
                    | (192, 168, _)
                    | (198, 18 | 19, _)
                    | (198, 51, 100)
                    | (203, 0, 113)
                    | (192, 88, 99)
            )
        }
        IpAddr::V6(ip) => {
            let [a, b, _, _, _, _, _, _] = ip.segments();
            a & 0xe000 == 0x2000
                && !matches!(
                    (a, b),
                    (0x2001, 0x0000..=0x01ff | 0x0db8) | (0x2002, _) | (0x3fff, _)
                )
        }
    }
}

pub fn get(url: &Url, range: Option<&str>) -> Result<Response> {
    if !valid_https(url) {
        return Err("URL HTTPS inválida".into());
    }
    get_until(url, range, None, Instant::now() + TIMEOUT)
}

pub fn playback(
    url: &Url,
    range: Option<&str>,
    referer: &str,
    deadline: Instant,
    permits: impl Fn(&Url) -> bool,
) -> Result<Response> {
    let mut url = url.clone();
    for hop in 0..=3 {
        if !permits(&url) {
            return Err("Destino fuera de alcance".into());
        }
        let response = get_until(&url, range, Some(referer), deadline)?;
        if !matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) || hop == 3 {
            return Ok(response);
        }
        let location = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .ok_or("Redirección sin Location válido")?;
        url = url.join(location).map_err(|err| err.to_string())?;
    }
    unreachable!()
}

fn remaining(deadline: Instant) -> Result<Duration> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|duration| !duration.is_zero())
        .ok_or_else(|| "Tiempo agotado".into())
}

fn get_until(
    url: &Url,
    range: Option<&str>,
    referer: Option<&str>,
    deadline: Instant,
) -> Result<Response> {
    if !valid_web(url) {
        return Err("URL HTTP(S) inválida".into());
    }
    let dns_timeout = remaining(deadline)?.min(Duration::from_secs(3));
    let host = url.host_str().ok_or("Host ausente")?;
    let port = url.port_or_known_default().ok_or("Puerto ausente")?;
    let dns_host = host.trim_matches(['[', ']']).to_owned();
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let _ = tx.send(
            (dns_host.as_str(), port)
                .to_socket_addrs()
                .map(|iter| iter.collect::<Vec<_>>()),
        );
    });
    let addresses = rx
        .recv_timeout(dns_timeout)
        .map_err(|_| "DNS sin respuesta")?
        .map_err(|_| "DNS sin respuesta")?;
    if addresses.is_empty() || addresses.iter().any(|addr| !public_ip(addr.ip())) {
        return Err("El dominio no resuelve solo a direcciones públicas".into());
    }
    let time = remaining(deadline)?;
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(time)
        .connect_timeout(time.min(Duration::from_secs(5)))
        .resolve_to_addrs(host, &addresses)
        .user_agent(referer.map_or("PuroFutbolNative/0.1", |_| DESKTOP_UA))
        .build()
        .map_err(|err| err.to_string())?;
    let mut request = client.get(url.clone());
    if let Some(referer) = referer {
        request = request
            .header(reqwest::header::REFERER, referer)
            .header("Sec-Fetch-Dest", "iframe")
            .header(reqwest::header::ACCEPT, "*/*");
    }
    if let Some(range) = range {
        request = request.header(reqwest::header::RANGE, range);
    }
    request.send().map_err(|err| err.without_url().to_string())
}

pub fn body(response: Response, limit: usize) -> Result<Vec<u8>> {
    let mut buffer = Vec::new();
    response
        .take(limit as u64 + 1)
        .read_to_end(&mut buffer)
        .map_err(|e| e.to_string())?;
    if buffer.len() > limit {
        return Err("Respuesta por encima del límite".into());
    }
    Ok(buffer)
}

pub fn text(url: &Url, limit: usize) -> Result<String> {
    let response = get(url, None)?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status().as_u16()));
    }
    String::from_utf8(body(response, limit)?).map_err(|_| "Respuesta sin UTF-8 válido".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_local_and_special_addresses() {
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "192.168.0.1",
            "169.254.169.254",
            "::1",
            "::ffff:192.168.0.1",
            "2001:db8::1",
        ] {
            assert!(!public_ip(ip.parse().unwrap()));
        }
        assert!(public_ip("8.8.8.8".parse().unwrap()));
    }
}
