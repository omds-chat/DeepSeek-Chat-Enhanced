# 从零编写一个 dsc 插件

本文从一个空文件开始,写出一份能被 dsc 识别、安装并运行的插件,并说明如何验证、打包与分发。

## 插件是什么

dsc 插件在运行阶段就是一个符合 [dsc 插件产物规范](../basic/plugin-product-spec.md) 的 `js` 文件:它以 ESM 形式被 `dsc-plugin-engine` 加载,导出一个插件对象,在激活时拿到引擎提供的 `context`。

插件与宿主之间只有一条通道:`context` 上的受限能力对象。插件拿不到 `dsc-core` 的内部接口、`zustand` store 句柄与 IndexedDB 句柄,也拿不到任何 DOM 或插槽接口。绕过 `context` 直接操作宿主不受支持,引擎会识别这类行为并提示用户。

插件的运行状态有四种:

| 状态 | 含义 |
|:---:|:---:|
| `registered` | 已登记,尚未启动 |
| `active` | 已激活,能力可用 |
| `inactive` | 已停用,能力与挂载点已撤销 |
| `failed` | 启动失败,原因记录在插件日志与列表的错误字段 |

挂载点是插件声明要挂到宿主哪个回调位置:清单用 `mounts` 列出位置名,激活时再按位置登记处理器。后文的「[逐段说明](#逐段说明)」给出两项挂载点的差别。

## 运行环境

| 项 | 说明 |
|:---:|:---:|
| 运行位置 | 浏览器页面主线程 |
| 可用 API | 浏览器 API,例如 `localStorage`、`setTimeout`;联网不在其中,须走宿主提供的网络能力 |
| 不可用 | Node 内置模块、后端接口、本地文件系统、自行联网 |
| 依赖 | 不得新增运行依赖 |
| 宿主版本 | dsc-core `1.0.0`,对应清单的 `engines` 字段,写成单段版本范围 |

产物按普通 ESM 在页面内 `import`,因此必须是浏览器能直接解析的模块代码,不能包含 `require` 或打包器专用的运行时占位。

### 联网

联网受宿主管控,插件只能经宿主提供的网络能力发起请求:内置插件用 `context.net.getText` 与 `context.net.postJson`,协议、方法、响应类型、体积与超时都由宿主落实。

第三方插件当前拿不到这项能力:清单里申请 `net:fetch` 会被拒绝,与申请一个不存在的能力表现一致。需要联网的第三方插件应向宿主说明用途,由宿主决定是否开放。

资产读取是另一条通道:第三方插件可以申请 `assets:read`,用 `context.assets.readText` 或 `readBytes` 按地址读取远端文本或字节。它不是通用联网:只允许 GET、只允许 https(回环地址可用 http)、不带凭证,并且有体积上限与超时。

供应端点执行是第三条通道:第三方插件申请 `provider:source` 与 `provider:run` 后,可以在自己声明的端点上发起一次调用。它不是通用联网:只能打到注册表里选中的端点,端点基址在声明时校验,凭证由用户填写、引擎在执行时读取,请求形态与回流解析都由内核决定,插件既不能改地址,也拿不到 Key。

这条口径是契约约束,不是技术隔离:插件产物与宿主同源运行在同一个页面里,引擎无法在技术上阻止同源代码直接调用浏览器全局的 `fetch`。直接调用属于不合规,不能作为插件可以自行联网的依据。

## 最小可运行示例

### 源码

下面的代码申请两项能力:`events:session` 用于订阅会话与生成状态变化事件,`plugins:storage` 用于保存自己的计数。

```ts
import type { PluginContext, PluginManifest } from './components/dsc-plugin-engine/index.js'

// 插件清单,从地址安装时以它为准
export const manifest: PluginManifest = {
  id: 'dsc-demo-log',
  name: 'Demo Log',
  version: '1.0.0',
  engines: '^1.0.0',
  capabilities: ['events:session', 'plugins:storage'],
  mounts: ['session:changed'],
}

// 启动入口,引擎在激活时调用,超时 5 秒
export const activate = (context: PluginContext) => {
  const stored = context.storage.get('switch-count')
  let count = typeof stored === 'number' ? stored : 0
  context.events.on('session:changed', (event) => {
    count += 1
    context.storage.set('switch-count', count)
    context.log('session:changed -> ' + String(event.activeId ?? 'none') + ' generating=' + String(event.generating) + ' (' + count + ')')
  })
}

// 停用入口,可选;引擎在停用后仍会执行 events.on 返回的释放函数
export const deactivate = () => {}
```

`import type` 只是为了让编辑器拿到类型提示,编译后不会留在产物里。该路径指向本仓库的类型定义;独立插件项目可以复制这份类型声明,或使用 omds-chat 提供的 dsc 插件模板。

`session:changed` 的载荷是 `{ type, activeId, generating, generation? }`:`generating` 只读表示当前活动会话是否正在生成;`generation` 只在某个会话开始或结束生成时出现,为 `{ sessionId, generating }`(`true` 开始、`false` 结束,可能是后台会话)。普通会话切换与会话列表更新不带 `generation`;生成起止复用 `events:session` 与 `session:changed`,不另设能力或挂载点,也不暴露 store 句柄。

### 产物

插件最终交付的是去掉类型标注的 ESM 文件,内容与上面的源码等价:

```js
export const manifest = {
  id: 'dsc-demo-log',
  name: 'Demo Log',
  version: '1.0.0',
  engines: '^1.0.0',
  capabilities: ['events:session', 'plugins:storage'],
  mounts: ['session:changed'],
}

export const activate = (context) => {
  const stored = context.storage.get('switch-count')
  let count = typeof stored === 'number' ? stored : 0
  context.events.on('session:changed', (event) => {
    count += 1
    context.storage.set('switch-count', count)
    context.log('session:changed -> ' + String(event.activeId ?? 'none') + ' generating=' + String(event.generating) + ' (' + count + ')')
  })
}
```

### 逐段说明

| 部分 | 作用 |
|:---:|:---:|
| `export const manifest` | 安装依据。用户从地址安装时不必再提供清单;写在 `default` 导出对象上也能识别,模块顶层的具名导出优先 |
| `capabilities` | 申请的能力,必须在核心能力表内且不得重复。未申请的能力被调用时抛 `PluginCapabilityError` |
| `mounts` | 声明要挂载的位置。只有声明了 `session:changed` 才能调用 `context.events.on('session:changed', ...)`;只有声明了 `chat:before-request` 才能调用 `context.chat.onBeforeRequest(...)` |
| `slots` | 声明要登记的 UI 槽位白名单。只有申请了能力 `ui:slot` 并把槽位写入 `slots`,才能用 `context.ui.registerSlot(slot, descriptor)` 登记该槽位,并用 `context.ui.onSlotAction`、`context.ui.onSlotData` 与 `context.ui.onSlotDocument` 登记该槽位的动作、数据与文档处理器 |
| `conflicts` | 冲突的插件 id,在安装期与启用期都生效,两个方向都算:安装时本清单列出的插件已安装、或某个已安装插件的清单里声明排斥本插件,都会发出警告且不拒绝安装——对方处于启用状态时新插件保持停用并写入待决定记录,对方已停用时仅警告;启用时只算正在运行的插件,冲突则按保守策略处置——把冲突双方全部停用、把这组冲突写进待决定记录,再由用户在插件面板选择保留哪一个;两边互相声明时按双向冲突处置,方向只影响文案 |
| `activate(context)` | 启动入口,可返回 Promise;抛错或超过 5 秒会让插件进入 `failed`,引擎与其他插件继续运行 |
| `deactivate()` | 停用入口,可选,可返回 Promise,超时 3 秒;之后引擎执行 `events.on` 返回的释放函数并清空挂载点 |

插件 id 的仓库约定是以 `dsc-` 开头。引擎的格式校验为小写字母开头、允许数字与连字符、长度 3 到 64。

### 能力清单

| 能力 | 可见范围 | `context` 成员 | 限流 |
|:---:|:---:|:---:|:---:|
| 无 | 全部插件 | `context.id` | — |
| 无 | 全部插件 | `context.version` | — |
| `sessions:list` | 全部插件 | `context.sessions.list` | 30 次 / 10 秒 |
| `sessions:read` | 全部插件 | `context.sessions.read` | 30 次 / 10 秒 |
| `sessions:rename` | 全部插件 | `context.sessions.rename` | 5 次 / 10 秒 |
| `events:session` | 全部插件 | `context.events.on` | 5 次 / 10 秒(仅登记) |
| `notify` | 全部插件 | `context.ui.notify` | 10 次 / 10 秒 |
| `settings:locale` | 全部插件 | `context.settings.locale` | 60 次 / 10 秒 |
| `settings:surface` | 全部插件 | `context.settings.register`、`context.settings.values`、`context.settings.overrides`、`context.settings.onChange` | 60 次 / 10 秒 |
| `ui:slot` | 全部插件 | `context.ui.registerSlot`、`context.ui.onSlotAction`、`context.ui.onSlotData`、`context.ui.onSlotDocument` | 20 次 / 10 秒(仅登记) |
| `plugins:storage` | 全部插件 | `context.storage.get`、`set`、`remove` | 100 次 / 10 秒 |
| `chat:request` | 全部插件 | `context.chat.onBeforeRequest` | 10 次 / 10 秒(仅登记) |
| `assets:read` | 全部插件 | `context.assets.readText`、`context.assets.readBytes` | 120 次 / 10 秒 |
| `provider:source` | 全部插件 | `context.provider.registerSource`、`context.provider.unregisterSource` | 50 次 / 10 秒(仅登记；注销不占名额) |
| `provider:run` | 全部插件 | `context.provider.run` | 10 次 / 10 秒 |
| `net:fetch` | 仅内置插件 | `context.net.getText`、`context.net.postJson` | 10 次 / 10 秒 |

`context.id` 与 `context.version` 是引擎注入的两个只读成员,分别取自清单的 `id` 与 `version`,不需要申请能力,也不占用限流名额。

上表的限流只约束调用次数。单次超时只对异步成员生效: `context.sessions.list`、`context.sessions.read`、`context.settings.locale`、`context.settings.overrides` 各 3 秒,外源请求由内核自己的超时中止(读取 10 秒、计数请求 5 秒),资产读取同样由内核在 10 秒后中止,`context.provider.run` 的 15 秒只覆盖「建立调用」这一段(`text.generate` 的回流在调用返回后惰性产出,不占这个预算);`context.sessions.rename`、`context.ui.notify` 与 `context.storage.get`、`set`、`remove` 是同步调用,没有超时;`context.settings.register`、`context.settings.values`、`context.settings.onChange` 与 `context.ui` 的四个槽位登记成员(`registerSlot`、`onSlotAction`、`onSlotData`、`onSlotDocument`)同为同步调用;`onSlotDocument` 登记后由宿主发起的 `load`/`save`/`importText`/`exportDocument` 回调是异步的,单次 15 秒超时。

`events:session` 与 `chat:request` 的限流只算登记次数:每次 `context.events.on`、每次 `context.chat.onBeforeRequest` 各占一个名额,之后的事件回调与请求前调用由引擎发起,不再占用名额。`ui:slot` 同为登记型成员:每次 `context.ui.registerSlot`、`context.ui.onSlotAction`、`context.ui.onSlotData`、`context.ui.onSlotDocument` 各占一个名额,槽位动作、槽位数据与文档回调由引擎发起,不占名额。同一插件在一次激活内最多登记 5 个事件处理器,第 6 次登记在 10 秒窗口内抛 `PluginRateLimitError` 并提示 `pluginCallRateLimited`,窗口滚过之后可以继续登记。请求前处理器另有 10 毫秒的单次预算,见下文「[请求前补丁](#请求前补丁)」。

`net:fetch` 只对内置插件开放。第三方插件在清单里申请它时,安装结果为 `unknown-capability`,与申请一个不存在的能力表现一致;调用层还会再校验一次。第三方插件需要联网时由宿主决定是否开放,口径见上文「[联网](#联网)」。

`context.net.postJson` 只发一次 JSON 请求体,不等待响应内容:只允许 https,请求体与响应体上限各 4KB,超时 5 秒,不跟随重定向,响应体被丢弃。它面向不计结果的计数类请求,插件清单仍然只声明 `net:fetch`。

### 资产读取

申请 `assets:read` 后,插件可以按地址读取远端资产包的文本或字节,适合读取托管在 https 地址上的 JSON、图片等资产:

```js
export const manifest = {
  id: 'dsc-demo-asset',
  name: 'Demo Asset',
  version: '1.0.0',
  engines: '^1.0.0',
  capabilities: ['assets:read'],
}

export const activate = async (context) => {
  const result = await context.assets.readText('https://example.com/assets/persona.json')
  if (result.kind === 'content') {
    context.log('内容长度: ' + result.text.length)
  } else if (result.kind === 'status') {
    context.log('对方返回状态码: ' + result.status)
  } else {
    context.log('没有拿到状态码,地址或跨域配置需要确认')
  }
}
```

约束:只允许 GET;协议只允许 https,回环主机(`localhost`、`127.0.0.1`、`[::1]`)允许 http;不携带 Cookie,不发送自定义请求头,地址内嵌用户名或密码会被拒绝;响应体上限 512KB;超时 10 秒。

结果按观察到的事实分三态原样返回,引擎不猜测原因:

| `kind` | 含义 | 能据此判断什么 |
|:---:|:---:|:---:|
| `content` | 取到内容 | 正常消费 `text` 或 `bytes` |
| `status` | 拿到明确的 HTTP 状态码,没有内容 | 对方已放行跨域,状态码是对方给出的结论 |
| `no-status` | 只有网络层失败,没有任何状态码 | 地址无效或对方未开启跨域,两种可能无法区分 |

引擎侧能够确定的拒绝(地址不是绝对地址、协议不符、地址内嵌凭证、体积超限、超时、取消)抛 `PluginAssetError`,`reason` 取值为 `url`、`protocol`、`credential`、`too-large`、`timeout`、`aborted`。

该插件首次访问某个来源地址时,宿主会提示用户一次(同一插件与同一来源只提示一次),提示只说明哪个插件在访问哪个站点,不替用户判断站点是否可信;之后的失败只写入该插件的插件日志。

### 供应端点声明

申请 `provider:source` 后,插件可以声明自己能为宿主提供哪些供应端点(provider endpoint)。声明只交描述,不交执行代码:执行仍在内核,凭证由引擎在执行时取用,插件拿不到。同一插件对同 id 的再次声明替换自己的旧定义,`context.provider.unregisterSource(id)` 同步撤销本插件自己的该 id 声明且不占限流名额。字段、基址规范化与合并冲突口径见 [dsc 插件产物规范](../basic/plugin-product-spec.md) 的「插件声明供应端点」一节。

### 调用供应端点

声明只是把端点交给宿主;要让宿主在自己的端点上执行一次调用,清单还要申请 `provider:run`,然后在激活后用 `context.provider.run(capability, payload, options?)` 发起。两条能力分开的原因:声明是交描述,执行会花用户填的 Key 与端点额度,授权单位不该相同。

端点的选择权在宿主:调用时可在 `options.sourceId` 显式指定一个已注册端点,但该 id 必须由调用插件当前生效拥有(`sourceOwner(sourceId)` 等于调用插件的 `manifest.id`;只登记在同 id 的 `owners` 里、定义一致的后声明方与冲突落败方不算),否则按 `capability-unavailable` 拒绝且不回退到其它端点。未给 `options.sourceId` 时仍取注册表里该能力的第一个端点,保持历史兼容,不核对声明方。插件不能自行改地址或读取凭证,引擎按选中的端点读出 Key,连同描述与载荷交给内核,插件只拿到回流事件或结果。指定的 id 不在注册表里(错误对象的 `sourceId` 为 `null`)、当前生效声明方不是调用插件(`sourceId` 保留该 id)、或该端点由调用方当前生效拥有但未声明本次能力时,均按 `capability-unavailable` 拒绝,不回退到其它端点。

```js
export const manifest = {
  id: 'dsc-demo-source',
  name: 'Demo Source',
  version: '1.0.0',
  engines: '^1.0.0',
  capabilities: ['provider:source', 'provider:run'],
}

export const activate = (context) => {
  context.provider.registerSource({
    id: 'demo-deepseek',
    label: 'Demo DeepSeek',
    format: 'anthropic-messages',
    baseUrl: 'https://api.deepseek.com',
    capabilities: ['text.generate', 'models.list'],
  })
}

export const ask = async (context) => {
  const result = await context.provider.run('text.generate', {
    model: 'deepseek-flash',
    system: '你是助手',
    messages: [{ role: 'user', content: '你好' }],
  })
  if (result.kind !== 'stream') {
    return
  }
  for await (const event of result.events) {
    if (event.type === 'text') {
      context.log(event.text)
    }
  }
}

export const models = async (context) => {
  const result = await context.provider.run('models.list', {})
  if (result.kind === 'models') {
    context.log(result.models.map((model) => model.id).join(','))
  }
}
```

返回形态按能力区分:`text.generate` 给 `{ kind: 'stream', events }`,逐条产出 `text`、`thinking`、`title` 与 `end` 四类事件,鉴权与网络失败要到第一次迭代时才抛出;`models.list` 给 `{ kind: 'models', models }`,每项只有 `id`。本版只接通这两项,其余七项能力在执行前抛 `PluginProviderRunError`,码为 `capability-unimplemented`,重试没有意义。

失败一律抛 `PluginProviderRunError`,按 `error.code` 区分原因,原文在 `error.detail`,错误对象另带 `capability` 与 `sourceId`:

| `code` | 含义 |
|:---:|:---:|
| `credential-missing` | 还没有该「端点 id + 基址」的凭证,或凭证存储读不出来 |
| `credential-stale` | 端点换过主机,旧凭证不能复用 |
| `credential-rejected` | 端点以 401 或 403 拒绝凭证 |
| `capability-unavailable` | 没有端点提供该能力,选中的端点未声明它,指定了不存在的 `sourceId`,或显式 `sourceId` 不属于调用方当前生效拥有的端点 |
| `capability-unimplemented` | 端点声明了该能力,本版尚未接通 |
| `endpoint-unreachable` | 请求没有拿到响应:网络层失败或基址不可用 |
| `protocol-error` | 拿到响应但不符合协议 |

引擎不为这类失败弹宿主提示,由插件决定提示还是降级;需要提示用户时用 `context.ui.notify` 与既有文案键。

各能力的完整签名与可见数据范围见 [dsc 插件开发规范](../basic/plugin-develop-spec.md)。

### 请求前补丁

申请 `chat:request` 并在清单里声明挂载点 `chat:before-request` 后,插件可以为每次请求提供参数补丁:

```js
export const manifest = {
  id: 'dsc-demo-patch',
  name: 'Demo Patch',
  version: '1.0.0',
  engines: '^1.0.0',
  capabilities: ['chat:request'],
  mounts: ['chat:before-request'],
}

export const activate = (context) => {
  context.chat.onBeforeRequest((preview) => {
    // 只在用户要求简短时才收紧输出上限
    if (!preview.lastUserMessage.includes('简短')) {
      return null
    }
    return { maxTokens: 256, systemPromptAppend: '请尽量简短。' }
  })
}
```

处理器拿到的切片只有一项 `lastUserMessage`,即本轮请求里最后一条用户消息的文本;不给整段会话,也不给模型、思考与工具开关。返回 `null` 或什么都不返回表示不改请求。

补丁字段与范围:越界按边界裁剪,未知字段静默丢弃,空白字符串按未提供处理。

| 字段 | 形态 | 范围 | 效果 |
|:---:|:---:|:---:|:---:|
| `temperature` | 数字 | 0 到 2 | 采样温度 |
| `topP` | 数字 | 0 到 1 | 核采样 |
| `maxTokens` | 正整数 | 1 到 4096 | 单轮输出上限 |
| `stop` | 字符串数组 | 最多 4 条,每条最多 32 字符 | 停止词 |
| `systemPromptAppend` | 字符串 | 最多 2000 字符 | 追加到系统提示词之后 |
| `systemPromptReplace` | 字符串 | 最多 8000 字符 | 整体替换系统提示词 |

多个插件同时登记时按登记顺序合并:标量以后登记者为准,`stop` 取并集,`systemPromptAppend` 按顺序拼接。

调用约束:

| 情形 | 行为 |
|:---:|:---:|
| 未申请 `chat:request` 或未声明 `chat:before-request` | 抛 `PluginCapabilityError`,并提示 `pluginCapabilityDenied` |
| 全部处理器共用 10 毫秒预算 | 超预算时整份补丁作废,请求按原参数发出 |
| 处理器抛错 | 整份补丁作废,请求按原参数发出 |
| 补丁被裁剪 | 按边界裁剪后生效,首次提示一次 `pluginRequestPatchClamped` |

补丁不阻断请求:超时或抛错时请求照常发出,原因只写引擎日志(抛错同时写该插件的插件日志),插件列表里不会因此变成 `failed`。同步计算无法中断,10 毫秒是引擎在处理器返回后能判定的边界,不是强制终止。

### 插件设置表面

插件可以给用户提供可配置项:清单申请能力 `settings:surface`,激活期用 `context.settings.register(descriptor)` 登记一份字段描述,宿主据此渲染设置表单(已安装列表点插件名进入详情页)。插件只交描述、不交控件:控件形态、样式与 i18n 全部归宿主,插件不写任何界面代码。

```ts
export const manifest = {
  id: 'demo-settings',
  name: 'Demo Settings',
  version: '1.0.0',
  engines: '^1.0.0',
  capabilities: ['settings:surface'],
}

export const activate = (context) => {
  context.settings.register({
    fields: [
      { key: 'mode', type: 'select', label: '模式', default: 'fast', options: [
        { value: 'fast', label: '快速' },
        { value: 'accurate', label: '精确' },
      ] },
      { key: 'threshold', type: 'number', label: '阈值', default: 0.5, min: 0, max: 1 },
      { key: 'greeting', type: 'text', label: '问候语', default: '你好', maxLength: 20 },
      { key: 'verbose', type: 'switch', label: '详细输出', default: false },
      { key: 'token', type: 'secret', label: '令牌' },
    ],
  })
  // 只读自身设置值:用户覆盖值优先,否则默认值;secret 字段不返回
  const values = context.settings.values()
  context.log('mode = ' + String(values.mode))
}
```

字段描述的规则:

| 字段 | 必填 | 说明 |
|:---:|:---:|:---:|
| `key` | 是 | `^[a-z][a-z0-9-]{0,63}$`,同一份描述内不得重复 |
| `type` | 是 | `switch`、`select`、`number`、`text`、`secret` 之一 |
| `labelKey` / `label` | 是 | 二选一:`labelKey` 用宿主 i18n 字典里的键,`label` 直接给文案(1 到 40 字符) |
| `default` | 非 secret 必填 | 默认值,必须通过该字段自己的取值校验;secret 字段不得有默认值 |
| `min` / `max` / `step` | 否 | number 的取值范围与步进 |
| `maxLength` / `pattern` | 否 | text 的长度上限与形态约束 |
| `options` | select 必填 | 2 到 32 个选项,`{ value, labelKey 或 label }` |

校验即拒绝:重复 key、未知类型、非法 default、非法 labelKey 或编译不过的 pattern 都让整份注册失败,抛 `PluginSettingsError`,`code` 是结构化的问题码,并提示 `pluginSettingsRejected`。最多 32 个字段,描述序列化后不超过 8 KB。登记返回释放函数,停用随引擎清理;同一插件再次登记时替换前一份。

值的语义:

- 插件侧的读取入口有两个:`context.settings.values()` 同步读自身命名空间,用户覆盖值优先,否则默认值;`context.settings.overrides()` 异步读逐字段的覆盖状态,`overridden` 与宿主详情页的「已修改」徽标同一口径;secret 字段没有默认值,`overridden` 恒为 `false`,只回答是否已配置,不返回值。其他插件的设置不可见,secret 字段不返回任何值。
- 插件可以用 `context.settings.onChange(handler)` 订阅设置变更:宿主写侧落盘成功后由引擎回调一次,载荷带本次变化的字段键、变化种类(`added`、`changed`、`reset`)与新覆盖状态;返回释放函数,停用随引擎清理,回调由引擎发起、不占限流名额。
- 写侧在宿主:用户在设置页改动,保存前引擎按描述校验,非法值拒绝落盘;`secret` 字段的值进凭证存储,只写不读。
- 脏值生命周期:改动即脏、保存才落盘、保存失败保留草稿、离开页面丢弃草稿;每个字段可「重置为默认」。
- 登记只在激活期有效:插件未激活时详情页显示「本插件没有可配置项」。

### 注册插件 UI 槽位

插件可以给宿主贡献一块自己的界面:清单申请能力 `ui:slot`,并用 `slots` 白名单逐个声明要登记的槽位,激活期用 `context.ui.registerSlot(slot, descriptor)` 登记一份声明式描述,第一个参数 `slot` 决定落点,描述体不带 `slot` 字段。DeepSeek-Chat-Enhanced 本版开放十三个槽位。每个槽位在预设目录里有 kind (`add` 或 `dispatch`), scope (`root` 或 `session`)、replaceRisk 与 allowedWhen。插件描述不得声明 `kind`、`scope` 或 `replaceRisk`(出现即按 `invalid-kind` / `invalid-scope` / `invalid-replace-risk` 拒绝);本轮不开放 replace 或 takeover。描述可带可选 `priority` 与 `when`。这是可选项:不登记就没有任何入口,插件不碰 `ui:slot` 时界面与现在没有区别。与设置表面同法,插件只交描述、不交控件,不写任何界面代码。

可用槽位:

| 槽位 | 类型 | 宿主落点 | 描述字段 |
|:---:|:---:|:---:|:---:|
| `nav.panel` | 页面型, add, root | 侧边栏会话分组之上的导航行 + 主区整页 | `id`, `titleKey` 或 `title`, `iconKey`?, `order`?, `priority`?, `when`?, `blocks` |
| `conversation.tabs` | 页面型, add, session | 会话视图标签栏里的一个标签 + 主区整页 | 同上 |
| `settings.page` | 页面型, add, root | 系统设置的「插件」分组里的一页 | 同上 |
| `session.panel.section` | 页面型, add, session | 会话视图可收起右栏里的一个带标题段落 | 同上 |
| `nav.side` | 页面型, add, session | 会话视图右栏标签栏里的一个可切换标签 | 同上 |
| `composer.toolbar` | 位置型, add, session | 输入框下方工具条, 左右分开渲染 | `id`, `labelKey` 或 `label`, `actionKey`, `side`?, `order`?, `priority`?, `when`? |
| `composer.notice` | 位置型, add, session | 输入框上方的一条通知条 | `id`, `tone`(`info`/`warning`/`error`), `textKey` 或 `text`, `order`?, `priority`?, `when`? |
| `overlay.notice` | 位置型, add, root | 右上角的全局面板通知栈(按插件分组) | `id`, `level`(取值同上), `textKey` 或 `text`, `order`?, `priority`?, `when`? |
| `message.actions` | 派发型, dispatch, session | 按消息角色派发的操作行, `key` 缺省 `assistant` | `id`, `items`(1 到 8 个 `{ key, labelKey 或 label }`), `key`?, `order`?, `priority`?, `when`? |
| `menu.item` | 位置型, add, session | 会话行与消息的右键菜单; `target=message` 覆盖用户与助手消息 | `id`, `target`(`message`/`session`), `labelKey` 或 `label`, `actionKey`, `order`?, `priority`?, `when`? |
| `message.user-actions` | 位置型, add, session | 用户消息底部动作行 | `id`, `items`(形态同 `message.actions`), `order`?, `priority`?, `when`? |
| `conversation.header.actions` | 位置型, add, session | 会话页头动作 | `id`, `labelKey` 或 `label`, `actionKey`, `order`?, `priority`?, `when`? |
| `message.card` | 派发型, dispatch, session | 对应角色消息上的受限卡片 | `id`, `key`(`user`/`assistant`), `titleKey` 或 `title`, `textKey` 或 `text`, `items`?, `order`?, `priority`?, `when`? |

页面型槽位选中后渲染该页面:`nav.panel`、`conversation.tabs` 与 `settings.page` 在主区整块渲染(设置里的插件页渲染在设置分组内),页面顶部是回到会话的面包屑;`session.panel.section` 与 `nav.side` 渲染在会话视图可收起的右栏,前者按 priority 升序、再按 order 升序、再按登记序排成带标题的段落,后者以标签切换且不改主区与会话上下文,两者都没有可见登记时桌面右栏不渲染;移动端没有并排右栏,会话页头只在有可见右栏内容时显示宿主入口按钮,点击打开一整页承接同样的段落/标签与页面区块,没有可见登记时不显示按钮。位置型与派发型槽位没有整页,只渲染按钮、通知条、动作行、菜单项或受限卡片,点击经 `context.ui.onSlotAction` 登记的处理器回调插件。

```ts
export const manifest = {
  id: 'demo-slots',
  name: 'Demo Slots',
  version: '1.0.0',
  engines: '^1.0.0',
  capabilities: ['ui:slot', 'plugins:storage'],
  slots: ['nav.panel', 'conversation.tabs', 'settings.page', 'composer.toolbar'],
}

export const activate = (context) => {
  const page = {
    id: 'catalog',
    title: '资产目录',
    iconKey: 'browse',
    order: 10,
    blocks: [
      { id: 'intro', type: 'text', text: '浏览来源并安装资产。' },
      { id: 'source-form', type: 'form', fields: [
        { key: 'source-url', type: 'text', label: '来源地址', default: 'https://example.com' },
        { key: 'auto-install', type: 'switch', label: '自动安装', default: false },
      ] },
      { id: 'items', type: 'list', items: [
        { key: 'pkg-a', title: '资产 A', description: '第一个资产', badge: '已收录' },
      ], itemAction: { key: 'install', label: '安装' } },
      { id: 'ops', type: 'actions', items: [{ key: 'refresh-all', label: '刷新目录' }] },
    ],
  }
  const handle = context.ui.registerSlot('nav.panel', page)

  // 用户点击动作按钮时同步回调:载荷 { slot, id, actionId, itemKey?, form?, message? }; message 只在消息相关动作上出现
  context.ui.onSlotAction(handle.slot, (payload) => {
    context.log('slot action: ' + payload.actionId + ' on ' + payload.slot + '/' + payload.id)
    // 异步工作(如安装资产)由插件自行发起,完成后用 notify 提示;
    // 返回 { refresh: true } 让宿主重新索取当前槽位模型
    return { refresh: true }
  })

  // 页面实际渲染或收到刷新指示时同步索取当前模型;返回 null 表示沿用登记时的描述
  context.ui.onSlotData(handle.slot, (slot, id) => {
    if (slot !== 'nav.panel' || id !== 'catalog') {
      return null
    }
    return { ...page, blocks: [/* 按当前数据重新组织 */] }
  })

  // 位置型槽位:输入框下方工具条里的一个按钮,点击走同一份回调(actionId 是 actionKey)
  context.ui.registerSlot('composer.toolbar', {
    id: 'quick-insert',
    label: '快速插入',
    actionKey: 'quick-insert',
    order: 1,
  })

  // 位置型槽位:输入框上方的一条通知条,颜色随 tone
  context.ui.registerSlot('composer.notice', {
    id: 'slow-network',
    tone: 'warning',
    text: '网络较慢,发送前请确认附件已上传完成',
  })
}
```

页面型槽位(`nav.panel`、`conversation.tabs`、`settings.page`、`session.panel.section`、`nav.side`)的描述规则:

| 字段 | 必填 | 说明 |
|:---:|:---:|:---:|
| `slot`(登记第一个参数) | 是 | 槽位名,必须在宿主槽位枚举内且已写入清单 `slots` 白名单;描述体不带 `slot` 字段 |
| `id` | 是 | `^[a-z][a-z0-9-]{0,63}$`,同一槽位内跨插件唯一(先登记者占位),与插件 id 共同构成页面入口的键 |
| `titleKey` / `title` | 是 | 二选一:`titleKey` 用宿主 i18n 字典里的键,`title` 直接给文案(1 到 40 字符);导航行、标签与设置入口的名字用它 |
| `iconKey` | 否 | 图标键,由宿主图标查表解析,未命中时用通用插件图标 |
| `order` | 否 | 同槽位内的次排序键,升序,同值按登记顺序,未给按 0;先按 priority 排 |
| `priority` | 否 | 排序优先键,升序,数值越小越靠前,未给按 0;同值再按 `order` |
| `when` | 否 | 宿主求值的显示条件,取值与判定见下文;省略按 `always` |
| `blocks` | 是 | 1 到 64 个区块,按声明顺序渲染 |

位置型与派发型槽位的描述字段见上文「可用槽位」表:共同字段是 `id` 与可选的 `order`、`priority`、`when`,`labelKey` / `textKey` 与 `label` / `text` 各自二选一(文本上限 2000 字符),`actionKey` 与 `id` 共用键词表;`composer.notice` 用 `tone`、`overlay.notice` 用 `level`,取值都是 `info`/`warning`/`error`;`menu.item` 的 `target` 取 `message` 或 `session`;它们都不带 `blocks`。

同一槽位内先按 `priority` 升序(数值越小越靠前,未给按 0)、同值再按 `order` 升序(未给按 0)、再按登记序排列。`scope=session` 的槽位在无活动会话时不投影,`scope=root` 的槽位不受此限。`when` 词表是 `always`、`has-session`、`no-session`、`idle`、`generating`、`assistant-message`、`user-message`、`last-message`,省略按 `always`;每个槽位只接受目录给出的 allowedWhen,词表外或不在该槽位集合内的值登记期按 `invalid-when` 拒绝。宿主求值,插件不交函数,不命中不渲染。`always` 恒命中;`has-session`/`no-session` 对应有无活动会话;`idle` 为有活动会话且未在生成,`generating` 为当前活动会话正在生成;`assistant-message`/`user-message` 按所在消息的角色命中;`last-message` 表示属于最后一轮的消息: 最后一条消息总是命中,最后一条为 assistant 时紧邻其前的 user 消息也命中,其余消息(包括末尾连续两条 user 时较早的那条)不命中,不按角色限定。消息角色与末轮标志只在消息落点提供,非消息槽位上的这三个条件不命中。

各槽位允许的 `when`:

| 槽位范围 | 槽位 | 允许值 |
|:---:|:---|:---|
| 根作用域页面/通知 | `nav.panel`、`settings.page`、`overlay.notice` | `always`、`has-session`、`no-session` |
| 会话作用域非消息槽位 | `conversation.tabs`、`session.panel.section`、`nav.side`、`composer.toolbar`、`composer.notice`、`conversation.header.actions`、`menu.item`(`target=session`) | `always`、`has-session`、`idle`、`generating` |
| 消息相关槽位 | `message.actions`、`message.user-actions`、`message.card`、`menu.item`(`target=message`) | 会话作用域集合再加 `assistant-message`、`user-message`、`last-message` |

`menu.item` 按 `target` 收窄:`target=session` 不允许消息角色与末轮条件。当前停留的插件页因 `when` 或 `scope=session` 不再投影时静默退回会话;插件停用或卸载导致登记撤销时退回并给一次气泡提示。

区块五种:

| 区块 | 内容 | 说明 |
|:---:|:---:|:---:|
| `text` | `{ text }` | 静态说明文字,1 到 2000 字符 |
| `list` | `{ items, itemAction? }` | 条目数组(至多 200 条),每条 `{ key, titleKey 或 title, description?, badgeKey 或 badge }`;条目键不得重复;`itemAction` 是可选的逐条动作 `{ key, labelKey 或 label }` |
| `form` | `{ fields }` | 复用设置表面的五种字段描述与控件,字段键在同一页面内不得重复 |
| `actions` | `{ items }` | 按钮组(至多 8 个),每项 `{ key, labelKey 或 label }`,键不得重复 |
| `document` | `{ labelKey? 或 label? }` | 轻量入口;schema、值与 revision 走 `context.ui.onSlotDocument` 的独立异步通道,不受页面描述 8 KB 上限约束,见下文「通用文档编辑」 |

校验即拒绝:槽位不在枚举、槽位未写入清单白名单、同槽位内 id 与其他插件重复、非法 id、非法文案、非法图标键、非法排序、非法 `priority`、非法或该槽位不允许的 `when`、非法 `kind`、`scope` 或 `replaceRisk`、非法动作键、非法 `tone`/`level`、非法 `target`、空区块、重复区块 id、未知区块类型、非法条目、非法动作、非法说明文字、非法表单字段、跨区块重复字段键或超规模都让整份注册失败,抛 `PluginSlotError`,`code` 是结构化的问题码,并提示 `pluginSlotRejected`(白名单缺失另提示 `pluginSlotNotGranted`);描述序列化后不超过 8 KB。登记返回带槽位名与页面 id 的句柄,释放函数停用随引擎清理;同一插件重复登记同 id 槽位时替换前一份。

三个回调的约定:

- 用户点击动作按钮、工具条按钮、消息动作行或菜单项时,引擎同步调用 `onSlotAction(slot, handler)` 登记的处理器一次,载荷 `{ slot, id, actionId, itemKey?, form?, message? }`:`slot` 一定出现(同一份回调可服务本插件登记的多个槽位),`itemKey` 在 list 逐条动作、消息操作行(消息 id)与菜单项(会话 id 或消息 id)上出现,`form` 是页面表单区块的当前草稿值,页面没有表单区块时不出现。`message` 只在 `message.actions`、`message.user-actions`、`message.card` 动作按钮与 `menu.item`(`target=message`)的点击回调上出现,为只读快照 `{ role: 'user' | 'assistant', isLastMessage: boolean, generating: boolean }`;`generating` 是点击时当前活动会话是否正在生成,不暴露 store 句柄。
- 动作处理器同步返回 `{ refresh: true }` 表示槽位数据已变化,宿主重新索取当前槽位模型:页面型页面重读,实际渲染的位置型与派发型表面重新读取其可见登记的同槽位描述以刷新文案与动作模型;返回其他值或什么都不返回时不额外索取。异步工作由插件自行发起,完成后用 `context.ui.notify` 提示,数据等用户下次进入、下一次刷新指示或该表面下一次读取时再更新。
- 页面型槽位走页面模型:宿主在实际渲染该页面视图时读取(`useSlotPageModel`/`engine.readSlot`),进入页面、槽位重新登记或动作返回刷新指示时重读。位置型与派发型槽位可经 `onSlotData` 刷新:仅在宿主实际渲染对应表面,且该登记项在 `scope`/`when` 与表面自身过滤(角色、side、target、菜单已打开、消息处于可操作状态等)都命中时才调用;隐藏项、未挂载表面与 `engine.slots()`、公共登记表读取不触发,页面型槽位不进入这条刷新通道。
- 页面与位置型/派发型的数据处理器返回值都按登记期同一份校验收敛:非法、抛错或 slot/id 与所请求槽位/登记项不一致时回落到登记时的缺省模型,返回 null 表示沿用登记描述;未实现 `onSlotData` 时直接使用登记时的描述(页面静态显示,位置/派发面不刷新),原因写插件日志。
- 页面表单的值只活在宿主侧:改动即脏、字段级非法给出问题文案、可重置为默认,没有落盘动作;用户点击动作按钮时随载荷交给插件。
- 槽位动作、槽位数据与文档回调都由引擎发起,不占限流名额;`ui:slot` 的限流按登记次数计(`registerSlot`、`onSlotAction`、`onSlotData`、`onSlotDocument` 每次登记各占一个名额,20 次 / 10 秒)。

#### 通用文档编辑（document 区块）

页面区块新增第五种 `document`:页面描述里只写轻量入口 `{ id, type: 'document', labelKey? 或 label? }`,schema、值与 revision 走 `context.ui.onSlotDocument(slot, handler)` 的独立异步通道,因此不受页面描述 8 KB 上限约束。登记仍需 `ui:slot` 能力与 `slots` 白名单;每次 `onSlotDocument` 登记占一次 `ui:slot` 名额,回调由宿主发起不占名额。同一插件再次登记替换前一份,释放函数随 disposer 清理,停用或卸载后迟到结果不写回。

```ts
const schema = {
  type: 'object',
  fields: [
    { key: 'title', type: 'string', label: '标题', required: true, maxLength: 120 },
    { key: 'body', type: 'string', label: '正文', multiline: true, maxLength: 200000 },
    { key: 'tone', type: 'enum', label: '语气', options: [{ value: 'formal', label: '正式' }] },
    { key: 'tags', type: 'array', label: '标签', items: { type: 'string', maxLength: 40 }, maxItems: 20 },
  ],
}

const handle = context.ui.registerSlot('nav.panel', {
  id: 'doc-page',
  title: '文档',
  blocks: [{ id: 'document', type: 'document', label: '内容' }],
})

context.ui.onSlotDocument(handle.slot, {
  async load(ref) { // ref = { slot, id, documentId }
    return { ok: true, schema, value: { title: '示例' }, revision: 'rev-1' }
  },
  async save({ value, revision }) { // 请求另带 slot/id/documentId
    return { ok: true, revision: 'rev-2', value }
    // 语义校验失败: return { ok: false, message: '标题重复', errors: [{ path: ['title'], code: 'duplicate', message: '...' }] }
  },
  async importText({ text }) { // 只收到用户选择文本文件的内容, 拿不到 File、路径或文件系统
    return { ok: true, value: parseYourFormat(text) }
  },
  async exportDocument({ value, revision, dirty }) { // value 是当前草稿, revision 是已保存基线
    return { ok: true, fileName: 'asset.json', mime: 'application/json', text: serializeYourFormat(value) }
  },
})
```

回调约定:

- `load(ref)` 返回 `{ ok: true, schema, value, revision }` 或 `{ ok: false, message? }`;schema/value 由宿主校验,revision 是 1 到 200 字符的非空字符串。
- `save(request)` 的请求是 `{ slot, id, documentId, value, revision }`;返回 `{ ok: true, revision, value? }` 或 `{ ok: false, message?, errors?: [{ path, code?, message? }] }`。`path` 是 `(string | number)[]`,宿主显示为 `$.assets[0].text` 这类路径;错误 `message` 按纯文本显示。宿主先做结构、必填、类型、范围、长度、正则、枚举与数组边界校验,不合法不发请求;保存中冻结编辑并拒绝第二次保存(引擎按同一插件同一文档去重)。成功后宿主用新 `revision` 与 `value`(未给时用刚提交的草稿)清脏;失败保留草稿并显示路径错误;取消只回退 baseline,不回调插件。
- `importText(request)` 的请求是 `{ slot, id, documentId, text }`;成功返回候选 `{ ok: true, value }` 或失败 `{ ok: false, message?, errors? }`。候选还要通过宿主 schema 校验;通过后只进入脏草稿,用户点保存前不覆盖已保存值;解析失败保留当前草稿并显示错误。宿主只读取用户主动选择的文本文件(不超过 1 MiB,拒绝非文本 MIME 与含 NUL 的内容),插件只收到字符串。
- `exportDocument(request)` 的请求是 `{ slot, id, documentId, value, revision, dirty }`;成功返回完整 `{ ok: true, fileName, mime, text }` 或失败 `{ ok: false, message? }`。宿主校验 MIME 形态与大小(文本不超过 1 MiB),清洗文件名(只留最后一段、去掉控制与保留字符、规避 Windows 设备名、最长 120 字符、空名回退 `document.txt`)后下载;下载内容逐字使用插件返回的 `text`,宿主不重新 JSON 序列化。
- schema 是纯 JSON 自描述联合,不执行表达式:根为 `{ type: 'object', fields: DocField[] }`,节点支持 `string`(`multiline`、`minLength`/`maxLength`、`pattern`)、`number`/`integer`(`min`/`max`/`step`)、`boolean`、`enum`(`options: { value, label?, labelKey? }[]`)、`array`(`items`、`minItems`/`maxItems`)与 `object`(`fields`);`DocField = DocNode & { key, required? }`,可选字段缺省合法。对象数组与字符串数组支持增删和上移/下移,多行字符串用 `textarea`。`labelKey` 只能命中宿主 i18n 字典;`label`、`description`、选项文案与错误 `message` 都是插件直给的纯文本,宿主按文本节点渲染,不注入 HTML。
- 上限:schema 序列化不超过 128 KiB,值不超过 512 KiB;schema 深度不超过 8、节点总数 256、数组 500 项、字符串校验 200000 字符。值必须是纯 JSON,未知对象键拒绝。宿主保存草稿、baseline、revision 与 dirty/invalid,并用 epoch 与回调身份丢弃页面切换、重新装载或回调替换后的迟到响应;`load`/`save`/`importText`/`exportDocument` 的异常、畸形返回与超时(15 秒)都按结构化失败处理。

## 本地加载验证

1. 准备产物:一个 js 文件,例如 `dsc-demo-log.js`。
2. 用本地静态服务器以 `http://localhost` 提供该文件,例如 `http://localhost:8090/dsc-demo-log.js`。地址规则:允许 `https://` 的任意主机,或 `http://localhost`、`http://127.0.0.1`、`http://[::1]`;其余协议与主机一律拒绝。
3. 打开插件面板,在页头的「添加插件」菜单里选择「从地址安装」,在「插件产物地址」输入框中粘贴产物地址,点击「安装」。
4. 安装成功后插件自动激活,「已安装」中出现该插件,启用开关处于打开状态。
5. 在插件的「更多」菜单中打开「日志」,可看到 `context.log` 写入的内容;切换会话后再次查看,计数递增。

两点补充:

- 面板与 `installFromUrl(url, manifest?)` 共用同一地址判定,所以本地 `http://localhost` 地址可以直接从面板安装;分发给用户时仍应使用 `https` 地址。
- 产物改动后需要先在面板卸载再重新安装;取件带 `cache: 'no-store'`,若托管方对产物另设了长时间缓存,必要时更换文件名或地址。

## 发布成单个 js 产物

| 要求 | 说明 |
|:---:|:---:|
| 入口 | 一个 js 文件,浏览器可直接 `import` 的 ESM |
| 导出 | 保留 `export const manifest` 与 `export const activate` |
| 依赖 | 第三方依赖内联进产物,不新增运行依赖 |
| 资源 | 样式、字体、图片内联进产物;相对路径导入在安装后不会生效,运行时取资源属于联网,须走宿主网络能力(见「[联网](#联网)」) |
| 格式 | 不使用 `require`、Node 内置模块与打包器专用运行时 |

打包时注意:

- 把入口配置为 ESM 库,保留 `manifest` 与 `activate` 两个导出,不要产出仅供应用使用的 HTML 入口。
- 产物必须单文件:安装后代码按文本存进浏览器本地,加载时用的是 Blob 地址,拆分出来的 chunk 与相对路径资源无法解析。
- 构建完成后在浏览器控制台直接 `import('https://example.com/dsc-demo-log.js')` 一次,确认没有语法错误与缺失依赖。

## 打包成离线包

用户也可以拿到一个文件直接本地安装,不必自己搭静态服务器。引擎接受两种离线包:

| 格式 | 目录布局 | 生成方式 |
|:---:|:---:|:---:|
| zip | 根目录直接放 `meta.json` 与 `plugin.js`,可选作者签名 `plugin.js.author.sig` 与 `author_pub.pem` | 进入 `dist/` 后打包:`zip -r ../dsc-demo-log-1.0.0.zip .` |
| npm 包(`.tgz`) | 产物在 `package/dist/` 下 | 在插件项目根目录执行 `pnpm pack` |

zip 的要点:

- 压缩包根目录就是 `dist/` 的内容,不能再套一层目录;根目录下多一层 `dist/` 会导致安装时提示缺少 `meta.json`。
- 只识别 `meta.json`、`plugin.js` 与作者签名材料 `plugin.js.author.sig`、`author_pub.pem`,其余文件会被忽略,不影响安装。
- 用命令行打包,避免系统压缩工具写入额外的元数据目录。
- Windows 上不要直接用 `Compress-Archive` 压缩 `dist` 目录,它会把目录名套进包内;进入 `dist` 后执行 `tar -a -c -f ..\plugin.zip *`,或用资源管理器选中目录内的文件再压缩。

npm 包的要点:

- 用 `pnpm pack` 或 `npm pack` 生成,包内路径固定为 `package/dist/...`。
- `package.json` 的 `files` 需要包含 `dist`,否则产物不会进包。
- `package/` 下的其他内容被忽略,只安装 `package/dist/` 下的文件。

`meta.json` 是安装依据:预检先确认包内有 `meta.json` 与 `plugin.js`,再确认 `plugin.js` 不超过 2 MB,然后把 `meta.json` 按 UTF-8 解码并解析。`meta.json` 不是合法 UTF-8 时按 `invalid-meta` 拒绝;解码成功后要求 `name`、`version`、`author` 非空且版本号为三段数字。清单里的 `capabilities` 用来推导安装清单,缺该字段时改用产物导出的 `manifest`,两者都没有时安装失败。`mounts` 不影响能否推导清单:`meta.json` 写了就原样带进清单,没写时由引擎用产物导出的 `manifest.mounts` 补齐,因此同一份产物经离线包与经市场安装得到同一份挂载点。`dependencies.dsc` 会被当作清单的 `engines` 使用,必须写成单段版本范围,例如 `^1.0.0`;写成 `>=1.0.0 <2.0.0` 这类组合范围时预检同样按 `invalid-meta` 拒绝,原因说明指向 `dependencies.dsc`。

带作者签名的离线包:

1. 生成作者密钥对:`openssl genpkey -algorithm ed25519 -out author_secret.pem`,再用 `openssl pkey -in author_secret.pem -pubout -out author_pub.pem` 导出公钥。
2. 对 `plugin.js` 的字节做裸公钥分离签名:`openssl pkeyutl -sign -rawin -inkey author_secret.pem -in plugin.js -out plugin.js.author.sig` 。
3. 把 `plugin.js.author.sig` 与 `author_pub.pem` 一起放进包内,与 `meta.json`、`plugin.js` 同级。

只带其中一个文件时,引擎按未提供签名处理,并在「从本地安装插件」对话框的「签名状态」一行显示「未提供签名」。合集侧的 CMS 签名与整站签名由合集用自己持有的 EEC 私钥完成,它覆盖 `plugin.js` 与目录数据,但不代替作者签名:作者签名由作者用自己持有的私钥签,合集只做收录与整站签名。`meta.json` 的完整性由合集的三层清单或整站清单覆盖,不需要作者签名。两套签名的约定见 [信任链与 PKI 签名](../basic/trust-chain.md) 。

## 让用户安装

| 方式 | 入口 | 清单来源 |
|:---:|:---:|:---:|
| 从地址安装 | 页头「添加插件」菜单的「从地址安装」 | 产物自带的 `manifest` 导出 |
| 从本地文件安装 | 页头「添加插件」菜单的「从本地文件安装」 | `meta.json` 的 `capabilities`;缺该字段时用产物自带的 `manifest`;`mounts` 缺失时同样用产物自带的 `manifest` 补齐 |
| 插件市场 | 插件面板的「插件市场」标签页 | 由该版本 `meta.json` 推导的清单优先,否则用产物自带的 `manifest`;`mounts` 缺失时用产物自带的 `manifest` 补齐 |
| 宿主注册 | 宿主代码调用 `engine.install(manifest, plugin)` | 调用方传入 |

- 通过地址安装成功后插件自动激活;安装记录写入浏览器本地,下次打开页面时自动恢复。安装不因冲突被拒绝:检出冲突时只发一条警告,若冲突的对方插件处于启用状态,新插件保持停用并把冲突写进待决定记录,由用户以后在插件面板选择保留哪一个;对方全部处于停用状态时只警告,双方状态不变,新插件照常自动激活。已经装上的既有记录(例如旧版本装上的插件)在启用时与运行中的插件冲突,按保守策略处置:引擎把本次冲突涉及的已启用插件一并停用,写一条待决定记录,并给出一条警告说明冲突双方与声明方向,由用户在插件面板的已安装列表顶部选择保留哪一个。
- 清单的 `dependencies` 在安装、启用、停用、卸载四处都生效:安装时依赖须已安装,启用时依赖须已启用,停用与卸载时若仍有已启用的插件依赖它则被拒绝。启用时依赖缺失不会留下「已启用但启动失败」的记录,插件直接保持停用并提示缺哪个 id;依赖在运行期被停用、卸载或启动失败时,依赖它的插件会被自动停用并逐个提示。
- 从本地安装的插件把代码文本一并存进安装记录,下次打开页面时用保存的代码恢复,不再读取离线包;离线包只需保留用于重装。
- 启动恢复只用安装时保存的代码,不再访问产物地址;单个插件恢复失败只把它标记为 `failed`,不影响其他插件与页面渲染。
- 市场索引的结构与收录要求由插件市场侧维护,产物仍须导出 `manifest`,或由索引条目内联清单。
- 卸载不会清除该插件的本地数据,`context.storage` 写入的内容在卸载后仍然保留;需要清理时由用户在设置的数据管理中执行。
- 安装时引擎用 `fetch` 取产物字节,托管方必须允许跨源取件:与页面同源时不需要额外配置;跨源时响应必须带 `Access-Control-Allow-Origin`,否则安装失败。
- 常见静态托管的默认行为:GitHub Pages 对资源返回 `Access-Control-Allow-Origin: *`,一般可以直接跨源加载;对象存储与多数 CDN 通常默认不返回该头,需要在存储桶或 CDN 侧配置 CORS 规则;不确定时用 `curl -I <产物地址>` 查看响应头里有没有 `Access-Control-Allow-Origin`。

## 常见错误与排查

安装阶段的拒绝原因:

| 原因 | 常见成因 | 处理 |
|:---:|:---:|:---:|
| `invalid-manifest` | `id`、`name`、`version` 不符合规则,或产物未导出清单且调用时未传入清单 | 修正清单字段;确保产物导出 `manifest` |
| `unknown-capability` | 申请了能力表之外的能力,或第三方插件申请 `net:fetch` | 只申请能力清单内的能力 |
| `unknown-mount` | `mounts` 不在挂载点表内 | 只使用 `session:changed` 与 `chat:before-request` |
| `incompatible-version` | `engines` 与宿主 `1.0.0` 不匹配,或写成了 `>=1.0.0 <2.0.0` 这类组合范围 | 把 `engines` 改成单段表达式 |
| `duplicate` | 同 id 插件已存在 | 先卸载旧插件再安装 |
| `missing-dependency` | `dependencies` 中的插件未安装 | 先安装依赖 |
| `artifact-unreachable` | 产物字节取不到:网络失败,或跨源托管缺少 `Access-Control-Allow-Origin` | 检查地址、网络与托管侧的 CORS 配置 |
| `load-failed` | 地址协议不支持、产物不是可存的 UTF-8 文本,或导入超过 10 秒 | 检查地址与产物格式 |
| `invalid-plugin` | 产物没有导出 `activate`,或导出形态不被识别 | 检查导出形态 |
| `missing-meta` / `missing-plugin` | 离线包根目录不是 `dist/` 的内容,或 npm 包里没有 `dist/` | 按打包要求重新生成离线包 |
| `invalid-meta` | `meta.json` 不是合法 UTF-8,缺少 `name`、`version`、`author`,版本号不是三段数字,或 `dependencies.dsc` 不是单段版本范围 | 修正 `meta.json`,版本范围写成单段表达式 |
| `corrupt-package` | 压缩包损坏,或 `plugin.js` 不是 UTF-8 文本 | 重新打包 |
| `package-too-large` | `plugin.js` 超过 2 MB | 精简产物(行压缩、去掉内联资源)后重新打包 |

签名校验不通过不属于安装拒绝:引擎仍会安装,只把该插件标记为校验失败并提示用户自行判断,重新签名后重新打包即可消除提示。

清单冲突同样不属于安装拒绝:安装总是成功,引擎只按对方的启用状态发警告并决定是否停用新插件(见上文「conflicts」一行);需要消除警告时,改清单或卸载冲突的插件即可。

运行阶段的现象:

| 现象 | 成因 | 处理 |
|:---:|:---:|:---:|
| 状态显示「启动失败」 | `activate` 抛错或超过 5 秒 | 打开插件日志定位抛错位置 |
| 启用被拒绝 | `conflicts` 中的插件正在运行,或正在运行的插件在清单里声明排斥它 | 先停用其中一方再启用;引擎不会自动停用任何一方 |
| 启用后仍是「已停用」 | `dependencies` 中的插件未安装或未启用,插件按已停用落盘 | 先安装并启用依赖;列表里的「依赖未满足」徽标指明缺哪个 id |
| 抛 `PluginCapabilityError` | 调用了未在清单申请的能力 | 在 `capabilities` 中补上 |
| 抛 `PluginRateLimitError` | 超出能力限流 | 降低调用频率或改为事件驱动 |
| 抛 `PluginTimeoutError` | 单次异步调用超过 3 秒 | 缩短单次调用耗时 |
| 抛 `PluginAbortError` | 传入的 `signal` 已取消 | 检查取消逻辑 |
| 抛 `PluginDataError` | 数据超过 64KB,或值无法 JSON 序列化 | 精简数据;移除函数、`undefined` 与循环引用 |
| 抛 `PluginSettingsError` | 设置描述非法(重复 key、未知类型、非法 default、非法 labelKey、超规模) | 按 `code` 修正描述后重新激活 |
| 抛 `PluginSlotError` | 槽位描述非法(槽位不在枚举、未写入清单白名单、同槽位内 id 跨插件重复、非法 id、非法文案、非法图标键、非法排序、非法动作键、非法 `tone`/`level`、非法 `target`、空区块、重复区块 id、未知区块类型、非法条目、非法动作、非法表单字段、超规模) | 按 `code` 修正描述或补齐清单 `slots` 后重新激活 |
| 请求参数没有变化 | 处理器超过 10 毫秒预算,或抛错;越界值被裁剪 | 查看引擎日志里的 `chat:before-request` 记录,把耗时压到 10 毫秒内并检查抛错 |
| 系统提示词被整体替换 | 同时返回了 `systemPromptReplace` | 只想补充说明时改用 `systemPromptAppend` |
| 停用被拒绝 | 有已启用的插件依赖它 | 先停用依赖方再停用;「被依赖阻塞」徽标标出这种插件,强行停用标志同样按拒绝处理 |
| 插件被自动停用 | 它依赖的插件被停用、卸载或启动失败 | 先恢复依赖再重新启用;自动停用的原因写在插件名下方 |
| 卸载被拒绝 | 有已启用的插件依赖它 | 先停用依赖方再卸载;「被依赖阻塞」徽标标出这种插件 |

## 延伸阅读

- [dsc 插件开发规范](../basic/plugin-develop-spec.md)
- [dsc 插件产物规范](../basic/plugin-product-spec.md)
- [开发文档索引](../index.md)
