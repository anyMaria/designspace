//! Files from links: a direct download, or a page (Instagram, …) handed to JDownloader on this PC.
//!
//! JDownloader is reached through the owner's MyJDownloader account (`myjd.rs`). It runs on this
//! PC, so its files can be picked up from disk: each link gets a folder of its own under
//! `<app_local_data_dir>/downloads/<job>`; what arrives there is copied into the library and the
//! folder is removed. Nothing here runs without the owner adding a link first.

use crate::error::{AppError, AppResult};
use crate::media::{find_duplicate, guess_mime, is_supported, short_suffix, with_library};
use crate::media::{ImportResult, IMAGE_EXTENSIONS};
use crate::myjd::{Account, Device, JdSession, MyJd};
use crate::state::AppState;
use chrono::Datelike;
use designspace_core::media_naming::media_rel_path;
use futures_util::StreamExt;
use reqwest::redirect::Policy;
use reqwest::{Client, Url};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// How long a download may stand still. A big video takes as long as it takes.
const STALL_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedFile {
    pub name: String,
    #[serde(flatten)]
    pub file: ImportResult,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Progress {
    pub loaded: u64,
    /// 0 when the site doesn't say.
    pub total: u64,
}

/// `<app_local_data_dir>/downloads/<job>`. A job is a ULID, so it can't point anywhere else.
fn job_dir(app: &AppHandle, job: &str) -> AppResult<PathBuf> {
    check_job(job)?;
    Ok(app.path().app_local_data_dir()?.join("downloads").join(job))
}

fn check_job(job: &str) -> AppResult<()> {
    if job.len() == 26 && job.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Ok(());
    }
    Err(AppError::new("bad_job", "Not a download"))
}

fn hash_file(path: &Path) -> AppResult<(String, u64, Vec<u8>)> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut start = Vec::new(); // the first bytes tell what kind of file it is
    let mut size = 0u64;
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        if start.is_empty() {
            start.extend_from_slice(&buffer[..read.min(8192)]);
        }
        hasher.update(&buffer[..read]);
        size += read as u64;
    }
    let hash = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok((hash, size, start))
}

/// Copies a finished download into the library without reading it into memory. The database is
/// only held for the duplicate check, so the app stays usable during a big copy.
fn bring_in(state: &State<'_, AppState>, path: &Path, name: &str) -> AppResult<DownloadedFile> {
    let (hash, size, start) = hash_file(path)?;
    let mime = guess_mime(name, &start);
    let (root, duplicate) = with_library(state, |conn, root| {
        Ok((root.to_path_buf(), find_duplicate(conn, &hash)?))
    })?;
    let (rel_path, duplicate_of) = match duplicate {
        Some((id, rel_path)) => (rel_path, Some(id)),
        None => {
            let now = chrono::Utc::now();
            let rel_path = media_rel_path(now.year(), now.month(), &short_suffix(), name);
            let to = root.join(&rel_path);
            if let Some(parent) = to.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(path, &to)?;
            (rel_path, None)
        }
    };
    Ok(DownloadedFile {
        name: name.to_string(),
        file: ImportResult {
            rel_path,
            hash,
            size,
            mime,
            duplicate_of,
        },
    })
}

// ---------------------------------------------------------------------------------------------
// Direct downloads

fn extension_for(content_type: &str) -> Option<&'static str> {
    Some(match content_type {
        "video/mp4" => "mp4",
        "video/x-m4v" => "m4v",
        "video/quicktime" => "mov",
        "video/webm" => "webm",
        "application/pdf" => "pdf",
        "image/jpeg" => "jpg",
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        _ => return None,
    })
}

/// The file's name from its address, with an extension that fits what the site sent. `None` when
/// it isn't a file the library can hold, such as a web page.
fn file_name(url: &Url, content_type: &str) -> Option<String> {
    let last = url
        .path_segments()
        .and_then(|mut s| s.next_back())
        .unwrap_or("");
    let last = percent_encoding::percent_decode_str(last)
        .decode_utf8_lossy()
        .replace(['/', '\\'], "-");
    let essence = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if let Some(ext) = extension_for(&essence) {
        if is_supported(Path::new(&last)) {
            return Some(last);
        }
        let stem = if last.is_empty() { "download" } else { &last };
        return Some(format!("{stem}.{ext}"));
    }
    // Some servers don't say what they send: then the address has to.
    let unsaid = matches!(
        essence.as_str(),
        "" | "application/octet-stream" | "binary/octet-stream"
    );
    (unsaid && is_supported(Path::new(&last))).then_some(last)
}

