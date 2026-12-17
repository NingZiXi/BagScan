# macOS 安装说明

BagScan 桌面版的 macOS 版是通用包，Apple 芯片（M 系列）和 Intel Mac 都能用，需要 macOS 11 及以上。

## 安装

1. 从 [GitHub Releases](https://github.com/NingZiXi/BagScan/releases/latest) 下载 `BagScan-Desktop-macOS.dmg`。
2. 打开 dmg，把 BagScan 拖进“应用程序”。
3. 从“应用程序”里打开 BagScan。

## 第一次打开被拦

BagScan 没有苹果开发者签名，也没有经过苹果公证（要每年付费的苹果开发者账号）。程序本身带临时（ad-hoc）签名，能保证安装包完整，但第一次打开时 macOS 仍可能提示“无法验证开发者”。确认安装包是从本项目 Releases 下载的，就可以：

1. 先双击打开一次（会被拦下，点“完成”或“好”）。
2. 打开“系统设置 → 隐私与安全性”，往下翻，在“安全性”里点“仍要打开”，输入密码确认。

之后就能正常打开了。步骤见[苹果的说明](https://support.apple.com/zh-cn/102445)。软件内的自动更新不会再被拦。

## 提示“已损坏，无法打开”

这句话不一定是下载坏了，也可能是签名有问题。先从 Releases 重新下载最新的 dmg 再装一次。还是不行的话，请[提 issue](https://github.com/NingZiXi/BagScan/issues)，写上 BagScan 版本、macOS 版本、芯片（Apple 芯片 / Intel），以及在“终端”里运行下面这行的输出：

```sh
codesign --verify --deep --strict --verbose=2 /Applications/BagScan.app
```

请不要改 BagScan.app 里面的文件，也不要整个关掉 Gatekeeper。

## 连手机

手机和 Mac 连同一个 Wi-Fi（或者 Mac 连着手机热点），在 BagScan 里点“连接手机”扫码。第一次连的时候，如果 macOS 问“是否允许 BagScan 接受传入网络连接”，点“允许”，不然手机连不上。

---

# macOS installation

The macOS build is a universal app (Apple silicon and Intel), macOS 11 or later.

1. Download `BagScan-Desktop-macOS.dmg` from [GitHub Releases](https://github.com/NingZiXi/BagScan/releases/latest), open it and drag BagScan into Applications.
2. BagScan is ad-hoc signed but not notarized by Apple. If macOS blocks the first launch, open it once, then go to **System Settings → Privacy & Security → Open Anyway** ([Apple's instructions](https://support.apple.com/en-us/102445)). In-app updates are not blocked again.
3. If macOS says BagScan "is damaged", download the latest dmg again. If it persists, open an [issue](https://github.com/NingZiXi/BagScan/issues) with the BagScan and macOS versions, your chip type and the output of `codesign --verify --deep --strict --verbose=2 /Applications/BagScan.app`. Don't modify files inside the app or turn off Gatekeeper.
4. When you first connect your phone, allow BagScan to accept incoming network connections if macOS asks.
