// Pictures of an object at chosen moments, on one sheet:
//   node tests/shoot-object.cjs book /tmp/book.png 0,600,1200,2600 ["&focus&now=2026-02-28"]
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const [name, out, times, extra = ''] = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.woff2': 'font/woff2' };
const server = http.createServer((request, response) => {
  const file = path.join(__dirname, '..', new URL(request.url, 'http://x').pathname);
  fs.readFile(file, (error, body) => {
    response.writeHead(error ? 404 : 200, { 'content-type': TYPES[path.extname(file)] ?? 'text/plain' });
    response.end(body);
  });
});
server.listen(0, async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(m.text()));
  page.on('pageerror', (e) => console.log(String(e)));
  const list = times.split(',');
  await page.goto(`http://localhost:${server.address().port}/tests/object.html?object=${name}&t=${list[0]}${extra}`);
  await page.waitForSelector('html[data-ready]', { state: 'attached', timeout: 30000 });
  const shots = [];
  for (const t of list) {
    const data = await page.evaluate((ms) => { seek(+ms); return studio.renderer.domElement.toDataURL(); }, t);
    shots.push(`<figure style="margin:0;font:14px sans-serif"><img width=640 src="${data}"><br>${t} ms</figure>`);
  }
  console.log('triangles', await page.evaluate(() => studio.renderer.info.render.triangles), 'duration', await page.evaluate(() => object.duration));
  const columns = Math.min(3, list.length);
  await page.setViewportSize({ width: columns * 640, height: Math.ceil(list.length / columns) * 500 });
  await page.setContent(`<body style="margin:0;background:#f2ece0;display:grid;grid-template-columns:repeat(${columns},640px)">${shots.join('')}`);
  await page.screenshot({ path: out });
  await browser.close();
  server.close();
});
