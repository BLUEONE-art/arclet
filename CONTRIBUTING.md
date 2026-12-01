# 贡献指南

本项目采用 PolyForm Noncommercial 1.0.0，贡献、派生版本和再分发须符合非商业许可。提交 PR 表示你有权贡献相关代码，并同意按本项目许可提供该贡献；不要提交雇主或其他第三方未授权公开的材料。

1. 使用 Node.js 20+，执行 npm ci、npm test、npm run build、npm run check:release。
2. 交互修改运行相关独立浏览器回归。测试使用模拟 localhost 页面与临时 profile，不读日常 Chrome profile。
3. 分发构建保持封闭 Shadow DOM，不增加远程代码、遥测、后台轮询或新的权限而不说明用途。
4. 只提交源码，不提交 node_modules、dist、artifacts、真实书签 / 浏览器存储、日志、截图或凭据。
5. 描述复现和预期。通过单测不等于全站视觉兼容，避免绝对性能承诺。

## 功能方向

保留极简 56px / 260px 自绘侧栏，按需打开页面和真实固定页映射。不要误将保存链接当成实时标签；同图标不同 URL、真实同 URL 双标签需要保留各自身份。

## 发布

发布者应核对构建与 Release ZIP 一致，附带 LICENSE / NOTICE / PRIVACY.md，并检查源码及提交历史无个人或内部数据。GitHub ZIP 为开发者模式安装，不是 Chrome Web Store 自动更新渠道。
