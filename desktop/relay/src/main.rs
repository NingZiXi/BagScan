//! 独立运行的中转（测试用）：bagscan-relay [--port N] [--dir 网页目录]
//! app/lan/protocol-check.mjs 用它和 Go 助手、Node 中转跑同一套接口测试。
use std::{path::PathBuf, sync::Arc};

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let arg = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    let port: u16 = arg("--port").and_then(|p| p.parse().ok()).unwrap_or(5191);
    let assets: Option<bagscan_relay::Assets> = arg("--dir").map(|d| {
        let dir = PathBuf::from(d);
        Arc::new(move |p: &str| std::fs::read(dir.join(p)).ok()) as bagscan_relay::Assets
    });
    let diag = bagscan_relay::diag::Diag::start(env!("CARGO_PKG_VERSION"), "BagScan", false);
    let rl = bagscan_relay::Relay::new(Some(Arc::new(move || diag.get())), assets);
    let l = bagscan_relay::bind(&[port]).await?;
    println!("listening on {}", l.local_addr()?.port());
    bagscan_relay::serve(rl, l).await
}
