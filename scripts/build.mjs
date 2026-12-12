#!/usr/bin/env node
// 构建一个 skill 仓库：开发者只写代码（index.js 里的 meta + run）和可选的说明，
// 其余全部自动生成。
//
//   输入                          生成
//   src/<名字>/index.js            dist/<名字>/main.js      esbuild 单文件
//     export const meta = {...}    dist/<名字>/SKILL.md      frontmatter + 正文
//     export function run(...)     dist/<名字>/manifest.json 带 sha256/package_sha256
//   src/<名字>/SKILL.md（可选）     dist/artifacts/<ns>-<名字>-<版本>.zip
//   main.yaml（源的 source: 段）     dist/source.json(.unsigned)  订阅源清单
//                                  main.yaml 的 skills: 段（回写）
//
// 用法：
//   node scripts/build.mjs                 构建全部
//   node scripts/build.mjs units text      只构建这些
//   node scripts/build.mjs --sign-only     只重新签 dist/source.json.unsigned
//
// 环境变量：
//   SOURCE_KEY           ed25519 私钥（pem）；给了就顺带签名 source.json
//   SOURCE_VERSION       覆盖版本（默认取 git tag，去掉 v 前缀）
//   SOURCE_BASE_URL      覆盖制品地址（默认由仓库 + tag 推成 Releases 地址）
//   SOURCE_DATE_EPOCH    固定时间戳，让制品字节可复现

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import YAML from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const ARTIFACTS = path.join(DIST, 'artifacts');
const MAIN_YAML = path.join(ROOT, 'main.yaml');

const args = process.argv.slice(2);
const signOnly = args.includes('--sign-only');
const targets = args.filter((a) => !a.startsWith('--'));

function die(msg) {
  console.error(msg);
  process.exit(1);
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function timestamp() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  const ms = epoch ? Number(epoch) * 1000 : Date.now();
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// ---------- 确定性 zip（不依赖 zip / jar / bsdtar） ----------

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/** 只写 DOS 时间戳、顺序固定、deflate 级别固定 —— 同样的内容每次都得到同样的字节。 */
function makeZip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  const dosDate = 0x21; // 1980-01-01，zip 能表示的最小日期
  for (const { name, data } of entries) {
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(data);
    const nameBuf = Buffer.from(name, 'utf8');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, body);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(0x0314, 4); // made by: unix / 2.0
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, eocd]);
}

// ---------- RFC 8785 规范化（签名对这段字节做） ----------

function canonical(value) {
  if (value === null) return 'null';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('JSON 里不该出现 NaN/Infinity');
    return JSON.stringify(value);
  }
  if (typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  throw new Error(`不支持的类型：${typeof value}`);
}

// ---------- 清单 ----------

function git(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return '';
  }
}

/**
 * 发布地址与版本从「git tag + 仓库」推出来，不在 main.yaml 里手写：
 *   https://github.com/<owner>/<repo>/releases/download/<tag>/<file>
 * 没打 tag（本地构建）时 base 为空，清单里的 url 写相对路径，发布时才有绝对地址。
 */
function remoteRepo() {
  const url = git(['remote', 'get-url', 'origin']);
  if (!url) return null;
  const m =
    url.match(/^[a-z+]+:\/\/([^/]+)\/(.+?)(?:\.git)?$/i) ||
    url.match(/^[\w.-]+@([^:]+):(.+?)(?:\.git)?$/);
  return m ? { server: `https://${m[1]}`, repo: m[2].replace(/\/+$/, '') } : null;
}

function resolveRelease() {
  const remote = remoteRepo();
  const server = (process.env.GITHUB_SERVER_URL || remote?.server || 'https://github.com').replace(
    /\/+$/,
    '',
  );
  const repo = process.env.GITHUB_REPOSITORY || remote?.repo || '';
  // CI 里 tag 触发的构建自带 ref；本地就问 git
  const tag =
    process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME
      ? process.env.GITHUB_REF_NAME
      : git(['describe', '--tags', '--exact-match', 'HEAD']);
  const base =
    process.env.SOURCE_BASE_URL ||
    (repo && tag ? `${server}/${repo}/releases/download/${tag}` : '');
  // 订阅地址（用户在客户端里填的那个）：清单是可变的，走 latest；
  // 包是不可变的，必须钉在 tag 上（见上面的 base）。
  const feedUrl =
    process.env.SOURCE_SUBSCRIBE_URL ||
    (repo ? `${server}/${repo}/releases/latest/download/source.json` : '');
  return {
    tag,
    version: tag.replace(/^v(?=\d)/, ''),
    base: base.replace(/\/+$/, ''),
    feedUrl,
  };
}

