//! Phone and iPad sync (docs/SYNC_PLAN.md): the PC's line to the owner's own Cloudflare Worker.
//! The webview can't reach the internet, so its requests come through here. The Worker's address
//! and this computer's key stay in `<app_local_data_dir>/sync.json`, never in the library folder
//! (which people copy and back up) and never in the webview.

use crate::error::{AppError, AppResult};
use crate::media::{guess_mime, short_suffix, with_library, ImportResult};
use crate::state::AppState;
use chrono::Datelike;
use designspace_core::media_naming::media_rel_path;
use designspace_core::path_safety::{self, PathSafetyError};
use futures_util::StreamExt;
use reqwest::redirect::Policy;
use reqwest::{Client, Method, Url};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// How long a transfer may stand still. A big video takes as long as it takes.
const STALL_TIMEOUT: Duration = Duration::from_secs(90);
/// The webview asks for pieces of a file, never for more than this at once.
const MAX_RANGE: u64 = 64 * 1024 * 1024;

/// The connection of one library, by library id in `sync.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct Connection {
    address: String,
    token: String,
    num: u32,
}

#[derive(Debug, Serialize)]
pub struct SyncStatus {
    pub address: String,
    pub num: u32,
}

fn client() -> AppResult<Client> {
    Ok(Client::builder()
        .redirect(Policy::none()) // the key must never follow a redirect to somewhere else
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(STALL_TIMEOUT)
        .user_agent("Designspace")
        .build()?)
}

/// What was typed or pasted → `https://host`. Plain http is only for a Worker on this computer.
fn clean_address(typed: &str) -> AppResult<String> {
    let bad = || AppError::new("bad_address", "That is not the address of a Worker");
    let typed = typed.trim();
    let with_scheme = if typed.contains("://") {
        typed.to_string()
    } else {
        format!("https://{typed}")
    };
    let url = Url::parse(&with_scheme).map_err(|_| bad())?;
    let host = url.host_str().ok_or_else(bad)?;
    let is_local = matches!(host, "localhost" | "127.0.0.1");
    let ok = url.scheme() == "https" || (url.scheme() == "http" && is_local);
    if !ok || !url.username().is_empty() || url.password().is_some() {
        return Err(bad());
    }
    if !is_local && !host.contains('.') {
        return Err(bad());
    }
    Ok(url.origin().ascii_serialization())
}

/// Only the Worker's own paths, on the Worker's own address.
fn target(address: &str, path: &str) -> AppResult<Url> {
    let allowed = ["/api/", "/_media/", "/_thumb/"];
    let bad = || AppError::new("bad_path", "Not a path of the Worker");
    if !allowed.iter().any(|p| path.starts_with(p)) || path.contains("..") {
        return Err(bad());
    }
    let url = Url::parse(&format!("{address}{path}")).map_err(|_| bad())?;
    if url.origin().ascii_serialization() != address {
        return Err(bad());
    }
    Ok(url)
}

fn config_path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_local_data_dir()?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join("sync.json"))
}

fn read_connections(path: &Path) -> BTreeMap<String, Connection> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn write_connections(path: &Path, all: &BTreeMap<String, Connection>) -> AppResult<()> {
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, serde_json::to_string_pretty(all)?)?;
    fs::rename(&temp, path)?;
    Ok(())
}

fn library_id(state: &State<'_, AppState>) -> AppResult<String> {
    let guard = state.library.lock().expect("library mutex poisoned");
    guard
        .as_ref()
        .map(|h| h.id.clone())
        .ok_or_else(|| AppError::new("no_library", "No library is open"))
}

fn connection(app: &AppHandle, state: &State<'_, AppState>) -> AppResult<Option<Connection>> {
    let id = library_id(state)?;
    Ok(read_connections(&config_path(app)?).remove(&id))
}

fn connected(app: &AppHandle, state: &State<'_, AppState>) -> AppResult<Connection> {
    connection(app, state)?.ok_or_else(|| AppError::new("not_connected", "Sync is not set up"))
}

#[tauri::command]
pub fn sync_status(app: AppHandle, state: State<'_, AppState>) -> AppResult<Option<SyncStatus>> {
    Ok(connection(&app, &state)?.map(|c| SyncStatus {
        address: c.address,
        num: c.num,
    }))
}

#[derive(Deserialize)]
struct SetupAnswer {
    num: u32,
    token: String,
}

#[derive(Deserialize)]
struct ErrorAnswer {
    error: String,
}

