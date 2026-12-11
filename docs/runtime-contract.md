# AMIS 运行时契约

范围：已交付的页面/API 运行时、执行生命周期、多声明版本观察与 P3 编辑保存的持续契约。
P0–P3 是能力演进阶段；P4 是部署仓的生产组合与发布硬化门，不新增业务模型。
取用必须核对固定输入对应的成功检查和独立发布产物，不能仅凭
本文件判定某个镜像或 jar 已通过发布门。总体目标以部署仓确认的 AMIS Apps 需求为准。
本文件只维护本扩展自己的字段、HTTP 与前端交互约定；根仓生产组合仍须独立验收。

## 声明与范围

- `PageTrigger`：`pageId`、`html`；HTML 使用已定义的安全 `nsfile:///` 引用。
- `ApiTrigger`：`apiId`、`mode`（默认 `ASYNC`）、`syncTimeout`（仅显式 `SYNC`），
  `resultOutput`（默认 `response`，可改为实际 Flow output ID，不是任务 ID 或任务命名规则）。
- trigger 自身 `id` 沿用宿主规则，与 pageId/apiId 分开。同 Flow 的页面和 API 可以同名，
  同一类型的重复规范路径必须拒绝。P2 激活多个页面和 API，仍不得静默任选重复路径。
- 两类均直接继承 `AbstractTrigger`，不继承匿名 Webhook trigger。
- `kestra.amis-apps.enabled` 控制扩展业务 bean 注册；未启用或 jar 缺席不提供这些入口。
- 入口能力 ID 为 `amis-apps`；模式 B 使用 `EXTENSION_ROUTE / EXECUTE` 及 namespace
  范围，resource ID 为该能力 ID。模式 A 不装 RBAC jar，仍保留生产认证和 CSRF。

## HTTP 路径

| 路径 | 方法 | 结果 |
|---|---|---|
| `/{namespace}/{flowId}/{pageId}` | GET | Flow 命名空间中的 HTML 文档、同源登录返回目标 |
| `/{namespace}/{flowId}/`、`/{namespace}/{flowId}/index` | GET | `index` 页面，两个地址返回同一文档 |
| `/{namespace}/{flowId}/schemas/{path}` | GET | 完整 AMIS schema JSON，不加 API 数据信封 |
| `/{namespace}/{flowId}/bootstrap` | GET | 本 Flow 已发布的运行时契约：启用声明与服务器 limits，不含任何地址 |
| `/{namespace}/{flowId}/404` | GET | 可选的 404 页面；仅用于页面不存在时的 404 响应正文 |
| `/{namespace}/{flowId}/assets/{assetPath}` | GET/HEAD | 本扩展构建清单内的固定 hash 资产 |
| `/{namespace}/{flowId}/apis/{apiId}` | POST | 创建承载 Flow 的 execution，输入为 JSON 对象 |
| `/{namespace}/{flowId}/apis/{apiId}/executions/{executionId}` | GET | 当前 API 的执行状态和获准结果 |

原生路径始终优先。路由身份只来自规范路径，不从 body 或 query 改写。API 不支持匿名，
也不以 GET 创建 execution。页面、schema、资产、API 和轮询均不能绕过适用的两门链。
HTML 文档以外的 API/schema/资产不得因为 `Accept: text/html` 成为登录书签。

页面 HTML 由 `PageTrigger.html` 指向的命名空间文件提供。插件在入口能力门和具体 Flow
执行门通过后读取该文件，并以 `text/html; charset=utf-8` 转发；不渲染客户端模板，
不向 HTML 注入 bootstrap 节点。插件只改写两处：`__AMIS_CSRF__` 占位符替换为当前 CSRF token，
规范运行时脚本元素得到本次响应的 nonce（见下文“转发页面策略”）。响应设置
`Cache-Control: no-store`、`X-Content-Type-Options: nosniff` 和转发页面策略。
HTML 应使用同源 `./assets/runtime.js`、`./assets/runtime.css` 加载 AMIS 运行时，并通过
`<meta name="amis-schema">` 指向同命名空间的独立 JSON schema。schema 由
`/{namespace}/{flowId}/schemas/{path}` 提供；编辑器按约定编辑 HTML 同名的 `.json`
sibling schema。页面未登录时由宿主重定向到登录 URL 并携带原地址，登录成功后返回原页面。
页面不存在时，如果同一 Flow 声明了 `404` 页面，则用该页面作为 404 响应正文；否则返回普通 404。

