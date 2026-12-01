<div align="center">

# Arclet · 小弧

### 不换浏览器，把喜欢的 Arc 侧栏体验带到 Chrome。

**悬停侧栏 · 全局搜索 · 最近优先 · 按需开页 · 分组管理**

[**⬇ 一键下载安装包 · 免编译**](https://github.com/BLUEONE-art/arclet/releases/download/v0.17.13/arclet-0.17.13.zip)　|　[**三步安装**](#三步安装)　|　[功能一览](#把这些-arc-风格体验带到-chrome)　|　[版本说明](https://github.com/BLUEONE-art/arclet/releases/tag/v0.17.13)

**Chrome 128+ · v0.17.13 公开测试版 · 非商业使用许可**

</div>

Arclet（小弧）是一款轻量 Chrome 扩展：把散落的标签页收进侧栏，把收藏目录变成可搜索的工作分组。平时只留一列图标；需要时悬停展开，搜索后只打开你选中的页面。

**保留 Chrome，换一种更专注的标签管理方式。** Arclet 借鉴 Arc 的部分交互，不是 Arc 官方产品，也不是完整浏览器复刻。

> **下载一键完成，首次加载需要三步。** 当前通过 GitHub 分发，尚未上架 Chrome Web Store；不能像商店一样点击“添加到 Chrome”就自动安装。下面的成品 ZIP 无需 Node.js、无需编译，不需要运行安装脚本。

## 0.17.13 更新

- **点击正文及时收起**：不再因鼠标持续移动而反复重置倒计时；外点立即关闭搜索卡并优先收起侧栏，滚动延迟与旧动画回调不会把它重新撑开。
- **固定导航不再重复偏移**：修正自动定位的嵌套固定容器被二次让位，避免收起后网站导航盖住正文。
- **搜索先关闭，再开页**：单选和多选先关闭浮窗，再等待后台操作；按需开页与已有页面复用不变。
- **已开分组页完整同步**：包含尚未公开的 0.17.12 修复，按当前窗口真实标签归属显示后台页和恢复页，组旁显示已开数量；未打开的收藏仍只在搜索中显示。

原配色、常用入口、悬停动效及权限保持，无新增运行依赖、后台轮询或遥测。仍是公开测试版，复杂网站兼容与长期资源占用欢迎反馈。

## 三步安装

### 1. 下载并解压

点击 **[⬇ 下载 Arclet 成品安装包](https://github.com/BLUEONE-art/arclet/releases/download/v0.17.13/arclet-0.17.13.zip)**，解压到一个长期保留的文件夹。根目录应能看到 `manifest.json`。

不要下载绿色 Code 菜单的源码 ZIP，也不要选择 Release 自动生成的 Source code 压缩包；它们是给开发者构建用的。

### 2. 加载到 Chrome

在地址栏输入 **`chrome://extensions`** → 打开右上角 **开发者模式** → 点击 **加载已解压的扩展程序** → 选择上一步的文件夹。

### 3. 启用侧栏

将 Arclet 固定到工具栏，打开普通 HTTP/HTTPS 网页，点击插件图标。允许所需网站访问后，左侧出现窄栏；悬停即可展开。

**只想先试一下？** 保持“点击时”授权即可。想让已允许的网站重启后自动显示，在扩展详情页按需调整网站访问权限。临时 `activeTab` 授权不等于永久跨站点权限。

> 首次使用前建议备份 Chrome 书签。书签整理会直接修改 Chrome 收藏。企业管理的浏览器可能禁止开发者扩展，请遵循所在组织的规则。

## 把这些 Arc 风格体验带到 Chrome

| 你喜欢的体验 | Arclet 怎么做 |
| --- | --- |
| **侧栏代替挤在一起的标签** | 默认 56px 单列图标，悬停展开 260px 名称；普通网页正文让位，离开后收起。顶部原生横向标签仍保留。 |
| **有层级的工作分组** | Chrome 书签目录作为分组，支持父 / 子层级。显示当前窗口实际打开的组成员（包括后台页与恢复页），组旁标注数量；未打开的收藏只在搜索里查看，不恢复整组。 |
| **悬停搜索目录** | 组名旁弹出搜索卡，完整收藏目录只在这里查看；输入有焦点时仍能滚动和切换分组。 |
| **只打开此刻需要的页面** | 点击哪页才开哪页，多选只打开勾选项。已有标签优先复用，不重复创建一组网页。 |
| **全局搜索 / 命令入口** | 搜已开页面、书签、本机分组记录和最近使用网址；支持网址跳转、默认引擎搜索及标签操作命令。 |
| **最近使用的页面在前** | 根据 Chrome 公开访问时间及插件本机记录排序；固定页和手动顺序不会被最近排序打乱。 |
| **固定页与常用入口** | 固定区跟随真实 Chrome 固定页；保存的常用入口独立折叠，关闭页面不删除入口，下次明确点选再打开。 |
| **直接在侧栏整理** | 右键改名、固定 / 取消固定、移组、复制链接、保存书签；支持分组新建、移动、拖排和显示图标。 |
| **多选与撤销** | Command/Ctrl 点击多选，Shift 连选；批量移组或保存成新目录，部分整理支持有限撤销。 |

### 实际界面

下图来自独立模拟网页，不包含个人标签、收藏或业务内容。

**窄栏与展开状态** — 图标列在需要时展开，工作页与目录分层显示。

<p>
  <img src="docs/images/sidebar-compact.png" width="49%" alt="Arclet 默认窄栏，模拟网页正文让位">
  <img src="docs/images/sidebar-expanded.png" width="49%" alt="Arclet 展开的侧栏与选开工作页">
</p>

**分组搜索** — 卡片在侧栏右侧，下面的分组仍可访问；搜索本身不会打开整组。

<img src="docs/images/group-search.png" width="900" alt="Arclet 在模拟分组旁展示单页搜索结果">

## 快捷键

| 操作 | macOS | Windows / Linux |
| --- | --- | --- |
| 开启 / 关闭侧栏 | Command + Shift + Y | Ctrl + Shift + Y |
| 当前工作页全局搜索浮层 | Command + Shift + K | Ctrl + Shift + K |
| 新标签搜索页 | Command + T | Ctrl + T |
| 侧栏多选 | Command 点击 | Ctrl 点击 |
| 范围选择 | Shift 点击 | Shift 点击 |
| 整理撤销（侧栏非输入框焦点） | Command + Z | Ctrl + Z |

在全局搜索输入 **`>`** 查看标签命令；上下键选择，Enter 执行，Escape 关闭。

本插件会**替换 Chrome 新标签页**。Command/Ctrl + T 仍由 Chrome 创建新页，默认焦点仍在地址栏；点击新页搜索框使用 Arclet 搜索。它不是在原网页上拦截 Command + T 的 Arc 原生浮层。快捷键冲突可在 `chrome://extensions/shortcuts` 调整。

## 轻量，也把边界说清楚

- **按需显示**：主要自绘界面只在启用窗口的活动、已授权 HTTP/HTTPS 页注入；隐藏时释放界面和观察器。
- **本机匹配**：不接入远程搜索建议、遥测、广告或作者服务器，不使用后台心跳或常驻助手。
- **记录有上限**：最近网址最多 1000 条、常用入口最多 12 项，整理撤销为有界会话记录；不是完整浏览历史备份。
- **真实标签身份**：不同页面不会因同图标误并；同网址的两个实际固定标签仍保留各自标签身份。

### 与 Arc 仍有不同

- 不能隐藏 Chrome 顶部标签栏、改写 Chrome 原生纵向标签 UI。若 Chrome 已启用纵向标签，建议切回横向，避免两条侧栏同时占位。
- 不提供 Ctrl + Tab 最近五页切换器、Spaces / 账号隔离、自动归档、完整主题取色或云端工作区共享。
- 受限页面（`chrome://`、其他扩展、内置 PDF、Chrome Web Store 等）不能注入；不提供隐身侧栏。
- 本机分组记录不是 Chrome 保存组私有数据库，不会凭空恢复所有历史分组。
- 可见 iframe、视频、密码框、原生弹层或已有站点过渡时，优先安全降级：侧栏仍动画，正文一次性让位。复杂站点、缩放和固定容器仍需要兼容反馈。
- 有限撤销不包含关闭标签恢复、完整历史或 Redo。测试通过不等于全站兼容、长期零泄漏或零开销。
- 主要实测环境是 macOS；Windows / Linux 需要更多反馈。当前为中文界面。

## 更新、停用和卸载

**更新**：从 [Releases](https://github.com/BLUEONE-art/arclet/releases) 下载新版成品，替换原安装文件夹中的文件，然后在扩展管理页点“重新加载”。不要删除扩展后重装来更新，以免丢失本机记录。GitHub 开发者模式安装不会自动更新。

**停用**：点击工具栏图标或侧栏关闭按钮，停用当前窗口预览并恢复网页布局；明确的默认开 / 关偏好跨重启保留，仍受权限限制。

**卸载**：扩展管理页可删除插件。卸载清除扩展本机数据，**不会撤销已经进行的 Chrome 书签修改**。

## 权限与隐私

| 权限 | 用途 |
| --- | --- |
| `tabs` / `tabGroups` | 读取标题、网址和分组，切换 / 固定 / 移动 / 关闭明确选择的标签。 |
| `bookmarks` | 搜索收藏；明确的管理动作直接修改 Chrome 书签。 |
| `storage` | 保存偏好、入口、显示名、最近记录、分组映射和有限撤销。 |
| `scripting` / `activeTab` / 可选站点权限 | 将侧栏显示在被允许的普通网页上。 |
| `favicon` | 使用 Chrome 图标接口展示页面图标。 |
| `search` | 明确提交时调用 Chrome 默认搜索引擎。 |
| `sidePanel` | 兼容扩展面板宿主，主要交互仍是网页内自绘侧栏。 |

不向作者服务器上传标签、书签、网页正文或搜索输入。明确打开网址 / 提交网页搜索时，目标网站和默认搜索引擎收到相应请求。若 Chrome 开启书签同步，修改可能由浏览器同步到其他设备。完整说明见 [PRIVACY.md](PRIVACY.md)。

## 开发与反馈

普通用户使用上面的成品 ZIP 即可。开发者需要 Node.js 20+、npm，打包需要 `zip`：

```sh
git clone https://github.com/BLUEONE-art/arclet.git
cd arclet
npm ci
npm test
npm run build
npm run check:release
npm run package
```

构建输出在 `dist/`，安装包在 `artifacts/`。浏览器回归使用独立临时 profile：

```sh
npx playwright install chromium
npm run check:pins
npm run check:jitter
npm run check:drawn
npm run check:startup
npm run check:dismiss
npm run check:live-tabs
npm run check:transitions
```

可通过 `BOOKMARK_CHROMIUM_EXECUTABLE` 指定 Chrome for Testing；不要使用日常 Chrome profile。测试只创建模拟页面 / 书签，结束后清理。

遇到问题，请提交 [Issue](https://github.com/BLUEONE-art/arclet/issues)，说明 Chrome 版本、系统、复现步骤和预期 / 实际效果。截图前隐藏私人网址、登录参数和业务信息；不要上传真实书签、浏览器 profile、令牌或密码。欢迎符合许可的 Pull Request，见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 非商业许可

采用 **PolyForm Noncommercial 1.0.0**：允许符合许可证的非商业使用、研究、修改及再分发；商业用途需另行授权，再分发须保留许可证与 Required Notice。

本项目限制商用，因此是**源码公开（source-available）**，不是通常允许商用的 OSI 开源许可。完整法律条款见 [LICENSE](LICENSE)。

Copyright 2026 BLUEONE-art. Arclet 与 Google Chrome、Arc 及其他浏览器品牌无隶属、官方合作或背书关系。
