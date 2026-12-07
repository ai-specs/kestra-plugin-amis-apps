# 示例与独立生产测试

## P1 公开示例与独立生产门

`examples/p1/scenarios.json` 是公开示例入口，包含 7 个单页面、单 API Flow 及其
HTML/schema 路径。公开 `.yaml` 文件均使用常规块式 YAML，交由宿主原生 Flow API 解析。
各 Flow namespace 为 `company.p1`，pageId 为 `home`，apiId 为 `run`；页面 API 都是
显式 POST。HTML 保存目标由 `htmlNamespaceFile` 明确指定，schema 保存目标由
`namespaceFile` 明确指定；两者必须同时上传。输入 `action` 支持
`save/slow/fail/pause/init/query/conditional`，不通过 body 替换 apiId。

`home.html` 加载 AMIS 运行时并指向 `home.json`；`home.json` 包含文本、数字、选择、
日期、开关、数组、必填及条件显示。`query.html`/`query.json` 使用同一个 API 的 `action=query`，输入 `page/perPage`，输出
`items/total`；第二页为空，用于验证空态。`init.json`、`conditional.json` 和
`dialog.html`/`dialog.json` 分别验证页面加载、条件请求和对话框表单。表单结果 `response` 包含
`message` 及已保存字段。`slow` 实际 Sleep 8 秒；`fail` 实际 Fail；`pause` 实际
暂停 3 秒后恢复。示例验收必须由真实 Flow 引擎执行；取用时核对正式 artifact 的 sourceCi、逐例成功报告和根仓组合报告。

`p1-async` 不声明 mode，验证默认 ASYNC；`p1-sync` 显式 SYNC 等待 `PT10S`；
`p1-sync-expiry` 显式 SYNC 等待 `PT0.25S`。到期只返回原 execution 的 pending
响应，后续 GET 查询原 execution。浏览器维护参数 `kestra.amis-apps.poll-timeout`
默认 `PT5M`，允许 `PT0.001S` 至 `PT5M`，无效值拒绝启动。生产测试显式设为
`PT5S`，用真实 8 秒执行验证浏览器等待超时，随后查询同一执行。

页面刷新、离开重入和取消等待均不隐式重发 POST。执行引用以版本化记录保存在当前
浏览器 tab 的 sessionStorage，只保存规范路径、状态及 executionId，不保存输入、
输出或凭据。已有执行必须显式继续查询；提交确认丢失时显示结果不确定，禁止自动
重试。每次结果 GET 仍执行生产认证和完整权限链。清除引用必须明确确认，且不会
取消执行；之后主动提交可能创建另一条 execution，不提供跨客户端持久化幂等保证。

先执行原门及新增无 PG 门：

```bash
AMIS_BUILD_DIR=.work/p1-check bash scripts/gradle.sh clean check
AMIS_BUILD_DIR=.work/p1-check python3 scripts/test-build-gates.py
python3 scripts/test-package-release.py
npm --prefix ui run test:chromium
npm --prefix ui run test:preferences:red
npm --prefix ui run test:p1
```

生产 runner 为 `node scripts/run-p1-production.mjs OPTIONS_JSON`。该文件必须为
维护者安排独占 Docker 窗口后生成的 0600 文件，含 `schemaVersion:1`、
`startIsolatedStack:true`、本仓 `.work` 下不存在的绝对 `directory`、绝对 `jar`、
实际 `jarSha256` 和独占 `port`。runner 固定读取本仓正式 host digest，拒绝与其他
PostgreSQL 容器并行；创建独占 Compose 项目的单 PG 和单宿主，使用生成的测试凭据，
通过生产登录保存 Flow/schema 并运行 Chromium。结束核对 owner 并清理自己的容器、网络和卷；宿主 storage 使用本次专属命名卷，不修改用户目录权限。
本地私密配置、密码和宿主原始日志留在 `.work`，不得发布。

精确新增矩阵见 `contracts/p1-cases.json`；报告 schema 见运行时契约。控件 transport
21 项与生产 execution 16 项分别报告，不能互相替代。publisher 必须验证两份报告、
精确 ID、正式输入、实际 jar 及逐项证据 hash，打包 `release/examples/p1/`、
`release/contracts/p1-cases.json`、`release/ui-reports/p1-transport.json` 与
`release/ui-reports/p1-production.json`，并由 provenance.files 绑定。
部署仓从所选正式 Release 的 bundle 取得示例后另行执行模式 A/B 组合；不读取相邻示例或触发插件构建。

P1 示例兼容既有 RBAC 安全输出解析：复杂 JSON 渲染放在公开
`io.kestra.plugin.core.debug.Return` 任务 `responseValue` 的 `format`，Flow 的
`response` 使用 `type: JSON`，只引用固定路径 `{{ outputs.responseValue.value }}`。
宿主将任务生成的 JSON 字符串解析为对象，数字、布尔值及数组保持类型。
不得将复杂 `inputs` 表达式、函数或过滤器直接放入 Flow outputs 后要求放宽 RBAC 门。

## P2 多页面与多 API

同一 Flow 的启用页面和 API 可分别有多个声明。页面导航、声明版本、逐 API 恢复及
结果来源绑定见[运行时契约](runtime-contract.md#p2-多声明与版本观察契约)。
公开示例入口为 `examples/p2/scenarios.json`：正常场景包括同 Flow 的 `home/detail`
页面与 `alpha/beta` API，以及同 namespace 的另一 Flow 和另一 namespace 的反控。
`missing-output/invalid-output` 是单独应用并恢复的负向变体，不与正常场景同时覆盖。
示例只重定位明确的 namespace，不改写页面导航字符串。

新增门使用 `contracts/p2-cases.json` 固定 16 项测试 transport 和 18 项生产 execution；
两种报告不能互相替代。保留既有 Java、UI 单元、P0 浏览器、偏好及 P1 全部具名门，
再执行以下 P2 检查：

```bash
node --test scripts/test-p2-*.mjs
npm --prefix ui run test:p2
node scripts/run-p2-production.mjs OPTIONS_JSON
```

生产 runner 的私密参数由维护者安排独占 Docker 窗口后生成，沿用 P1 的 0600 配置、
单 PostgreSQL、正式宿主输入及 owner 清理约束；`directory` 必须为本仓 `.work` 下
尚不存在的绝对路径。P2 runner 独立启动并清理自己的组合，不复用 P1 的测试数据库。
P2 生产并行与恢复用例将浏览器等待参数设为 `PT15S`，覆盖真实 8 秒任务；不把 P1
用于主动验证超时的 `PT5S` 测试配置复制为 P2 的业务限制。P1 的超时生产门及 P2
transport 的有界等待用例保持原有时限和断言。
不得把本地候选 jar 用作部署仓的正式输入。发布须同时包含示例、固定清单、实际报告、
原始业务响应实体附件及 provenance；认证响应与凭据不得进入公开附件。