转发的页面 HTML 不内嵌运行时契约。运行时从页面 URL 派生 `namespace`、`flowId`、`pageId`
（Flow 根地址与 `/index` 均为 `index`），把 `<meta name="amis-schema">` 的相对地址按页面 URL
解析为 `schemaUrl`，并固定同 Flow 的 `apiBase`、`assetBase`；随后在读取 schema 之前请求
`/{namespace}/{flowId}/bootstrap`，取得本 Flow 已发布的 `version`、`namespace`、`flowId`、
`flowRevision`、`pageIds`、`apiIds` 与服务器 `limits`，合并后按 bootstrap V1 校验。契约必须
与页面 URL 的 namespace/flowId 完全一致，当前 pageId 必须属于启用声明；契约不得携带
`pageId`、`schemaUrl`、`apiBase`、`assetBase`。任一请求失败、非 JSON、HTTP 错误或校验失败都
使页面进入错误状态，不回退到仅凭 URL 的默认值。`bootstrap` 是保留 pageId，不能声明为页面。
该路由与页面经过相同的认证、入口能力门和具体 Flow 执行门，并受 `X-AMIS-Flow-Revision`
版本比较约束；没有启用页面的 Flow 返回 404。

### 转发页面策略

页面文档由命名空间作者编写，与宿主同源，不能使用独立源或独立子域。因此浏览器只执行固定的
运行时脚本，不执行作者文档中的其他脚本。

- 每个页面响应生成一个随机 nonce（一次性随机值）。插件只把它加到规范的运行时脚本元素上：
  空的 `<script type="module" src="./assets/runtime.js"></script>`，属性只有 `type` 和 `src`，
  可以另有 `async`、`defer`。文档没有这个元素时原样返回。
- `script-src 'nonce-…' 'strict-dynamic'`：带 nonce 的脚本及其装载的脚本（动态分块、Worker）
  可以执行。其余脚本由浏览器拦截，包括同源 URL 的脚本、内联脚本、事件处理器和 `javascript:`
  链接。策略不按来源信任脚本，因此同源文件接口返回的内容不能作为脚本执行。
- `base-uri 'none'` 和 `form-action 'none'`：页面不得依赖 `<base>`，不得用原生 `<form>` 提交；
  数据提交使用 AMIS API。`connect-src 'self'`、`worker-src 'self'`、`object-src 'none'`、
  `frame-ancestors 'self'` 与之前一致。
- 404 页面使用同一策略。
- 部署可以另外配置宿主的 `kestra.webserver.security-headers.content-security-policy`。宿主策略与
  插件策略按交集生效，宿主策略不得拒绝带 nonce 的同源脚本。
- 策略文本和规范元素由 `contracts/forwarded-page-policy.json` 固定。`HtmlDocumentTest` 核对 Java
  实现与该文件一致；P1 transport 的转发页面测试用同一文本下发响应头，并验证同源 URL 脚本被拦截。
- 限制：策略控制脚本的执行，不控制页面外观，也不限制 AMIS schema 的表达式能力。页面的 HTML、
  样式和 schema 仍由作者决定。

页面 schema 可以使用 `post:greet` 这类裸 API ID；fetcher 按当前 bootstrap.apiBase
解析后再核对同 Flow 边界，便于复用父级 schema。该便利规则不允许 `../`、原生管理
API 或跨源地址。Flow ID 与 page/API ID 分别遵守各自已声明的标识规则。

页面/schema 最小操作计划为 FLOW READ 与 EXECUTE。POST 另须执行链的 EXECUTION
CREATE、实际输入/检查的完整依赖计划；需要结果时另检查 EXECUTION READ 与
ACCESS_OUTPUTS。轮询每次重新通过入口和具体 Flow 门，先检查结果读取权限，再查询
execution，并核对 namespace、Flow、API 和执行来源。不得直接调用宿主 Controller。
同一请求经过的每个授权门使用同一个授权主体（账号及其角色），由 `RequestPrincipals` 统一构造；
编辑器的管理授权也使用这个主体。

请求体若使用保留的路由绑定字段 `apiId` 与实际路径冲突，拒绝请求；如 Flow 声明同名
输入，其值由服务端匹配结果提供。可信 execution trigger 元数据也记录实际 apiId 与
调用主体，不把任意 body 内容当作可信触发来源。不渲染客户端提供的模板表达式。

`resultOutput` 从已声明的 Flow outputs 中选取当前 API 的 JSON 对象结果。定义缺失、
类型错误和缺少结果不得当作空成功；多 API 必须遵守本节及 P2 来源隔离契约。

## 数据响应与轮询

schema 读取只在文件不存在时回溯父级。已读取文件的 JSON 或 AMIS 根结构不合法时返回
`400`，不得回落父级或将其伪装为暂时不可用。宿主读取、身份及授权错误保留其原有失败
语义；未知依赖故障仍失败关闭，不将所有读取异常改成输入错误。

API 数据使用 AMIS 信封：`status`（0 成功，非零失败）、`msg`、对象 `data`；执行响应
另有顶层 `executionId`、`executionState`、`resultReady` 与同源 `executionUrl`。

- 默认 ASYNC POST 返回 202 和真实执行标识，`resultReady=false`，不提前声称表单成功。
- 轮询等待中返回 202；即使 execution 已终态，只要输出尚未可读，仍明确
  `resultReady=false`，不能以 `{}` 冒充成功结果。