async fn download_to(
    dir: &Path,
    url: &str,
    progress: impl Fn(Progress),
) -> AppResult<(PathBuf, String)> {
    let parsed = Url::parse(url).map_err(|e| AppError::new("invalid_url", e.to_string()))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AppError::new("unsupported_scheme", "Only web addresses"));
    }
    let response = Client::builder()
        .redirect(Policy::limited(5))
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(STALL_TIMEOUT)
        .user_agent(USER_AGENT)
        .build()?
        .get(parsed)
        .send()
        .await?
        .error_for_status()?;
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let name = file_name(response.url(), content_type)
        .ok_or_else(|| AppError::new("not_a_file", "This link is a page, not a file"))?;
    let too_large = || AppError::new("too_large", "This file is larger than 4 GB");
    let total = response.content_length().unwrap_or(0);
    if total > MAX_FILE_BYTES {
        return Err(too_large());
    }
    fs::create_dir_all(dir)?;
    let path = dir.join("file");
    let mut file = fs::File::create(&path)?;
    let mut loaded = 0u64;
    let mut told = 0u64;
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        file.write_all(&chunk)?;
        loaded += chunk.len() as u64;
        if loaded > MAX_FILE_BYTES {
            return Err(too_large());
        }
        if loaded - told > 512 * 1024 {
            told = loaded;
            progress(Progress { loaded, total });
        }
    }
    if total > 0 && loaded != total {
        return Err(AppError::new("incomplete", "The download stopped early"));
    }
    file.sync_all()?;
    Ok((path, name))
}

#[tauri::command]
pub async fn net_download_file(
    app: AppHandle,
    state: State<'_, AppState>,
    job: String,
    url: String,
    on_progress: Channel<Progress>,
) -> AppResult<DownloadedFile> {
    let dir = job_dir(&app, &job)?;
    let result = match download_to(&dir, &url, |p| {
        let _ = on_progress.send(p);
    })
    .await
    {
        Ok((path, name)) => bring_in(&state, &path, &name),
        Err(err) => Err(err),
    };
    let _ = fs::remove_dir_all(&dir);
    result
}

// ---------------------------------------------------------------------------------------------
// JDownloader

struct JDownloader<'a>(MyJd<'a>);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct JdStatus {
    /// `searching` (reading pages), `found` (waiting to start), `offline` (only things that can't be
    /// had), `downloading`, `finished`, or `empty` (nothing there, or nothing yet).
    phase: &'static str,
    #[serde(flatten)]
    progress: Progress,
    /// JDownloader is still reading pages, of this link or of another.
    collecting: bool,
    /// What JDownloader itself says about it, such as that an account is needed.
    note: Option<String>,
    /// What the author wrote with the post, where JDownloader reads it.
    caption: Option<String>,
}

/// What tells a post from all others: the last part of its address, or a YouTube video's `v`.
fn post_id(url: &Url) -> Option<String> {
    let video = url.query_pairs().find(|(name, _)| name == "v");
    let id = match video {
        Some((_, id)) => id.into_owned(),
        None => url
            .path_segments()?
            .rfind(|part| !part.is_empty())?
            .to_string(),
    };
    (id.len() >= 5).then_some(id)
}

/// JDownloader's `saveTo` uses this system's separators; the job's name is in it either way.
fn of_job<'a>(packages: &'a Value, job: &str) -> Vec<&'a Value> {
    packages
        .as_array()
        .map(|all| {
            all.iter()
                .filter(|p| p["saveTo"].as_str().is_some_and(|s| s.contains(job)))
                .collect()
        })
        .unwrap_or_default()
}

fn ids(packages: &[&Value]) -> Vec<String> {
    packages
        .iter()
        .filter_map(|p| p["uuid"].as_i64())
        .map(|id| id.to_string())
        .collect()
}

