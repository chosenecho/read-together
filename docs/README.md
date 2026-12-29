# 一起阅读 · 文档导航

仓内协作与审查见 [AI 开发约定](../AGENTS.md)。

## 使用

从[安装与升级](../README.md#安装与升级)和[使用方法](../README.md#使用方法)开始。判断 PDF 是否适用、区分取文与翻页，见[产品需求](PRD.md)。共享工作区前查看[数据与隐私](../README.md#数据与隐私)，旧版批注和书签的处理见[卸载与回退](../README.md#卸载与回退)。

## 实现

根目录的 `index.mjs` 注册服务端工具和上下文，`client.js` 接入阅读面板与对话。排查发言位置、迟到请求和书签存储时，按[架构设计](architecture.md)查找对应模块。选区、引用与翻译的交互见[界面规范](ui-design.md)。

`locale/` 存放 DSH 各内置语言的插件名称、介绍、阅读界面文案和翻译指令。语言范围见[产品需求](PRD.md#语言来源与范围)。`icons/` 存放插件图标。[构建脚本](../build.mjs)生成客户端包，并生成[不读取浏览器语言的 worker](architecture.md#语言服务)，从 PDF.js 复制许可和 `cmaps/` 字符映射表。

## 验证

按[产品断言覆盖](coverage.md)从需求找到用例，再按[测试与验收](testing.md)运行。日常和提交前执行工程回归 `npm run regression`；用户要求或改动可能影响用户体验时，按测试规范中的操作清单做产品体验，不默认执行。根目录的测试覆盖各模块与产品流程，`tests/product/` 提供夹具，`tests/regression/` 负责完整回归和基线比较。产品体验需要宿主或模型验证时，用[本仓测试工具](../testkit/README.md)运行 `tests/scenarios/` 中的场景。

## 发版

[包清单](../package.json)的 `version` 是插件版本，`engines.dsh` 是支持的精确宿主版本。核对[锁文件](../package-lock.json)顶层和根包的版本、[安装说明](../README.md#安装与升级)与[变更记录](../CHANGELOG.md)。提交、合并和正式发布前运行 `npm run regression`，从 `.regression/report.json` 核对结果和包摘要。