- 结果可用返回 200、`resultReady=true`；成功为 `status=0`，终态失败为非零且保留
  真实 executionState。不得回显内部 SQL、凭据或未经审查的异常文本。
- SYNC 和轮询响应均校验 executionId、受支持的 executionState 及 readiness；未知
  状态或仍在 RUNNING 却宣称结果成功必须拒绝，不能显示为正常提交成功。
- SYNC 显式等待受维护参数约束；超时只停止 HTTP 等待，不声称 execution 已取消。
- 前端只轮询初次响应的 executionUrl，检查同源、同 namespace/Flow/API、同 execution
  ID、无凭据及无非法路径编码；不猜测任意 native API URL，不接受重定向到外部源。
- 轮询有间隔、总等待上限、单请求上限和 AbortSignal；卸载取消等待和事件监听。

401、403、404、409、413、429、503 等 HTTP 失败必须明确显示，不转换为空成功。
ASYNC 提交按账号计数，每个账号每分钟最多 `kestra.amis-apps.max-async-submissions-per-minute`
次（默认 300，可配置 1 至 10000），由每个插件实例分别计数。超出上限返回 429，拒绝发生在读取
请求体之前，不创建 execution。SYNC 提交只受并发许可约束：许可在请求体读取完成之后、创建 execution
之前获取，慢速上传不占用许可，被拒绝的请求不创建 execution。
请求体读取有独立的 `kestra.amis-apps.request-body-timeout`，默认 `PT30S`，维护者可设为
大于零且不超过 30 秒；超时返回 408，关闭 byteBody/输入流，不提交 execution。此边界防止
慢速上传在有界字节数之内仍无限占用授权资源，不能仅依赖浏览器取消或连接空闲超时。
无权的浏览器文档复用宿主拒绝/退出流程；页面不存在时优先使用同一 Flow 的 404 页面，没有则正常 404。
页面、bootstrap、schema、API、轮询、编辑器和资产响应都返回 `Cache-Control: no-store`，浏览器不得缓存它们。
本文旧版写有“hash 资产可以 private cache”。这一句与根仓组合验收不一致：根仓验收
（`scripts/amis-apps-native-cases.mjs`）要求资产响应的 `Cache-Control` 只能是 `no-store`。是否放开浏览器缓存
由维护者裁决；裁决并同步修改根仓验收之前，资产响应保持 `no-store`。

- 每个资产的完整性（SHA-256 与构建清单一致）在插件进程内只校验一次，之后从内存提供；每个响应得到
  自己的字节副本。
- 每次资产请求仍然经过与首次请求相同的授权门。进程内保存已校验的资产不代替授权，撤权后请求被拒绝。

## HTML 与前端资产边界

固定运行时使用 AMIS 6.13.0；具体完整依赖由独立 lockfile 与构建测试锁定。P0 不包含
编辑器依赖，不把 React/AMIS 源码或宿主 UI 私有组件复制进扩展。

编辑器预览使用的 HTML 模板包含 `__AMIS_BASE__` 占位的同源 base URL、内嵌
`amis-bootstrap` JSON 数据节点及 `csrf-token` meta；转发的 Flow 页面 HTML 不内嵌该节点，
而是按上节从 `bootstrap` 路由取得契约。后端必须安全转义 JSON/HTML，防止 script 闭合注入。
bootstrap V1：`version`、`namespace`、`flowId`、`pageId`、`schemaUrl`、`apiBase`、`assetBase`，
以及有界 `limits`（`requestTimeoutMs`、`pollIntervalMs`、`pollTimeoutMs`）。
前端读取并验证这些字段，不读 JWT、不持久化 CSRF/token、不从 URL 获得凭据。
内嵌 bootstrap 时运行时直接使用；没有内嵌节点时才派生并合并，两条路径的校验相同。

资产由 jar 自身提供，不依赖外部 CDN。构建采用相对资产引用，后端使用安全 base URL
使文件在对应 Flow 前缀下装载。schema 数据加载后才调用真实 AMIS renderer。
AMIS fetcher 仅调用同 Flow API 与经过验证的结果 URL；不向外部源或原生管理 API
发送 cookie 写请求。主题、locale 优先复用所消费宿主的公开 SDK 与偏好规则；不得
启动宿主业务 SPA 来读取配置。表单真实提交、等待、终态、失败、退出换号及刷新必须
通过所属仓 Chromium 和根仓生产组合分别验收，测试 transport 必须显式标识。


## P1 交互与执行生命周期

本节定义已交付的交互与执行行为，并持续适用于多声明页面。P1 测试场景使用单 Flow、
单页面、单 API；当前运行时的多声明行为另见 P2。正式编译输入由本仓
`host-contract.properties` 固定，发布 manifest 记录镜像和 executable SHA-256；
文档不另设宿主版本锁。阶段证据必须对应所选产物与部署组合。

### 最小实施与现有机制复用

