//! real-exec: the only piece of Perpsdesk that signs anything for REAL (real.xyz).
//!
//! The worker starts this binary and talks to it over stdin/stdout, one JSON object per line:
//!
//!   -> {"id":"r1","op":"health"}
//!   <- {"id":"r1","ok":true,"network":"testnet","address":"0x..","account":"0x..","chainId":"real-t-0001"}
//!   -> {"id":"r2","op":"batch","requestId":"mm-...","cmds":[
//!        {"t":"cancel","market":"0x.."},                                   // all our orders in that market
//!        {"t":"cancel","market":"0x..","clientOrderId":"b-1"},
//!        {"t":"place","market":"0x..","side":"buy","price":"1440.12","qty":"0.007","postOnly":true,"reduceOnly":false,"clientOrderId":"b-2"}]}
//!   <- {"id":"r2","ok":true,"report":{...TransactionReport...}}
//!
//! Only cancels and GTC limit orders. Market orders, liquidations and margin changes are refused here.
//!
//! Env (the key never leaves this process and is never printed):
//!   REAL_PRIVATE_KEY      iotaprivkey1...      or   REAL_KEYSTORE + REAL_KEY_ALIAS (IOTA CLI keystore file)
//!   REAL_ACCOUNT_ID       0x.. trading account id (filled into every command)
//!   REAL_NETWORK          testnet (default) | mainnet
//!   REAL_ALLOW_MAINNET    must be "yes-i-authorize-mainnet" for mainnet, otherwise it refuses to start
//!   REAL_MAX_ORDER_USD    hard cap per order, price x qty (default 25)
//!   REAL_ALLOWED_MARKETS  comma-separated market ids this process may touch (required)

use std::collections::HashSet;

use anyhow::{Context, Result, anyhow, bail};
use sdk::{
    SigningClient,
    crypto::{Keystore, RawSigner, Signer},
    types::{CancelOrderRequest, Command, SubmitOrderRequest},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

#[derive(Deserialize)]
struct Req {
    id: String,
    op: String,
    #[serde(default, rename = "requestId")]
    request_id: Option<String>,
    #[serde(default)]
    cmds: Vec<Cmd>,
}

#[derive(Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum Cmd {
    Cancel {
        market: String,
        #[serde(default, rename = "orderId")]
        order_id: Option<String>,
        #[serde(default, rename = "clientOrderId")]
        client_order_id: Option<String>,
    },
    Place {
        market: String,
        side: String,
        price: String,
        qty: String,
        #[serde(default = "yes", rename = "postOnly")]
        post_only: bool,
        #[serde(default, rename = "reduceOnly")]
        reduce_only: bool,
        #[serde(rename = "clientOrderId")]
        client_order_id: String,
    },
}
fn yes() -> bool {
    true
}

struct Ctx {
    client: SigningClient,
    account: String,
    network: String,
    address: String,
    max_order_usd: f64,
    markets: HashSet<String>,
}

fn env(k: &str) -> Option<String> {
    std::env::var(k).ok().filter(|v| !v.trim().is_empty())
}

fn load_signer() -> Result<Signer> {
    if let Some(k) = env("REAL_PRIVATE_KEY") {
        // Never echo the key or the parser's error (it may quote the input).
        let raw = RawSigner::new(k.trim()).map_err(|_| anyhow!("REAL_PRIVATE_KEY is not a valid iotaprivkey1... key"))?;
        return Ok(raw.into());
    }
    if let (Some(path), Some(alias)) = (env("REAL_KEYSTORE"), env("REAL_KEY_ALIAS")) {
        let ks = Keystore::new_with_alias(&path, &alias).map_err(|e| anyhow!("keystore {path} alias {alias}: {e}"))?;
        return Ok(ks.into());
    }
    bail!("no key: set REAL_PRIVATE_KEY or REAL_KEYSTORE + REAL_KEY_ALIAS in the worker's env")
}

fn setup() -> Result<Ctx> {
    let network = env("REAL_NETWORK").unwrap_or_else(|| "testnet".into());
    let account = env("REAL_ACCOUNT_ID").context("REAL_ACCOUNT_ID is required")?.to_lowercase();
    let markets: HashSet<String> = env("REAL_ALLOWED_MARKETS")
        .context("REAL_ALLOWED_MARKETS is required")?
        .split(',')
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    let max_order_usd: f64 = env("REAL_MAX_ORDER_USD").map(|v| v.parse()).transpose()?.unwrap_or(25.0);
    let signer = load_signer()?;
    let address = signer.address().to_string();
    let client = match network.as_str() {
        "testnet" => SigningClient::new_testnet(signer)?,
        "mainnet" => {
            if env("REAL_ALLOW_MAINNET").as_deref() != Some("yes-i-authorize-mainnet") {
                bail!("mainnet refused: REAL_ALLOW_MAINNET is not set to the authorization phrase");
            }
            SigningClient::new_mainnet(signer)?
        }
        other => bail!("REAL_NETWORK must be testnet or mainnet, got {other}"),
    };
    Ok(Ctx { client, account, network, address, max_order_usd, markets })
}

