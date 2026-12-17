// Вход через Google для настольного приложения: браузер + ответ на 127.0.0.1 (OAuth loopback, PKCE).
use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleCode {
    code: String,
    redirect_uri: String,
}

fn param<'a>(query: &'a str, name: &str) -> Option<&'a str> {
    query.split('&').find_map(|p| p.strip_prefix(name)?.strip_prefix('='))
}

fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| s.get(i + 1..i + 3)).flatten();
        match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
            Some(v) => {
                out.push(v);
                i += 3;
            }
            None => {
                out.push(b[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn wait_code(listener: TcpListener, state: &str, timeout: Duration) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let end = Instant::now() + timeout;
    while Instant::now() < end {
        let Ok((mut stream, _)) = listener.accept() else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let mut buf = [0u8; 8192];
        let mut n = 0;
        while n < buf.len() && !buf[..n].windows(2).any(|w| w == b"\r\n") {
            match stream.read(&mut buf[n..]) {
                Ok(0) | Err(_) => break,
                Ok(read) => n += read,
            }
        }
        let request = String::from_utf8_lossy(&buf[..n]);
        let target = request.split_whitespace().nth(1).unwrap_or("");
        let query = target.split_once('?').map(|(_, q)| q).unwrap_or("");
        // Чужие запросы (favicon, сканеры) без нашего state пропускаем и ждём дальше.
        if param(query, "state") != Some(state) {
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            continue;
        }
        let _ = stream.write_all(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n<h2>Done. Return to Kotost.</h2>"
                .as_bytes(),
        );
        return param(query, "code").map(decode).ok_or_else(|| "Вход через Google отменён".to_string());
    }
    Err("Google не ответил, попробуй ещё раз".to_string())
}

#[tauri::command]
pub async fn google_authorize(auth_url: String, state: String) -> Result<GoogleCode, String> {
    if !auth_url.starts_with("https://accounts.google.com/") {
        return Err("Неверный адрес входа".into());
    }
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let redirect_uri = format!("http://127.0.0.1:{}", listener.local_addr().map_err(|e| e.to_string())?.port());
    let url = format!("{auth_url}&redirect_uri=http%3A%2F%2F127.0.0.1%3A{}", redirect_uri.rsplit(':').next().unwrap_or(""));
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())?;
    let code = tauri::async_runtime::spawn_blocking(move || wait_code(listener, &state, Duration::from_secs(180)))
        .await
        .map_err(|e| e.to_string())??;
    Ok(GoogleCode { code, redirect_uri })
}