1. 注册 AMIS 6.13.0 的数字、选择、日期、开关、数组、Service、表格及 Dialog
   等实际 renderer。使用 JSON schema 实现必填、条件显示、条件请求、页面数据加载、
   列表分页/空态和对话框表单；不建立应用专属前端包。
2. 保留同 Flow POST API 边界。页面数据加载与查询显式使用 POST，查询参数放在
   JSON 对象 body；不为组件便利开放任意 GET、原生 API 或跨源调用。
3. 复用现有执行提交、输出读取及 SYNC semaphore。区分提交、等待、暂停、终态、
   输出待持久化、HTTP 等待到期、浏览器等待到期和取消等待。
4. 已获得 executionId 后，恢复只 GET 原 executionUrl；刷新/离开不自动重放 POST。
   保存的恢复信息只含规范路径和 executionId，不含输入、结果、token 或权限快照。
   恢复查询重新执行生产身份、入口、Flow 及输出权限检查；退出换号后仍遵守这些检查。
5. 同一页面相同 API/输入正在提交或等待时合并请求，防止双击产生重复 execution；
   完成后明确的新提交可以创建新 execution。POST 确认丢失时不得自动重试 POST，
   必须显示结果不确定。此规则不宣称跨客户端、网络重放的服务端 exactly-once。

### 生命周期公开约定与缺口

- 默认 ASYNC 初次响应为 202；SYNC 仅显式启用，等待范围为大于零且不超过 30 秒。
  SYNC 等待到期返回原 execution 的 202 pending；execution 继续，后续只 GET。
- PAUSED/BREAKPOINT 是等待状态，显示暂停提示，继续有界查询；不得显示业务成功。
- 浏览器超时/取消只终止等待，保留可恢复执行标识；不得声称执行已取消。
- 当前已有公开宿主机制可完成执行创建与结果查询，尚未发现需要新增宿主 SPI 的证据。
- 前端以版本化 sessionStorage 记录执行路径和 ID，提供在途提交合并和显式恢复入口。
  未收到初次响应时不自动重试；跨请求去重缺少已核实的宿主原子提交机制，不得用进程内 Map
  冒充持久化幂等。若主控要求此更强保证，先提出通用机制提案。

### 验收矩阵与证据边界

保留原 Java 375、14 项构建负例、UI unit 189、Chromium 35 和偏好负例 2 的
具名用例；新增用例独立列名，不用新增数量抵消原门丢失。
新增真实 Chromium 检查全部复杂控件、校验、条件交互、页面加载、列表分页与空态、
对话框保存、状态/错误提示，以及明暗主题、中文/英文、窄屏、焦点。
独立测试 transport 仅证明组件和协议，不证明生产执行。

生产 execution 门必须使用正式宿主与本仓 Flow/schema 测试数据，经生产登录和真实
AMIS 页面提交：默认 ASYNC 创建/运行/成功/失败/暂停/超时；显式 SYNC 成功/失败/
等待到期后查询；双击、刷新、离开重入不增加原 execution。每项核对请求轨迹、
executionId、承载 Flow、可信 trigger 来源、持久化 inputs/outputs、执行数量与结果。
拒绝 POST 比较数据库、队列、execution、存储及延迟副作用。根仓另执行模式 A/B。

本地先执行无 PG 门；Docker/PG 由主控协调唯一实例后才能运行。生产门未执行时必须
报告未验证，不得以 transport 或先前 P0 报告替代。失败报告保留已运行用例、失败、
跳过与未运行项，最终报告绑定提交、host digest、executable/jar hash。


### P1 报告契约 V1

精确具名 ID 由 `contracts/p1-cases.json` 唯一维护：`transport` 21 项、`production`
16 项。修改清单必须同步实现、checker 和接收方，不得从实际输出自动推导预期。

- `ui/reports/p1-transport.json`：独立 Chromium 控件/协议报告；`scope` 固定为
  `test-transport`，不得宣称生产身份或执行持久化。原生 Playwright 报告为
  `ui/reports/p1-chromium.json`，截图/trace 作为附件，分别记录主题、语言、宽度。
- `ui/reports/p1-production.json`：生产登录、真实宿主、真实 Flow execution 报告；
  `scope` 固定为 `production-execution`。不得使用 route interception 或测试 transport。
- 两份归一报告均包含 `schemaVersion:1`、`manifestSha256`、`sourceCommit`、
  `sourceSha256`、`hostImage`、`hostExecutableSha256`、`jarSha256`、`cases`、`stats`、
  `passed`。`cases` 每项包含 `id`、`status`（`passed/failed/skipped/not-run`）、
  `evidence`（相对报告目录的文件路径和 SHA-256），失败项另含 `error`。
  `stats` 包含 `expected/passed/failed/skipped/notRun`；必需 ID 必须精确相等且只出现一次。
  未完成的矩阵也保存报告，只有全部必需用例 passed 且无跳过/未运行才能 `passed:true`。
- transport 报告的 `jarSha256` 在只验证 UI 时可以为 null；正式 publisher 必须在
  打包前绑定实际薄 jar hash。production 报告该字段必须为实际运行 jar 的 hash。
