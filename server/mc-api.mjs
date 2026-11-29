// Local HTTP API that exposes a Minecraft installation to the browser app.
// Used both by the Vite dev server (as middleware) and by server/serve.mjs.
//
//   GET /api/mc/info?dir=<path>                 -> installation summary (versions, resource packs)
//   GET /api/mc/jar?dir=<path>&version=<id>     -> the client jar bytes for a version
//   GET /api/mc/resourcepack?dir=<path>&name=<zip> -> a resource pack zip
//
// Only files matching versions/<id>/<id>.jar and resourcepacks/<name>.zip are ever served.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function defaultMinecraftDir() {
  const argIdx = process.argv.indexOf('--minecraft');
  if (argIdx !== -1 && process.argv[argIdx + 1]) return path.resolve(process.argv[argIdx + 1]);
  if (process.env.MC_DIR) return path.resolve(process.env.MC_DIR);
  const home = os.homedir();
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), '.minecraft');
  }
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'minecraft');
  return path.join(home, '.minecraft');
}

const SAFE_NAME = /^[^/\\]+$/;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Resolve the jar for a version, following `inheritsFrom` (Fabric/Forge/OptiFine profiles). */
export function resolveVersionJar(dir, id, depth = 0) {
  if (!SAFE_NAME.test(id) || id === '.' || id === '..' || depth > 8) return null;
  const vdir = path.join(dir, 'versions', id);
  const meta = readJson(path.join(vdir, `${id}.json`));
  if (meta?.inheritsFrom) {
    // Modded profiles often ship a stub jar; vanilla assets live in the parent jar.
    const parent = resolveVersionJar(dir, meta.inheritsFrom, depth + 1);
    if (parent) return parent;
  }
  const jar = path.join(vdir, `${id}.jar`);
  try {
    const st = fs.statSync(jar);
    if (st.isFile() && st.size > 1_000_000) return jar;
  } catch {
    /* missing */
  }
  return null;
}

export function describeInstall(dir) {
  const result = { dir, exists: false, versions: [], resourcePacks: [] };
  if (!dir || !fs.existsSync(dir)) return result;
  result.exists = true;
  const vroot = path.join(dir, 'versions');
  let ids = [];
  try {
    ids = fs.readdirSync(vroot);
  } catch {
    /* none */
  }
  for (const id of ids) {
    const jar = resolveVersionJar(dir, id);
    if (!jar) continue;
    const meta = readJson(path.join(vroot, id, `${id}.json`)) || {};
    result.versions.push({
      id,
      type: meta.type || 'unknown',
      releaseTime: meta.releaseTime || meta.time || null,
      inheritsFrom: meta.inheritsFrom || null,
      jarVersion: path.basename(jar, '.jar'),
    });
  }
  result.versions.sort((a, b) => String(b.releaseTime).localeCompare(String(a.releaseTime)));
  try {
    result.resourcePacks = fs
      .readdirSync(path.join(dir, 'resourcepacks'))
      .filter((n) => n.toLowerCase().endsWith('.zip'));
  } catch {
    /* none */
  }
  return result;
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

function sendFile(res, file, type) {
  const st = fs.statSync(file);
  res.statusCode = 200;
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', String(st.size));
  const stream = fs.createReadStream(file);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

/**
 * Only answer requests addressed to this machine by a local name. Blocks DNS-rebinding pages
 * from reading the API through a hostname that resolves to 127.0.0.1.
 */
export function isLocalHost(hostHeader) {
  if (!hostHeader) return true;
  const host = hostHeader.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.localhost');
}

/** Connect-style middleware. Returns true if the request was handled. */
export function handleMcApi(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/api/mc/')) return false;
  if (!isLocalHost(req.headers?.host)) return sendJson(res, 403, { error: 'Forbidden host' }), true;
  const dir = url.searchParams.get('dir') || defaultMinecraftDir();
  try {
    if (url.pathname === '/api/mc/info') {
      sendJson(res, 200, { ...describeInstall(dir), defaultDir: defaultMinecraftDir() });
      return true;
    }
    if (url.pathname === '/api/mc/jar') {
      const jar = resolveVersionJar(dir, url.searchParams.get('version') || '');
      if (!jar) return sendJson(res, 404, { error: 'Version jar not found' }), true;
      sendFile(res, jar, 'application/java-archive');
      return true;
    }
    if (url.pathname === '/api/mc/resourcepack') {
      const name = url.searchParams.get('name') || '';
      if (!SAFE_NAME.test(name) || !name.toLowerCase().endsWith('.zip')) {
        return sendJson(res, 400, { error: 'Bad resource pack name' }), true;
      }
      const file = path.join(dir, 'resourcepacks', name);
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return sendJson(res, 404, { error: 'Resource pack not found' }), true;
      sendFile(res, file, 'application/zip');
      return true;
    }
    sendJson(res, 404, { error: 'Unknown endpoint' });
  } catch (e) {
    sendJson(res, 500, { error: String(e?.message || e) });
  }
  return true;
}

/** Vite plugin wiring the API into the dev/preview servers. */
export function mcApiPlugin() {
  const mw = (req, res, next) => {
    if (!handleMcApi(req, res)) next();
  };
  return {
    name: 'mc-glade-api',
    configureServer(server) {
      server.middlewares.use(mw);
    },
    configurePreviewServer(server) {
      server.middlewares.use(mw);
    },
  };
}
