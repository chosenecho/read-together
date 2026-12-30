<p align="center"><img src="icons/icon.png" width="88" alt="一起阅读图标"></p>

<a id="一起阅读--read-together--dsh-reading-together"></a>

# 一起阅读 · Read Together

在 DeepSeek Harness 里读 PDF，选一段原文就能向 AI 提问或请它翻译。

[一起试试](https://github.com/ChosenEcho/try-together) · [数据与隐私](https://github.com/ChosenEcho/try-together/blob/main/document/privacy.md) · [常见问题](#常见问题) · [反馈问题](https://github.com/ChosenEcho/try-together/issues/new/choose)

<a id="第一次使用"></a>
<a id="一起阅读能做什么"></a>

## 先试一次

1. 把一份能复制正文的 PDF 放进当前工作区。点击右侧「阅读」，按文件名或目录找到它并打开。
2. 拖选一句话，点「引用」。对话草稿里会出现带文件名和页序的引文，此时还没发送。
3. 输入「用一个生活中的例子解释这句话」，检查引文后发送。读完回答，可以对照右侧原文核实解释。

[周末读书会实机示例](https://github.com/ChosenEcho/try-together/blob/main/document/showcase/README.md#一起阅读) · [下载 21 秒演示](https://raw.githubusercontent.com/ChosenEcho/try-together/main/document/showcase/read.mp4)　示例使用脚本模型。

[![一起阅读 · 选中描写桥影的句子](https://raw.githubusercontent.com/ChosenEcho/try-together/main/document/showcase/read-select.png)](https://github.com/ChosenEcho/try-together/blob/main/document/showcase/README.md#一起阅读)

## 安装与升级

[让 AI 安装](https://github.com/ChosenEcho/try-together/blob/main/document/install-ai.md)

本仓 `dsh-reading-together` 版本为 0.8.1（[变更记录](CHANGELOG.md)），目前是面向 **DSH 0.4.1-alpha.1** 的 Alpha 候选，支持 DSH Web 和 Desktop，需要 Node.js 24 或更高版本。

升级前备份 DSH 配置、工作区 PDF 和工作区根目录的 `.dsh-reading-bookmarks.json`（如有），记下当前版本和启用状态。若曾安装旧包 `dsh-reading`，请先停用并卸载旧包。升级后恢复启用状态并完整重启 DSH。核对版本，打开原 PDF，点一个已有书签，确认能回到预期页面。

## 使用方法

<a id="适用-pdf"></a>

### 选一份适合阅读的 PDF

使用当前工作区内、大小不超过 **64 MiB** 的 PDF。原生文字层和已有的 OCR 文字层都可以。先复制一段正文，检查有没有漏句、乱码或双栏串行。少量断行和空格通常不影响理解。

<a id="阅读位置与原文"></a>

### 问一页，或翻到另一页

工具栏可输入页序、翻页或通过内嵌目录跳转。页序从 PDF 的第 1 页算起，可能与书上印的页码不同。可按需缩放、适合宽度或显示整页。

把鼠标放在正文上滚动。整页看得下时，向下滚一格翻到下一页，向上滚一格返回上一页。放大后，滚到页底再往下滚就能接着读下一页，滚到页顶再往上滚会回到上一页末尾。按住 `Ctrl` 向上滚放大，向下滚缩小。

- 停在第 10 页问「上一页讲了什么？页面别动」，AI 可以读取第 9 页，面板仍显示第 10 页。要一起看原文，可以说「翻到第 9 页」。
- 在第 10 页引用一句话，翻到第 12 页再发「这句话和这一页的论证有什么关系？」引文仍来自第 10 页，「这一页」指发送时的第 12 页。等待回答时继续翻页不会改掉这个位置。

<a id="选中文字与引用"></a>

### 引用、翻译与回看

在当前页拖选或双击选词，点「引用」「翻译」或「复制」。按 Esc 收起浮层后，仍可用 Ctrl+C（macOS 用 ⌘C）复制。

- 「引用」可从不同页面或文档逐条添加。发送前可移除单条引用，也可在输入框旁点「定位原文」，按路径、页序和片段选回来源。全屏时可点「返回阅读」。
- 「翻译」会在草稿中加入翻译指令和引文，默认译成 DSH 当前显示的语言。例如，在英文界面选中中文段落，草稿会请 AI 将它译成英语。发送前可修改目标语言或补充术语要求。连续添加多段时，语言、草稿和光标位置不变可共用一条指令。

阅读界面支持中文、英语、日语、西班牙语、法语、德语、俄语和葡萄牙语。在 DSH「设置 → 常规 → 语言」中切换后，新指令跟随新语言，已有草稿和引用保持原样。

### 下次接着读

点「书签」为当前页添加标题和可选备注，或说「给这一页加书签，叫研究方法」。在同一工作区的新会话里说「打开《报告.pdf》的书签‘研究方法’」即可按书签回到原页。书签按整页保存，不标记选区。

<a id="数据与升级"></a>

## 数据与隐私

插件只读 PDF。**打开文档不会自动把整份 PDF 发给模型。** 当前 DSH 会话按以下方式使用阅读数据。

| 操作 | 模型能收到什么 |
| --- | --- |
| 阅读面板可见时发送消息 | PDF 的工作区相对路径和发言时的文件页序。总页数、页码标签和内嵌目录不随位置发送。 |
| AI 调用阅读工具取文 | 每次一页的可提取文字，最多 20,000 个字符，截断时会注明。取文本身不会翻页。 |
| 选中、复制、引用或翻译 | 选中和复制不发给模型。引用和翻译先写入 DSH 草稿，手动发送后模型才收到完整选文、相对路径和页序。 |
| 请 AI 查找或管理书签 | 工具可返回书签标题、备注和位置。路径不明时，AI 可能通过 DSH 文件工具读取整个工作区书签文件。 |

阅读界面和翻译目标只使用 DSH 提供的当前语言，包括 DSH 自动选定的语言。插件不会自行查询系统或浏览器的语言偏好来决定翻译目标或界面语言。

插件长期保存的用户数据只有工作区根目录的 `.dsh-reading-bookmarks.json`。共享工作区前请检查书签内容和文件权限。同一会话收起后重开当前文档可回到原页，新会话不继承进度。

收起面板会停止提供新的阅读位置。若翻页或收起状态未赶上首次请求前的上下文刷新，模型仍可能收到旧位置。稍后同步的发言位置可用于校正对应消息尚未执行的操作，无法改写已发出的请求。同一会话的校正在取文或其他操作执行之前处理，切换文档、收起或迟到的结果不会改绑其他消息。书签并发写入若发生冲突，须重新核对，不覆盖其他会话已确认的记录。

收起面板后，草稿里的引用仍在。发送前请逐条移除不想分享的引文。关闭面板、删除书签或卸载插件都无法撤回模型已收到的内容。草稿和会话记录由 DSH 管理。

## 卸载与回退

在原配置中停用并卸载 `dsh-reading-together`，完整重启 DSH。Web 可运行 `dsh plugin --profile web remove dsh-reading-together`。卸载会保留工作区 PDF 和书签文件。

需要回退时，移除当前包，装回原版本并恢复配置和启用状态。重启后检查 PDF 和书签。恢复书签备份前，先另存现有文件，避免覆盖升级后新增的记录。

- 0.2.0 的 `.dsh-reading-*-notes.json` 和 `.dsh-reading-*-progress.json` 保留在原处，本版不会读取、修改或删除这些文件。旧批注和高亮不会迁移，请在升级前另存记录或保留旧版供回退。
- 一起阅读不依赖旧的 `dsh-pdf-index`。若曾单独安装且已不再需要，可停用并移除它，保留数据目录。Web 命令为 `dsh plugin --profile web remove dsh-pdf-index`。

<a id="兼容性与限制"></a>

## 常见问题

**页面看得清，为什么选不中，或 AI 读出来顺序不对？**

页面图像清晰也可能没有可用文字层。纯扫描件、照片页、转成轮廓的文字无法直接取文。双栏串行或正文缺失时，请换用文字层完整、顺序正确的版本。插件不做 OCR、读图或版面重建，也不支持密码 PDF、EPUB、网页、书内全文搜索、批注或 PDF 编辑与导出。

**中文、日文或韩文 PDF 需要另装 CMap 吗？**

不需要。部分 PDF 需要 CMap 字符映射表，PDF.js 会从插件随包提供的 `cmaps/` 加载。若升级后提示映射表加载失败，请检查安装包是否完整。CMap 无法给扫描页生成文字层。

**为什么跳页后还在原处？**

指定不存在的页序会保留原位置。相对翻页越界会停在首页或末页；询问不存在的页面则会提示越界。若已有书签打不开，检查 PDF 是否移走、改名或删页。替换同名文件后，书签仍按原页序定位，内容可能已变。

**怎么反馈问题？**

[提交问题](https://github.com/ChosenEcho/try-together/issues/new/choose)时请注明 Web 或 Desktop、DSH、Node.js 和插件版本，附复现步骤、预期与实际结果。取文问题可提供自制示例和脱敏日志，请勿上传私人文档、书签文件、凭据或完整会话。

<a id="开发与测试"></a>

## 开发与维护

[文档导航](https://github.com/ChosenEcho/read-together/blob/main/docs/README.md) · [AI 开发约定](https://github.com/ChosenEcho/read-together/blob/main/AGENTS.md) · [架构设计](docs/architecture.md) · [测试规范](docs/testing.md) · [需求覆盖清单](docs/coverage.md) · [版本要求](package.json)

在仓库根目录使用 Node.js 24+ 重建并运行单元测试。

```sh
npm ci --ignore-scripts
npm run build
npm test
```

构建使用 esbuild 从 `client.js` 生成 `bundle.js`，并从 `pdfjs-dist` 复制 `pdf.worker.mjs`、`PDFJS-LICENSE` 和 `cmaps/`。修改客户端或升级 PDF.js 后核对并提交受影响的产物。提交、合并和正式发布前运行 `npm run regression` 完成 L0–L2 回归。

<a id="一起试试插件矩阵"></a>

[MITNC-1.1（No Capture）](LICENSE) · [PDF.js 许可](PDFJS-LICENSE) · [Adobe CMap 许可](cmaps/LICENSE)