- production 每项 evidence 必须包含请求方法/规范路径、executionId 集合、承载 Flow、
  可信 trigger 来源、持久化输入/输出、执行数量与状态观察；拒绝项另有操作前后及
  延迟副作用比较。不得写入密码、cookie、CSRF 或 token。
- publisher 必须打包上述报告、精确用例清单及源码 snapshot；provenance.files 绑定
  全部报告与附件。正式发布必须拒绝缺报告、ID 不符、hash 不符或任一未通过。
  根仓只消费该正式报告做输入审计，并另行执行代表性模式 A/B 组合增量。


### P1 有界浏览器等待维护参数

`kestra.amis-apps.poll-timeout` 是 ISO-8601 Duration，默认 `PT5M`（300000 ms），
允许范围 `PT0.001S` 至 `PT5M`，小于 1 ms、零、负值、超限和无法解析的配置必须
拒绝启动。转换到 `bootstrap` 路由返回的 limits.pollTimeoutMs 时取完整毫秒；不扩大既有最大值。
转发的页面只能从该路由获得此值，运行时内置的 URL 派生默认值会被契约覆盖，不会单独生效。
本仓独立生产门显式设为 `PT5S`，使用真实 8 秒 Sleep execution 验证超时后查询原
execution。此参数只停止浏览器等待，不取消 execution，不修改 Flow 的 `syncTimeout` 声明。

内置运行时的 POST 提供 `X-AMIS-Response-Budget-Ms`，取单请求与总等待时限的较小值。
SYNC 仍先完成提交确认。服务端从进入扩展处理时开始计时，最多等待声明的 `syncTimeout`，
并从客户端预算中扣除已用时间及 1 秒响应余量。预算不足时直接返回带原执行 ID 的 `202`，
浏览器继续按原执行状态轮询。省略该请求头的调用方保留原 SYNC 语义；值必须为单个
1–30000 毫秒整数。该机制只缩短确认后的结果等待；如果提交确认本身晚于客户端截止时间，
或连接在收到确认前中断，结果仍可能未知，不自动重发 POST。


P1 生产拒绝写证据必须对业务表完整行内容计算稳定摘要，覆盖
`namespace_file_metadata`、`kv_metadata`、`execution_outputs`、全部队列表及其 offset，
并核对整个测试存储的文件 hash。先等待先前正控 execution 和派发稳定，再执行拒绝写，
连续至少 5 秒检查副作用；相同行数的数据修改及队列 offset 替换必须被识别。
已确认 pending execution 后的 GET 401/403 必须保留恢复记录，重新认证后只查询原 ID。
原始浏览器 trace 与容器日志可能含凭据，仅留本地；发布证据只包含脱敏请求轨迹、
execution 业务数据、截图与内容摘要，不发布私密配置或完整网络 trace。

生产逐例 evidence 保留顶层 `scope/caseId/caller/executionIds/consoleErrors`、
`requests[]/responses[]/executions[]` 与完整 inventory。`flows[]` 使用固定用例计划，
不得从实际请求推导预期 Flow。每项含 `namespace/expectedFlowId/apiId/caller`、
`requests/responses/executions/executionIds/beforeExecutionIds/afterExecutionIds/expectedNewExecutions`。
顶层 executionIds 必须等于各 Flow 并集，Flow 之间不得交叉；零执行项也保留空集合和
完整前后 inventory。条件加载用例固定 `p1-init` 与 `p1-conditional` 两组，查询为单独
`p1-query` 用例；这与具名矩阵保持对应，不将查询计入条件加载用例。


队列观察沿正式宿主既有协调/业务边界：仅排除 `scheduler_event` 中精确的四种
`VNODES_ASSIGNMENT_REQUEST/REPLY/RELEASE/REJECTED`，且该行不得出现 namespace、
flowId、executionId、tenantId 中任一字段。未知类型、携带任一身份字段的协调消息和
所有业务队列记录都保留完整内容与 offset。该例外用于排除宿主持续协调活动，不得称为
“全队列不变”。单元负例验证带身份记录、未知类型及同数量 offset 替换不会被排除。
业务数据库摘要覆盖 flows、executions、execution_queued、namespace_file_metadata、
kv_metadata、execution_outputs 的完整内容。侧效证据记录实际 coverage。

### 示例与既有 RBAC 输出依赖解析

模式 B 的既有安全输出解析只接受固定任务输出路径，例如
`{{ outputs.responseValue.value }}`。公开 P1 示例将复杂表达式放在普通公开
`io.kestra.plugin.core.debug.Return` 任务的 `format` 中，再由 `type: JSON` 的 Flow
output 引用该任务的 JSON 字符串。宿主按 JSON 类型解析为对象，保留数字、布尔值和数组。
这复用现有执行授权与任务边界，不为输入表达式、函数、过滤器或动态输出路径放宽依赖门。

