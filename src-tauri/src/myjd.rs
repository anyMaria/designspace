//! The owner's MyJDownloader account (https://my.jdownloader.org/developers/): signing in, and
//! sending requests to the JDownloader that runs on this PC.
//!
//! The password itself is never kept. The service works with two keys made from it (and the
//! e-mail); those stay in `<app_local_data_dir>/jd.json` on this computer, like the sync key, and
//! never reach the library folder or the webview.

use crate::error::{AppError, AppResult};
use aes::cipher::{block_padding::Pkcs7, BlockModeDecrypt, BlockModeEncrypt, KeyIvInit};
use base64::{engine::general_purpose::STANDARD, Engine};
use hmac::{Hmac, KeyInit, Mac};
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use reqwest::redirect::Policy;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};

const API: &str = "https://api.jdownloader.org";
const APP_KEY: &str = "Designspace";
const TIMEOUT: Duration = Duration::from_secs(20);
const QUERY: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'~');

type Key = [u8; 32];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Device {
    pub id: String,
    pub name: String,
}

/// What `jd.json` holds.
#[derive(Clone, Serialize, Deserialize)]
pub struct Account {
    pub email: String,
    login_secret: String,
    device_secret: String,
    /// The JDownloader that gets the links.
    pub device: Option<Device>,
}

#[derive(Clone)]
struct Session {
    token: String,
    server: Key,
    device: Key,
}

#[derive(Default)]
pub struct JdSession(Mutex<Option<Session>>);

impl JdSession {
    pub fn end(&self) {
        *self.0.lock().expect("jd session poisoned") = None;
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    (text.len().is_multiple_of(2) && text.is_ascii()).then_some(())?;
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok())
        .collect()
}

fn sha256(parts: &[&[u8]]) -> Key {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part);
    }
    hasher.finalize().into()
}

fn secret(email: &str, password: &str, domain: &str) -> Key {
    let email = email.to_lowercase();
    sha256(&[email.as_bytes(), password.as_bytes(), domain.as_bytes()])
}

fn sign(key: &Key, text: &str) -> String {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key).expect("any length works");
    mac.update(text.as_bytes());
    hex(&mac.finalize().into_bytes())
}

/// The first half of a key is the starting block, the second half the AES key.
fn encrypt(key: &Key, text: &str) -> String {
    let (iv, aes_key) = key.split_at(16);
    let bytes = cbc::Encryptor::<aes::Aes128>::new_from_slices(aes_key, iv)
        .expect("both are 16 bytes")
        .encrypt_padded_vec::<Pkcs7>(text.as_bytes());
    STANDARD.encode(bytes)
}

fn decrypt(key: &Key, body: &str) -> Option<String> {
    let (iv, aes_key) = key.split_at(16);
    let bytes = STANDARD.decode(body.trim()).ok()?;
    let plain = cbc::Decryptor::<aes::Aes128>::new_from_slices(aes_key, iv)
        .ok()?
        .decrypt_padded_vec::<Pkcs7>(&bytes)
        .ok()?;
    String::from_utf8(plain).ok()
}

fn request_id() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

impl Session {
    fn new(login: &Key, device: &Key, token: &str) -> Option<Self> {
        let raw = from_hex(token)?;
        Some(Self {
            token: token.to_string(),
            server: sha256(&[login, &raw]),
            device: sha256(&[device, &raw]),
        })
    }
}

fn unreachable_service(_: reqwest::Error) -> AppError {
    AppError::new("jd_unreachable", "MyJDownloader does not answer")
}

/// The service's own words for what went wrong, as one of the few things the owner can act on.
fn refusal(body: &str, key: &Key) -> AppError {
    let answer: Value = serde_json::from_str(body)
        .ok()
        .or_else(|| serde_json::from_str(&decrypt(key, body)?).ok())
        .unwrap_or_default();
    let kind = answer["type"].as_str().unwrap_or("UNKNOWN").to_string();
    let code = match kind.as_str() {
        "AUTH_FAILED" | "EMAIL_INVALID" | "ERROR_EMAIL_NOT_CONFIRMED" | "EMAIL_NOT_VALIDATED" => {
            "jd_sign_in"
        }
        "TOKEN_INVALID" | "SESSION" => "jd_token",
        "OFFLINE" | "DEVICE_OFFLINE" => "jd_offline",
        _ => "jd_refused",
    };
    AppError::new(code, kind)
}

fn config_path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_local_data_dir()?;
    fs::create_dir_all(&dir)?;
    Ok(dir.join("jd.json"))
}

fn read_account(path: &Path) -> Option<Account> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

impl Account {
    fn new(email: &str, password: &str) -> Self {
        let email = email.trim();
        Self {
            email: email.to_string(),
            login_secret: hex(&secret(email, password, "server")),
            device_secret: hex(&secret(email, password, "device")),
            device: None,
        }
    }

    pub fn load(app: &AppHandle) -> AppResult<Option<Self>> {
        Ok(read_account(&config_path(app)?))
    }

