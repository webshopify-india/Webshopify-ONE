//! The API beside this service, asked for what stands there and must not be written a second time: who somebody is and what
//! they may do, and what a shop shows of an item (ADR-054).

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

fn found<T: serde::de::DeserializeOwned>(answer: Answer) -> Result<Option<T>, Failed> {
    match answer.status {
        StatusCode::OK => Ok(Some(serde_json::from_slice(&answer.body)?)),
        StatusCode::NOT_FOUND => Ok(None),
        other => Err(format!("the API answered {other}").into()),
    }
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

    /// An item as the shop at this host shows it; none where it does not stand on the page.
    pub async fn item(&self, host: &header::HeaderValue, lang: &str, key: &str) -> Result<Option<crate::page::Item>, Failed> {
        found(self.ask(Method::GET, &format!("/site-page/item/{lang}/{key}"), &[(header::HOST, host.clone())], Body::empty()).await?)
    }

    /// What can be ordered at this host now; none where no orders are taken.
    pub async fn goods(&self, host: &header::HeaderValue, lang: &str) -> Result<Option<crate::order_page::Goods>, Failed> {
        found(self.ask(Method::GET, &format!("/site-page/goods/{lang}"), &[(header::HOST, host.clone())], Body::empty()).await?)
    }

    /// Quantities priced by the arithmetic of a bill, which stands in the API's libraries and nowhere else.
    pub async fn price(&self, host: &header::HeaderValue, lang: &str, lines: &[(String, String)]) -> Result<Option<crate::order_page::Priced>, Failed> {
        let lines: Vec<_> = lines.iter().map(|(id, qty)| serde_json::json!({ "id": id, "qty": qty })).collect();
        let body = serde_json::json!({ "lines": lines }).to_string();
        let json = header::HeaderValue::from_static("application/json");
        found(self.ask(Method::POST, &format!("/site-page/price/{lang}"), &[(header::HOST, host.clone()), (header::CONTENT_TYPE, json)], body.into()).await?)
    }
}
