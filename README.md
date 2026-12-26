<p align="center"><img src="https://raw.githubusercontent.com/ChosenEcho/read-together/main/icons/icon.png" width="112" height="112" alt="一起阅读 图标"></p>

<h1 align="center">一起阅读 · Read Together · dsh-reading-together</h1>

<p align="center"><strong>读到哪一页，就和 AI 聊到哪一页。</strong><br>Read Together</p>

<p align="center"><a href="https://github.com/ChosenEcho/dsh-plugin-index">一起试试 · Try Together</a> · <a href="https://chosenecho.github.io/dsh-plugin-index/index.json">在 Harness 中发现全部插件</a></p>

---

## 一起阅读能做什么

在 DeepSeek Harness 里，一边看 PDF，一边和 AI 讨论原文。读到难懂的一段，选中它，点「引用」，再问一句“这里为什么能得出这个结论？”引用会带上文件名和页码，方便你对照原文。

- **问这一页**　打开阅读面板，直接问“这一页的主要观点是什么？”如果你在等待回答时继续翻页，AI 仍会按你提问时的页面作答。
- **翻译选文**　选中一句或几段外文，点「翻译」。你可以先补充术语要求，再发送给当前会话里的 AI。
- **对照阅读**　从不同页面或文档各选一段，依次加入对话，让 AI 比较两段话的异同。
- **回到原文**　给重要页面加上书签和备注。下次在同一个工作区里，告诉 AI 书签名就能回到那一页。

## 第一次使用

1. 把 PDF 放到当前工作区，点击右侧「阅读」选择文件，或直接说“打开《逻辑学》这份 PDF”。
2. 用目录或页码框找到要读的页面。问“上一页讲了什么？页面别动”，可以一边看当前页，一边回顾上一页。
3. 拖选正文或双击选词，在浮层中选择「引用」「翻译」或「复制」。引用和翻译只会填入草稿，由你决定何时发送。

## 安装

**旧版升级**　包名从 `dsh-reading` 改为 `dsh-reading-together`。保留工作区内的 PDF 和 `.dsh-reading-bookmarks.json`，新包沿用原书签文件。请备份当前 Harness 配置，停用并移除旧包，再在同一环境安装新包，按原启用状态恢复并完整重启。不要同时启用两包。若安装失败，移除新包并从备份恢复旧版。

在 DeepSeek Harness Web profile 中运行：

```sh
dsh plugin --profile web add github:ChosenEcho/read-together
```

也可把仓库地址交给有本机 profile 访问权限的 AI 助手，要求先检查 Harness 与 Node.js 版本、确认 profile 路径、备份配置，再按官方流程安装，并在重启后确认插件加载。执行前查看计划修改的文件。升级前备份 profile。卸载运行 `dsh plugin --profile web remove dsh-reading-together`，不会删除工作区作品。升级后请完整重启 Harness。

## 适用 PDF

- 当前工作区内、不超过 64 MiB、已有可直接提取的文字层、正文基本完整且阅读顺序正确的 PDF，例如电子书、论文、报告。原生文字和已有 OCR 文字均可。
- 不支持纯扫描图片型、照片转 PDF、转为轮廓的文字、无文字的图片页、密码 PDF、EPUB 和网页。取不到文字时会如实说明，不猜测，不读图，不安装或调用 OCR。

页码标签和内嵌目录可有可无：有则在界面显示、可用来跳页；没有也不影响使用。它们不会交给模型。

## 选中文字与引用

在当前页拖选文字，或双击选词。松开鼠标后，在选区附近点击「引用」「翻译」或「复制」。按 Esc 可收起浮层，仍可用 Ctrl+C（macOS 用 ⌘C）复制。

「引用」会把选文放入当前会话的草稿，并将焦点移到对话输入框。你可以继续输入问题、从其他页添加引用，或单独移除其中一条。点击发送后，模型会收到完整选文、工作区相对路径和选文所在的文件页序。仅选中或复制不会发送内容。

点击「翻译」，输入框会填入「翻译以下文字：」和带来源的选文。你可以补充目标语言、术语或格式要求，再自行发送。连续选择多段翻译时，未改动的草稿可共用一条提示词。

例如，在第 10 页引用一句话，翻到第 12 页再问「这句话和这一页有什么关系？」。引文仍来自第 10 页，「这一页」指第 12 页。

## 阅读位置与原文

- 阅读面板可见时，插件向当前会话提供 PDF 的工作区相对路径和你发言时的文件页序。收起面板后停止提供当前位置。
- AI 按需读取原文，每次一页，最多 20,000 个字符，超出时会注明。读取原文本身不会翻页。
- 文件页序从第 1 页开始，可能与书上印刷的页码不同。相对翻页越界时停在首页或末页，指定不存在的页码时保留原位置。

## 数据与升级

- 唯一长期保存的用户数据是工作区根目录的 `.dsh-reading-bookmarks.json`（整页书签的位置、标题和可选备注）。共享工作区时注意文件权限和内容。
- 阅读位置只在当前阅读视图里保留：收起后同一会话再打开会回到原页；新会话从第 1 页开始，除非用书签或明确指定页码。不跨会话共享或同步位置。
- 0.2.0 的 `.dsh-reading-*-notes.json`（批注/笔记）和 `.dsh-reading-*-progress.json`（共享进度）文件**保留、不删除、不读取、不写入**；旧批注和高亮不迁移到 0.3.0，如需保留旧批注请保留 0.2.0 或另存记录。
- 不依赖也不调用旧的 `dsh-pdf-index`。之前单独安装或部署过它、现在不再需要的话，可以按旧方式停用并移除插件（`dsh plugin --profile web remove dsh-pdf-index`），保留它的数据目录即可。

## 兼容性与限制

仅支持 PDF，不支持 EPUB、网页、密码 PDF、自动文字识别、读图识别、书内搜索、批注或 PDF 导出；不跨设备同步位置。模型辅助阅读使用当前 Harness 会话，阅读面板需保持在线。支持 DeepSeek Harness `0.3.0-rc.1` 至 `0.3.0-rc.5`，需要 Node.js 24 或更高版本。详见 [package.json](package.json) 的 `engines`。开发设计见[产品需求](docs/PRD.md)、[架构](docs/architecture.md)和[界面规范](docs/ui-design.md)。测试范围见[测试规范](docs/testing.md)，各版本实测结果见[验收记录](docs/acceptance.md)。

## 开发与测试

准备 Node.js 24+，在仓库根目录运行：

```sh
npm ci --ignore-scripts
npm run build
npm test
```

`npm run build` 用 esbuild 从 `client.js` 重建 `bundle.js`，并从 `pdfjs-dist` 复制 `pdf.worker.mjs` 和 `PDFJS-LICENSE`；修改客户端或升级 PDF.js 后请提交更新后的这三个文件。`npm test` 运行 `node --test *.test.mjs tests/*.test.mjs`。运行时依赖只有 `pdfjs-dist`；目标架构见[架构设计](docs/architecture.md)。

## 一起试试插件矩阵

[查看系列索引与其他独立插件](https://github.com/ChosenEcho/dsh-plugin-index)。反馈问题时请附 Harness 与 Node.js 版本、复现步骤和脱敏日志。请勿上传私人文档、凭据或完整会话记录。

---

MIT License · 许可证文本见 [LICENSE](LICENSE)。PDF.js 的许可证见 [PDFJS-LICENSE](PDFJS-LICENSE)。
