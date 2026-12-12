#!/usr/bin/env node
// 构建产物自检：清单字段、文件摘要、package_sha256、制品是否装齐，再跑一次冒烟。
//
//   node scripts/check.mjs        # CI 里由 npm run check 调用
//
// 冒烟用的是插件自己声明的 meta.example（可以不写，写了就得跑通）。

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const ARTIFACTS = path.join(DIST, 'artifacts');

const ID = /^[a-z0-9][a-z0-9-]{1,31}\/[a-z0-9][a-z0-9._-]{1,63}$/;
const SEMVER = /^\d+\.\d+\.\d+([-+].*)?$/;
const SHA = /^[a-f0-9]{64}$/;

let failures = 0;
const ok = (m) => console.log(`  OK   ${m}`);
const bad = (m) => {
  failures++;
  console.error(`  FAIL ${m}`);
};
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

if (!fs.existsSync(DIST)) {
  console.error('没有 dist/，先跑 npm run build');
  process.exit(2);
}

const dirs = fs
  .readdirSync(DIST, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== 'artifacts')
  .map((d) => d.name)
  .sort();

if (dirs.length === 0) {
  console.error('dist/ 里没有插件，src/ 下是不是空的？');
  process.exit(2);
}

console.log(`自检 ${dirs.length} 个插件…`);

const manifests = [];
for (const dir of dirs) {
  const outDir = path.join(DIST, dir);
  const manifestFile = path.join(outDir, 'manifest.json');
  const label = `dist/${dir}`;
  if (!fs.existsSync(manifestFile)) {
    bad(`${label} 缺 manifest.json`);
    continue;
  }
  const raw = fs.readFileSync(manifestFile, 'utf8');
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    bad(`${label}/manifest.json 不是合法 JSON`);
    continue;
  }

  if (!ID.test(m.id)) bad(`${label} 的 id 不合规：${m.id}`);
  if (!SEMVER.test(m.version)) bad(`${label} 的 version 不合规：${m.version}`);
  if (m.entry !== 'main.js') bad(`${label} 的 entry 必须是 main.js：${m.entry}`);
  if (!Array.isArray(m.exposes) || m.exposes.length === 0) {
    bad(`${label} 缺 exposes（工具入口）`);
  }
  if (!m.engine?.name || m.engine?.abi !== 1) bad(`${label} 的 engine 缺 name/abi`);

  // files：路径在包内、摘要与磁盘一致
  for (const f of m.files ?? []) {
    const p = path.join(outDir, f.path);
    if (!fs.existsSync(p)) {
      bad(`${label} 的 files 列了不存在的 ${f.path}`);
      continue;
    }
    const buf = fs.readFileSync(p);
    if (!SHA.test(f.sha256 ?? '')) bad(`${label}/${f.path} 的 sha256 格式不对`);
    else if (sha256(buf) !== f.sha256) bad(`${label}/${f.path} 的 sha256 不一致`);
    if (f.size !== buf.length) bad(`${label}/${f.path} 的 size 不一致`);
  }

  // package_sha256：manifest（去掉本字段）+ 排序后的 files，口径与 build.mjs 一致
  const { package_sha256: claimed, ...withoutPkg } = m;
  const payload = `${JSON.stringify(withoutPkg, null, 2)}\n${(m.files ?? [])
    .map((f) => `${f.path} ${f.sha256} ${f.size}`)
    .sort()
    .join('\n')}\n`;
  const expected = sha256(Buffer.from(payload));
  if (!SHA.test(claimed ?? '')) bad(`${label} 缺 package_sha256`);
  else if (claimed !== expected) bad(`${label} 的 package_sha256 与内容对不上`);

  // 制品：必须是一个 zip，且装齐 SKILL.md / main.js / manifest.json
  const artifact = path.join(
    ARTIFACTS,
    `${m.id.slice(0, m.id.indexOf('/'))}-${m.id.slice(m.id.indexOf('/') + 1)}-${m.version}.zip`,
  );
  if (!fs.existsSync(artifact)) {
    bad(`缺制品 dist/artifacts/${path.basename(artifact)}`);
  } else {
    const zip = fs.readFileSync(artifact);
    for (const name of ['SKILL.md', 'main.js', 'manifest.json']) {
      if (zip.indexOf(Buffer.from(name, 'utf8')) < 0) {
        bad(`${path.basename(artifact)} 里没有 ${name}`);
      }
    }
    if (zip.readUInt32LE(0) !== 0x04034b50) bad(`${path.basename(artifact)} 不是 zip`);
  }

  // 冒烟：在隔离上下文里跑 dist 的单文件脚本（没有宿主 API，只有 host.call 桩）
  const meta = await import(pathToFileURL(path.join(ROOT, 'src', dir, 'index.js')).href)
    .then((mod) => mod.meta ?? {})
    .catch(() => ({}));
  if (!meta.example) {
    ok(`${m.id}@${m.version}（没写 meta.example，跳过冒烟）`);
  } else {
    try {
      const code = fs.readFileSync(path.join(outDir, 'main.js'), 'utf8');
      const sandbox = {
        host: { call: () => '{"value":{"kernel":"smoke"}}' },
        console: { log() {}, warn() {}, error() {} },
      };
      vm.createContext(sandbox);
      vm.runInContext(code, sandbox, { timeout: 5000, filename: `${dir}/main.js` });
      if (typeof sandbox.run !== 'function') throw new Error('产物里没有全局 run()');
      const out = sandbox.run(meta.example, meta.tool || dir);
      if (out === undefined) throw new Error('run() 没有返回值');
      ok(`${m.id}@${m.version}（冒烟通过）`);
    } catch (e) {
      bad(`${m.id} 冒烟失败：${e.message}`);
    }
  }

  manifests.push({ dir, m, artifact });
}

// 订阅源清单：命名空间、地址唯一、大小对得上
const feedFile = path.join(DIST, 'source.json.unsigned');
if (!fs.existsSync(feedFile)) {
  bad('缺 dist/source.json.unsigned');
} else {
  const feed = JSON.parse(fs.readFileSync(feedFile, 'utf8'));
  const namespaces = new Set(feed.namespaces ?? []);
  if (!feed.runtime?.engines?.length) bad('source.json 的 runtime.engines 是空的');
  for (const s of feed.skills ?? []) {
    if (!namespaces.has(s.id.slice(0, s.id.indexOf('/')))) {
      bad(`${s.id} 的前缀不在 source.namespaces 里`);
    }
    if (!SHA.test(s.package_sha256 ?? '')) bad(`${s.id} 的 package_sha256 格式不对`);
    if (!s.url) bad(`${s.id} 缺 url`);
    if (!fs.existsSync(path.join(ARTIFACTS, path.basename(s.url ?? '')))) {
      bad(`${s.id} 的 url 指向不存在的制品：${s.url}`);
    }
  }
  const built = new Set(manifests.map((x) => x.m.id));
  for (const id of built) {
    if (!(feed.skills ?? []).some((s) => s.id === id)) bad(`清单里缺 ${id}`);
  }
  if (feed.signed === null && !fs.existsSync(path.join(DIST, 'source.json'))) {
    console.log('  --   还没签名（SOURCE_KEY 没给）：dist/source.json 不存在，发布前要签');
  }
  ok(`订阅源清单 ${feed.source_id}：${(feed.skills ?? []).length} 个包`);
}

if (failures > 0) {
  console.error(`\n自检失败：${failures} 项`);
  process.exit(1);
}
console.log('\n自检通过');
