const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { hashPassword } = require('./security');

test('isolated admin, public routes, uploads and restart guard', async t => {
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'deadsmile-'));
  let server, db;
  t.after(() => {
    server?.close();
    db?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const password = randomUUID();
  Object.assign(process.env, {
    NODE_ENV: 'test', TEST_ROOT: tmp, ADMIN_USERNAME: 'test-editor',
    ADMIN_PASSWORD_HASH: await hashPassword(password), SESSION_SECRET: randomUUID(),
    REQUIRE_EXISTING_DATABASE: 'true', TRUSTED_PROXY: '', PORT: '3000'
  });
  const checkStartup = () => spawnSync(process.execPath, ['-e', 'require("./server").db.close()'], { cwd: __dirname });
  assert.match(checkStartup().stderr.toString(), /Missing database/);
  assert.ok(!fs.existsSync(path.join(tmp, 'data/database.db')));
  process.env.REQUIRE_EXISTING_DATABASE = 'false';
  const appModule = require('./server');
  db = appModule.db;
  server = appModule.app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const headers = { origin: 'http://localhost:3000' };
  const get = (path, options) => fetch(url + path, { headers, ...options });
  for (const route of ['/', '/about', '/category/blog', '/admin/', '/js/purify.min.js', '/js/markdown.js']) {
    assert.equal((await get(route)).status, 200, route);
  }
  for (const route of ['/server.js', '/data/database.db', '/database.db', '/backup.sh']) {
    assert.equal((await get(route)).status, 404, route);
  }
  assert.equal((await get('/api/uploads')).status, 401);
  assert.equal((await get('/api/login', {method:'POST',headers:{ origin:'https://example.com' }})).status, 403);
  const login = await get('/api/login', { method: 'POST', headers: {...headers, 'Content-Type':'application/json'},
    body: JSON.stringify({username:'test-editor', password}) });
  assert.equal(login.status, 200);
  headers.cookie = login.headers.get('set-cookie').split(';')[0];
  const upload = bytes => {
    const body = new FormData();
    body.append('image', new Blob([bytes], {type:'image/png'}), 'test.png');
    return get('/api/upload', {method:'POST', body});
  };
  assert.equal((await upload('invalid')).status, 400);
  const image = await upload(fs.readFileSync(path.join(__dirname, 'img/logo.png')));
  assert.equal(image.status, 200);
  const {filename} = await image.json();
  for (const title of ['Análisis de señales', 'Analisis de señales!', '2026']) {
    const body = new FormData();
    body.append('title', title);
    body.append('content', `![](/uploads/${filename})`);
    assert.equal((await get('/api/articles', { method:'POST', body })).status, 201);
  }
  const list = await (await get('/api/articles/public')).json();
  assert.equal(list.length, 3);
  assert.equal(new Set(list.map(a => a.slug)).size, 3);
  assert.equal(list.find(a => a.id === 1).slug, 'analisis-de-senales');
  for (const {id, slug} of list) {
    const old = await get('/article/' + id, { redirect:'manual' });
    assert.equal(old.headers.get('location'), '/article/' + slug);
    assert.equal((await get('/article/' + slug)).status, 200);
    assert.equal((await (await get('/api/articles/public/' + slug)).json()).id, id);
  }
  assert.equal((await get('/api/uploads/' + filename, {method:'DELETE'})).status, 409);
  process.env.REQUIRE_EXISTING_DATABASE = 'true';
  const restart = checkStartup();
  assert.equal(restart.status, 0, restart.stderr.toString());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM articles').get().n, 3);
});
