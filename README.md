# droidharness · plugins

官方订阅源。**开发者只写代码和参数说明**，清单、制品、订阅源全部自动生成。

订阅地址：

```
https://github.com/droidharness/plugins/releases/latest/download/source.json
```

清单走 `latest`（它本来就会变）；清单里每个包的 `url` 钉在具体 tag 上（内容不可变，
见 https://github.com/droidharness/plugin-template/blob/main/docs/publishing-guide.md §3.3）。

```
main.yaml                 源的配置（手写的只有 source: 段）
src/<插件>/index.js       插件本体：export const meta（工具名/说明/参数 schema）+ run
src/<插件>/SKILL.md       给人看的说明正文（可省；frontmatter 构建时自动加）
scripts/build.sh          构建入口 → 调 scripts/build.mjs
scripts/check.mjs         产物自检 + 冒烟
```

构建产物（全部在 `dist/`，不要手改）：

| 路径 | 是什么 |
|---|---|
| `dist/<插件>/main.js` | esbuild 打成的单文件脚本（源码可多文件、可用 import） |
| `dist/<插件>/SKILL.md` | 自动注入 frontmatter 的说明（客户端从它拿 id/入口/参数） |
| `dist/<插件>/manifest.json` | 包的 manifest，`files` 带 sha256，含 `package_sha256` |
| `dist/artifacts/<ns>-<插件>-<版本>.zip` | **一个插件一个制品**：`main.js` + `SKILL.md` + `manifest.json` |
| `dist/source.json.unsigned` | 订阅源清单（未签名） |
| `dist/source.json` | 给了 `SOURCE_KEY` 才是签名版 |
| `dist/source-public.pem` | 公示用公钥 |

`main.yaml` 的 `skills:` 段由构建回写（`source:` 段与注释原样保留）。

## 常用命令

```sh
npm ci
npm run check                  # 构建 + 自检（清单、sha256、制品、冒烟）
npm run build                  # 只构建
npm run build units-convert    # 只构建一个（清单里其它包保留）
npm run sign                   # 只重签已有清单（私钥离线时用）

# 本地只有私钥要用环境变量；制品地址不用管：
# 打了 git tag 就推成 https://github.com/<repo>/releases/download/<tag>/<file>，
# 没打 tag 时清单里写相对路径 artifacts/…
SOURCE_KEY=~/.keys/source.pem npm run build
```

`SOURCE_DATE_EPOCH` 可固定时间戳，让制品字节可复现；`SOURCE_VERSION` 可覆盖版本
（CI 里取 tag）。

## 和客户端的连接方式

- `android/app/build.gradle.kts` 的 `syncOfficialPlugins` 把 `dist/*/{SKILL.md,main.js}`
  同步进 `assets/plugins/`，装应用时展开到 `filesDir/plugins/<ns>/<name>/`。
- 所以改插件只改本仓库，`make apk` 会自动带上；两个仓库互不包含。
- 远程安装走 `dist/source.json`（格式见 `https://github.com/droidharness/android/blob/main/docs/schemas/source.schema.json`），
  内容按 `files[]` 逐项校验 sha256，安装流程不执行任何文件。

## 约定

- 插件是 JS/WASM 数据，不是原生程序；不要试图打包 ELF 或 shell 脚本。
- 沙箱里没有网络、定时器、`console`、`require`、文件系统、DOM；要设备能力只能用
  `host.call(name, argsJson)`（宿主注册了什么才能调什么）。
- 同一 `(id, version)` 内容不可变：改一个字节也要升版本，否则客户端判为同版本被换
  过，整个源被标风险。
- 示例插件只用于自检链路，不承诺兼容性。

新插件请从 `https://github.com/droidharness/plugin-template` 起步（骨架脚本、开发指引、GitHub Actions 都在那
里）；字段以 `https://github.com/droidharness/android/tree/main/docs/schemas` 为准，发布/签名见
`https://github.com/droidharness/plugin-template/blob/main/docs/publishing-guide.md`。

## 许可证

官方插件以 **MIT** 发布（`LICENSE`）：拷贝、修改、再发布都不需要额外许可。
你自己写的插件用什么许可由你决定，不要求与这里一致。
