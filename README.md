# kestra-plugin-amis-apps

在 Kestra 中用一个 Flow 承载 AMIS 应用：JSON schema 定义页面，页面 API 创建该 Flow 的
execution 并读取获准结果。应用内容通过 Flow 和 namespace files 更新，无需为每个应用编译前端。

本插件提供固定运行时、多页面与多 API、执行等待与恢复，以及独立可视化编辑器。
P0–P3 能力与 P4 生产组合已有交付记录。P4 属于部署仓组合验收，不是新的插件能力版本。
所选版本与组合结果由[部署仓](https://github.com/ai-specs/kestra-monorepo)维护；
本 README 不复制版本锁和历史测试进度。

## 从哪里开始

| 目标 | 入口 |
|---|---|
| 安装、启用插件及更新容器 | [部署仓 README](https://github.com/ai-specs/kestra-monorepo#amis-apps正式产物部署) |
| 创建第一个页面并调用 Flow | 下方“创建第一个应用” |
| 查询声明字段与标识限制 | [声明契约](docs/declaration-contract.md) |
| 查询路径、权限、响应、等待与编辑保存 | [运行时契约](docs/runtime-contract.md) |
| 使用复杂控件、多页面示例及生产测试 | [示例与独立生产测试](docs/examples-and-validation.md) |
| 独立编译和验证插件 | [构建说明](docs/build-and-validation.md) |
| 获取正式 jar、报告与来源 | [发布与产物契约](docs/release-artifacts.md) |
| 修改固定运行时前端 | [ui 开发说明](ui/README.md) |

插件负责页面/API、schema、运行时、编辑器与自身浏览器验证；overlay 提供宿主公开机制，
RBAC 提供统一权限策略，部署仓负责正式输入、Compose 和模式 A/B 组合。
本插件不建立平行身份、权限、应用或路由事实库。

## 创建第一个应用

先按部署仓说明安装正式 jar、启用 `kestra.amis-apps.enabled: true` 并登录。
首例直接使用本仓独立生产测试消费的原始文件，不手写另一套未验证声明。

### Flow 声明模型

通过宿主 Flow 管理入口，保存 [p1-async.yaml](examples/p1/p1-async.yaml) 的完整内容。
该文件使用 YAML 块结构，namespace 为 `company.p1`，Flow ID 为 `p1-async`；
页面 ID 为 `home`，API ID 为 `run`。不要只复制其中的 trigger。

示例把业务 JSON 放在 `io.kestra.plugin.core.debug.Return` 任务 `responseValue` 的
`format` 中生成，Flow 的 `response` 输出使用 `type: JSON` 和固定引用
`{{ outputs.responseValue.value }}`。这与模式 B 的安全输出依赖解析一致；
不得把包含复杂表达式的对象直接写入 Flow output 后要求放宽权限门。

### P0 页面与权限准备

通过宿主 namespace file 管理入口，在 `company.p1` 保存
[home.html](examples/p1/home.html) 和 [home.json](examples/p1/home.json) 的完整内容，
目标路径分别为 `/p1/home.html` 和 `/p1/home.json`。
HTML 文件路径必须与 Flow 的 `html: nsfile:///p1/home.html` 一致；HTML 中的
`amis-schema` 指向同命名空间的 `/p1/home.json`。

用生产登录访问 `/company.p1/p1-async/home`。保持 Scenario 为 `save`，
填写 Name、选择 Category，然后点击 **Save changed data**。默认 API 为 ASYNC，
页面先等待，结果可读后显示 `Saved: <Name>`。其他字段与场景说明见
[公开示例](docs/examples-and-validation.md#p1-公开示例与独立生产门)。
缺少结果声明返回 409，不创建 execution；结果尚未可读时保持 pending，不显示为空成功。

该首例对应 [scenarios.json](examples/p1/scenarios.json) 的 `p1-async`，
由独立生产 runner 使用同一 Flow/schema 执行；生产安装与容器更新仍按部署仓说明。

模式 A 不装载 RBAC jar，但仍要求登录和 CSRF。模式 B 在已有 `kestra-ui` 应用的运行时
权限中显式维护 `EXTENSION_ROUTE / EXECUTE`、namespace 表达式和精确 ID `amis-apps`，
关联当前用户已获授的既有 scope。入口能力不自动补授给首装账号，也不新增应用成员或 tab。
它不替代具体 Flow READ/EXECUTE、执行创建及结果 READ/ACCESS_OUTPUTS。授权放行后，运行
schema 可以读取当前或父级文件，不另加文件级授权；编辑管理不继承此运行读取许可。


## 访问 URL

以下路径基于本机 Compose 默认入口 `http://127.0.0.1:8080`。实际访问域名、端口和
协议由部署仓组合决定；路径本身保持不变。若 namespace 首段与上游 Kestra 保留路由冲突，
以上游路由为准，AMIS 应用不得截获该路径。

### 页面

```text
GET /{namespace}/{flowId}/{pageId}
```

`pageId` 为 `index` 时，同时响应：

```text
GET /{namespace}/{flowId}/
GET /{namespace}/{flowId}/index
```

示例：

```text
http://127.0.0.1:8080/company.p1/p1-async/home
```

页面是 Flow 命名空间中的 HTML 文档。插件在登录和权限检查通过后转发该 HTML，只写入
当前 CSRF token 和运行时脚本的 nonce。页面中只有规范的运行时脚本元素
`<script type="module" src="./assets/runtime.js"></script>` 和它动态加载的脚本会执行；
作者写入的其他脚本、原生 `<form>` 提交和 `<base>` 被浏览器策略拦截，页面不要使用它们。
详见运行时契约的“转发页面策略”。
HTML 通过同源 `./assets/runtime.js`、`./assets/runtime.css` 加载 AMIS 运行时，并通过
`<meta name="amis-schema">` 指向同命名空间的独立 JSON schema。页面请求未登录时由宿主
重定向到登录 URL，登录成功后返回原页面。页面不存在时，如果同一 Flow 声明了 `404` 页面，
则用该页面作为 404 响应正文；否则返回普通 404。

页面作者只提供 HTML 和 schema。运行时自动读取同 Flow 的已发布声明（启用页面、API、
版本和服务器等待上限），不需要在 HTML 中写入这些内容；`apis`、`assets`、`schemas`、
`bootstrap`、`editor*`、`pages` 是保留的 pageId，不能声明为页面。

### API

```text
POST /{namespace}/{flowId}/apis/{apiId}
```

示例：

```text
http://127.0.0.1:8080/company.p1/p1-async/apis/run
```

### 页面目录

上游扩展菜单中的 **AMIS Apps** 打开：

```text
/ui/main/extensions/amis-apps
```

目录按 Flow 列出该 Flow 通过 `PageTrigger` 声明的全部页面 URL，不包含 API URL。
点击页面项在新标签页打开；已停用的页面保留在列表中并标记为不可用。普通 Flow 不计入
目录。没有任何 Flow 声明页面时，目录显示创建第一个 Flow 页面的引导，包含 Flow YAML、
`index.html` 和独立 `index.json` schema 模板。

### 编辑器

```text
GET /{namespace}/{flowId}/editor
```

示例：

```text
http://127.0.0.1:8080/company.p1/p1-async/editor
```

编辑器内部请求由页面自动发起，不属于用户手工访问入口，也不在 README 中展开。


## 编辑页面

访问 `/{namespace}/{flowId}/editor`。编辑器的文件树仅显示当前 Flow 声明且有文件列表与读取权限的页面 schema。
编辑工作区直接使用 `amis-editor` 整体组件，组件面板、画布、属性面板及撤销重做由该组件提供，
不是本插件仿制的编辑布局。支持桌面/手机画布、原生“代码”模式、保存和刷新读回；
早期编辑器页面自实现的代码模式已废弃。
进入后直接打开首个声明页面；“文件”按钮按需展开文件选择，默认让原生编辑器占满工作区。
草稿预览在隔离文档中使用同一组件的原生预览模式，不执行业务 API；
要验证 API 和完整交互，访问该 Flow 声明的正式页面 URL。运行页面与编辑器分别构建，
页面运行时不装载编辑器大包。
顶栏居中切换桌面/手机，右侧提供原生快捷键说明、保存图标和预览；不重复提供 JSON、
撤销、重做或运行按钮。代码格式错误或原生确认未结束时，文件切换、重新读取和预览
均保持当前文档，先处理错误草稿。
语言图标切换中文/英文。当前固定版本的原生编辑器没有完整暗色界面，编辑模式固定为
`cxd` 浅色，代码编辑器也使用浅色；主题图标在编辑模式不可用。预览模式可以依次切换
浅色、深色、与系统同步，偏好刷新后保留；返回编辑自动恢复浅色，不改写预览或运行页偏好。

编辑器要求精确 Flow READ 与对应文件管理 READ/LIST/UPDATE，不要求 Flow EXECUTE，
也不创建 execution。编辑器按约定打开 HTML 同名的 `.json` schema（例如
`nsfile:///p1/home.html` 对应 `/p1/home.json`）。文件管理固定在 URL namespace，
无 namespace 下拉，也不再展示或打开父级关联资源。保存仅更新当前 namespace 中已存在的 JSON 页面，
不修改 Flow 声明，不静默另存。冲突保留草稿，必须重新读取后处理。
Files 面板按 namespace、目录、文件分层显示，只提供筛选与选择，不提供新建文件或
文件夹按钮。文件创建由 namespace 文件管理入口处理；新文件不会自动成为 Flow 声明的页面。
已声明页面的文件项在鼠标移入时提供页面 URL 图标，点击可在新标签页打开该 PageTrigger
对应的正式页面。
并发锁、If-Match、预览限制与错误码见[编辑器契约](docs/runtime-contract.md#p3-编辑器契约)。

## 正式产物

长期入口是本仓 [GitHub Releases](https://github.com/ai-specs/kestra-plugin-amis-apps/releases)。
固定部署选择 `commit-<完整40位提交>` 的 Release ID 与资产摘要。
每个 Release 有 `kestra-amis-apps.jar`、`plugin-bundle.zip`、`plugin-release.json`、
`SHA256SUMS` 四个资产，bundle 保留完整报告、示例与来源记录。

GitHub Latest 与 `dev` tag 是最新成功发布的渠道指针，不能作为固定部署输入。
Actions artifacts 用于 CI 证据和历史消费者，存在保留期限。
下载校验、跨仓权限、幂等发布及历史兼容见[发布契约](docs/release-artifacts.md)。
安装流程由部署仓维护；只替换 jar 后必须重启装载它的 JVM。

## 文档兼容入口

以下旧章节链接继续有效，详细内容按职责迁入 docs。

## 当前模型范围

见[声明模型](docs/declaration-contract.md#当前模型范围)。

### 领域约定

见[标识、路径与 schema 规则](docs/declaration-contract.md#领域约定)。

### 独立产物与报告发布

见[发布与产物契约](docs/release-artifacts.md)。

## 独立构建与测试

见[构建命令、正式宿主输入与产物](docs/build-and-validation.md)。
编辑器构建和本地测试 transport 也在该文档中说明。

## 验证限制

领域、UI transport、独立生产测试和部署仓组合分别证明各自范围。
所选版本必须对应成功的独立检查、发布及适用组合结果，跳过不计通过。
早期模型阶段记录不代表当前运行时状态；安全和一致性边界保留在运行时契约。

## P1 公开示例与独立生产门

见[P1 示例与测试入口](docs/examples-and-validation.md#p1-公开示例与独立生产门)。

## P2 多页面与多 API

见[P2 示例与测试入口](docs/examples-and-validation.md#p2-多页面与多-api)及
[P2 运行时契约](docs/runtime-contract.md#p2-多声明与版本观察契约)。