## P2 多声明与版本观察契约

本节定义已交付的多声明与版本观察行为，并作为后续版本持续兼容的契约。
具体版本的检查、发布和组合结果必须按正式产物核对。
同一 Flow 可以激活多个页面和 API；同类型规范 ID 必须唯一，trigger id 仍遵守宿主唯一规则。
禁用单声明只关闭其路径；Flow 禁用或删除仍使其应用入口失败关闭。

页面 bootstrap 保持 `version:1`，增添 `flowRevision`（正整数）、`pageIds`、`apiIds`；
转发的页面从 `bootstrap` 路由取得这三个字段。
两个 ID 字段是本次 snapshot 中启用声明的规范 ID 字符串数组，按声明顺序排列、精确唯一，
不包含禁用项。现有单页面/API字段保留。版本1旧客户端可以忽略新增字段。

运行时成功响应提供 `X-AMIS-Flow-Revision`，值为本次实际选择的 Flow snapshot revision。
调用方可以在请求中携带同名 header；P2 浏览器的 schema GET 和 API POST 必须携带
bootstrap 已见 revision。为兼容既有直接调用，省略 header 时按本次最新 snapshot 处理。
若携带，值必须是单个规范正十进制 int：拒绝重复 header、空值、空白、符号、前导零、零、
逗号列表和溢出，返回400。身份及 Flow READ/EXECUTE 授权后比较，版本不符返回409；
schema 不读取文件，POST 不创建 execution。不以版本比较替代权限或 CSRF。

版本冲突必须与其他业务409区分：请求声明版本不符，或结果 execution 的声明版本与
当前 Flow 版本不符时，响应为409，并携带固定
`X-AMIS-Error-Code: FLOW_REVISION_CONFLICT`。此标识只在完整授权后产生，不包含实际
revision 或资源细节。响应实体为固定 JSON 错误对象，不返回空实体；错误码与提示不
包含输入、凭据或资源内容。缺失结果声明、非法输出、Flow 状态及其他409不得携带此标识。
浏览器仅对409和该精确标识的组合要求刷新并禁止旧页面继续提交；普通或未知409保持
失败状态与原执行引用，不猜测为版本变化，不自动重发 POST，也不锁定其他 API。
旧版恢复记录若格式正确但指向当前 Flow 已移除的 API，保留原记录，不迁移、不恢复、
不重发。当前 schema 与其他 API 正常加载。若同一路径重新声明，按原迁移冲突规则处理。

Flow storage 是声明事实源；插件不缓存声明。每个请求先读取存储的当前 revision，再准确
取得该 revision 的 processed Flow。缺少或不一致立即503，不回退旧 revision，不增加等待
激活的重试。请求选择 snapshot 是声明一致性的线性化选择点：已选择旧 snapshot 的在途
请求，包括 SYNC，可以按旧 snapshot 完成；新请求重新读取，旧 execution 遇当前声明
revision 变化时409。此规则不表示原子 compare-and-submit，也不撤销已经提交的 execution。
真实更新验收的观察上限 T 为30秒；观察超限必须判门失败。T 不是宿主激活 SLA，不新增
运行时5秒 deadline，也不允许在观察窗口内用旧声明 fallback 掩盖不一致。

schema GET 以 `application/json` 返回实际读取并校验后的原始文件字节；路径
`/{namespace}/{flowId}/schemas/{path}` 中的 `path` 是安全的 `.json` 相对路径（也兼容
不带 `.json` 的单段 pageId）。响应提供
`X-AMIS-Schema-SHA256`，值为这些实际响应字节的 SHA256 小写十六进制。摘要对应当前
到父级回溯后实际选中的文件；不是 JSON 重序列化后的摘要。schema 文件可在 Flow revision
不变时独立更新；下一次 GET 重新读取并观察新摘要。已下载 schema 继续运行，不自动热替换。
POST 不额外重读 schema，不实现 page/revision/schema 三元 CAS；不宣称 Flow 与文件原子快照。

每个 API 从自身声明选择 `resultOutput`。不同 API 可选不同 output，也可显式共用同一 output；
不得隐式选择首个 output 或按任务名猜测。普通任务生成复杂 typed JSON，Flow JSON output
继续使用既有安全 literal 引用（例如 `{{ outputs.responseValue.value }}`），不放宽 RBAC parser。
任务需要以 `inputs.apiId` 分支时必须声明该输入；服务端由实际 API 路径注入其值。body 中
冲突的 apiId 为400。可信 trigger 的 id/type/apiId 及 declarationRevision 必须与 execution
来源一致；缺少、伪造或类型不符的 declarationRevision 返回404，合法 execution 与当前
声明版本变化返回409。每次结果 GET 仍重新授权，不增加 caller 相等的平行权限模型。