/// The Worker's own error code, or that there is no Designspace Worker at this address.
fn error_from(body: &[u8]) -> AppError {
    match serde_json::from_slice::<ErrorAnswer>(body) {
        Ok(answer) => AppError::new("worker", answer.error),
        Err(_) => AppError::new("worker", "not_a_worker"),
    }
}

async fn set_up(address: &str, setup_key: &str) -> AppResult<Connection> {
    let response = client()?
        .post(target(address, "/api/setup")?)
        .header("Content-Type", "application/json")
        .body(serde_json::json!({ "key": setup_key, "name": "PC" }).to_string())
        .send()
        .await?;
    let ok = response.status().is_success();
    let body = response.bytes().await?;
    if !ok {
        return Err(error_from(&body));
    }
    let answer: SetupAnswer = serde_json::from_slice(&body).map_err(|_| error_from(&body))?;
    Ok(Connection {
        address: address.to_string(),
        token: answer.token,
        num: answer.num,
    })
}

#[tauri::command]
pub async fn sync_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    address: String,
    setup_key: String,
) -> AppResult<SyncStatus> {
    let id = library_id(&state)?;
    let made = set_up(&clean_address(&address)?, setup_key.trim()).await?;
    let path = config_path(&app)?;
    let mut all = read_connections(&path);
    let status = SyncStatus {
        address: made.address.clone(),
        num: made.num,
    };
    all.insert(id, made);
    write_connections(&path, &all)?;
    Ok(status)
}

#[tauri::command]
pub fn sync_disconnect(app: AppHandle, state: State<'_, AppState>) -> AppResult<()> {
    let id = library_id(&state)?;
    let path = config_path(&app)?;
    let mut all = read_connections(&path);
    all.remove(&id);
    write_connections(&path, &all)
}

#[derive(Deserialize)]
struct RequestHead {
    method: String,
    path: String,
    #[serde(default)]
    headers: BTreeMap<String, String>,
}

#[derive(Serialize)]
struct ResponseHead {
    status: u16,
    headers: BTreeMap<String, String>,
}

/// Status and headers as JSON after their length (4 bytes, little-endian), then the body as is:
/// files go through without being turned into text.
fn pack(head: &ResponseHead, body: &[u8]) -> AppResult<Vec<u8>> {
    let head = serde_json::to_vec(head)?;
    let mut out = Vec::with_capacity(4 + head.len() + body.len());
    out.extend_from_slice(&(head.len() as u32).to_le_bytes());
    out.extend_from_slice(&head);
    out.extend_from_slice(body);
    Ok(out)
}

async fn send(connection: &Connection, head: RequestHead, body: Vec<u8>) -> AppResult<Vec<u8>> {
    let method = Method::from_bytes(head.method.as_bytes())
        .map_err(|_| AppError::new("bad_method", "Unknown method"))?;
    let mut request = client()?
        .request(method, target(&connection.address, &head.path)?)
        .bearer_auth(&connection.token);
    for (name, value) in &head.headers {
        if !name.eq_ignore_ascii_case("authorization") {
            request = request.header(name, value);
        }
    }
    if !body.is_empty() {
        request = request.body(body);
    }
    let response = request.send().await?;
    let head = ResponseHead {
        status: response.status().as_u16(),
        headers: response
            .headers()
            .iter()
            .filter(|(name, _)| name.as_str() != "set-cookie")
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_string())))
            .collect(),
    };
    pack(&head, &response.bytes().await?)
}

/// One request to the Worker. The body comes in raw; what to do with it is JSON in the `x-head`
/// header, percent-encoded because headers are plain ASCII.
#[tauri::command]
pub async fn sync_request(
    app: AppHandle,
    state: State<'_, AppState>,
    request: Request<'_>,
) -> AppResult<Response> {
    let bad = || AppError::new("bad_request", "Unreadable sync request");
    let encoded = request
        .headers()
        .get("x-head")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(bad)?;
    let decoded = percent_encoding::percent_decode_str(encoded)
        .decode_utf8()
        .map_err(|_| bad())?;
    let head: RequestHead = serde_json::from_str(&decoded).map_err(|_| bad())?;
    let body = match request.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(_) => Vec::new(),
    };
    let connection = connected(&app, &state)?;
    Ok(Response::new(send(&connection, head, body).await?))
}