function loadSource() {
  if (!fs.existsSync(MAIN_YAML)) {
    die(`缺 main.yaml：源的配置（source: 段）要写在仓库根目录`);
  }
  const doc = YAML.parseDocument(fs.readFileSync(MAIN_YAML, 'utf8'));
  const source = doc.toJS()?.source ?? {};
  if (!source.id) die('main.yaml 的 source.id 不能空');
  if (!Array.isArray(source.namespaces) || source.namespaces.length === 0) {
    die('main.yaml 的 source.namespaces 至少要有一个前缀');
  }
  const runtime = source.runtime ?? {};
  const release = resolveRelease();
  return {
    doc,
    release,
    source: {
      ...source,
      // 制品地址由仓库 + tag 推出来，main.yaml 不再写 base_url
      base_url: release.base,
      version: process.env.SOURCE_VERSION || release.version || source.version || '0.1.0',
      min_client: runtime.min_client || source.min_client || '1.0.0',
      runtime: {
        engine: runtime.engine || 'quickjs',
        abi: runtime.abi ?? 1,
        version: runtime.version || '',
        mediation: runtime.mediation || 'in-process',
      },
    },
  };
}

const oneLine = (s) => String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();

/** 生成的 SKILL.md：frontmatter 给客户端解析，正文给人/模型看。 */
function renderSkillMd({ dirName, meta, id, version, tool, parameters, prose }) {
  const lines = [
    '---',
    `name: ${oneLine(dirName)}`,
    `title: ${oneLine(meta.title || dirName)}`,
    `description: ${oneLine(meta.description)}`,
    `id: ${id}`,
    `version: ${version}`,
    'entry: main.js',
    `tool: ${tool}`,
    `parameters: ${JSON.stringify(parameters)}`,
    '---',
    '',
  ];
  const body = prose.trim() || `# ${oneLine(meta.title || dirName)}\n\n${oneLine(meta.description)}`;
  return `${lines.join('\n')}\n${body}\n`;
}

function stripFrontmatter(md) {
  const m = md.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? md.slice(m[0].length) : md;
}

