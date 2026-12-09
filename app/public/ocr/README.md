# 文字识别模型

用于“未读出”标签的 C 编号文字识别（二维码读不出时的补救），只在用到时才下载。

- `ch_PP-OCRv4_det_infer.onnx`：文本检测
- `ch_PP-OCRv4_rec_infer.onnx`：文本识别
- `ch_PP-OCRv4_rec_keys.txt`：识别字典（从模型元数据 `character` 导出，onnxruntime-web 读不到元数据）

来源：[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) PP-OCRv4 中文移动端模型，ONNX 版取自 [RapidOCR](https://github.com/RapidAI/RapidOCR)（rapidocr_onnxruntime 1.x 自带）。两者均为 Apache-2.0 协议。

运行时 `onnxruntime-web` 的 wasm 不放在这里，构建时从 node_modules 复制到 `ocr/ort/`（见 vite.config.ts）。
