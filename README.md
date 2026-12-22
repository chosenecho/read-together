<p align="center"><img src="https://raw.githubusercontent.com/ChosenEcho/read-together/main/icons/icon.png" width="112" height="112" alt="一起阅读 图标"></p>

<h1 align="center">一起阅读 · dsh-reading</h1>

<p align="center"><strong>让对话读懂你正在看的文字型 PDF，也让你随时回到原文。</strong><br>Read Together</p>

<p align="center"><a href="https://github.com/ChosenEcho/dsh-plugin-index">一起试试 · Try Together</a> · <a href="https://chosenecho.github.io/dsh-plugin-index/index.json">在 Harness 中发现全部插件</a></p>

---

## 插件简介

dsh-reading 是 Harness 的轻量 PDF 阅读插件。它给普通对话补上一双看文字型 PDF 的眼睛，再加一个简单的阅读面板：你翻到哪一页，AI 就能按需读那一页的原文；只有你明确让它翻页时它才翻。它不是 PDF 工具箱，不提供书内搜索、高亮批注、导出或读图识别。

下文说明 0.3.0 的用法。开发设计见[产品需求](docs/PRD.md)、[架构](docs/architecture.md)、[界面](docs/ui-design.md)和[测试与验收](docs/testing.md)。

## 安装

在 DeepSeek Harness Web profile 中运行：

```sh
dsh plugin --profile web add github:ChosenEcho/read-together
```

也可把仓库地址交给有本机 profile 访问权限的 AI 助手，要求先检查 Harness 与 Node.js 版本、确认 profile 路径、备份配置，再按官方流程安装，并在重启后确认插件加载。执行前查看计划修改的文件。升级前备份 profile。卸载运行 `dsh plugin --profile web remove dsh-reading`，不会删除工作区作品。升级后请完整重启 Harness。

## 适用 PDF

- 当前工作区内、不超过 64 MiB、有**原生文字层**且可提取正文的 PDF，例如电子书、论文、报告。面板可以显示页面，但对话取页只取原生文字。
- 不支持纯扫描图片型、照片转 PDF、转为轮廓的文字、OCR 隐藏文字层、无文字的图片页、密码 PDF、EPUB 和网页。取不到文字时会如实说明，不猜测，不读图，不安装或调用 OCR。

页码标签和内嵌目录可有可无：有则在界面显示、可用来跳页；没有也不影响使用。它们不会交给模型。

## 对话示例

- “打开 reading-demo.pdf。”
- “这一页讲了什么？”
- “把前面一页翻译一下。”
- “翻到下一页。”
- “第 2 页讲了什么？”
- “给这一页加个书签，叫渡口与桥。”
- “回到渡口与桥。”
- “先收起来吧。”

## 主要能力

- **打开与阅读**：在阅读面板里选择或切换工作区 PDF；按文件名或目录过滤列表（只过滤文件，不搜索正文）；翻页、输入文件页序、调整缩放、查看内嵌目录并跳页。
- **按需取文字**：只有你提问后，模型才用 `reading_document` 的 `pages` 读取当前 PDF 的一页文字，一次一页，单页最多 20000 个字符（超出会截断并标明）。取页只读，不移动你的阅读位置。`pages` 默认读你本轮发言时正在看的那一页；“前面一页”“后面一页”这类相对说法由插件按发言时的位置解析。
- **明确才翻页**：只有你说“翻到下一页”“翻到第 10 页”等明确要求时，`navigate` 才移动阅读面板；越界会说明并停在原页。普通提问如“第 10 页讲了什么”只读取内容，不改变当前页。
- **书签**：在面板里新增、编辑、删除、点击跳转，或在对话里明确要求添加、列出、打开、删除、修改书签。书签跨会话保存在工作区，不改原 PDF。
- **模型知道得很少**：常驻上下文只有当前 PDF 的工作区相对路径和你发言时的文件页序；收起后不提供当前页。总页数、页码标签、目录、版本等内部信息不交给模型。

## 数据与升级

- 唯一长期保存的用户数据是工作区根目录的 `.dsh-reading-bookmarks.json`（整页书签的位置、标题和可选备注）。共享工作区时注意文件权限和内容。
- 阅读位置只在当前阅读视图里保留：收起后同一会话再打开会回到原页；新会话从第 1 页开始，除非用书签或明确指定页码。不跨会话共享或同步位置。
- 0.2.0 的 `.dsh-reading-*-notes.json`（批注/笔记）和 `.dsh-reading-*-progress.json`（共享进度）文件**保留、不删除、不读取、不写入**；旧批注和高亮不迁移到 0.3.0，如需保留旧批注请保留 0.2.0 或另存记录。
- 不依赖也不调用旧的 `dsh-pdf-index`。之前单独安装或部署过它、现在不再需要的话，可以按旧方式停用并移除插件（`dsh plugin --profile web remove dsh-pdf-index`），保留它的数据目录即可。

## 兼容性与限制

仅支持 PDF，不支持 EPUB、网页、密码 PDF、OCR、读图识别、书内搜索、批注或 PDF 导出；不跨设备同步位置。模型辅助阅读使用当前 Harness 会话，阅读面板需保持在线。运行环境见 [package.json](package.json) 的 `engines`（Node.js ≥24，Harness ≥0.3.0-rc.3）。`npm test` 当前包含 13 个文件 103 项测试；本仓的 DSH L3 剧本回归覆盖 P01–P04，共 10 个场景。第五阶段的真实模型和 Desktop 验收结果见[验收记录](docs/acceptance.md)。

## 开发与测试

准备 Node.js 24+，在仓库根目录运行：

```sh
npm ci --ignore-scripts
npm run build
npm test
```

`npm run build` 用 esbuild 从 `client.js` 重建 `bundle.js`，并从 `pdfjs-dist` 复制 `pdf.worker.mjs` 和 `PDFJS-LICENSE`；修改客户端或升级 PDF.js 后请提交更新后的这三个文件。`npm test` 运行 `node --test *.test.mjs tests/*.test.mjs`，当前 13 个测试文件共 103 项。运行时依赖只有 `pdfjs-dist`；目标架构见[架构设计](docs/architecture.md)。

## 一起试试插件矩阵

[查看系列索引与其他独立插件](https://github.com/ChosenEcho/dsh-plugin-index)。反馈问题时请附 Harness 与 Node.js 版本、复现步骤和脱敏日志。请勿上传私人文档、凭据或完整会话记录。

---

MIT License · 许可证文本见 [LICENSE](LICENSE)。PDF.js 的许可证见 [PDFJS-LICENSE](PDFJS-LICENSE)。