async function buildPlugin(dirName, source) {
  const srcDir = path.join(ROOT, 'src', dirName);
  const entryFile = path.join(srcDir, 'index.js');
  if (!fs.existsSync(entryFile)) die(`src/${dirName} 缺 index.js`);

  let mod;
  try {
    mod = await import(pathToFileURL(entryFile).href);
  } catch (e) {
    die(`src/${dirName}/index.js 加载失败：${e.message}`);
  }
  const meta = mod.meta;
  if (!meta || typeof meta !== 'object') {
    die(`src/${dirName}/index.js 需要 export const meta = { title, description, parameters }`);
  }
  if (typeof mod.run !== 'function') die(`src/${dirName}/index.js 需要 export function run(input, entry)`);
  if (!meta.description) die(`src/${dirName} 的 meta.description 不能空`);

  const tool = meta.tool || dirName.replace(/[^a-z0-9_-]/gi, '_');
  const id = meta.id || `${source.namespaces[0]}/${dirName}`;
  const version = meta.version || source.version || '1.0.0';
  const parameters = meta.parameters ?? { type: 'object', properties: {} };
  const runtime = { ...source.runtime, ...(meta.runtime || {}) };
  const ns = id.slice(0, id.indexOf('/'));
  if (id.indexOf('/') <= 0) die(`${dirName} 的 meta.id 必须形如 命名空间/名字`);
  if (!source.namespaces.includes(ns)) {
    die(`${dirName} 的 id「${id}」前缀不在 main.yaml 的 source.namespaces（${source.namespaces.join(', ')}）里`);
  }

  const outDir = path.join(DIST, dirName);
  fs.mkdirSync(outDir, { recursive: true });

  // 1. 单文件脚本：源码随便多文件，产物是一个 IIFE + 全局 run()
  await esbuild.build({
    entryPoints: [entryFile],
    outfile: path.join(outDir, 'main.js'),
    bundle: true,
    format: 'iife',
    globalName: '__dh',
    platform: 'neutral',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
    footer: { js: 'function run(input, entry) { return __dh.run(input, entry); }' },
  });

  // 2. SKILL.md：frontmatter 自动生成，正文来自 src/<名字>/SKILL.md（可省）
  const proseFile = path.join(srcDir, 'SKILL.md');
  const prose = fs.existsSync(proseFile)
    ? stripFrontmatter(fs.readFileSync(proseFile, 'utf8'))
    : '';
  fs.writeFileSync(
    path.join(outDir, 'SKILL.md'),
    renderSkillMd({ dirName, meta, id, version, tool, parameters, prose }),
  );

  // 3. manifest.json：files 带 sha256，再补 package_sha256
  const fileEntries = ['SKILL.md', 'main.js'].map((name) => {
    const buf = fs.readFileSync(path.join(outDir, name));
    return { path: name, sha256: sha256(buf), size: buf.length };
  });
  const manifest = {
    id,
    version,
    name: meta.title || dirName,
    description: oneLine(meta.description),
    author: meta.author || source.author || '',
    license: meta.license || source.license || '',
    kind: meta.kind || 'plugin',
    packaging: meta.packaging || 'bundle',
    engine: {
      name: runtime.engine,
      version: runtime.version,
      abi: runtime.abi,
      features: [],
    },
    entry: 'main.js',
    timeout_ms: meta.timeout_ms || 5000,
    min_client: meta.min_client || source.min_client,
    exposes: [
      {
        name: tool,
        input_schema: parameters,
        output_schema: meta.output_schema || { type: 'object' },
      },
    ],
    files: fileEntries,
  };
  const withoutPkg = `${JSON.stringify(manifest, null, 2)}\n`;
  const packageSha = sha256(
    Buffer.from(
      `${withoutPkg}${fileEntries
        .map((f) => `${f.path} ${f.sha256} ${f.size}`)
        .sort()
        .join('\n')}\n`,
    ),
  );
  const withPkg = `${JSON.stringify({ ...manifest, package_sha256: packageSha }, null, 2)}\n`;
  fs.writeFileSync(path.join(outDir, 'manifest.json'), withPkg);

  // 4. 制品：一个插件一个 zip，里面就是这三个文件
  const artifactName = `${ns}-${id.slice(id.indexOf('/') + 1)}-${version}.zip`;
  const artifact = path.join(ARTIFACTS, artifactName);
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  fs.writeFileSync(
    artifact,
    makeZip(
      ['SKILL.md', 'main.js', 'manifest.json'].map((name) => ({
        name,
        data: fs.readFileSync(path.join(outDir, name)),
      })),
    ),
  );

  console.log(`  ${id}@${version}`);
  console.log(`    制品   ${artifactName}（${fs.statSync(artifact).size} bytes）`);
  console.log(`    工具   ${tool}（${fileEntries[1].size} bytes 脚本）`);
  console.log(`    运行时 ${runtime.engine} abi ${runtime.abi} ${runtime.version}（${runtime.mediation}）`);

  return {
    withPkg,
    entry: {
      id,
      version,
      name: meta.title || dirName,
      description: oneLine(meta.description),
      kind: manifest.kind,
      packaging: manifest.packaging,
      engine: manifest.engine,
      mediation: runtime.mediation,
      min_client: manifest.min_client,
      package_sha256: packageSha,
      size: fs.statSync(artifact).size,
      files: fileEntries,
      // base_url 来自 resolveRelease()：打了 tag 就是 Releases 的资产地址，
      // 没打 tag 就写相对路径（清单里能看出"这份还没发"）
      url: source.base_url ? `${source.base_url}/${artifactName}` : `artifacts/${artifactName}`,
    },
  };
}

