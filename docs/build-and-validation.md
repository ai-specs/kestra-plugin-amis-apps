# 独立构建与测试

前置：JDK 25（含 `java`、`javac`、`javap`）、Node.js 24、npm 11、Bash、Python 3.11+、Docker CLI/daemon、
`curl`、`unzip`、`shasum`，以及访问 Maven Central、Gradle 发布站点和私有 GHCR 的权限。
使用现有 `docker login ghcr.io` 配置；不得把凭据写入脚本、参数日志或 Git。
跨私有仓读取包需要实际包访问授权，仅声明 `packages: read` 不保证可读。
检查源 CI workflow 使用 `github.token` 和 `packages: read` 读取宿主；独立发布 workflow
仅使用 `contents: write` 和 `actions: read` 发布 Release，不构建镜像，也不登录或推送 GHCR。
宿主 GHCR package
的 Manage Actions access，授予本仓 Read；无需新增 PAT 或 repository secret。
包访问必须以本仓 workflow 的实际下载日志核对；下载成功不能替代后续构建与测试通过。

在本仓独立目录执行，不能依赖相邻源码：

```bash
bash scripts/prepare-host.sh
bash scripts/gradle.sh clean check
python3 scripts/test-gradle-launcher.py
python3 scripts/test-build-gates.py
python3 scripts/test-runtime-assets.py
python3 scripts/test-package-release.py
python3 scripts/test-publish-release.py
cd ui
npx playwright install chromium
npm run test:chromium
npm run test:preferences:red
node scripts/check-report.mjs
```

`scripts/gradle.sh` 固定 Gradle 9.8.0，下载时校验正式分发 ZIP 的 SHA-256。
可以设置 `AMIS_GRADLE_HOME` 指向已安装的同版本 Gradle；脚本核对版本，不下载替代版本。
runner 或 shell 预设的通用 `GRADLE_HOME` 不参与版本选择，避免继承其他项目的工具版本。
Java 版本与 Gradle 版本不是同一概念：本项目使用 Java 25、Gradle 9.8.0。
依赖版本由 `gradle.lockfile` 固定；维护者调整依赖时才执行 `--write-locks`。
注解处理器固定为 `io.micronaut:micronaut-inject-java:4.10.33`，版本与正式宿主内
micronaut-core、micronaut-inject、micronaut-core-processor 的 pom 一致，构建前检查。
处理器关闭传递依赖，除该正式编译工具外，其处理依赖仍从同一正式宿主 jar 取得；
启用 `TypeElementVisitorProcessor` 和 `BeanDefinitionInjectProcessor`，分别生成触发器
introspection 与 HTTP provider bean 索引，不引入另一套运行依赖。
`gradle/verification-metadata.xml` 由标准 Gradle SHA-256 校验元数据命令生成，固定实际解析的
处理器与既有测试依赖；宿主文件依赖仍由正式 digest/provenance 门核对。

并行调查时可以将全部 Gradle 输出切到独占验证树，不改变 CI 默认 `build/` 路径：

```bash
export AMIS_BUILD_DIR=.work/independent-check
bash scripts/gradle.sh clean check
python3 scripts/test-build-gates.py
```

设置该变量时，jar、JUnit 报告、插件 classpath 场景和负向门日志均写入 `.work/independent-check/`。
负向宿主 hash 测试使用独立测试配置，不再临时改写 `.integration/` 的正式 provenance。

`prepare-host.sh` 只读取本仓 `host-contract.properties` 的固定正式镜像 digest。
脚本和 Gradle 不读取 RBAC、overlay、
部署仓或其他相邻目录，也不触发其编译或镜像构建。
脚本执行 `docker pull`，创建一个带 `owner=amis-foundation-20261125` label 的容器，
不 start；仅复制 `/app/kestra`，核对镜像 digest、提取公开类型签名并删除该容器。
不会创建 PG、网络或用户部署数据。脚本失败时也尝试删除本次容器。

正式输入证据保留在被忽略的 `.integration/`：

- `host-webserver.jar`：正式镜像原始产物，Gradle 仅作为 `compileOnly` 输入。
- `host-provenance.json`：镜像 digest、镜像 ID、平台、产物 SHA-256，以及明确标为
  `imageLabelRevision`、`imageLabelSource`、`imageLabelTitle`、`imageLabelVersion`、
  `imageLabelCreated` 的原始镜像配置标签；`imageLabels` 保留原始标签值。
  这些标签可能继承自基础镜像，不能当作 overlay 源码提交证明。
  基础镜像标签可能指向上游 kestra-base；它们不是本报告证明的 overlay commit，
  也不能替代正式 digest 或提取产物的身份。
  实际 overlay 提交必须由成功 CI 的 GitHub head 与绑定该 digest 的推广/attestation 链证明；
  本脚本的 `overlaySourceProvenance.status` 明确为 `not-verified-by-this-script`。
  标签字段回归可以本地运行 `python3 scripts/test-host-evidence.py`；这项专项回归不冒充已运行的 CI 检查。
- `host-public-types.txt`：从实际产物执行 `javap -public` 得到的 Flow、Execution、
  TypedAuthorization、TrustedIdentityV2 签名；provenance 同时绑定此文件的 SHA-256。
