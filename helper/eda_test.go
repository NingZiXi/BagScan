package main

import "testing"

// 嘉立创开着时跑这个测试应输出 true
func TestEdaRunning(t *testing.T) { t.Logf("edaRunning=%v", edaRunning()) }