fn check_market(ctx: &Ctx, m: &str) -> Result<String> {
    let m = m.to_lowercase();
    if !ctx.markets.contains(&m) {
        bail!("market {m} is not in REAL_ALLOWED_MARKETS");
    }
    Ok(m)
}

fn build(ctx: &Ctx, cmds: Vec<Cmd>) -> Result<Vec<Command>> {
    let mut out = Vec::with_capacity(cmds.len());
    for c in cmds {
        match c {
            Cmd::Cancel { market, order_id, client_order_id } => {
                let mut b = CancelOrderRequest::builder().market(check_market(ctx, &market)?).account(&ctx.account);
                if let Some(id) = order_id {
                    b = b.order_id(id.parse::<u128>().context("orderId")?);
                }
                if let Some(id) = client_order_id {
                    b = b.client_order_id(id);
                }
                out.push(Command::CancelOrder(b.build()?));
            }
            Cmd::Place { market, side, price, qty, post_only, reduce_only, client_order_id } => {
                let px: f64 = price.parse().context("price")?;
                let q: f64 = qty.parse().context("qty")?;
                if !(px > 0.0 && q > 0.0) {
                    bail!("price and qty must be positive");
                }
                if px * q > ctx.max_order_usd {
                    bail!("order {:.2} USD is over REAL_MAX_ORDER_USD {}", px * q, ctx.max_order_usd);
                }
                let b = SubmitOrderRequest::builder()
                    .market(check_market(ctx, &market)?)
                    .account(&ctx.account)
                    .limit_order(price)
                    .quantity(qty)
                    .good_till_cancel()
                    .post_only(post_only)
                    .reduce_only(reduce_only)
                    .client_order_id(client_order_id);
                let b = match side.as_str() {
                    "buy" => b.buy(),
                    "sell" => b.sell(),
                    s => bail!("side must be buy or sell, got {s}"),
                };
                out.push(Command::SubmitOrder(b.build()?));
            }
        }
    }
    Ok(out)
}

async fn handle(ctx: &Ctx, req: Req) -> Value {
    let id = req.id.clone();
    let res: Result<Value> = async {
        match req.op.as_str() {
            "health" => {
                let chain = ctx.client.chain_id().await?.to_string();
                Ok(json!({"network": ctx.network, "address": ctx.address, "account": ctx.account, "chainId": chain}))
            }
            "batch" => {
                if req.cmds.is_empty() {
                    bail!("empty batch");
                }
                let cmds = build(ctx, req.cmds)?;
                let report = ctx.client.submit_batch(cmds, req.request_id).await?;
                Ok(json!({"report": report}))
            }
            op => bail!("unknown op {op}"),
        }
    }
    .await;
    match res {
        Ok(Value::Object(mut m)) => {
            m.insert("id".into(), json!(id));
            m.insert("ok".into(), json!(true));
            Value::Object(m)
        }
        Ok(v) => json!({"id": id, "ok": true, "value": v}),
        Err(e) => json!({"id": id, "ok": false, "error": format!("{e:#}")}),
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let mut out = tokio::io::stdout();
    let ctx = match setup() {
        Ok(c) => c,
        Err(e) => {
            out.write_all(format!("{}\n", json!({"id": "boot", "ok": false, "error": format!("{e:#}")})).as_bytes()).await?;
            out.flush().await?;
            std::process::exit(2);
        }
    };
    out.write_all(format!("{}\n", json!({"id": "boot", "ok": true, "network": ctx.network, "address": ctx.address})).as_bytes())
        .await?;
    out.flush().await?;
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    // One request at a time, in order: the worker paces itself and never pipelines.
    while let Some(line) = lines.next_line().await? {
        if line.trim().is_empty() {
            continue;
        }
        let resp = match serde_json::from_str::<Req>(&line) {
            Ok(req) => handle(&ctx, req).await,
            Err(e) => json!({"id": null, "ok": false, "error": format!("bad request: {e}")}),
        };
        out.write_all(format!("{resp}\n").as_bytes()).await?;
        out.flush().await?;
    }
    Ok(())
}