未声明的 resultOutput 返回409，POST 不 start；声明存在但值尚不可读时，即使 execution
已 SUCCESS 仍202 pending，保留原 ID，不取兄弟 API 输出替代。值必须为 JSON object，
null/scalar/array 返回409；空 object 合法。永久缺值由既有有界浏览器轮询到期处理，不能
转为空成功或隐式重 POST。生产任务 RUNNING 等待不能充当 SUCCESS 后输出延迟的证据。

### 同 Flow 导航与逐 API 恢复

页面导航只接受 bootstrap 中启用的 `pageIds`；转发的页面从 `bootstrap` 路由取得该列表。
仅内嵌 bootstrap 未提供 `pageIds` 时，允许同 Flow 的合法 pageId，由服务端重新校验声明。目标可为裸 pageId，或当前
`/{namespace}/{flowId}/{pageId}` 的规范同源 URL；跨 Flow、跨 namespace、
外链、查询串、片段和编码绕过均拒绝。导航使用整文档跳转，不依赖宿主 SPA 路由。
导航目标仍重新经过生产认证、入口能力门和具体 Flow 执行授权。

每个 API 独立维护等待、取消和恢复状态。同 API 的相同规范 JSON 输入在途合并；不同
输入在已有请求运行时拒绝。不同 API 可并行，不得互相覆盖结果或取消状态。取消等待
不取消服务端 execution。确认丢失时保留结果不确定状态，不隐式重发 POST。

P2 恢复记录使用 `amis.execution.v2:{namespace}/{flowId}/{pageId}/{apiId}`，内容只含
规范 API 路径、提交阶段和已确认的 executionId，不保存输入、结果或凭据。旧 v1
记录先验证目标并写入 v2，再删除旧记录；发生冲突或写入失败时不得丢弃旧记录。
刷新或重新进入页面后，必须显式继续查询原 ID，只发 GET，不重发 POST。

正常首次表单完成由对应 AMIS 表单显示结果；显式恢复的结果显示在对应 API 的恢复
区域。两种显示路径不同，不得要求首次成功也出现恢复区域，或把一个 API 的恢复
结果广播到所有表单。验收必须同时核对真实可见结果与持久化的类型化输出。

取消诊断记录真实 click 调用区间 `startedAt/completedAt`，`at=startedAt`，区间不超过30秒。
必须满足取消前 DOM ≤ startedAt ≤ completedAt ≤ 取消后 DOM；请求观测不得晚于 completedAt。
CDP failed 与 Playwright failed 必须在 startedAt 至取消后 DOM 内，均为真实取消且无 HTTP response。
保留 CDP `timestamp/wallTime`，只在同一协议时钟内比较，不与 Node 毫秒时间跨时钟比较。
分类精确绑定 request/document/frame/loader、方法、规范 URL 和原 execution ID；退出后401，重新登录仅 GET 原 ID 并核对真实恢复结果，不重放 POST。
历史报告继续使用旧严格规则；新增字段部分缺失不得补造，不扩大历史接受范围或整体忽略浏览器错误。

## 页面目录契约

已认证用户可通过 `/ui/main/extensions/amis-apps` 打开页面目录。目录只读取 Flow storage，
按 Flow 展示其全部 `PageTrigger` 页面路径，不展示 API 路径。`index` 使用
`/{namespace}/{flowId}/` 作为规范地址，并保留 `/index` 别名；其他页面使用
`/{namespace}/{flowId}/{pageId}`。列表接口为
`GET /api/v1/{tenant}/extensions/amis-apps/pages`，继续经过宿主认证，并逐 Flow 复核 READ 权限；
无权 Flow 不返回页面，停用页面只显示状态，不作为可打开链接。没有任何 Flow 声明页面时，
`catalogEmpty=true`，页面显示创建第一个 Flow 页面的引导（Flow YAML、`index.html`、独立
`index.json` schema 和宿主创建入口）。菜单可见性由
`GET /api/v1/main/extensions/amis-apps/capabilities` 返回 `{allowed:true}` 控制，但菜单可见
不替代列表接口和目标页面的授权检查。

## P3 编辑器契约

P3 使用独立编辑器文档与独立前端构建，运行页面不得装载 editor 依赖。
文件树、读取和保存使用现有 NAMESPACE_FILE 管理权限；运行 schema 的父级读取
许可不延伸到编辑器。编辑器固定在 URL 的 namespace，不提供 namespace 下拉或跨空间
目录浏览。普通文件树、读取和更新接口仅接受该 namespace；篡改 query 中的
namespace 返回403，不读取目标存储。
编辑器不再提供关联资源发现、展示或父级只读打开能力。AMIS 页面中的数据初始化由
JSON 内 `initApi`、`schemaApi` 等 API 字段表达；文件树仅展示当前 Flow 声明的页面 JSON。
普通文件树、读取和更新接口仅接受该 namespace；不存在跨 namespace 关联资源接口。
保存只更新已存在的当前 namespace JSON 页面，显式绑定 namespace 和规范绝对 path。
打开响应提供原始字节摘要、revision 和带引号的 opaque ETag；If-Match 必须精确回传
单个 token，不接受通配符。token 绑定 tenant、namespace、path、revision 和原始字节 SHA-256。
缺失前置条件返回428，非法前置条件400，已变化返回412；失败保留草稿，不自动覆盖重试。
JSON 使用原有严格 UTF-8、大小、深度、重复 key 及 type=page 根规则，服务端独立验证。