/// `links`: what is inside the downloads that are not finished.
fn status_of(
    grabbed: &[&Value],
    downloads: &[&Value],
    links: &[&Value],
    collecting: bool,
) -> JdStatus {
    let sum = |list: &[&Value], field: &str| list.iter().filter_map(|p| p[field].as_u64()).sum();
    let text = |p: &Value, field: &str| {
        let text = p[field].as_str().map(str::trim).unwrap_or("");
        (!text.is_empty()).then(|| text.to_string())
    };
    let finished = |p: &&Value| p["finished"].as_bool() == Some(true);
    // A video comes with subtitles, sound and a preview picture. Nobody waits for those, and one of
    // them failing is no reason to do without the video.
    let names = links.iter().filter_map(|l| l["name"].as_str());
    let kept = pick_files(names.map(PathBuf::from).collect());
    let missing: Vec<&&Value> = links
        .iter()
        .filter(|l| !finished(l))
        .filter(|l| {
            l["name"]
                .as_str()
                .is_some_and(|name| kept.iter().any(|k| k == Path::new(name)))
        })
        .collect();
    let given_up = |l: &&&Value| l["skipped"].as_bool() == Some(true);
    // Links of one page can move over one after the other: done means none is left behind.
    let phase = if !grabbed.is_empty() {
        let all: u64 = sum(grabbed, "childCount");
        let gone: u64 = sum(grabbed, "offlineCount");
        if downloads.is_empty() && all > 0 && gone == all {
            "offline"
        } else {
            "found"
        }
    } else if downloads.is_empty() {
        if collecting {
            "searching"
        } else {
            "empty"
        }
    } else if downloads.iter().all(finished) || (!kept.is_empty() && missing.is_empty()) {
        "finished"
    } else if !missing.is_empty() && missing.iter().all(given_up) {
        "offline"
    } else {
        "downloading"
    };
    JdStatus {
        phase,
        progress: Progress {
            loaded: sum(downloads, "bytesLoaded"),
            total: sum(downloads, "bytesTotal"),
        },
        collecting,
        note: missing.iter().find_map(|l| text(l, "status")).or_else(|| {
            downloads
                .iter()
                .find(|p| !finished(p))
                .and_then(|p| text(p, "status"))
        }),
        caption: downloads.iter().find_map(|p| text(p, "comment")),
    }
}