- `host-flow-validation.txt`：对实际 `AbstractFlow` 执行 `javap -p -v` 的字段注解证据，
  provenance 绑定此文件 hash，并记录实际宿主 Jackson 三个组件的版本。

编译前运行 `verifyHost`，检查固定镜像输入和上述文件 hash；缺失或不匹配则失败。
当前正式宿主包含 Jackson databind/core `2.22.3`、annotations `2.22`。
主源码通过 `compileOnly` 使用宿主 jar 的 Jackson 类，测试通过 `testImplementation`
使用同一正式 jar；不另拉 Maven Jackson，不混用旧版本。测试核对实际类来源及版本。
这些公开类型的存在不能证明新的 AMIS 通用入口契约已发布或两门链可以工作。
本脚本记录产物来源，不验证签名或重新取得宿主成功 CI 证明。
没有宿主 CI、正式发布与组合报告时，不得宣布完整交付。

独立 CI 为 `.github/workflows/foundation.yml`，与本地执行相同的 `prepare-host.sh`、
`gradle.sh clean check`、启动器回归和负向构建门。随后再次核对恢复后的输入与 jar。
`check` 还运行扩展页面单元测试和 Playwright 扩展页面测试；扩展页面测试使用构建后的
`ui/dist-extension` 真实 ESM，在隔离文档中验证列表、搜索、停用状态、中文切换和新标签页链接。
CI 不 checkout 相邻仓、不编译宿主。P0 模型门不运行服务；新增 P1 生产执行门单独创建一个 PostgreSQL 和一个正式宿主容器，结束清理本次资源。
报告上传显式包含隐藏目录，失败时也保留已执行的报告；正式接收仍需实际下载 artifact，
核对提交、测试零失败/跳过、镜像 digest 与 jar hash，不能仅看上传步骤成功。

`check` 运行领域测试、真实宿主模型测试、三个独立 JVM 的薄 jar classpath 场景和 `verifyThinJar`。
独立场景分别使用无 jar、带真实 introspection 但去掉 Plugin 服务声明的 jar、完整薄 jar。
它们只读取正式宿主和被测 jar，不把源码输出目录混入被测插件 classpath。
验证实际 Registry、完整 Flow/plugin schema、YamlParser、真实 Hibernate ModelValidator，
并检查模型和 introspection 的实际类来源为被测 jar。

薄 jar 门只接受本插件包内 class、精确两项 Plugin 服务声明、两项实际生成的合法
BeanIntrospectionReference 索引及对应 class；业务运行时允许 `AmisHttpRouteProvider`、
`AmisPageCatalogController` 和 `AmisUiExtensionProvider` 三项精确 BeanDefinitionReference；禁止其他业务
bean、其他服务登记、宿主/第三方 class 和嵌套 jar。UI 扩展资源必须与 `ui-extensions/amis-apps/manifest.json`
声明的文件、SHA-256 和 MIME 完全一致。门内用独立 JVM 实际装载 introspection，
不能以文件名存在冒充合法元数据。Jackson、宿主和处理器依赖都不打入插件 jar。
负向门保留原有四项，并增加错误服务、额外资源、缺服务、额外 provider、缺 introspection 和损坏 introspection 检查。

模型测试的隔离上下文只装入正式宿主校验链及最小依赖，禁用外部配置和环境推断，
不启动 HTTP、repository、队列或数据库。延迟存储 Provider 的测试配置不构成生产访问许可。
这里的 Flow 校验不是持久化保存或读回验收。

输出：

- `build/libs/kestra-plugin-amis-apps-0.0.1-SNAPSHOT.jar`
- `build/reports/tests/test/index.html` 与 `build/test-results/test/TEST-*.xml`
- `build/reports/thin-jar.txt`（jar SHA-256 和薄 jar 门结果）
- `build/reports/plugin-contract/`（独立 JVM 场景日志、逐场景结果和真实生成的 schema）
- `build/reports/thin-jar-metadata/`、`build/reports/thin-jar-metadata.log`（门内实际登记与 introspection 装载）
- `.work/gate-tests/result.json` 和各项日志：主动污染输入后验证宿主 hash、第三方 class、
  嵌套 jar、非预期 bean 索引以及新增服务/introspection 负例均被门禁拒绝；脚本恢复原始 jar。
  `AMIS_BUILD_DIR` 存在时，负向门报告位于该输出目录的 `reports/gate-tests/`。


## 编辑器独立构建

编辑器位于 `editor/`，依赖、产物及 manifest 与 `ui/` 运行时分离。
正式 `.integration/host-webserver.jar` 准备后，在本仓执行：

```bash
npm --prefix editor ci --include=dev --ignore-scripts
npm --prefix editor run build
```

构建只读取本插件共享偏好适配器及正式 executable 中的 SDK，不读取相邻源码。
本地测试 transport 可运行 `node editor/tests/server.mjs`，访问
`http://127.0.0.1:4189/company.team/app/editor`。该服务使用内存测试数据，
不证明生产身份、权限或 namespace file 持久化，不是部署入口。
