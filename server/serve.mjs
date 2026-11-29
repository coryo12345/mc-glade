// Production server: serves the built app from dist/ plus the Minecraft asset API.
// Usage: node server/serve.mjs [--port 5174] [--minecraft "C:\path\to\.minecraft"]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultMinecraftDir, handleMcApi, isLocalHost } from './mc-api.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const portIdx = process.argv.indexOf('--port');
const port = Number(portIdx !== -1 ? process.argv[portIdx + 1] : process.env.PORT || 5174);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.error('dist/ not found. Run `npm run build` first (or `npm start`).');
  process.exit(1);
}

http
  .createServer((req, res) => {
    if (!isLocalHost(req.headers.host)) {
      res.statusCode = 403;
      return res.end();
    }
    if (handleMcApi(req, res)) return;
    let file;
    try {
      const url = new URL(req.url, 'http://localhost');
      file = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
    } catch {
      res.statusCode = 400;
      return res.end();
    }
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.statusCode = 403;
      return res.end();
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html');
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    const stream = fs.createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  })
  .listen(port, '127.0.0.1', () => {
    console.log(`MC Glade running at http://localhost:${port}`);
    console.log(`Minecraft folder: ${defaultMinecraftDir()}`);
  });
