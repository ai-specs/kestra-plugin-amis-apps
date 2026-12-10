# 声明与领域契约

## 当前模型范围

本插件提供真实 `PageTrigger`、`ApiTrigger` 声明模型，
可以经宿主 PluginRegistry、YamlParser、schema 生成与 ModelValidator 使用。
P0 使用一个 `HttpExtensionRouteProviderV1` bean，通过宿主正式公开类型访问 Flow、
执行和 namespace files。字段、请求顺序与有界行为见
[运行时契约](runtime-contract.md)。所选产物的发布状态必须核对正式 Release 和报告。
两类直接继承既有正式 `AbstractTrigger`，不继承 `AbstractWebhookTrigger`，
不消费任何未发布新宿主 SPI；独立纯领域类型仍不依赖宿主类型。
不复制旧 dsh 实现，不读取 RBAC 私有模型，不提供匿名或其他授权旁路。

### Flow 声明模型

```yaml
id: example.app
namespace: company._team
inputs:
  - id: name
    type: STRING
    required: true
tasks:
  - id: echo
    type: io.kestra.plugin.core.debug.Return
    format: "{{ inputs.name }}"
outputs:
  - id: response
    type: JSON
    value:
      message: "{{ outputs.echo.value }}"
triggers:
  - id: page-home
    type: io.kestra.plugin.amis.apps.PageTrigger
    pageId: home
    html: nsfile:///pages/home.html
  - id: api-greet
    type: io.kestra.plugin.amis.apps.ApiTrigger
    apiId: greet
```

- `id` 是宿主 trigger 标识，遵守上游校验与 Flow 内唯一规则，页面和 API 也不能共享此 id。
  `pageId`、`apiId` 是业务路径标识，可以同名，因为页面和 API 使用不同路径。
  `namespace`、Flow id 仍由承载 Flow 提供；没有 `appName`、独立 namespace 或路由事实库。
- `PageTrigger.pageId` 与 `html` 必填。`html` 是字符串形式的规范 `nsfile:///` 引用，
  指向 Flow 命名空间中的 HTML 文档；由 `Identifiers`、`HtmlReference` 校验，只接受
  ASCII 安全路径和小写 `.html` 后缀。模型不读取 HTML 文件，也不解析其内容。
  运行时按约定把 HTML 同名的 `.json` 文件作为 AMIS schema（例如
  `nsfile:///p1/home.html` 对应 `/p1/home.json`）；编辑器编辑该 sibling schema。
  `pageId` 不得使用保留路由标识 `apis`、`assets`、`schemas`、`bootstrap`、`editor`、
  `editor-api`、`editor-assets`、`pages`；`index` 和 `404` 是合法页面 ID。
  转发的 HTML 不内嵌运行时契约；运行时自动读取同 Flow 的 `bootstrap` 路由取得启用声明
  与服务器 limits，页面作者只需提供 HTML 和 schema。
- `ApiTrigger.apiId` 必填。省略 `mode` 时为 `ASYNC`；显式 `mode: null` 或未知枚举拒绝。
  `SYNC` 必须显式声明，`syncTimeout` 使用 ISO-8601 Duration，范围大于零且不超过 `PT30S`。
  ASYNC 不接受非空 `syncTimeout`。配置被校验不表示等待或执行已发生。
- `ApiTrigger.resultOutput` 默认 `response`，可显式指定 Flow output ID，不是任务 ID 或任务命名规则。
  使用正式宿主 Output.id 的模式 `^[a-zA-Z0-9][.a-zA-Z0-9_-]*`，非空且拒绝路径、编码及空白。
  字段只做标识语法校验；对应 Flow output 是否存在、JSON 对象类型与执行结果来源由后续业务服务检查。
- 模型可以表达多个页面/API，不永久限制声明数量。同名 pageId/apiId 仍允许，trigger id 仍须唯一。
  `index` 页面同时响应 `/{namespace}/{flowId}/` 和 `/{namespace}/{flowId}/index`；
  页面不存在时，如果同一 Flow 声明了 `404` 页面，则用该页面作为 404 响应正文，
  否则返回普通 404。
  当前运行时已支持多个页面和 API；P0 单声明限制仅描述历史阶段。
  重复或禁用状态按[运行时契约](runtime-contract.md)拒绝，不静默任选。
- 原生继承字段继续由宿主解析和校验，未知字段由真实严格 YamlParser 拒绝。
  页面/API 路由集合冲突仍由纯领域 `FlowDeclarations` 校验；当前没有保存拦截器或全局路由注册器，
  不宣称单个模型约束已替代整个 Flow 的路由集合检查。
