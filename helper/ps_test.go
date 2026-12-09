package main

import "testing"

// PowerShell 输出里的中文（网络名、带中文用户名的路径）要原样拿到
func TestPSEncoding(t *testing.T) {
	out, err := ps(`'中文测试'`, false)
	if err != nil || out != "中文测试" {
		t.Fatalf("literal: err=%v out=%q", err, out)
	}
	out, err = ps(`$n = @(Get-NetConnectionProfile | ForEach-Object { @{ name = $_.Name; alias = $_.InterfaceAlias } }); ConvertTo-Json -Compress -InputObject $n`, false)
	t.Logf("networks: err=%v out=%s", err, out)
}