impl JDownloader<'_> {
    async fn call(&self, path: &str, params: &[Value]) -> AppResult<Value> {
        self.0.call(path, params).await
    }

    async fn add(&self, url: &str, job: &str, folder: &Path) -> AppResult<()> {
        let query = json!({
            "links": url,
            "packageName": format!("Designspace {job}"),
            "destinationFolder": folder.to_string_lossy(),
            "autostart": true,
            "overwritePackagizerRules": true,
        });
        self.call("/linkgrabberv2/addLinks", &[query]).await?;
        Ok(())
    }

    /// What is asked for as `availableOfflineCount` comes back as `offlineCount`.
    async fn grabbed(&self) -> AppResult<Value> {
        let query = json!({
            "saveTo": true, "childCount": true, "availableOfflineCount": true,
            "maxResults": -1, "startAt": 0,
        });
        self.call("/linkgrabberv2/queryPackages", &[query]).await
    }

    async fn found(&self, job: &str) -> AppResult<Vec<String>> {
        Ok(ids(&of_job(&self.grabbed().await?, job)))
    }

    async fn downloads(&self) -> AppResult<Value> {
        let query = json!({
            "saveTo": true, "bytesLoaded": true, "bytesTotal": true, "finished": true,
            "status": true, "comment": true, "maxResults": -1, "startAt": 0,
        });
        self.call("/downloadsV2/queryPackages", &[query]).await
    }

    /// The files of these downloads, one by one.
    async fn inside(&self, packages: &[i64]) -> AppResult<Value> {
        let query = json!({
            "packageUUIDs": packages, "finished": true, "skipped": true, "status": true,
            "maxResults": -1, "startAt": 0,
        });
        self.call("/downloadsV2/queryLinks", &[query]).await
    }

    /// How far each job is. One question for all of them: with a list of links, asking for each
    /// would be more than the service takes.
    async fn statuses(&self, jobs: &[String]) -> AppResult<HashMap<String, JdStatus>> {
        // In this order, so what moves from one list to the other meanwhile is not missed.
        let collecting = self
            .call("/linkgrabberv2/isCollecting", &[])
            .await?
            .as_bool()
            == Some(true);
        let grabbed = self.grabbed().await?;
        let downloads = self.downloads().await?;
        let unfinished: Vec<i64> = jobs
            .iter()
            .flat_map(|job| of_job(&downloads, job))
            .filter(|p| p["finished"].as_bool() != Some(true))
            .filter_map(|p| p["uuid"].as_i64())
            .collect();
        let links = if unfinished.is_empty() {
            Value::Null
        } else {
            self.inside(&unfinished).await?
        };
        Ok(jobs
            .iter()
            .map(|job| {
                let downloads = of_job(&downloads, job);
                let links: Vec<&Value> = links
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|l| downloads.iter().any(|p| p["uuid"] == l["packageUUID"]))
                    .collect();
                let status = status_of(&of_job(&grabbed, job), &downloads, &links, collecting);
                (job.clone(), status)
            })
            .collect())
    }

    /// JDownloader leaves out a link that it has already, and it has every link that was copied
    /// while it watches the clipboard. Then that one becomes the job's.
    async fn adopt(&self, url: &Url, job: &str, folder: &Path) -> AppResult<bool> {
        let Some(id) = post_id(url) else {
            return Ok(false);
        };
        let query = json!({ "url": true, "maxResults": -1, "startAt": 0 });
        let links = self.call("/linkgrabberv2/queryLinks", &[query]).await?;
        let mine: Vec<i64> = links
            .as_array()
            .into_iter()
            .flatten()
            .filter(|link| link["url"].as_str().is_some_and(|u| u.contains(&id)))
            .filter_map(|link| link["uuid"].as_i64())
            .collect();
        if mine.is_empty() {
            return Ok(false);
        }
        self.call(
            "/linkgrabberv2/movetoNewPackage",
            &[
                json!(mine),
                json!([]),
                json!(format!("Designspace {job}")),
                json!(folder.to_string_lossy()),
            ],
        )
        .await?;
        self.start(job).await?;
        Ok(true)
    }

    /// For when JDownloader is set to keep new links waiting.
    async fn start(&self, job: &str) -> AppResult<()> {
        let found = self.found(job).await?;
        if !found.is_empty() {
            self.call(
                "/linkgrabberv2/moveToDownloadlist",
                &[json!([]), json!(found)],
            )
            .await?;
        }
        self.call("/downloadcontroller/start", &[]).await?;
        Ok(())
    }

    /// Takes the job off JDownloader's lists. Nothing else in them is touched.
    async fn forget(&self, job: &str) -> AppResult<()> {
        let found = self.found(job).await?;
        if !found.is_empty() {
            self.call("/linkgrabberv2/removeLinks", &[json!([]), json!(found)])
                .await?;
        }
        let all = self.downloads().await?;
        let mine = ids(&of_job(&all, job));
        if !mine.is_empty() {
            self.call("/downloadsV2/removeLinks", &[json!([]), json!(mine)])
                .await?;
        }
        Ok(())
    }
}

/// Which of the downloaded files belong in the library: the videos and pictures of a post, without
/// the sound, subtitles and preview picture that can come with a video. In the order of their names.
fn pick_files(mut paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let extension = |p: &Path| {
        p.extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase()
    };
    let is_image = |p: &Path| IMAGE_EXTENSIONS.contains(&extension(p).as_str());
    // "Title (1080p).mp4" and "Title (HQ).jpg" are the same thing.
    let name = |p: &Path| {
        let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        stem.rsplit_once(" (")
            .map_or(stem, |(start, _)| start)
            .to_string()
    };
    paths.retain(|p| is_supported(p));
    paths.sort();
    let videos: HashSet<String> = paths
        .iter()
        .filter(|p| !is_image(p))
        .map(|p| name(p))
        .collect();
    paths.retain(|p| !is_image(p) || !videos.contains(&name(p)));
    paths
}