function dedupeEngines(entries) {
  const seen = new Set();
  const out = [];
  for (const e of entries) {
    const key = `${e.engine.name}|${e.engine.abi}|${e.engine.version}|${e.mediation}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: e.engine.name,
      abi: e.engine.abi,
      version: e.engine.version,
      mediation: e.mediation,
    });
  }
  return out;
}

function writeFeed(source, doc, skills) {
  const unsigned = {
    source_id: source.id,
    source_name: source.name || source.id,
    source_desc: source.desc || '',
    source_version: source.version || '1.0.0',
    updated_at: timestamp(),
    signature_algorithm: 'ed25519',
    public_key: null,
    key_fingerprint: null,
    namespaces: source.namespaces,
    runtime: { min_client: source.min_client, engines: dedupeEngines(skills) },
    skills,
    revoked_keys: [],
    signed: null,
  };

  // main.yaml 的 skills: 段回写，source: 段与注释原样保留
  doc.set('skills', skills);
  fs.writeFileSync(MAIN_YAML, doc.toString({ lineWidth: 0 }));

  fs.mkdirSync(DIST, { recursive: true });
  fs.writeFileSync(path.join(DIST, 'source.json.unsigned'), `${JSON.stringify(unsigned, null, 2)}\n`);
  console.log(`\n清单：main.yaml（skills: 段已更新）、dist/source.json.unsigned（${skills.length} 个包）`);
  return unsigned;
}

/** 用 node 内置的 ed25519 签名，不需要 openssl。 */
function signSource() {
  const keyPath = process.env.SOURCE_KEY;
  if (!keyPath) {
    console.log('未签名：发布前用 SOURCE_KEY=<ed25519 私钥.pem> 再跑一次');
    return;
  }
  if (!fs.existsSync(keyPath)) die(`找不到私钥：${keyPath}`);
  const unsignedFile = path.join(DIST, 'source.json.unsigned');
  if (!fs.existsSync(unsignedFile)) die('没有 dist/source.json.unsigned，先构建');

  const feed = JSON.parse(fs.readFileSync(unsignedFile, 'utf8'));
  const key = crypto.createPrivateKey(fs.readFileSync(keyPath));
  const pubDer = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
  feed.public_key = pubDer.toString('base64');
  feed.key_fingerprint = `sha256:${sha256(pubDer)}`;

  // 签名对象是"去掉 signed 之后的结构"（source.schema.json 口径）；
  // 夹带 signed 会让客户端重算的字节永远对不上。
  const { signed: _unsignedPlaceholder, ...toBeSigned } = feed;
  const payload = Buffer.from(canonical(toBeSigned), 'utf8');
  const signature = crypto.sign(null, payload, key);
  const signed = { ...feed, signed: { algorithm: 'ed25519', signature: signature.toString('base64') } };

  fs.writeFileSync(path.join(DIST, 'source.payload.bin'), payload);
  fs.writeFileSync(path.join(DIST, 'source.sig.bin'), signature);
  fs.writeFileSync(path.join(DIST, 'source.json'), `${JSON.stringify(signed, null, 2)}\n`);
  fs.writeFileSync(path.join(DIST, 'source-public.pem'), crypto.createPublicKey(key).export({ type: 'spki', format: 'pem' }));

  const ok = crypto.verify(null, payload, crypto.createPublicKey(key), signature);
  if (!ok) die('签名自检失败');
  console.log(`签名 OK：dist/source.json`);
  console.log(`  源        ${feed.source_id}（${feed.source_name}）`);
  console.log(`  公钥指纹  ${feed.key_fingerprint}`);
  console.log('  公钥      dist/source-public.pem（随源公示，用户核对指纹用）');
}

// ---------- 入口 ----------

const { doc, source, release } = loadSource();

if (release.base) {
  console.log(`发布地址：${release.base}（tag ${release.tag}）`);
} else {
  console.log('提示：当前不是 tag，清单里的 url 是相对路径 artifacts/…；打 tag 后由 CI 生成绝对地址');
}
if (release.feedUrl) {
  console.log(`订阅地址：${release.feedUrl}`);
}

if (signOnly) {
  signSource();
  process.exit(0);
}

if (targets.length === 0) {
  fs.rmSync(DIST, { recursive: true, force: true });
}

const all = fs
  .readdirSync(path.join(ROOT, 'src'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
const dirs = targets.length ? targets : all;
for (const t of targets) {
  if (!all.includes(t)) die(`src/ 下没有 ${t}（有：${all.join(', ')}）`);
}

console.log(`构建 ${dirs.length} 个插件…`);
const built = [];
for (const dir of dirs) built.push(await buildPlugin(dir, source));

// 只构建一部分时，清单里保留其它包
const skillsPath = path.join(DIST, 'source.json.unsigned');
const previous = fs.existsSync(skillsPath) ? JSON.parse(fs.readFileSync(skillsPath, 'utf8')).skills ?? [] : [];
const fresh = new Set(built.map((b) => b.entry.id));
const merged = [...built.map((b) => b.entry), ...previous.filter((s) => !fresh.has(s.id))].sort((a, b) =>
  a.id.localeCompare(b.id),
);

writeFeed(source, doc, merged);
signSource();
