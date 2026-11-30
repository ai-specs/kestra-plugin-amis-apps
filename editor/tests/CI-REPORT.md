# P3 Chromium 测试与可移植报告

本门只证明 TEST TRANSPORT 行为，不证明生产身份、授权、CSRF、存储或发布。生产验收由其负责方执行。

## CI 命令

前置：core 构建步骤已经生成 `editor/dist` 和 `ui/dist`；依赖已按锁文件安装，Playwright Chromium 已安装。测试步骤不得再次构建这两个目录。工作目录为插件仓根。

```bash
cd editor
node --test tests/transport-report.test.mjs
npx playwright test --config playwright.config.mjs
node scripts/check-transport-report.mjs
node tests/stage-report.mjs stage ../.work/p3-browser-tests/transport-summary.json ../.work/p3-browser-tests/artifact-stage
node tests/stage-report.mjs verify ../.work/p3-browser-tests/artifact-stage
```

`artifact-stage` 必须是不存在的新目录，避免旧报告混入。重复执行时使用独立的 CI run 目录名。Playwright 自动在4190启动并关闭测试服务，拒绝复用已有服务；不操作4189。测试失败仍由 reporter 将完整15项、notRun和已执行附件写入本地 history；失败报告不得通过成功门或发布为成功产物。staging 当前只接受成功报告的 PNG、JSON、文本附件，拒绝 trace 等其他类型；原失败 trace 留在原证据目录。

## 上传范围与下载复验

只上传 `.work/p3-browser-tests/artifact-stage/` 的全部内容。可以使用 artifact action 上传该目录；根目录内文件不隐藏，无需把整个 `.work` 或个人绝对路径目录上传。不得上传原始 `playwright.json`、未转换的 `transport-summary.json`、history、凭据或浏览器 trace。

派生目录结构：

```text
artifact-manifest.json
transport-summary.json
p3-cases.json
evidence/<caseId>/<index>-<attachmentName>.png|json
snapshot/dist/index.html
snapshot/dist/runtime-manifest.json
snapshot/dist/assets/...
```

staging 不修改原报告、原附件或 snapshot。附件路径转换为相对于派生目录的路径；删除本地 jar 的个人绝对路径，保留 jar hash 和未验证声明。`artifact-manifest.json` 记录原报告完整字节 SHA-256，并逐文件绑定派生报告、附件、固定矩阵和 snapshot。转换后的报告继续保存附件原字节 hash。校验器拒绝绝对路径、路径穿越、字节变更和关键语义不符。

实际下载并解压 artifact 后，在相同源码版本执行：

```bash
node editor/tests/stage-report.mjs verify /absolute/path/to/downloaded-artifact
```

该命令仅消费下载目录，不依赖原机附件路径。必须保存外部 CI/artifact 可信来源及 digest；目录中的自描述 hash 不能单独证明发布来源。

## 语义覆盖

所有15项核对具名顺序、唯一ID、passed、截图和网络清单。关键独立反控包括：T04唯一成功PUT的实际title及保存后服务状态；T10真实412、最终编辑草稿与并发存储分离；T13外网零请求且确实装载预览；T15精确16组、不重复、不缺行、实际计算色、可见焦点和刷新偏好。缺少最终DOM观察的旧报告不能冒充新版语义门通过。其余行为仍依赖浏览器用例中的实际断言，不把此检查器描述为全部15项的独立业务重放。
