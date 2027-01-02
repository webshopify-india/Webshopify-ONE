//! The API beside this service, asked for what stands there and must not be written a second time: who somebody is and what
//! they may do (ADR-054), and what things come to (ADR-055).

use crate::Failed;
use axum::body::{Body, Bytes};
use axum::http::{HeaderMap, Method, Request, StatusCode, Uri, header};
use http_body_util::{BodyExt, Limited};
use hyper_util::client::legacy::{Client, connect::HttpConnector};
use hyper_util::rt::TokioExecutor;
use std::time::Duration;

#[derive(Clone)]
pub struct Api {
    base: String,
    client: Client<HttpConnector, Body>,
}

pub struct Answer {
    pub status: StatusCode,
    pub body: Bytes,
}

#[derive(serde::Deserialize)]
pub struct Who {
    #[serde(rename = "orgId")]
    pub org: String,
    #[serde(rename = "userId")]
    pub user: Option<String>,
    /// The answer to what was asked besides; no where nothing was.
    #[serde(default)]
    pub also: bool,
    /// Where it was asked for a branch: the ones a list may show; none named means every one.
    #[serde(default)]
    pub branches: Option<Vec<String>>,
    /// Whether they work at every branch, whichever one was named.
    #[serde(default)]
    pub everywhere: bool,
    /// Which they may, of what was asked with `can`.
    #[serde(default)]
    pub can: Vec<String>,
    /// The value of the setting that was asked for.
    #[serde(default)]
    pub setting: serde_json::Value,
}

/// What one of the shop's own codes names: an item by its number on the scale, or by a barcode or an SKU.
#[derive(serde::Deserialize, Default)]
pub struct Named {
    #[serde(rename = "scaleCode")]
    pub scale_code: Option<i32>,
    pub item: Option<String>,
}

#[derive(serde::Deserialize)]
pub struct Sums {
    pub lines: Vec<i64>,
    pub total: i64,
}

/// The credentials and the shop that was chosen, and nothing else of the request.
fn passed(from: &HeaderMap) -> Vec<(header::HeaderName, header::HeaderValue)> {
    [header::COOKIE, header::AUTHORIZATION, header::HeaderName::from_static("x-org-id"), header::HeaderName::from_static("x-request-id")]
        .into_iter()
        .filter_map(|name| from.get(&name).map(|value| (name, value.clone())))
        .collect()
}

impl Api {
    /// `base` is where the API is on the tile's own network, as `http://wso-api:3000`.
    pub fn new(base: String) -> Self {
        Self { base, client: Client::builder(TokioExecutor::new()).pool_idle_timeout(Duration::from_secs(20)).build_http() }
    }

    async fn ask(&self, method: Method, path: &str, headers: &[(header::HeaderName, header::HeaderValue)], body: Body) -> Result<Answer, Failed> {
        let uri: Uri = format!("{}/api/v1{path}", self.base).parse()?;
        let mut request = Request::builder().method(method).uri(uri);
        for (name, value) in headers {
            request = request.header(name, value);
        }
        let asked = async {
            let answer = self.client.request(request.body(body)?).await?;
            let status = answer.status();
            let body = Limited::new(answer.into_body(), 1024 * 1024).collect().await?.to_bytes();
            Ok::<_, Failed>(Answer { status, body })
        };
        tokio::time::timeout(Duration::from_secs(8), asked).await.map_err(|_| "the API took too long")?
    }

    /// Whether whoever sent these headers may do this; to read with GET, to change something with POST. A refusal comes
    /// back as the API said it.
    pub async fn may(&self, method: Method, permission: &str, from: &HeaderMap) -> Result<Result<Who, Answer>, Failed> {
        let answer = self.ask(method, &format!("/may?do={permission}"), &passed(from), Body::empty()).await?;
        Ok(if answer.status == StatusCode::OK { Ok(serde_json::from_slice(&answer.body)?) } else { Err(answer) })
    }

    /// The same, and whether they may do `also`, on which the answer depends.
    pub async fn may_also(&self, method: Method, permission: &str, also: &str, from: &HeaderMap) -> Result<Result<Who, Answer>, Failed> {
        let answer = self.ask(method, &format!("/may?do={permission}&also={also}"), &passed(from), Body::empty()).await?;
        Ok(if answer.status == StatusCode::OK { Ok(serde_json::from_slice(&answer.body)?) } else { Err(answer) })
    }

    /// Who sent these headers, a person or a counter, in which shop; and whether they may do `also`. Every member may read.
    pub async fn member(&self, also: &str, from: &HeaderMap) -> Result<Result<Who, Answer>, Failed> {
        let answer = self.ask(Method::GET, &format!("/may?also={also}"), &passed(from), Body::empty()).await?;
        Ok(if answer.status == StatusCode::OK { Ok(serde_json::from_slice(&answer.body)?) } else { Err(answer) })
    }

    /// The same for what is kept by branch (ADR-058): `branch` is the one named, or empty. Somebody who does not work there is
    /// refused by the API. `setting` is one of the shop's settings that the answer depends on, or empty.
    pub async fn member_at(&self, also: &str, branch: &str, setting: &str, from: &HeaderMap) -> Result<Result<Who, Answer>, Failed> {
        self.at(&format!("also={also}"), branch, setting, from).await
    }

    /// The same, for whatever `asked` names: `do=`, `also=` or `can=`, the last two with several permissions if need be. To
    /// read; also in an account that has run out.
    pub async fn at(&self, asked: &str, branch: &str, setting: &str, from: &HeaderMap) -> Result<Result<Who, Answer>, Failed> {
        let answer = self.ask(Method::GET, &format!("/may?{asked}&at={branch}{}{setting}", if setting.is_empty() { "" } else { "&setting=" }), &passed(from), Body::empty()).await?;
        if answer.status != StatusCode::OK {
            return Ok(Err(answer));
        }
        // An answer that says nothing about branches is not one that allows them all.
        let said: serde_json::Value = serde_json::from_slice(&answer.body)?;
        if said.get("branches").is_none() {
            return Err("the API did not say which branches".into());
        }
        Ok(Ok(serde_json::from_value(said)?))
    }

    /// What a code stands for under the shop's own scheme. Somebody who is not signed in learns nothing, and is refused when
    /// the items are read.
    pub async fn named(&self, code: &str, from: &HeaderMap) -> Result<Named, Failed> {
        let answer = self.ask(Method::GET, &format!("/catalogue/barcode-scheme/reading?code={}", crate::site_page::in_address(code)), &passed(from), Body::empty()).await?;
        match answer.status {
            StatusCode::OK => Ok(serde_json::from_slice(&answer.body)?),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => Ok(Named::default()),
            other => Err(format!("the API answered {other}").into()),
        }
    }

    /// What thousandths of a unit at prices in paise come to, by the arithmetic of a bill, which stands in the API's libraries
    /// and nowhere else.
    pub async fn sums(&self, lines: &[(i64, i64)]) -> Result<Sums, Failed> {
        let lines: Vec<_> = lines.iter().map(|(qty, price)| serde_json::json!({ "qtyMilli": qty, "pricePaise": price })).collect();
        let sent = lines.len();
        let json = header::HeaderValue::from_static("application/json");
        let answer = self.ask(Method::POST, "/sums", &[(header::CONTENT_TYPE, json)], serde_json::json!({ "lines": lines }).to_string().into()).await?;
        if answer.status != StatusCode::OK {
            return Err(format!("the API answered {}", answer.status).into());
        }
        let sums: Sums = serde_json::from_slice(&answer.body)?;
        if sums.lines.len() == sent { Ok(sums) } else { Err("the API left lines out".into()) }
    }
}
