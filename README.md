<div align="center">

# DeepSeek-Chat-Enhanced

[简体中文] |
[English](README.en-US.md)

</div>

> [!IMPORTANT]
> 本仓库是 DeepSeek 官方仓库 [Chat-Demo](https://github.com/deepseek-ai/chat-demo/) 的增强分支,由社区维护,与 DeepSeek 官方无直接关联。

DeepSeek 官方开源的仓库 [Chat-Demo](https://github.com/deepseek-ai/chat-demo/) 是一个基于 DeepSeek API 的静态聊天示例。无需应用后端,浏览器直接请求配置的 API 服务。

这是一个基于 [deepseek-ai/Chat-Demo](https://github.com/deepseek-ai/chat-demo/) 的分支版本,整合了 dsh 的部分增强功能,使您的聊天体验更加友好。

本分支对源仓库做了以下 **功能增强**：

1. 效仿 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的理念 “Everything is a Plugin.”,引入了插件体系,制定了统一的插件规范。
2. 内置了以下基础插件：

| 插件名称 | 介绍 |
|:---:|:---:|
| `dsc-core` | dsc核心,运行Chat-Demo的基本服务 |
| `dsc-plugin-engine` | dsc插件引擎,实现插件体系的中间层 |
| `dsc-market` | dsc插件市场,读取外源插件索引,为插件面板的「插件市场」提供列表与查询 |
| 其他同源插件 | 详见 [dsc-inner-plugin 仓库](https://github.com/omds-chat/dsc-inner-plugin) |

其中 `dsc-market` 是宿主能力,由插件引擎装载,为插件面板的「插件市场」提供数据,但不作为普通插件条目显示,也不进入插件列表的任何分组;`dsc-core` 与 `dsc-plugin-engine` 是宿主侧的基础模块,同样不进入插件列表。

我们沿用了 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的部分设计理念和仓库规范,但针对 Chat 场景我们做了一些 **必要的改变**,详见 [DSC与DSH差异文档](docs/intro/dsc-diff-dsh.md)


## 在线体验

点击 [在线体验](https://omds-chat.github.io/chat/) 即可使用,也可以前往 [Releases](https://github.com/omds-chat/DeepSeek-Chat-Enhanced/releases) 下载压缩包,解压后双击 `index.html` 在本地使用,无需安装或构建。

第一次使用时的 API Key 获取、填写与费用说明,以及「设置 → 数据管理」中的用户偏好导出与导入规则,见 [首次使用指南](docs/user/guide/first-use.md)([English](docs/user/guide/first-use.en-US.md))。

注意,我们只提供 **静态网页(无Agent能力)** 和部分必要插件(上述同源插件)的制作、展示与分发,**不提供任何** 付费服务、后端服务。另外,我们还会收录一些由社区开发者制作的外源插件,该部分插件的引入由用户 **自行判断并承担** 安全风险,请确保只引入你 **信任安全** 的插件。

> [!WARNING]
> 温馨提示：使用 DeepSeek-Chat-Enhanced 及其在线网页一样需要依赖模型 API 服务并产生资费,但这些费用本身并不会进入 omds-chat 的钱包。<br>
> 除非您订阅了 Token Plan 、有免费额度的渠道或者预算充足,否则不要轻易使用 DeepSeek-Chat-Enhanced,以防止产生预期外的资费。

> [!CAUTION]
> 请保护好你的 API Key,因为它直接保存并暴露在浏览器储存中。<br>
> 不要轻易启用未知来源的、不受用户本人信任的任何插件,以防止你的 API Key 、会话内容发生泄露造成不必要的损失。<br>
> 由 [omds-chat/dsc-inner-plugin](https://github.com/omds-chat/dsc-inner-plugin) 提供的插件不会试图泄露你的凭证和数据。<br>
> 由 [awesome-dsc-plugin](https://github.com/omds-chat/awesome-dsc-plugin) 收录的插件可能存在审查遗漏,使用前请先查证其来源和安全性。<br>
> 如遇恶意插件,你可以 [提交Issue](https://github.com/omds-chat/awesome-dsc-plugin/issues/new) 或 [联系 awesome-dsc-plugin](mailto:JularDepick@gmail.com?subject=恶意插件举报) 甚至 [直接联系 omds-chat](mailto:JularDepick@gmail.com?subject=恶意插件举报) 进行举报、要求移除。但我们无法挽回你的损失,请及时移除恶意插件并更新您的 API Key 。


## 插件面板

插件面板是应用内管理插件的入口,占据主区域:展开侧边栏时,「插件」入口位于会话列表上方的导航区,点击即切换到插件页;再次点击该入口不会切回对话,点击任意会话或点「开启新对话」可回到对话;桌面端侧边栏收起后,入口保留在左侧窄导航轨的插件图标处;该轨底部还有设置入口,鼠标悬停或键盘聚焦图标时显示提示;移动端仍使用抽屉。

| 标签页 | 作用 |
|:---:|:---:|
| 已安装 | 列出插件的名称、版本、状态与来源,可启用、停用、卸载,并查看插件日志 |
| 插件市场 | 读取插件索引并列出可安装的插件,可刷新索引并直接安装 |

页头的「添加插件」菜单提供两个安装入口:「从地址安装」在列表上方展开地址安装面板,输入插件产物的 `https` 地址即可安装,清单由产物自带的 `manifest` 导出提供;「从本地文件安装」选择一个离线包文件,安装前可在「从本地安装插件」对话框中核对插件名称、版本、作者与签名状态。

安装记录与启用状态保存在浏览器本地,下次打开页面时自动恢复。来自在线来源的插件在出现新版本时显示「可更新」,可在面板中直接更新。

普通用户的操作说明见 [插件使用指南](docs/user/guide/plugins.md) 。


## 插件市场

插件合集的在线列表站点已可访问:[awesome-dsc-plugin 在线合集列表](https://omds-chat.github.io/awesome-dsc-plugin/);收录说明与收录范围见 [awesome-dsc-plugin 仓库](https://github.com/omds-chat/awesome-dsc-plugin)。

同源插件由 [dsc-inner-plugin 仓库](https://github.com/omds-chat/dsc-inner-plugin) 收录;该合集的 Pages 地址只作为插件市场取数基址,没有面向浏览器的首页。

插件收录申请详见 [omds-chat/awesome-dsc-plugin](https://github.com/omds-chat/awesome-dsc-plugin/) 。

插件市场收录的插件 **必须符合** [dsc插件开发规范](https://github.com/omds-chat/dsc-plugin-template/blob/main/specs/plugin-develop-spec.md) 。

插件来源遵循证书签名体系:每个来源持有由 omds-chat 根证书签发的签名证书,插件产物与网页产物都带该来源的签名,浏览器在安装、启动插件与打开页面时校验。插件作者还可以用自己的私钥对同一插件额外签名,该签名与来源签名并存。

来源可信性由证书链证明,插件市场、插件面板与网页运行时按同一套证书校验,没有额外的合集信任签名。校验不通过时只给出警告,不阻止安装或使用,由你自行判断是否继续。

签发工具、重签时机、吊销与私钥边界见 [信任链与 PKI 签名](docs/user/develop/basic/trust-chain.md) 。


## 证书与信任数据

`certs/` 目录是公开证书与公钥的唯一来源:

```
certs/
├── ds-chat/             # 根证书与根公钥
├── ds-chat-pages/       # 网页签名的 EEC 证书与公钥
├── dsc-inner-plugin/    # 同源插件合集的 EEC 证书与公钥
├── awesome-dsc-plugin/  # 插件合集的 EEC 证书与公钥,每个合集一个这样的来源目录
├── manifest.json        # 合集证书登记清单
└── schemas/             # 上述 JSON 的 Schema 与索引说明(见 certs/schemas/README.md)
```

- 私钥不在此目录: 根私钥只在组织离线签名环境,EEC 私钥只在各合集的 CI secrets。
- 每个来源目录里同时放该来源的证书公钥 `<来源 id>-eec-secret.pub`;根目录的 `ds-chat/` 还放根证书公钥 `ds-chat-root-ca-secret.pub`。
- 插件作者公钥属于各插件合集自身,不放进这里。
- 网页与插件的信任数据只从 `certs/` 取: CI 把它原样放进并行的 `certs` 分支,发布结构与 `certs/` 保持一致,信任清单 `index.json` 放在并行的 `trusted-manifest` 分支。
- 构建时把 `certs/ds-chat/ds-chat-root-ca.crt` 内嵌进产物;离线运行拉不到在线副本,内嵌的根证书是离线可用的前提。

## 制作插件

每一个dsc插件在 **开发阶段** 都是一个独立的项目,你可以用 **任何编程语言** 编写插件的逻辑,只需要保证 **构建的运行时产物** 符合 [**插件运行时规范**](https://github.com/omds-chat/dsc-plugin-template/blob/main/specs/plugin-runtime-spec.md) 即可保证插件的识别和运行。

为保证插件的规范性、可维护性,方便你的插件能被更多人使用和二次开发,我们更推荐你使用 omds-chat 提供的 [dsc插件模板](https://github.com/omds-chat/dsc-plugin-template) 进行插件开发。

每一个dsc插件在 **运行阶段** 都是一个符合 [插件运行时规范](https://github.com/omds-chat/dsc-plugin-template/blob/main/specs/plugin-runtime-spec.md) 的 `js脚本` 。

插件产物可以导出具名 `manifest`,用户从地址安装时就不需要再提供清单,清单字段与导出形态见 [插件运行时规范](https://github.com/omds-chat/dsc-plugin-template/blob/main/specs/plugin-runtime-spec.md) ,最小示例见 [从零编写一个 dsc 插件](docs/user/develop/framework/build-a-plugin.md) 。

dsc插件由 `dsc-plugin-engine` 负责引入,并通过交互 `dsc-plugin-engine` 提供的标准接口来有限地控制整个Chat及其页面。绕过 `dsc-plugin-engine` 直接交互 `dsc-core` 是不合适的,该行为会被 `dsc-plugin-engine` 识别并报出警报给用户。

详见 [build-a-plugin.md](docs/user/develop/framework/build-a-plugin.md) 。


## 版权与许可

Copyright &copy; 2026 omds-chat

版权信息详见 [COPYRIGHT](COPYRIGHT) 。

本分支在源仓库上所做的新增、修改、合并,均按 [Apache-2.0](LICENSE) 许可证授权,随产物一同分发。

源仓库的内容沿用 [MIT](LICENSE.deepseek) 许可证,随产物一同分发。第三方依赖和插件遵循各自的许可证。


## 安全政策

详见 [安全政策文档](SECURITY.md) 。

网页产物对每个代码文件单独签名,页面运行时静默校验,校验不通过只提示一条警告,详见 [网页签名与运行时校验](docs/user/develop/basic/web-signature.md) 。


## 贡献指南

详见 [CONTRIBUTING.md](CONTRIBUTING.md) 。
