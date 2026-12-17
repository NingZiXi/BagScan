//! 自检：防火墙放行规则、电脑连着的网络（手机连不上时告诉用户该连哪个 Wi-Fi）。
//! 起 PowerShell 很慢，后台定时刷新，info 里只读缓存。和 helper/windows.go 的 diagState 一样的格式。
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Diag {
    inner: Arc<Mutex<Value>>,
}

impl Diag {
    /// rule：安装时加的防火墙规则名；check_firewall 为 false 时（开发运行）报 dev
    pub fn start(version: &str, rule: &'static str, check_firewall: bool) -> Diag {
        let d = Diag { inner: Arc::new(Mutex::new(json!({ "version": version, "firewall": "unknown", "networks": [] }))) };
        let me = d.clone();
        std::thread::spawn(move || loop {
            let nets = networks();
            let fw = if !check_firewall { "dev" } else if firewall_ok(rule) { "ok" } else { "missing" };
            {
                let mut v = me.inner.lock().unwrap();
                if let Some(n) = nets {
                    v["networks"] = n;
                }
                v["firewall"] = json!(fw);
            }
            std::thread::sleep(std::time::Duration::from_secs(120));
        });
        d
    }

    pub fn get(&self) -> Value {
        self.inner.lock().unwrap().clone()
    }
}

#[cfg(windows)]
fn ps(script: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // 输出统一成 UTF-8（Wi-Fi 名称可能是中文）
    let script = format!("[Console]::OutputEncoding = [Text.Encoding]::UTF8; {script}");
    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[cfg(windows)]
fn networks() -> Option<Value> {
    let out = ps("$n = @(Get-NetConnectionProfile | Where-Object { $_.IPv4Connectivity -ne 'Disconnected' } | ForEach-Object { @{ name = $_.Name; alias = $_.InterfaceAlias; category = [string]$_.NetworkCategory } }); ConvertTo-Json -Compress -InputObject $n")?;
    serde_json::from_str(&out).ok()
}

#[cfg(windows)]
fn firewall_ok(rule: &str) -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let q = rule.replace('\'', "''");
    let out = ps(&format!("$r = Get-NetFirewallRule -DisplayName '{q}' -ErrorAction SilentlyContinue | Where-Object Enabled -eq 'True' | Get-NetFirewallApplicationFilter; ($r | ForEach-Object Program) -join '|'"));
    let exe = exe.to_string_lossy().to_lowercase();
    out.is_some_and(|o| o.split('|').any(|p| !p.is_empty() && p.to_lowercase() == exe))
}

#[cfg(not(windows))]
fn networks() -> Option<Value> {
    None
}

#[cfg(not(windows))]
fn firewall_ok(_rule: &str) -> bool {
    true
}