/// Downloads an original next to where it will live, checks it, and only then gives it its name.
/// The Worker lets go of its copy after this, so nothing less than the exact file will do.
async fn download(connection: &Connection, hash: &str, to: &Path) -> AppResult<(u64, Vec<u8>)> {
    if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::new("bad_hash", "Not a SHA-256"));
    }
    let response = client()?
        .get(target(
            &connection.address,
            &format!("/api/originals/{hash}"),
        )?)
        .bearer_auth(&connection.token)
        .send()
        .await?;
    if !response.status().is_success() {
        return Err(error_from(&response.bytes().await?));
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    let part = to.with_file_name(format!("{hash}.part"));
    let result = write_checked(response, hash, &part).await;
    match result {
        Ok(done) => {
            fs::rename(&part, to)?;
            Ok(done)
        }
        Err(err) => {
            let _ = fs::remove_file(&part);
            Err(err)
        }
    }
}

async fn write_checked(
    response: reqwest::Response,
    hash: &str,
    part: &Path,
) -> AppResult<(u64, Vec<u8>)> {
    let mut file = fs::File::create(part)?;
    let mut hasher = Sha256::new();
    let mut size = 0u64;
    let mut start = Vec::new(); // the first bytes tell what kind of file it is
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        if start.len() < 8192 {
            start.extend_from_slice(&chunk[..chunk.len().min(8192)]);
        }
        hasher.update(&chunk);
        file.write_all(&chunk)?;
        size += chunk.len() as u64;
    }
    file.sync_all()?;
    let got: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if got != hash {
        return Err(AppError::new(
            "hash_mismatch",
            "The download is not complete",
        ));
    }
    Ok((size, start))
}

#[tauri::command]
pub async fn sync_pick_up(
    app: AppHandle,
    state: State<'_, AppState>,
    hash: String,
    name: String,
) -> AppResult<ImportResult> {
    let connection = connected(&app, &state)?;
    let root = with_library(&state, |_, root| Ok(root.to_path_buf()))?;
    let now = chrono::Utc::now();
    let rel_path = media_rel_path(now.year(), now.month(), &short_suffix(), &name);
    let (size, start) = download(&connection, &hash, &root.join(&rel_path)).await?;
    Ok(ImportResult {
        mime: guess_mime(&name, &start),
        rel_path,
        hash,
        size,
        duplicate_of: None,
    })
}

/// A file of the library, or `None` when it isn't there. Paths that point outside are refused.
fn library_file(root: &Path, rel_path: &str) -> AppResult<Option<PathBuf>> {
    match path_safety::resolve_existing(root, rel_path) {
        Ok(path) => Ok(path.is_file().then_some(path)),
        Err(PathSafetyError::NotFound) => Ok(None),
        Err(err) => Err(AppError::new("unsafe_path", err.to_string())),
    }
}