    pub fn save(&self, app: &AppHandle) -> AppResult<()> {
        let path = config_path(app)?;
        let temp = path.with_extension("json.tmp");
        fs::write(&temp, serde_json::to_string_pretty(self)?)?;
        fs::rename(&temp, &path)?;
        Ok(())
    }

    pub fn forget(app: &AppHandle) -> AppResult<()> {
        let path = config_path(app)?;
        if path.is_file() {
            fs::remove_file(path)?;
        }
        Ok(())
    }

    fn keys(&self) -> AppResult<(Key, Key)> {
        let key = |text: &str| from_hex(text).and_then(|b| Key::try_from(b).ok());
        key(&self.login_secret)
            .zip(key(&self.device_secret))
            .ok_or_else(|| AppError::new("jd_sign_in", "Sign in again"))
    }
}

/// An account and its running session.
pub struct MyJd<'a> {
    api: String,
    pub account: Account,
    session: &'a JdSession,
}

impl<'a> MyJd<'a> {
    pub fn new(account: Account, session: &'a JdSession) -> Self {
        Self {
            api: API.to_string(),
            account,
            session,
        }
    }

    pub fn signing_in(email: &str, password: &str, session: &'a JdSession) -> Self {
        session.end();
        Self::new(Account::new(email, password), session)
    }

    #[cfg(test)]
    pub fn at(api: String, session: &'a JdSession) -> Self {
        let mut account = Account::new("someone@example.com", "password");
        account.device = Some(Device {
            id: "pc".into(),
            name: "JDownloader".into(),
        });
        let (login, device) = account.keys().unwrap();
        *session.0.lock().unwrap() = Session::new(&login, &device, "00ff10ab");
        Self {
            api,
            account,
            session,
        }
    }

    /// What JDownloader would send back, for a pretend service in tests.
    #[cfg(test)]
    pub fn seal(&self, data: &Value) -> String {
        let session = self.session.0.lock().unwrap().clone().unwrap();
        encrypt(&session.device, &json!({ "data": data }).to_string())
    }

    /// What was sent to JDownloader, for a pretend service in tests.
    #[cfg(test)]
    pub fn unseal(&self, body: &str) -> Value {
        let session = self.session.0.lock().unwrap().clone().unwrap();
        serde_json::from_str(&decrypt(&session.device, body).unwrap()).unwrap()
    }

    fn client() -> AppResult<Client> {
        Ok(Client::builder()
            .redirect(Policy::none())
            .timeout(TIMEOUT)
            .build()?)
    }

    /// A signed question to the service itself.
    async fn ask(&self, path: &str, query: &[(&str, &str)], key: &Key) -> AppResult<Value> {
        let mut text = format!("{path}?");
        for (name, value) in query {
            text += &format!("{name}={}&", utf8_percent_encode(value, QUERY));
        }
        text += &format!("rid={}", request_id());
        let url = format!("{}{text}&signature={}", self.api, sign(key, &text));
        let response = Self::client()?
            .get(url)
            .send()
            .await
            .map_err(unreachable_service)?;
        let ok = response.status().is_success();
        let body = response.text().await.map_err(unreachable_service)?;
        if !ok {
            return Err(refusal(&body, key));
        }
        decrypt(key, &body)
            .and_then(|text| serde_json::from_str(&text).ok())
            .ok_or_else(|| AppError::new("jd_sign_in", "Unreadable answer"))
    }

    async fn session(&self) -> AppResult<Session> {
        let running = self.session.0.lock().expect("jd session poisoned").clone();
        if let Some(session) = running {
            return Ok(session);
        }
        let (login, device) = self.account.keys()?;
        let query = [("email", self.account.email.as_str()), ("appkey", APP_KEY)];
        let answer = self.ask("/my/connect", &query, &login).await?;
        let session = answer["sessiontoken"]
            .as_str()
            .and_then(|token| Session::new(&login, &device, token))
            .ok_or_else(|| AppError::new("jd_refused", "No session"))?;
        *self.session.0.lock().expect("jd session poisoned") = Some(session.clone());
        Ok(session)
    }

    /// The JDownloaders that are signed in to this account and running.
    pub async fn devices(&self) -> AppResult<Vec<Device>> {
        for last in [false, true] {
            let session = self.session().await?;
            let query = [("sessiontoken", session.token.as_str())];
            match self.ask("/my/listdevices", &query, &session.server).await {
                Err(err) if err.code == "jd_token" && !last => self.session.end(),
                answer => return Ok(serde_json::from_value(answer?["list"].take())?),
            }
        }
        unreachable!("the second try returns")
    }