/// Pages have small pictures of their own: the site's icon, buttons, faces. The pictures of a post
/// are never this small.
const SMALLEST_PICTURE: usize = 320;

/// JDownloader takes a page it doesn't know apart, and then comes back with its icons.
fn is_page_icon(path: &Path) -> bool {
    let extension = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    match extension.to_ascii_lowercase().as_str() {
        "svg" | "ico" => true,
        ext if IMAGE_EXTENSIONS.contains(&ext) => {
            imagesize::size(path).is_ok_and(|s| s.width.max(s.height) < SMALLEST_PICTURE)
        }
        _ => false,
    }
}

fn files_in(dir: &Path) -> AppResult<Vec<PathBuf>> {
    let mut out = Vec::new();
    let mut open = vec![dir.to_path_buf()];
    while let Some(dir) = open.pop() {
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_dir() {
                open.push(entry.path());
            } else if kind.is_file() {
                out.push(entry.path());
            }
        }
    }
    Ok(out)
}

/// What Settings shows about the account.
#[derive(Debug, Serialize)]
pub struct JdAccount {
    email: String,
    device: Option<Device>,
    devices: Vec<Device>,
}

fn signed_in<'a>(app: &AppHandle, session: &'a JdSession) -> AppResult<JDownloader<'a>> {
    let account = Account::load(app)?
        .ok_or_else(|| AppError::new("jd_sign_in", "Not signed in to MyJDownloader"))?;
    Ok(JDownloader(MyJd::new(account, session)))
}

/// Who is signed in, without asking the service.
#[tauri::command]
pub fn jd_account(app: AppHandle) -> AppResult<Option<JdAccount>> {
    Ok(Account::load(&app)?.map(|a| JdAccount {
        email: a.email,
        devices: a.device.iter().cloned().collect(),
        device: a.device,
    }))
}

/// Signs in, and takes the first JDownloader of the account until the owner picks another.
#[tauri::command]
pub async fn jd_sign_in(
    app: AppHandle,
    session: State<'_, JdSession>,
    email: String,
    password: String,
) -> AppResult<JdAccount> {
    let mut jd = MyJd::signing_in(&email, &password, &session);
    let devices = jd.devices().await?;
    jd.account.device = devices.first().cloned();
    jd.account.save(&app)?;
    Ok(JdAccount {
        email: jd.account.email,
        device: jd.account.device,
        devices,
    })
}

/// Looks again which JDownloaders are running, and keeps the chosen one if it is among them.
#[tauri::command]
pub async fn jd_refresh(
    app: AppHandle,
    session: State<'_, JdSession>,
    choose: Option<String>,
) -> AppResult<JdAccount> {
    let mut jd = signed_in(&app, &session)?.0;
    let devices = jd.devices().await?;
    let wanted = choose.or(jd.account.device.as_ref().map(|d| d.id.clone()));
    let device = devices
        .iter()
        .find(|d| Some(&d.id) == wanted.as_ref())
        .or(devices.first())
        .cloned();
    if device.is_some() && device != jd.account.device {
        jd.account.device = device.clone();
        jd.account.save(&app)?;
    }
    Ok(JdAccount {
        email: jd.account.email,
        device,
        devices,
    })
}

#[tauri::command]
pub fn jd_sign_out(app: AppHandle, session: State<'_, JdSession>) -> AppResult<()> {
    session.end();
    Account::forget(&app)
}

#[tauri::command]
pub async fn jd_add(
    app: AppHandle,
    session: State<'_, JdSession>,
    job: String,
    url: String,
) -> AppResult<()> {
    let parsed = Url::parse(&url).map_err(|e| AppError::new("invalid_url", e.to_string()))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AppError::new("unsupported_scheme", "Only web addresses"));
    }
    let dir = job_dir(&app, &job)?;
    fs::create_dir_all(&dir)?;
    signed_in(&app, &session)?
        .add(parsed.as_str(), &job, &dir)
        .await
}