- `META-INF/services/io.kestra.core.models.Plugin` 精确登记两类模型。
  仅有 class 或合法 introspection 但没有 Plugin 服务声明，不能成为已登记插件类型。
  模型带真实生成的 `@Introspected` 元数据，不注册为 singleton，不生成业务 bean。

### 领域约定

- URL 原始路径为 `/{namespace}/{flowId}/{pageId}`、`/{namespace}/{flowId}/`（`index`）
  或 `/{namespace}/{flowId}/apis/{apiId}`。仅解析原始路径，不接受完整 URL、query、fragment、
  额外路径段、百分号编码、双重编码、反斜杠或非 ASCII 标识。
  不执行 URL 解码。调用方必须保留原始路径，不能先解码再调用。
  这不是路由分发器，不能据此证明原生路由优先、身份认证或两道授权门已经实现。
- namespace 与 Flow ID 按固定正式宿主 `AbstractFlow` 字段的 `@Pattern`、`@Size` 对齐。
  namespace 长度 1 至 150，模式 `^[a-z0-9][a-z0-9_-]*(\.[a-z0-9_-]+)*`：
  必须小写，首段不能以下划线或短横线开头，后续段可以，例如 `company._team`。
  Flow ID 长度 1 至 100，模式 `^[a-zA-Z0-9][a-zA-Z0-9._-]*`，允许点，例如 `Flow.v1`。
  page/api 自定义标识匹配 `[A-Za-z0-9_][A-Za-z0-9_-]{0,99}`，不接受点。
  测试从实际宿主类读取注解，对照正负输入，不把插件自定义标识规则用于 Flow ID。
- HTML 引用只接受规范 `nsfile:///path/to/page.html`，无 authority、query、fragment；
  安全规则与 schema 引用相同，但后缀必须是 `.html`。
- schema 引用只接受规范 `nsfile:///path/to/page.json`，无 authority、query、fragment。
  path 最长 1024 字符，每段最长 128 字符，匹配 `[A-Za-z0-9_][A-Za-z0-9_.-]*`，
  只接受小写 `.json` 后缀。空段、点段、隐藏文件段、编码及穿越全部拒绝。
  路径本身不携带 namespace；例如路径中的 `other` 只是当前 namespace 的目录，
  不能指定兄弟 namespace。候选由 `company.team.app`、`company.team`、`company`
  按顺序组成，路径不变，没有空 namespace、兄弟或无关 namespace 候选。
  `AsyncSchemaResolver` 只在文件不存在时尝试下一候选；当前文件非法或读取异常不得静默
  改用父级文件。生产接线通过宿主公开 `FlowNamespaceFileReaderV1` 读取单个文件，
  每次读取保留当前请求身份、承载 Flow 及 READ/EXECUTE 授权，不另加文件管理权限。
  读取、父级回溯和取消沿同一异步链传播；原生文件管理 API 仍独立检查其管理权限。
- JSON 必须为严格 UTF-8，大小为 1 至 1,048,576 字节，最大容器嵌套深度 64
  （根对象计一层）。根必须是对象且 `type` 等于字符串 `page`。
  重复 JSON key、尾随 JSON、注释、非法编码和超限输入拒绝。
  这是 JSON 与 AMIS 根验证，不是完整 AMIS 控件、表达式、URL 或脚本安全验证。
  读取传输层仍必须另行限制字节，不能先无限读取后才调用本库。
- 同一 Flow 内按规范路径判定冲突，重复页面路由、重复 API 路由拒绝。
  页面与 API 可以同名，因为 `/home` 和 `/apis/home` 是不同路径。
  不同 Flow 可以重用标识。声明列表不可变，不创建全局路由索引或事实存储。
- API 未声明模式时为 `ASYNC`。`SYNC` 必须显式指定，并同时提供大于零且不超过
  30 秒的 timeout。ASYNC 不接受 SYNC timeout 参数。
  `RuntimeLimits` 单独表示部署维护的 SYNC 总并发边界，范围为 1 至 32；
  不由每个 API 声明独立总池。HTTP 运行时使用全局 semaphore 执行此并发边界，
  `kestra.amis-apps.max-sync-concurrency` 默认 4，可配置 1 至 32；不按账号身份豁免。
  SYNC 许可在请求体读取完成之后、创建 execution 之前获取，慢速上传不占用许可。
  `RuntimeLimits` 同时表示每个账号每分钟的 ASYNC 提交上限，
  `kestra.amis-apps.max-async-submissions-per-minute` 默认 300，可配置 1 至 10000；超出返回 429，
  拒绝发生在读取请求体之前，不创建 execution。该上限由每个插件实例分别计数。
  运行时通过宿主公开执行链提交，SYNC 使用有界等待及并发许可；超时返回真实 execution
  的 pending 信封供后续轮询，取消只停止 HTTP 等待，不冒称已取消 Flow execution。不以 SSE 为契约。
