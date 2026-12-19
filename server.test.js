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
  assert.equal((await get('/api/categories/1/position', {method:'PUT'})).status, 401);
  const pin = (id, pinned) => get(`/api/articles/${id}/pin`, { method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ pinned }) });
  assert.equal((await pin(1, true)).status, 401);
  assert.equal((await get('/api/design')).status, 401);
  assert.equal((await get('/api/design', {method:'PUT'})).status, 401);
  const publicLinks = async () => (await fetch(url + '/api/links')).json();
  const changeLink = (method, suffix, data) => get('/api/links' + suffix, {
    method, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  });
  const link = { label: 'Example', url: 'https://example.org/' };
  assert.deepEqual(await publicLinks(), []);
  assert.equal((await changeLink('POST', '', link)).status, 401);
  assert.equal((await get('/api/login', {method:'POST',headers:{ origin:'https://example.com' }})).status, 403);
  const login = await get('/api/login', { method: 'POST', headers: {...headers, 'Content-Type':'application/json'},
    body: JSON.stringify({username:'test-editor', password}) });
  assert.equal(login.status, 200);
  headers.cookie = login.headers.get('set-cookie').split(';')[0];
  const { defaults } = await (await get('/api/design')).json();
  const saveDesign = (changes, image) => {
    const body = new FormData();
    body.append('settings', JSON.stringify({ ...defaults, ...changes }));
    if (image) body.append('logo', new Blob([image], { type: 'image/png' }), 'logo.png');
    return get('/api/design', {method:'PUT', body});
  };
  assert.equal((await saveDesign({ opacity: 101 })).status, 400);
  assert.equal((await saveDesign({ text: 'red;display:none' })).status, 400);
  assert.equal((await saveDesign({}, 'invalid')).status, 400);
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  assert.equal((await saveDesign({}, tiny)).status, 400);
  const design = await saveDesign({ opacity: 0, title: '#aa00ff' }, fs.readFileSync(path.join(__dirname, 'img/logo.png')));
  assert.equal(design.status, 200);
  const saved = await design.json();
  assert.equal((await get('/api/uploads/' + saved.logo, {method:'DELETE'})).status, 409);
  assert.equal((await saveDesign({ width: 9999 })).status, 400);
  assert.deepEqual((await (await get('/api/design')).json()).settings, saved);
  assert.match(await (await get('/design.css')).text(), /--ds-title:#aa00ff;/);
  assert.equal((await changeLink('POST', '', { ...link, url: 'javascript:alert(1)' })).status, 400);
  const created = await changeLink('POST', '', link);
  assert.equal(created.status, 201);
  const { id: linkId } = await created.json();
  assert.deepEqual(await publicLinks(), [{ ...link, id: linkId }]);
  assert.equal((await changeLink('PUT', '/' + linkId, { ...link, label: 'Updated' })).status, 204);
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
  const publicList = async (query = '') => (await get('/api/articles/public' + query)).json();
  const slots = async () => (await publicList()).filter(a => a.pinned).map(a => [a.id, a.pinPosition]);
  const place = async (id, pinPosition) => (await get(`/api/articles/${id}/pin`, {method:'PUT',
    headers: {...headers, 'Content-Type':'application/json'}, body: JSON.stringify({pinPosition})})).status;
  db.exec(`CREATE TABLE featured_article (slot INTEGER PRIMARY KEY CHECK(slot=1), article_id INTEGER NOT NULL);
    INSERT INTO featured_article VALUES (1,3)`);
  assert.deepEqual(await slots(), [[3, 1]]);
  assert.equal(await place(2, 2), 204);
  assert.equal(await place(1, 3), 204);
  assert.deepEqual(await slots(), [[3, 1], [2, 2], [1, 3]]);
  assert.equal(await place(1, 1), 204);
  assert.equal(await place(2, 4), 400);
  assert.deepEqual(await slots(), [[1, 1], [2, 2], [3, 3]]);
  const featuredForm = new FormData();
  featuredForm.append('title', 'Older pinned post');
  featuredForm.append('date', '2000-01-01');
  featuredForm.append('category_id', '1');
  featuredForm.append('pinPosition', '2');
  const featured = await (await get('/api/articles', {method:'POST', body:featuredForm})).json();
  assert.deepEqual(await slots(), [[1, 1], [featured.id, 2], [3, 3]]);
  assert.equal((await publicList()).length, 4);
  assert.equal((await publicList('?category=articles'))[0].pinned, true);
  assert.equal((await publicList('?category=blog')).length, 0);
  const menuIds = async () => (await (await fetch(url + '/api/categories/public')).json()).map(c => c.id);
  const changeCategory = (suffix, data) => get('/api/categories' + suffix, {
    method: suffix ? 'PUT' : 'POST', headers: {...headers, 'Content-Type':'application/json'}, body: JSON.stringify(data)
  });
  assert.deepEqual(await menuIds(), [1]);
  const added = await (await changeCategory('', {name:'Pruebas', visible:false})).json();
  assert.equal(added.visible, 0);
  assert.equal((await changeCategory(`/${added.id}/position`, {position:1})).status, 204);
  const adminCategories = await (await get('/api/categories')).json();
  assert.equal(adminCategories[0].id, added.id);
  assert.equal(adminCategories[0].articleCount, 0);
  assert.equal(adminCategories[1].articleCount, 1);
  const extra = new FormData();
  extra.append('title', 'Test category visibility');
  extra.append('category_id', String(added.id));
  const entry = await (await get('/api/articles', {method:'POST', body:extra})).json();
  assert.deepEqual(await menuIds(), [1]);
  await changeCategory(`/${added.id}`, {name:'Pruebas', visible:true});
  assert.deepEqual(await menuIds(), [added.id, 1]);
  await changeCategory('/1/position', {position:1});
  await changeCategory(`/${added.id}`, {name:'Pruebas nuevas'});
  assert.deepEqual(await menuIds(), [1, added.id]);
  await get(`/api/articles/${entry.id}`, {method:'DELETE'});
  assert.deepEqual(await menuIds(), [1]);
  featuredForm.set('pinPosition', '1');
  assert.equal((await get(`/api/articles/${featured.id}`, {method:'PUT', body:featuredForm})).status, 200);
  assert.deepEqual(await slots(), [[featured.id, 1], [1, 2], [3, 3]]);
  process.env.REQUIRE_EXISTING_DATABASE = 'true';
  const restart = checkStartup();
  assert.equal(restart.status, 0, restart.stderr.toString());
  assert.equal((await publicList())[0].id, featured.id);
  assert.equal((await get(`/api/articles/${featured.id}`, {method:'DELETE'})).status, 200);
  assert.deepEqual(await slots(), [[1, 2], [3, 3]]);
  assert.equal(await place(3, 0), 204);
  assert.equal((await pin(1, false)).status, 204);
  assert.ok(!(await publicList()).some(a => a.pinned));
  assert.deepEqual((await (await get('/api/design')).json()).settings, saved);
  assert.equal((await saveDesign({})).status, 200);
  assert.equal((await get('/uploads/' + saved.logo)).status, 200);
  assert.deepEqual(await publicLinks(), [{ ...link, id: linkId, label: 'Updated' }]);
  assert.equal((await changeLink('DELETE', '/' + linkId)).status, 204);
  assert.deepEqual(await publicLinks(), []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM articles').get().n, 3);
});
