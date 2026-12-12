#!/usr/bin/env bash
# 构建入口。真正的逻辑在 scripts/build.mjs（插件本来就是 JS 生态，node 已经在
# 依赖链里：esbuild 就是它跑起来的），这里只做环境检查。
#
#   ./scripts/build.sh                    构建全部插件 + 清单
#   ./scripts/build.sh units-convert      只构建这一个
#   SOURCE_KEY=~/.keys/source.pem ./scripts/build.sh   顺带签名订阅源
#   ./scripts/build.sh --sign-only        只重签已有清单（私钥离线时用）
set -euo pipefail
cd "$(dirname "$0")/.."

command -v node >/dev/null || { echo "缺 node（插件生态本来就要它）" >&2; exit 2; }
[ -d node_modules ] || { echo "先装依赖：npm ci" >&2; exit 2; }

exec node scripts/build.mjs "$@"