全部本插件 editor 保存请求先执行生产身份、CSRF 和目标管理授权，再使用同一数据库的
专属文档锁，顺序为：取得锁、读取当前版本与内容、比较 If-Match、调用正式 Namespace
保存、读回核对字节、释放锁。PostgreSQL 使用事务级 advisory lock，锁键绑定完整目标；
哈希碰撞只增加串行等待，不扩大权限。锁等待有界，异常必须释放连接及锁。
同一实例内同一目标的保存先在本进程排队，等待期间不持有数据库连接；排到之后再取数据库
advisory lock。进程内排队只减少等待时占用的连接，跨实例互斥仍只由 PostgreSQL advisory lock 保证。
进程内队列按锁键哈希分为 64 条。不同目标可能落在同一条队列上，此时一次保存要等另一次保存结束；
总等待仍受同一锁超时限制。
H2 仅作为独立锁测试后端，不能把 H2 结果写成 PostgreSQL 生产通过。
不支持的数据库失败关闭，不使用仅进程内锁冒充跨 JVM 保证，不新增平行业务事实库。
存储读写仍在 advisory lock 的事务内进行。

该保证覆盖所有连接同一数据库的本插件 editor 会话及 JVM。原生上传和上游任务不参与
editor 专属锁；保存前能检测已发生的外部变更，但不保证外部写入与保存检查/写入之间
的原子性。Namespace 的内容和 metadata 写入也不构成跨存储事务；保存失败或读回不符
必须报告不确定并要求重新读取，不得声称已经回滚文件。

精确新增矩阵由 contracts/p3-cases.json 固定；transport、生产和根仓组合分别验收。
文件树先授权当前 namespace 的 `NAMESPACE_FILE LIST` 查询，再取当前 Flow 启用页面的
去重 schema 路径。候选必须在请求目录及 `LIST` 返回的精确路径域内，并通过 `SINGLE READ`。
只检查这些获准路径的文件 metadata，不枚举 namespace，也不读取文件内容。最多检查 500 个
获准路径；不存在或为目录的候选不显示。目录节点只从可见文件的路径推导。
无 `LIST` 许可时拒绝，不访问文件存储。缺少个别文件的 `READ` 时不显示该文件及仅由它
产生的目录；其他依赖故障仍使请求失败。
文件面板使用单个 namespace 根节点。目录只出现一次，子目录和文件分层缩进；文件名
显示 basename，完整路径保留在可访问名称和提示中。文件夹与 JSON 文件使用不同图标。
顶部 Files 入口使用图标与文字，展开状态明确。筛选保留已装载匹配项的父链；
它只筛选已装载节点，不宣称在未展开目录中执行远程全文搜索。

编辑器不再提供直接创建文件或目录 API。文件与目录创建由宿主原生 namespace 文件管理
入口承载；本插件只对已存在的 JSON 页面执行读取和保存。
P0/P1/P2 的原有门和断言保持，不以新增数量抵消。每个交付版本必须在独占 Docker 窗口
验证生产多 JVM 并发、真实 CSRF、拒绝无副作用及保存后运行页读回，未运行不得计通过。
编辑工作区直接集成 `amis-editor`，不独立实现组件面板、画布和属性编辑器。
完整 schema 保留在组件 store 中，配置字段可通过原生属性面板或原生“代码”模式修改。
使用组件公开 `schemaFilter` 接口过滤实际画布渲染，过滤结果不作为保存内容，
不得在保存时把用户明确修改的 API/actions 静默恢复为旧值。
新增可视化节点取得稳定 ID，重复 ID 失败并保留草稿。切换代码/预览保留当前编辑实例，
预览往返不清空撤销重做历史；打开另一文件时采用该文件的内容。
草稿预览在 `sandbox="allow-scripts"` 隔离文档中使用 `amis-editor` 的原生 preview 模式，
禁止网络、导航、自定义代码及存储访问，不创建 execution。预览不替代真实业务运行。
运行已保存页面继续按既有权限和网络契约执行。
早期编辑器页面自实现的代码模式已废弃；当前代码模式仅使用 `amis-editor` 原生 Code 面板。
代码模式通过 Monaco 公开模型事件保留完整草稿；非法文本不得被原生组件迟到的有效
回调替换。保存必须校验当前文本，不得提交先前有效版本。原生错误确认未结束或草稿
非法时，不切换文件、namespace、重新读取或进入预览。取消确认保留草稿。
未修改状态按 schema 内容比较，格式、组件新增的自动节点 ID 以及精确的原生页面默认值
不单独构成用户修改；已有 ID、API、动作、字段和节点变化仍必须产生未保存状态。