fn read_range(path: &Path, start: u64, end: u64) -> AppResult<Vec<u8>> {
    if end < start || end - start > MAX_RANGE {
        return Err(AppError::new("bad_range", "Too much at once"));
    }
    let mut file = fs::File::open(path)?;
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::with_capacity((end - start) as usize);
    file.take(end - start).read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// The size of an original, or `None` when it isn't in the library folder.
#[tauri::command]
pub fn media_size(state: State<'_, AppState>, rel_path: String) -> AppResult<Option<u64>> {
    with_library(&state, |_, root| {
        library_file(root, &rel_path)?
            .map(|p| Ok(fs::metadata(p)?.len()))
            .transpose()
    })
}

/// A piece of an original, for sending it and for making its lighter copy.
#[tauri::command]
pub async fn media_read_range(
    state: State<'_, AppState>,
    rel_path: String,
    start: u64,
    end: u64,
) -> AppResult<Response> {
    let path = with_library(&state, |_, root| library_file(root, &rel_path))?
        .ok_or_else(|| AppError::new("not_found", "The file is not in the library"))?;
    Ok(Response::new(read_range(&path, start, end)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::prelude::*;

    const HASH: &str = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"; // "hello"

    fn to(server: &MockServer) -> Connection {
        Connection {
            address: server.base_url(),
            token: "secret".into(),
            num: 2,
        }
    }

    #[test]
    fn cleans_what_people_paste() {
        for typed in [
            "designspace.me.workers.dev",
            " https://designspace.me.workers.dev/ ",
            "https://designspace.me.workers.dev/some/page?x=1",
        ] {
            assert_eq!(
                clean_address(typed).unwrap(),
                "https://designspace.me.workers.dev"
            );
        }
        assert_eq!(
            clean_address("http://127.0.0.1:8787").unwrap(),
            "http://127.0.0.1:8787"
        );
        for typed in [
            "",
            "hello",
            "http://example.com",
            "ftp://a.b",
            "https://user:pass@a.b",
        ] {
            assert!(clean_address(typed).is_err(), "{typed}");
        }
    }

    #[test]
    fn only_reaches_the_worker() {
        let address = "https://a.workers.dev";
        assert!(target(address, "/api/sync?epoch=x").is_ok());
        for path in [
            "",
            "/",
            "@evil.com/api/",
            "/api/../x",
            "https://evil.com/api/",
        ] {
            assert!(target(address, path).is_err(), "{path}");
        }
    }

    #[tokio::test]
    async fn connects_with_the_setup_key() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(POST)
                    .path("/api/setup")
                    .body_includes("\"key\":\"right\"");
                then.status(200).body(r#"{"id":"x","num":3,"token":"abc"}"#);
            })
            .await;
        server
            .mock_async(|when, then| {
                when.method(POST)
                    .path("/api/setup")
                    .body_includes("\"key\":\"wrong\"");
                then.status(403).body(r#"{"error":"wrong_setup_key"}"#);
            })
            .await;
        let made = set_up(&server.base_url(), "right").await.unwrap();
        assert_eq!((made.token.as_str(), made.num), ("abc", 3));
        let err = set_up(&server.base_url(), "wrong").await.unwrap_err();
        assert_eq!(err.message, "wrong_setup_key");
        let err = set_up(&server.base_url(), "no such mock")
            .await
            .unwrap_err();
        assert_eq!(err.message, "not_a_worker");
    }

    #[tokio::test]
    async fn passes_requests_on_with_the_key() {
        let server = MockServer::start_async().await;
        let mock = server
            .mock_async(|when, then| {
                when.method(PUT)
                    .path("/api/files/x")
                    .header("authorization", "Bearer secret")
                    .header("x-size", "5")
                    .body("hello");
                then.status(507).header("x-seq", "9").body("full");
            })
            .await;
        let head = RequestHead {
            method: "PUT".into(),
            path: "/api/files/x".into(),
            headers: BTreeMap::from([
                ("X-Size".into(), "5".into()),
                ("Authorization".into(), "Bearer other".into()),
            ]),
        };
        let out = send(&to(&server), head, b"hello".to_vec()).await.unwrap();
        mock.assert_async().await;
        let length = u32::from_le_bytes(out[..4].try_into().unwrap()) as usize;
        let head: serde_json::Value = serde_json::from_slice(&out[4..4 + length]).unwrap();
        assert_eq!(head["status"], 507);
        assert_eq!(head["headers"]["x-seq"], "9");
        assert_eq!(&out[4 + length..], b"full");
    }

    #[tokio::test]
    async fn keeps_a_download_only_when_it_is_exactly_the_file() {
        let server = MockServer::start_async().await;
        let good = server
            .mock_async(|when, then| {
                when.path(format!("/api/originals/{HASH}"));
                then.status(200).body("hello");
            })
            .await;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("media/2026/12/a.txt");
        let (size, start) = download(&to(&server), HASH, &path).await.unwrap();
        assert_eq!((size, start.as_slice()), (5, b"hello".as_slice()));
        assert_eq!(fs::read(&path).unwrap(), b"hello");
        good.delete_async().await;

        server
            .mock_async(|when, then| {
                when.path(format!("/api/originals/{HASH}"));
                then.status(200).body("hell");
            })
            .await;
        let other = dir.path().join("media/2026/12/b.txt");
        let err = download(&to(&server), HASH, &other).await.unwrap_err();
        assert_eq!(err.code, "hash_mismatch");
        let left: Vec<_> = fs::read_dir(path.parent().unwrap()).unwrap().collect();
        assert_eq!(left.len(), 1, "no half files stay behind");
    }

    #[test]
    fn reads_pieces_of_a_file() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.bin"), b"0123456789").unwrap();
        let path = library_file(dir.path(), "a.bin").unwrap().unwrap();
        assert_eq!(read_range(&path, 2, 5).unwrap(), b"234");
        assert_eq!(read_range(&path, 8, 20).unwrap(), b"89");
        assert!(read_range(&path, 5, 2).is_err());
        assert!(library_file(dir.path(), "none.bin").unwrap().is_none());
        assert!(library_file(dir.path(), "../a.bin").is_err());
    }

    #[test]
    fn remembers_a_connection_per_library() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sync.json");
        assert!(read_connections(&path).is_empty());
        let one = Connection {
            address: "https://a.b".into(),
            token: "t".into(),
            num: 1,
        };
        write_connections(&path, &BTreeMap::from([("lib".to_string(), one.clone())])).unwrap();
        assert_eq!(read_connections(&path).get("lib"), Some(&one));
    }
}
