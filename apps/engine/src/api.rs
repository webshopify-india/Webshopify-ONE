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
}

#[derive(serde::Deserialize)]
pub struct Sums {
    pub lines: Vec<i64>,
    pub total: i64,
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
        // The credentials and the shop that was chosen, and nothing else of the request.
        let passed: Vec<_> = [header::COOKIE, header::AUTHORIZATION, header::HeaderName::from_static("x-org-id"), header::HeaderName::from_static("x-request-id")]
            .into_iter()
            .filter_map(|name| from.get(&name).map(|value| (name, value.clone())))
            .collect();
        let answer = self.ask(method, &format!("/may?do={permission}"), &passed, Body::empty()).await?;
        Ok(if answer.status == StatusCode::OK { Ok(serde_json::from_slice(&answer.body)?) } else { Err(answer) })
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
