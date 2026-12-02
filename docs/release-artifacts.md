# 发布与产物契约

本文件定义持续发布规则，不充当部署版本锁。安装和容器更新由
[部署仓](https://github.com/ai-specs/kestra-monorepo)维护。
GitHub Latest 与轻量 `dev` tag 跟随最新成功发布的提交；`dev` 仅为渠道指针，
不重复创建资产，旧提交晚完成不得倒退渠道。固定部署必须使用下面的 commit Release。

正式长期分发入口为本仓 GitHub Release，tag 为 `commit-<完整 40 位源码提交>`。
独立 `publish.yml` 保留下述 source CI 恢复、打包、Actions 上传及历史回执流程，再将
刚上传的 `kestra-amis-apps` artifact ZIP 原始字节推广为持久 Release，不重新编译 jar。
此发布机制须由所选提交的源 CI、发布 CI 及实际下载审计确认，文档不代表某版本已发布。

Release 精确包含 `kestra-amis-apps.jar`、`plugin-bundle.zip`、`plugin-release.json`、
`SHA256SUMS` 四个资产。ZIP 保留完整 Java/UI/P1/P2/P3 报告、examples、source.tar、
隐藏文件和原 release-provenance.json。manifest 的 schemaVersion 为 1，记录
repository、commit、tagName、成功 sourceCi 快照、publisher 身份、host 镜像与 executable
SHA-256、jar hash、bundle hash 及 Actions artifact 的 ID、name、run ID、digest。
SHA256SUMS 只列 jar、ZIP、manifest，不对自身计算循环摘要。
manifest 的 `sourceCiEvidence` 原样保留实际 `gh run view --json headSha,status,conclusion,url,jobs`
结果，包含真实 job databaseId、步骤及状态，后续审计不依赖源 CI API 仍可访问。

发布核对实际 ZIP 摘要、安全路径、jar/host、payload provenance 的 sourceCi 与完整文件 hash。
先创建 draft，上传后重新下载核验四个资产，再公开且不设为 latest；tag 必须解析到精确
源码 commit，支持轻量及 annotated tag，不移动或删除 tag。正式资产不覆盖：
同 commit、host、jar 且全部资产验证成功时保留原 manifest/报告并发出新的验证回执。
冲突的正式发布或 draft 必须由维护者审查；匹配 draft 仅补齐缺少的资产，不使用 clobber。
回执记录实际 API 的 `immutable` 状态，不修改仓库设置，也不在设置关闭时宣称不可变。

新增验证回执 artifact 为 `plugin-release-<完整 commit>`，保留 90 天，包含
`release-receipt.json`，记录 Release ID、source/publisher run ID、commit、host/jar hash
及四个资产的 ID、name、digest。初次选用必须核对源 CI、发布 CI 和该回执成功；
幂等验证可以来自新的 publisher run，原 manifest 创建者身份保持。
后续部署固定 Release/asset ID 与 digest，验证 tag、manifest、SHA256SUMS、jar/ZIP 一致性
及全部既有报告，不依赖 Actions artifact 或历史 CI API 的持续可用性。
Release 不受 Actions 保留期限制，但维护者仍可删除，部署方应备份已核对输入。

在新目录下载全部长期资产（先设置已核对的 SOURCE_COMMIT 与不存在的目标目录）：

```bash
gh release download "commit-$SOURCE_COMMIT" --repo ai-specs/kestra-plugin-amis-apps --dir "$RELEASE_DIRECTORY"
cd "$RELEASE_DIRECTORY"
shasum -a 256 -c SHA256SUMS
```

该命令不替代固定资产 ID、来源、provenance、全部报告及根仓组合审计。
以下 Actions 流程继续服务于 CI 证据及历史消费者，保留期不限制 Release 资产。

push CI 上传 GitHub Actions artifact。独立发布 workflow 只在该源 CI 已经 completed/success
后下载其原始 artifact 到全新 `.work/source-ci-artifact`，核对 tracked 示例与矩阵字节且不覆盖源码，
仅恢复打包所需生成报告和产物，不重新编译，再上传正式 GitHub Actions artifact
`kestra-amis-apps`。上传内容为 `.work/release-image/release/`，包含 jar、完整报告、
source snapshot 和 provenance，包含隐藏文件；保留期为 90 天。下载后直接得到 payload 根目录，
其中包含 `kestra-amis-apps.jar`、`release-provenance.json` 和 `source.tar`，没有外层 `release/`。

独立回执 artifact `amis-publication-<source commit>` 同样保留 90 天，包含
`publication-receipt.json` 和 provenance。回执以 `artifact` 对象记录正式产物的
`id`（整数）、`name`（`kestra-amis-apps`）、`digest`（`sha256:<64 位小写十六进制>`）、
`runId`（发布 workflow run 的整数 ID），并保留 `sourceCommit`、`sourceCi`、
`jarSha256` 和 `publisherRunId`。artifact digest 是上传归档的摘要，不是 jar 摘要。
部署消费必须选择成功的独立发布 run，核对回执中的 artifact ID、run ID 和归档 digest，
再核对 payload 中 provenance 的 commit、jar SHA-256、host 输入、已完成的 `sourceCi`
及全部报告文件 hash，不能只按 artifact 名称选择产物。例如在全新目录下载：

```bash
gh run download "$PUBLISH_RUN_ID" --repo ai-specs/kestra-plugin-amis-apps --name kestra-amis-apps --dir "$RELEASE_DIRECTORY"
gh run download "$PUBLISH_RUN_ID" --repo ai-specs/kestra-plugin-amis-apps --name "amis-publication-$SOURCE_COMMIT" --dir "$RECEIPT_DIRECTORY"
```

调用方必须事先核对并设置发布 run ID、source commit 和两个不存在的目标目录。
私有仓跨仓下载必须具有本插件仓的 Actions 读取权限；部署仓自身的 `actions: read`
不自动授予跨仓访问。产物过期后不能继续从该 artifact 下载，消费方必须在保留期内取得
并保存已核对的正式输入。正式插件 jar 分发不再依赖 GHCR。
