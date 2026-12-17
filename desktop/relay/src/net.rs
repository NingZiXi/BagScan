//! 本机的局域网 IPv4，常见热点网段和真实网卡排前面（和 relay.go 的 lanAddresses 一样的打分）
use serde::Serialize;
use std::net::IpAddr;

#[derive(Serialize, Clone, Debug)]
pub struct LanIp {
    pub address: String,
    pub name: String,
}

const VIRTUAL: &[&str] = &["vmware", "virtualbox", "vbox", "vethernet", "hyper-v", "wsl", "docker", "loopback", "tailscale", "zerotier", "bluetooth", "teredo", "isatap"];

fn score(name: &str, a: &str) -> i32 {
    let lower = name.to_lowercase();
    let mut s = 0;
    if VIRTUAL.iter().any(|v| lower.contains(v)) {
        s -= 10;
    }
    if a.starts_with("192.168.137.") || a.starts_with("172.20.10.") {
        s += 3; // Windows 移动热点、iPhone 热点
    }
    if a.starts_with("192.168.") {
        s += 2;
    }
    if a.starts_with("10.") {
        s += 1;
    }
    if lower.contains("wi-fi") || lower.contains("wifi") || lower.contains("wlan") || name.contains("无线") {
        s += 1;
    }
    s
}

pub fn lan_addresses() -> Vec<LanIp> {
    let mut out: Vec<(i32, LanIp)> = local_ip_address::list_afinet_netifas()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(name, ip)| match ip {
            // 169.254 是没拿到地址的网卡，手机连不过来
            IpAddr::V4(v4) if !v4.is_loopback() && !v4.is_link_local() => {
                let address = v4.to_string();
                Some((score(&name, &address), LanIp { address, name }))
            }
            _ => None,
        })
        .collect();
    out.sort_by_key(|x| std::cmp::Reverse(x.0));
    out.into_iter().map(|(_, ip)| ip).collect()
}

#[cfg(test)]
mod tests {
    use super::score;

    #[test]
    fn hotspot_and_wifi_rank_above_virtual() {
        assert!(score("WLAN", "192.168.137.1") > score("WLAN", "192.168.1.5"));
        assert!(score("WLAN", "192.168.1.5") > score("以太网", "10.0.0.5"));
        assert!(score("vEthernet (WSL)", "172.20.10.2") < score("以太网", "10.0.0.5"));
        assert!(score("无线网络连接", "10.1.1.1") > score("以太网", "10.1.1.1"));
    }
}
