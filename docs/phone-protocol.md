# 手机中转接口

电脑上的 BagScan 和手机之间的局域网中转。三份实现，行为必须一致：

| 实现 | 位置 | 谁用 | 默认端口 |
| --- | --- | --- | --- |
| Node | `app/lan/relay.mjs` | 开发服务器、`pnpm lan` | 跟开发服务器 |
| Go | `helper/relay.go` | BagScan 助手（嘉立创、KiCad 插件） | 5190 |
| Rust | `desktop/relay` | 桌面版 | 5191（被占用时往后找） |

改接口时三边一起改，再跑一遍黑盒测试（三份实现跑同一套检查；没装 Go / Rust 的自动跳过）：

```sh
cd app && node lan/protocol-check.mjs          # 全部
cd app && node lan/protocol-check.mjs rust     # 只测一份
```

手机页面放在助手 / 桌面版里（改手机页面后，插件那边要升助手版本和 `HELPER_MIN`，见 `app/src/lib/lan.ts`）。

## 约定

- 所有接口在 `/api/lan/` 下；其他路径是网页（单页应用，找不到的路径回首页；`/assets/` 长缓存，其余 `no-cache`）。
- 每个响应都带 `Access-Control-Allow-Origin: *` 和 `Access-Control-Allow-Private-Network: true`，`OPTIONS` 回 204。
- 除 `info` 外都要带 `?k=<口令>`。口令每次启动随机生成，放在给手机扫的二维码里；不对回 403 `{error, code: "bad-key"}`。
- 出错回 `{error: "说明"}`：不是 JSON 400，空文件 400，太大 413，没有这张照片 404，不认识的接口 404。
- `wait=<毫秒>` 的长轮询最多等 25 秒。
- 照片收件箱最多存 24 小时、512 MB，超了先丢最旧的。

## 接口

| 方法 | 接口 | 谁调 | 说明 |
| --- | --- | --- | --- |
| GET | `info` | 电脑（只限本机地址） | `{key, port, ips: [{address, name}], phoneAgo, diag}`。`phoneAgo`：手机上次来访距今毫秒，没来过为 `null`；`diag`：`{version, firewall: ok/missing/unknown/dev, networks: [{name, alias, category}]}` |
| POST | `upload?task=&name=` | 手机 | 请求体是照片原始字节，`Content-Type` 默认 `image/jpeg`；回 `{seq, pcOnline}` |
| GET | `inbox?after=<seq>[&wait=]` | 电脑 | 新照片 `[{seq, task, name, type, size, time}]` |
| GET | `file?seq=` | 电脑 | 照片字节，`Content-Type` 是上传时的类型 |
| POST | `ack?seq=` | 电脑 | 处理完再删（页面中途刷新不丢照片） |
| PUT / GET | `tasks` | 电脑写，手机读 | 待补拍的标签 `[{id, title, hint, thumb, photo, box}]` |
| PUT / GET | `previews` | 电脑写，手机读 | 整张照片的预览 `{照片id: {name, url, w, h, bags}}` |
| PUT / GET | `state?name=` | 电脑写，手机读 | 小块共享状态，`name` 只能是 1–20 个小写字母；没写过读到 `null`。扫码焊接用 `solder`、`board` |
| POST | `note` | 电脑 | `{seq?, text, tone?}`，识别结果回给手机 |
| GET | `notes?after=<n>` | 手机 | `[{n, seq?, text, tone?, time}]`，最多留 500 条 |
| GET | `changes?after=<ver>[&wait=]` | 手机 | 共享内容（state / tasks / previews / notes / 新上传）一变就回 `{ver}`；写入一样的内容不算变化 |
| GET | `ping` | 手机 | `{pcOnline, pending}`；非本机地址来的请求记为“手机来过” |

`tasks`、`previews`、`state` 的读取带 `ETag`（内容哈希），`If-None-Match` 对得上回 304；超过 1 KB 且请求带 `Accept-Encoding: gzip` 时压缩。
`pcOnline`：电脑页面 10 秒内来过（`info`、`inbox`、写 `tasks` / `state` 都算）。