#[tauri::command]
pub async fn jd_statuses(
    app: AppHandle,
    session: State<'_, JdSession>,
    jobs: Vec<String>,
) -> AppResult<HashMap<String, JdStatus>> {
    jobs.iter().try_for_each(|job| check_job(job))?;
    signed_in(&app, &session)?.statuses(&jobs).await
}

#[tauri::command]
pub async fn jd_adopt(
    app: AppHandle,
    session: State<'_, JdSession>,
    job: String,
    url: String,
) -> AppResult<bool> {
    let parsed = Url::parse(&url).map_err(|e| AppError::new("invalid_url", e.to_string()))?;
    let dir = job_dir(&app, &job)?;
    fs::create_dir_all(&dir)?;
    signed_in(&app, &session)?.adopt(&parsed, &job, &dir).await
}

#[tauri::command]
pub async fn jd_start(app: AppHandle, session: State<'_, JdSession>, job: String) -> AppResult<()> {
    check_job(&job)?;
    signed_in(&app, &session)?.start(&job).await
}

#[tauri::command]
pub async fn jd_collect(
    app: AppHandle,
    state: State<'_, AppState>,
    job: String,
) -> AppResult<Vec<DownloadedFile>> {
    let dir = job_dir(&app, &job)?;
    pick_files(files_in(&dir)?)
        .iter()
        .filter(|path| !is_page_icon(path))
        .map(|path| {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            bring_in(&state, path, &name)
        })
        .collect()
}