    async fn post(&self, session: &Session, path: &str, params: &[Value]) -> AppResult<Value> {
        let device = self
            .account
            .device
            .as_ref()
            .ok_or_else(|| AppError::new("jd_offline", "No JDownloader chosen"))?;
        // Objects travel as text inside the list of parameters; lists as they are.
        let params: Vec<Value> = params
            .iter()
            .map(|p| {
                if p.is_object() {
                    json!(p.to_string())
                } else {
                    p.clone()
                }
            })
            .collect();
        let body = json!({ "apiVer": 1, "url": path, "params": params, "rid": request_id() });
        let response = Self::client()?
            .post(format!(
                "{}/t_{}_{}{path}",
                self.api,
                session.token,
                utf8_percent_encode(&device.id, QUERY)
            ))
            .header("Content-Type", "application/aesjson-jd; charset=utf-8")
            .body(encrypt(&session.device, &body.to_string()))
            .send()
            .await
            .map_err(unreachable_service)?;
        let ok = response.status().is_success();
        let body = response.text().await.map_err(unreachable_service)?;
        if !ok {
            return Err(refusal(&body, &session.device));
        }
        let mut answer: Value = decrypt(&session.device, &body)
            .and_then(|text| serde_json::from_str(&text).ok())
            .ok_or_else(|| AppError::new("jd_refused", "Unreadable answer"))?;
        Ok(answer["data"].take())
    }

    /// One request to the chosen JDownloader. A session that ran out is renewed once.
    pub async fn call(&self, path: &str, params: &[Value]) -> AppResult<Value> {
        let session = self.session().await?;
        match self.post(&session, path, params).await {
            Err(err) if err.code == "jd_token" => {
                self.session.end();
                self.post(&self.session().await?, path, params).await
            }
            answer => answer,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::prelude::*;

    // Made with the `myjdapi` Python library, for the same e-mail, password and session.
    #[test]
    fn makes_the_same_keys_and_signatures_as_the_reference_library() {
        let login = secret("Someone+x@Example.com", "pä55 word", "server");
        let device = secret("Someone+x@Example.com", "pä55 word", "device");
        assert_eq!(
            hex(&login),
            "13ac6ef6977cc31c49a07f0efb27852105d3581ce2e5ad76760953edb9598694"
        );
        let email = utf8_percent_encode("someone+x@example.com", QUERY);
        let query = format!("/my/connect?email={email}&appkey=Designspace&rid=1");
        assert_eq!(
            sign(&login, &query),
            "dff98730dd58bad80b30ad0370c7680fd310e7b0e3eed2dd6fe2639ae542bbf8"
        );
        let session = Session::new(&login, &device, "00ff10ab").unwrap();
        assert_eq!(
            hex(&session.server),
            "9ae091b5a32504eb7714a89bc5ee9528b3fd8b7d84f5a5d06bd6ba5f11b88a39"
        );
        assert_eq!(
            hex(&session.device),
            "678f19a6ffb9a8e3972d8ed007b204cbb71eaa2d788b94a9cbc1f7c71bf97dec"
        );
        let text = r#"{"sessiontoken":"00ff10ab","rid":1}"#;
        let sealed = "bq7S1atX4vaqF+eSLSW3Z8SEu1DCRNA7HdNsRjUHwWIGvmBhMnbZBwceC1NsQS1H";
        assert_eq!(encrypt(&login, text), sealed);
        assert_eq!(decrypt(&login, sealed).as_deref(), Some(text));
        assert_eq!(decrypt(&device, sealed), None);
    }

    #[test]
    fn keeps_no_password() {
        let saved = serde_json::to_string(&Account::new("a@b.c", "hunter2 secret")).unwrap();
        assert!(!saved.contains("hunter2"));
    }

    #[tokio::test]
    async fn signs_in_and_lists_the_jdownloaders() {
        let server = MockServer::start();
        let running = JdSession::default();
        let mut jd = MyJd::signing_in("someone@example.com", "password", &running);
        jd.api = server.base_url();
        let (login, device) = jd.account.keys().unwrap();
        let session = Session::new(&login, &device, "00ff10ab").unwrap();
        let connect = server.mock(|when, then| {
            when.path("/my/connect")
                .query_param("email", "someone@example.com")
                .query_param_exists("signature");
            then.status(200)
                .body(encrypt(&login, r#"{"sessiontoken":"00ff10ab"}"#));
        });
        server.mock(|when, then| {
            when.path("/my/listdevices")
                .query_param("sessiontoken", "00ff10ab");
            then.status(200).body(encrypt(
                &session.server,
                r#"{"list":[{"id":"1","name":"JDownloader@pc","type":"jd"}]}"#,
            ));
        });
        let devices = jd.devices().await.unwrap();
        assert_eq!(devices[0].name, "JDownloader@pc");
        jd.devices().await.unwrap();
        connect.assert_calls(1); // the session is kept
    }

    #[tokio::test]
    async fn says_what_went_wrong() {
        let server = MockServer::start();
        let running = JdSession::default();
        let mut jd = MyJd::signing_in("someone@example.com", "wrong", &running);
        jd.api = server.base_url();
        server.mock(|when, then| {
            when.path("/my/connect");
            then.status(403)
                .body(r#"{"src":"MYJD","type":"AUTH_FAILED"}"#);
        });
        assert_eq!(jd.devices().await.unwrap_err().code, "jd_sign_in");

        let running = JdSession::default();
        let jd = MyJd::at(server.base_url(), &running);
        server.mock(|when, then| {
            when.method(POST);
            then.status(403).body(r#"{"src":"MYJD","type":"OFFLINE"}"#);
        });
        let offline = jd.call("/device/ping", &[]).await;
        assert_eq!(offline.unwrap_err().code, "jd_offline");
    }
}
