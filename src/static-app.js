// Serves public/. Hosting CDNs keep /js and /css for days, so a deploy could leave people on the old screens.
// Every file is therefore linked under /v/<hash of all files>/…: a new deploy = a new address, and the files
// themselves can be cached for a year. All modules are announced in the page, so they load in one go.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

function readBuild(dir) {
  const files = fs.readdirSync(dir, { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).filter((f) => /\.(js|css)$/.test(f)).sort();
  const hash = crypto.createHash('sha256');
  for (const f of files) hash.update(f).update(fs.readFileSync(path.join(dir, f)));
  const version = hash.digest('hex').slice(0, 12);
  const preload = files.filter((f) => f.endsWith('.js') && f !== 'js/app.js').map((f) => `  <link rel="modulepreload" href="/v/${version}/${f}">`).join('\n');
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
    .replace('"/css/app.css"', `"/v/${version}/css/app.css"`)
    .replace('"/js/app.js"', `"/v/${version}/js/app.js"`)
    .replace('</head>', `${preload}\n</head>`);
  return { version, html };
}

export function staticApp(app, dir, { isProd }) {
  let build = readBuild(dir);
  const page = (_req, res) => {
    if (!isProd) build = readBuild(dir); // files change while developing
    res.setHeader('Cache-Control', 'no-cache');
    res.type('html').send(build.html);
  };
  const files = express.static(dir, { index: false, cacheControl: false });
  app.use('/v/:version', (req, res, next) => {
    res.setHeader('Cache-Control', req.params.version === build.version ? 'public, max-age=31536000, immutable' : 'no-cache');
    files(req, res, next);
  }, (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.status(404).end(); });
  app.get(['/', '/index.html'], page);
  app.use(express.static(dir, { index: false, maxAge: isProd ? '1h' : 0 }));
  app.get(/^\/(?!api|mcp|worker).*/, page);
}
