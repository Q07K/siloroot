use crate::{Args, db, query, team};
use anyhow::{Result, ensure};
use axum::{
    Json, Router,
    extract::Request,
    extract::{DefaultBodyLimit, Query, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse},
    routing::{get, post},
};
use serde_json::{Value, json};
use std::{collections::BTreeMap, io::Write, path::PathBuf};
async fn guard(State(host): State<String>, req: Request, next: Next) -> axum::response::Response {
    let headers = req.headers();
    let ok = headers.get(header::HOST).and_then(|v| v.to_str().ok()) == Some(&host);
    let origin = format!("http://{host}");
    let same = match headers.get(header::ORIGIN) {
        Some(v) => v == origin.as_str(),
        None => req.method() == "GET",
    };
    if !ok || !same {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    h.insert(header::CONTENT_SECURITY_POLICY,"default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'".parse().unwrap());
    h.insert(header::X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
    res
}
async fn read(
    State(root): State<PathBuf>,
    Query(opts): Query<BTreeMap<String, String>>,
) -> Result<Json<Value>, StatusCode> {
    if opts.keys().any(|s| {
        !matches!(
            s.as_str(),
            "query" | "target" | "path" | "limit" | "audience"
        )
    }) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let a = Args {
        cmd: "web/brief".into(),
        root,
        opts,
    };
    tokio::task::spawn_blocking(move || query::command(&a))
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .map(Json)
        .map_err(|_| StatusCode::BAD_REQUEST)
}
async fn resume(
    State(root): State<PathBuf>,
    Query(opts): Query<BTreeMap<String, String>>,
) -> Result<Json<Value>, StatusCode> {
    if opts
        .keys()
        .any(|key| !matches!(key.as_str(), "target" | "path" | "query"))
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let a = Args {
        cmd: "web/resume".into(),
        root,
        opts,
    };
    tokio::task::spawn_blocking(move || crate::resume::read(&a))
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .map(Json)
        .map_err(|_| StatusCode::BAD_REQUEST)
}
async fn update(
    State(root): State<PathBuf>,
    headers: HeaderMap,
    Json(packet): Json<Value>,
) -> Result<Json<Value>, StatusCode> {
    if headers.get(header::ORIGIN).is_none() {
        return Err(StatusCode::FORBIDDEN);
    }
    let a = Args {
        cmd: "web/decide".into(),
        root,
        ..Default::default()
    };
    tokio::task::spawn_blocking(move || team::decide(&mut db::open(&a, false)?, packet))
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .map(Json)
        .map_err(|_| StatusCode::FORBIDDEN)
}
pub fn serve(a: &Args) -> Result<Value> {
    ensure!(!a.has("private"), "shared web only");
    db::open(a, false)?;
    let port = if a.has("port") {
        a.get("port").parse()?
    } else {
        0u16
    };
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()?
        .block_on(async {
            let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
            let host = listener.local_addr()?.to_string();
            let app = Router::new()
                .route("/", get(|| async { Html(include_str!("index.html")) }))
                .route(
                    "/app.js",
                    get(|| async {
                        (
                            [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
                            include_str!("app.js"),
                        )
                    }),
                )
                .route("/api/brief", get(read))
                .route("/api/resume", get(resume))
                .route("/api/decision", post(update))
                .with_state(a.root.clone())
                .layer(DefaultBodyLimit::max(100_000))
                .layer(middleware::from_fn_with_state(host.clone(), guard));
            println!("{}", json!({"url":format!("http://{host}")}));
            std::io::stdout().flush()?;
            axum::serve(listener, app).await?;
            Ok(Value::Null)
        })
}