/// The job is over, one way or the other: off JDownloader's lists, and its folder is removed.
#[tauri::command]
pub async fn jd_forget(
    app: AppHandle,
    session: State<'_, JdSession>,
    job: String,
) -> AppResult<()> {
    let dir = job_dir(&app, &job)?;
    let result = match signed_in(&app, &session) {
        Ok(jd) => jd.forget(&job).await,
        Err(err) => Err(err),
    };
    if dir.is_dir() {
        fs::remove_dir_all(&dir)?;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::prelude::*;

    const JOB: &str = "01JFYZ3K6V0Q8W2N5T7R9XABCD";

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn names_a_file_after_its_address_and_type() {
        let clip = url("https://example.com/a/My%20clip.mp4?x=1");
        assert_eq!(
            file_name(&clip, "video/mp4").as_deref(),
            Some("My clip.mp4")
        );
        assert_eq!(
            file_name(&url("https://example.com/v/123"), "video/webm; x=y").as_deref(),
            Some("123.webm")
        );
        assert_eq!(
            file_name(&clip, "application/octet-stream").as_deref(),
            Some("My clip.mp4")
        );
        // A page, even at an address that looks like a file.
        assert_eq!(file_name(&clip, "text/html; charset=utf-8"), None);
        assert_eq!(file_name(&url("https://example.com/"), ""), None);
    }

    #[test]
    fn a_job_cannot_point_outside_its_folder() {
        assert!(check_job(JOB).is_ok());
        for bad in [
            "",
            "..",
            "../../../../../../etc/pass",
            "C:\\Users\\someone\\Desktop",
        ] {
            assert!(check_job(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn keeps_the_post_and_drops_what_comes_with_a_video() {
        let picked = |names: &[&str]| -> Vec<String> {
            pick_files(names.iter().map(PathBuf::from).collect())
                .iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect()
        };
        assert_eq!(
            picked(&[
                "Talk (HQ).jpg",
                "Talk (1080p).mp4",
                "Talk (en).srt",
                "Talk (128k).m4a"
            ]),
            ["Talk (1080p).mp4"]
        );
        // A post with pictures and a video in it keeps all of them, in order.
        assert_eq!(
            picked(&["post_2.mp4", "post_1.jpg", "post_3.jpg", "post_4.mp4.part"]),
            ["post_1.jpg", "post_2.mp4", "post_3.jpg"]
        );
    }

    #[tokio::test]
    async fn downloads_a_file_and_refuses_a_page() {
        let server = MockServer::start();
        server.mock(|when, then| {
            when.path("/clip.mp4");
            then.status(200)
                .header("content-type", "video/mp4")
                .body("video");
        });
        server.mock(|when, then| {
            when.path("/page.mp4");
            then.status(200)
                .header("content-type", "text/html")
                .body("<html>");
        });
        let dir = tempfile::tempdir().unwrap();
        let (path, name) = download_to(dir.path(), &server.url("/clip.mp4"), |_| {})
            .await
            .unwrap();
        assert_eq!(name, "clip.mp4");
        assert_eq!(fs::read_to_string(path).unwrap(), "video");
        let page = download_to(dir.path(), &server.url("/page.mp4"), |_| {}).await;
        assert_eq!(page.unwrap_err().code, "not_a_file");
    }

    fn answers<'a>(
        server: &'a MockServer,
        jd: &JDownloader,
        path: &str,
        data: Value,
    ) -> httpmock::Mock<'a> {
        let body = jd.0.seal(&data);
        server.mock(|when, then| {
            when.method(POST).path(format!("/t_00ff10ab_pc{path}"));
            then.status(200).body(body);
        })
    }

    #[tokio::test]
    async fn hands_over_a_link_with_a_folder_of_its_own() {
        let server = MockServer::start();
        let session = JdSession::default();
        let jd = JDownloader(MyJd::at(server.base_url(), &session));
        let reply = jd.0.seal(&json!({ "id": 1 }));
        let added = server.mock(|when, then| {
            when.method(POST)
                .path("/t_00ff10ab_pc/linkgrabberv2/addLinks")
                .is_true(|request| {
                    let session = JdSession::default();
                    let sent = MyJd::at(String::new(), &session).unseal(&request.body_string());
                    let query: Value =
                        serde_json::from_str(sent["params"][0].as_str().unwrap()).unwrap();
                    query["links"] == "https://example.com/reel/1"
                        && query["autostart"] == true
                        && query["destinationFolder"] == "/downloads/job"
                });
            then.status(200).body(reply);
        });
        jd.add(
            "https://example.com/reel/1",
            JOB,
            Path::new("/downloads/job"),
        )
        .await
        .unwrap();
        added.assert();
    }

    #[tokio::test]
    async fn follows_only_its_own_download() {
        let server = MockServer::start();
        let session = JdSession::default();
        let jd = JDownloader(MyJd::at(server.base_url(), &session));
        answers(&server, &jd, "/linkgrabberv2/queryPackages", json!([]));
        answers(&server, &jd, "/linkgrabberv2/isCollecting", json!(false));
        let mut list = answers(
            &server,
            &jd,
            "/downloadsV2/queryPackages",
            json!([
                { "uuid": 1, "saveTo": "C:\\Downloads\\films", "finished": true, "bytesLoaded": 9 },
                { "uuid": 2, "saveTo": format!("C:\\x\\{JOB}"), "bytesLoaded": 5, "bytesTotal": 10, "status": "Account needed" },
            ]),
        );
        answers(
            &server,
            &jd,
            "/downloadsV2/queryLinks",
            json!([{ "uuid": 3, "packageUUID": 2, "name": "clip.mp4", "status": "Account needed" }]),
        );
        let jobs = [JOB.to_string()];
        let status = jd.statuses(&jobs).await.unwrap().remove(JOB).unwrap();
        assert_eq!(status.phase, "downloading");
        assert_eq!(status.note.as_deref(), Some("Account needed"));
        assert_eq!((status.progress.loaded, status.progress.total), (5, 10));

        let reply = jd.0.seal(&Value::Null);
        let removed = server.mock(|when, then| {
            when.method(POST)
                .path("/t_00ff10ab_pc/downloadsV2/removeLinks")
                .is_true(|request| {
                    let session = JdSession::default();
                    let sent = MyJd::at(String::new(), &session).unseal(&request.body_string());
                    sent["params"] == json!([[], ["2"]])
                });
            then.status(200).body(reply);
        });
        jd.forget(JOB).await.unwrap();
        removed.assert();

        list.delete();
        answers(&server, &jd, "/downloadsV2/queryPackages", json!([]));
        assert_eq!(jd.statuses(&jobs).await.unwrap()[JOB].phase, "empty");
    }

    #[test]
    fn knows_when_nothing_can_be_had() {
        let gone = json!({ "childCount": 2, "offlineCount": 2 });
        let some = json!({ "childCount": 2, "offlineCount": 1 });
        assert_eq!(status_of(&[&gone], &[], &[], false).phase, "offline");
        assert_eq!(status_of(&[&some], &[], &[], false).phase, "found");
        assert_eq!(status_of(&[], &[], &[], true).phase, "searching");
        let done = json!({ "finished": true, "status": "Finished" });
        assert_eq!(status_of(&[], &[&done], &[], true).phase, "finished");
        assert_eq!(status_of(&[], &[&done], &[], true).note, None);
    }

    #[test]
    fn a_video_does_not_wait_for_what_comes_with_it() {
        let package = json!({ "uuid": 1, "finished": false });
        let link = |name: &str, finished: bool, skipped: bool, status: &str| json!({ "name": name, "finished": finished, "skipped": skipped, "status": status });
        let status =
            |links: &[Value]| status_of(&[], &[&package], &links.iter().collect::<Vec<_>>(), false);
        let subtitles = link("Talk (en).srt", false, false, "Plugin outdated");
        let picture = link("Talk (HQ).jpg", false, false, "");
        let video = link("Talk (1080p).mp4", true, false, "Finished");
        assert_eq!(
            status(&[subtitles.clone(), picture.clone(), video]).phase,
            "finished"
        );
        let coming = link("Talk (1080p).mp4", false, false, "");
        assert_eq!(status(&[subtitles.clone(), coming]).phase, "downloading");
        let refused = link("Talk (1080p).mp4", false, true, "FFmpeg missing");
        let refused = status(&[subtitles, picture, refused]);
        assert_eq!(refused.phase, "offline");
        assert_eq!(refused.note.as_deref(), Some("FFmpeg missing"));
    }

    #[test]
    fn leaves_the_icons_of_a_page_behind() {
        let dir = tempfile::tempdir().unwrap();
        let png = |name: &str, side: u32| {
            let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
            bytes.extend(side.to_be_bytes());
            bytes.extend(side.to_be_bytes());
            bytes.extend([8, 6, 0, 0, 0, 0, 0, 0, 0]);
            let path = dir.path().join(name);
            fs::write(&path, bytes).unwrap();
            path
        };
        assert!(is_page_icon(&png("favicon-32x32.png", 32)));
        assert!(is_page_icon(&png("touch-icon.png", 180)));
        assert!(!is_page_icon(&png("photo.png", 1080)));
        assert!(is_page_icon(Path::new("logo.svg")));
        assert!(!is_page_icon(Path::new("clip.mp4")));
    }

    #[tokio::test]
    async fn takes_over_what_the_clipboard_watcher_already_had() {
        let server = MockServer::start();
        let session = JdSession::default();
        let jd = JDownloader(MyJd::at(server.base_url(), &session));
        answers(
            &server,
            &jd,
            "/linkgrabberv2/queryLinks",
            json!([
                { "uuid": 7, "url": "https://www.instagram.com/p/OTHER1/" },
                { "uuid": 8, "url": "https://www.instagram.com/p/DAbcdef/" },
            ]),
        );
        answers(&server, &jd, "/linkgrabberv2/queryPackages", json!([]));
        answers(&server, &jd, "/downloadcontroller/start", json!(true));
        let reply = jd.0.seal(&Value::Null);
        let moved = server.mock(|when, then| {
            when.method(POST)
                .path("/t_00ff10ab_pc/linkgrabberv2/movetoNewPackage")
                .is_true(|request| {
                    let session = JdSession::default();
                    let sent = MyJd::at(String::new(), &session).unseal(&request.body_string());
                    sent["params"]
                        == json!([[8], [], format!("Designspace {JOB}"), "/downloads/job"])
                });
            then.status(200).body(reply);
        });
        let folder = Path::new("/downloads/job");
        let post = url("https://www.instagram.com/reel/DAbcdef/?igsh=1");
        assert!(jd.adopt(&post, JOB, folder).await.unwrap());
        moved.assert();
        let other = url("https://www.instagram.com/reel/Unknown/");
        assert!(!jd.adopt(&other, JOB, folder).await.unwrap());
        assert_eq!(
            post_id(&url("https://www.youtube.com/watch?v=abc-123&t=4")).as_deref(),
            Some("abc-123")
        );
    }
}
