const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { configureSecurity } = require('./security');

const app = express();
const PORT = process.env.PORT || 3000;
const production = process.env.NODE_ENV === 'production';
app.use(express.json({ limit: '1mb' }));
configureSecurity(app, production, PORT);
const root = process.env.NODE_ENV === 'test' ? path.resolve(process.env.TEST_ROOT) : __dirname;

// Ensure data directory exists
const dataDir = path.join(root, 'data');
const requireExisting = production || process.env.REQUIRE_EXISTING_DATABASE === 'true';
if (requireExisting && !fs.existsSync(path.join(dataDir, 'database.db'))) {
  throw new Error('Missing database.db: verify the persistent data volume');
}
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// Ensure uploads directory exists
const uploadsDir = path.join(root, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Database setup - use data directory for persistence
const dbFile = path.join(dataDir, 'database.db');

const db = new Database(dbFile, { fileMustExist: requireExisting });
if (requireExisting) {
  if (db.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('SQLite integrity check failed');
  db.prepare('SELECT date, excerpt FROM articles LIMIT 0').all();
  db.prepare('SELECT visible, position FROM categories LIMIT 0').all();
  db.prepare('SELECT content FROM about LIMIT 0').all();
  for (const dir of [dataDir, uploadsDir]) fs.accessSync(dir, fs.constants.W_OK);
} else {
  initializeDevelopmentDatabase();
}

function initializeDevelopmentDatabase() {
db.pragma('journal_mode = WAL');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    visible INTEGER DEFAULT 1,
    position INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    subtitle TEXT,
    excerpt TEXT,
    content TEXT,
    category_id INTEGER,
    image TEXT,
    date TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (category_id) REFERENCES categories(id)
  );

  CREATE TABLE IF NOT EXISTS about (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    content TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Add columns if missing
try { db.exec("ALTER TABLE articles ADD COLUMN date TEXT"); } catch(e) {}
try { db.exec("ALTER TABLE articles ADD COLUMN excerpt TEXT"); } catch(e) {}
try { db.exec("ALTER TABLE categories ADD COLUMN visible INTEGER DEFAULT 1"); } catch(e) {}
try { db.exec("ALTER TABLE categories ADD COLUMN position INTEGER DEFAULT 0"); } catch(e) {}

// Insert default categories if empty
const categoryCount = db.prepare('SELECT COUNT(*) as count FROM categories').get();
if (categoryCount.count === 0) {
  const insertCategory = db.prepare('INSERT INTO categories (name, slug, visible, position) VALUES (?, ?, 1, ?)');
  insertCategory.run('ARTICLES', 'articles', 0);
  insertCategory.run('PROJECTS', 'projects', 1);
  insertCategory.run('BLOG', 'blog', 2);
}

// Insert default about content if empty
const aboutCount = db.prepare('SELECT COUNT(*) as count FROM about').get();
if (aboutCount.count === 0) {
  db.prepare('INSERT INTO about (id, content) VALUES (1, ?)').run(
    '# Who is Xergno\n\nInvestigador de sistemas, arquitectura de señales y preservación de tecnología olvidada.\n\n> Operando entre la ingeniería y el ruido.\n\nEste laboratorio documenta experimentos, análisis y reconstrucción de sistemas.'
  );
}

}

// Auth middleware
const requireAuth = (req, res, next) => {
  if (req.session && req.session.authenticated) {
    return next();
  }
  res.status(401).json({ error: 'Unauthorized' });
};

// Check auth status
app.get('/api/auth', (req, res) => {
  if (req.session && req.session.authenticated) {
    res.json({ authenticated: true, username: req.session.username });
  } else {
    res.json({ authenticated: false });
  }
});

// Static files - preserve existing design
app.use('/img', express.static(path.join(__dirname, 'img')));
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'public', 'js')));
app.use('/uploads', (req, res, next) => {
  res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  next();
}, express.static(uploadsDir));
app.get('/style.css', (req, res) => res.sendFile(path.join(__dirname, 'style.css')));
app.get('/js/purify.min.js', (req, res) => res.sendFile(path.join(__dirname, 'node_modules/dompurify/dist/purify.min.js')));

// Serve Vue dashboard from public folder
app.use('/admin', express.static(path.join(__dirname, 'public', 'admin')));
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin', 'index.html'));
});
app.get('/admin/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin', 'index.html'));
});

const { randomUUID } = require('node:crypto');
const formats = new Map([
  ['jpg', ['image/jpeg', 10]], ['jpeg', ['image/jpeg', 10]], ['png', ['image/png', 10]],
  ['webp', ['image/webp', 10]], ['gif', ['image/gif', 20]], ['mp4', ['video/mp4', 50]],
  ['webm', ['video/webm', 50]], ['mp3', ['audio/mpeg', 30]], ['ogg', ['audio/ogg', 30]], ['wav', ['audio/wav', 30]]
]);
const parseMedia = multer({ limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 10 } }).single('image');
function receiveMedia(req, res, next) {
  parseMedia(req, res, async err => {
    if (err) return next(err);
    if (!req.file) return next();
    const { buffer, originalname, mimetype, size } = req.file;
    const ext = path.extname(originalname).slice(1).toLowerCase();
    const [mime, limit] = formats.get(ext) || [];
    const invalid = () => res.status(400).json({ error: 'Invalid media format or size' });
    if (!mime || mime !== mimetype || size > limit * 1024 * 1024 ||
        (req.path !== '/api/upload' && !mime.startsWith('image/'))) return invalid();
    try {
      const { fileTypeFromBuffer } = await import('file-type');
      const type = await fileTypeFromBuffer(buffer).catch(() => null);
      if (!type || (type.mime !== mime && !(ext === 'ogg' && type.ext === 'opus'))) return invalid();
      req.file.filename = `${randomUUID()}.${ext}`;
      await fs.promises.writeFile(path.join(uploadsDir, req.file.filename), buffer, { flag: 'wx' });
      next();
    } catch (error) { next(error); }
  });
}

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Derive the same URLs across all categories without migrating existing articles.
function articlePaths() {
  const paths = new Map();
  const seen = new Set();
  for (const { id, title } of db.prepare('SELECT id, title FROM articles ORDER BY id').iterate()) {
    let base = title.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
      .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    base = Array.from(base).slice(0, 100).join('').replace(/-$/, '');
    if (/^\d+$/.test(base)) base = 'articulo-' + base;
    const slug = !base || seen.has(base) ? `${base || 'articulo'}--${id}` : base;
    seen.add(slug);
    paths.set(id, slug);
  }
  return paths;
}

function resolveArticle(value) {
  const paths = articlePaths();
  if (/^\d+$/.test(value)) return [Number(value), paths.get(Number(value))];
  for (const entry of paths) if (entry[1] === value) return entry;
  return [];
}

const design = require('./design')(app, db, uploadsDir, requireAuth);

// The original table only accepts slot 1. Read it until the first order change.
function pinnedPositions() {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
  const rows = exists.get('featured_slots')
    ? db.prepare('SELECT article_id, slot FROM featured_slots').all()
    : exists.get('featured_article') ? db.prepare('SELECT article_id, slot FROM featured_article').all() : [];
  return new Map(rows.map(row => [row.article_id, row.slot]));
}

function pinState(id, positions = pinnedPositions()) {
  return { pinned: positions.has(id), pinPosition: positions.get(id) || 0 };
}

function requestedPosition(body) {
  const value = body?.pinPosition;
  if (value !== undefined) {
    if ([0, 1, 2, 3, '0', '1', '2', '3'].includes(value)) return Number(value);
  } else {
    if (body?.pinned === undefined) return undefined;
    if ([true, 'true'].includes(body.pinned)) return 1;
    if ([false, 'false'].includes(body.pinned)) return 0;
  }
  throw Object.assign(new Error('Invalid pin position'), { status: 400 });
}

const setPinned = db.transaction((id, position) => {
  const positions = pinnedPositions();
  const previous = positions.get(id);
  if ((previous || 0) === position) return;
  for (const [other, slot] of positions) {
    if (slot !== position) continue;
    if (previous) positions.set(other, previous);
    else positions.delete(other);
    break;
  }
  if (position) positions.set(id, position);
  else positions.delete(id);
  db.exec(`CREATE TABLE IF NOT EXISTS featured_slots (
    slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 3),
    article_id INTEGER NOT NULL UNIQUE REFERENCES articles(id) ON DELETE CASCADE
  )`);
  // Replace only the three assignments, atomically, so swaps cannot collide.
  db.prepare('DELETE FROM featured_slots').run();
  const assign = db.prepare('INSERT INTO featured_slots (article_id, slot) VALUES (?, ?)');
  for (const [articleId, slot] of positions) assign.run(articleId, slot);
});

function prioritizePinned(articles) {
  const positions = pinnedPositions();
  for (const article of articles) Object.assign(article, pinState(article.id, positions));
  return articles.sort((a, b) => (a.pinPosition || 4) - (b.pinPosition || 4));
}

// Public articles endpoint (no auth required)
app.get('/api/articles/public', (req, res) => {
  const { category } = req.query;
  let sql = `
    SELECT a.id, a.title, a.subtitle, a.excerpt, a.content, a.image, a.date, a.created_at,
           c.name as category_name, c.slug as category_slug 
    FROM articles a 
    LEFT JOIN categories c ON a.category_id = c.id 
  `;
  const params = [];
  if (category) {
    sql += ' WHERE c.slug = ?';
    params.push(category);
  }
  sql += ' ORDER BY a.date DESC, a.created_at DESC';
  const articles = prioritizePinned(db.prepare(sql).all(...params));
  if (articles[0]?.pinned) {
    const { feature } = design.current();
    for (const article of articles) if (article.pinned) article.feature = feature;
  }
  const paths = articlePaths();
  res.json(articles.map(article => ({ ...article, slug: paths.get(article.id) })));
});

// Public categories for menu (visible only, ordered)
app.get('/api/categories/public', (req, res) => {
  const categories = db.prepare(`
    SELECT c.id, c.name, c.slug FROM categories c
    WHERE c.visible = 1 AND c.id IN (SELECT category_id FROM articles)
    ORDER BY c.position, c.id
  `).all();
  res.json(categories);
});

// Public single article endpoint
app.get('/api/articles/public/:id', (req, res) => {
  const [id, slug] = resolveArticle(req.params.id);
  if (!slug) return res.status(404).json({ error: 'Article not found' });
  const article = db.prepare(`
    SELECT a.id, a.title, a.subtitle, a.excerpt, a.content, a.image, a.date, a.created_at,
           c.name as category_name, c.slug as category_slug 
    FROM articles a 
    LEFT JOIN categories c ON a.category_id = c.id 
    WHERE a.id = ?
  `).get(id);
  
  if (!article) {
    return res.status(404).json({ error: 'Article not found' });
  }
  res.json({ ...article, slug, ...pinState(article.id) });
});

// Existing installations have no link table until the first admin save.
const hasLinks = () => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='site_links'").get();

app.get('/api/links', (req, res) => {
  res.json(hasLinks() ? db.prepare('SELECT id, label, url FROM site_links ORDER BY id').all() : []);
});

function validateLink(req, res, next) {
  const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
  const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (!label || label.length > 40 || url.length > 2048 || !/^https?:\/\//i.test(url) || !URL.canParse(url)) {
    return res.status(400).json({ error: 'Enter a label and a valid HTTP or HTTPS URL.' });
  }
  req.link = { label, url: new URL(url).href };
  next();
}

app.post('/api/links', requireAuth, validateLink, (req, res) => {
  db.exec(`CREATE TABLE IF NOT EXISTS site_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT NOT NULL, url TEXT NOT NULL
  )`);
  const { label, url } = req.link;
  const result = db.prepare('INSERT INTO site_links (label, url) VALUES (?, ?)').run(label, url);
  res.status(201).json({ id: result.lastInsertRowid, label, url });
});

app.put('/api/links/:id', requireAuth, validateLink, (req, res) => {
  const { label, url } = req.link;
  if (!hasLinks() || !db.prepare('UPDATE site_links SET label = ?, url = ? WHERE id = ?').run(label, url, req.params.id).changes) {
    return res.status(404).json({ error: 'Link not found' });
  }
  res.sendStatus(204);
});

app.delete('/api/links/:id', requireAuth, (req, res) => {
  if (!hasLinks() || !db.prepare('DELETE FROM site_links WHERE id = ?').run(req.params.id).changes) {
    return res.status(404).json({ error: 'Link not found' });
  }
  res.sendStatus(204);
});

// Public about page endpoint
app.get('/api/about', (req, res) => {
  const about = db.prepare('SELECT content, updated_at FROM about WHERE id = 1').get();
  if (!about) {
    return res.json({ content: '', updated_at: null });
  }
  res.json(about);
});

// API Routes (protected)

// Get all articles
app.get('/api/articles', requireAuth, (req, res) => {
  const articles = db.prepare(`
    SELECT a.*, c.name as category_name, c.slug as category_slug 
    FROM articles a 
    LEFT JOIN categories c ON a.category_id = c.id 
    ORDER BY a.created_at DESC
  `).all();
  res.json(prioritizePinned(articles));
});

// Get single article
app.get('/api/articles/:id', requireAuth, (req, res) => {
  const article = db.prepare(`
    SELECT a.*, c.name as category_name, c.slug as category_slug 
    FROM articles a 
    LEFT JOIN categories c ON a.category_id = c.id 
    WHERE a.id = ?
  `).get(req.params.id);
  
  if (!article) {
    return res.status(404).json({ error: 'Article not found' });
  }
  res.json({ ...article, ...pinState(article.id) });
});

app.put('/api/articles/:id/pin', requireAuth, (req, res) => {
  const position = requestedPosition(req.body);
  if (position === undefined) return res.status(400).json({ error: 'Missing pin position' });
  const article = db.prepare('SELECT id FROM articles WHERE id=?').get(req.params.id);
  if (!article) return res.status(404).json({ error: 'Article not found' });
  setPinned(article.id, position);
  res.sendStatus(204);
});

// Save content and pin in one transaction. Older clients can omit pinned.
const saveArticle = db.transaction((req) => {
  const { title, subtitle, excerpt, content, category_id, date } = req.body;
  const position = requestedPosition(req.body);
  const existing = req.params.id && db.prepare('SELECT id, image FROM articles WHERE id=?').get(req.params.id);
  if (req.params.id && !existing) return null;
  const fields = [title, subtitle, excerpt, content, category_id || null, req.file?.filename ?? existing?.image ?? null,
    date || new Date().toISOString().split('T')[0]];
  let id = existing?.id;
  if (existing) {
    db.prepare(`UPDATE articles SET title=?, subtitle=?, excerpt=?, content=?, category_id=?, image=?, date=?,
      updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(...fields, id);
  } else {
    id = db.prepare(`INSERT INTO articles (title, subtitle, excerpt, content, category_id, image, date)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(...fields).lastInsertRowid;
  }
  if (position !== undefined) setPinned(id, position);
  return { ...db.prepare('SELECT * FROM articles WHERE id=?').get(id), ...pinState(id) };
});

app.post('/api/articles', requireAuth, receiveMedia, (req, res) => res.status(201).json(saveArticle(req)));
app.put('/api/articles/:id', requireAuth, receiveMedia, (req, res) => {
  const article = saveArticle(req);
  if (!article) return res.status(404).json({ error: 'Article not found' });
  res.json(article);
});

// Delete article
app.delete('/api/articles/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM articles WHERE id = ?').run(req.params.id);
  res.json({ message: 'Article deleted' });
});

// Get all categories
app.get('/api/categories', requireAuth, (req, res) => {
  const categories = db.prepare(`
    SELECT c.*, COUNT(a.id) AS articleCount FROM categories c
    LEFT JOIN articles a ON a.category_id = c.id
    GROUP BY c.id ORDER BY c.position, c.id
  `).all();
  res.json(categories);
});

// Normalize gaps and tied positions from older installations on the first move.
const moveCategory = db.transaction((id, position) => {
  const rows = db.prepare('SELECT id, position FROM categories ORDER BY position, id').all();
  const index = rows.findIndex(row => row.id === id);
  if (index < 0 || !Number.isInteger(position) || position < 1 || position > rows.length) return false;
  const [moved] = rows.splice(index, 1);
  rows.splice(position - 1, 0, moved);
  const update = db.prepare('UPDATE categories SET position = ? WHERE id = ?');
  rows.forEach((row, i) => {
    if (row.position !== i) update.run(i, row.id);
  });
  return true;
});

app.put('/api/categories/:id/position', requireAuth, (req, res) => {
  if (!moveCategory(Number(req.params.id), req.body?.position)) {
    return res.status(400).json({ error: 'Categoría o posición no válida.' });
  }
  res.sendStatus(204);
});

function categoryFields(body, existing) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const slug = existing?.name === name ? existing.slug : name.normalize('NFKD').toLowerCase()
    .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  if (!slug) return { error: 'Escribe un nombre con letras o números.' };
  if (db.prepare('SELECT 1 FROM categories WHERE slug = ? AND id != ?').get(slug, existing?.id ?? -1)) {
    return { error: 'Ya existe una categoría con esa dirección. Elige otro nombre.' };
  }
  const visible = body.visible ?? existing?.visible ?? 1;
  return { name, slug, visible: visible ? 1 : 0 };
}

// Create category
app.post('/api/categories', requireAuth, (req, res) => {
  const { name, slug, visible, error } = categoryFields(req.body);
  if (error) return res.status(400).json({ error });
  const nextPosition = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 as pos FROM categories').get().pos;
  
  const result = db.prepare('INSERT INTO categories (name, slug, visible, position) VALUES (?, ?, ?, ?)').run(name, slug, visible, nextPosition);
  const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(category);
});

// Update category
app.put('/api/categories/:id', requireAuth, (req, res) => {
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Categoría no encontrada.' });
  const { name, slug, visible, error } = categoryFields(req.body, existing);
  if (error) return res.status(400).json({ error });
  db.prepare('UPDATE categories SET name = ?, slug = ?, visible = ? WHERE id = ?')
    .run(name, slug, visible, existing.id);
  const category = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  res.json(category);
});

// Update about page
app.put('/api/about', requireAuth, (req, res) => {
  const { content } = req.body;
  db.prepare(`
    INSERT INTO about (id, content, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(id) DO UPDATE SET content = excluded.content, updated_at = CURRENT_TIMESTAMP
  `).run(content || '');
  const about = db.prepare('SELECT content, updated_at FROM about WHERE id = 1').get();
  res.json(about);
});

// Delete category
app.delete('/api/categories/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);
  res.json({ message: 'Category deleted' });
});

// Upload image / media
app.post('/api/upload', requireAuth, receiveMedia, (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No file uploaded' });
  }
  res.json({ filename: req.file.filename, path: `/uploads/${req.file.filename}` });
});

// List uploaded media
app.get('/api/uploads', requireAuth, (req, res) => {
  const files = fs.readdirSync(uploadsDir)
    .filter(f => !f.startsWith('.') && fs.lstatSync(path.join(uploadsDir, f)).isFile())
    .map(f => {
      const stat = fs.statSync(path.join(uploadsDir, f));
      const url = `/uploads/${encodeURIComponent(f)}`;
      const tag = /\.(mp4|webm)$/i.test(f) ? 'video' : /\.(mp3|wav|ogg)$/i.test(f) ? 'audio' : null;
      return {
        filename: f,
        url,
        markdown: tag ? `\n\n<${tag} controls src="${url}"></${tag}>\n\n` : `![](${url})`,
        size: stat.size,
        modified: stat.mtime
      };
    })
    .sort((a, b) => b.modified - a.modified);
  res.json(files);
});

// Delete uploaded media
app.delete('/api/uploads/:filename', requireAuth, (req, res) => {
  const fname = path.basename(req.params.filename);
  const filePath = path.join(uploadsDir, fname);
  if (fname !== req.params.filename || fname.startsWith('.') || !fs.existsSync(filePath) || !fs.lstatSync(filePath).isFile()) {
    return res.status(404).json({ error: 'File not found' });
  }
  if (design.usedInDesign(fname) || db.prepare('SELECT 1 FROM articles WHERE image = ? OR instr(content, ?) LIMIT 1').get(fname, fname) ||
      db.prepare('SELECT 1 FROM about WHERE instr(content, ?)').get(fname)) {
    return res.status(409).json({ error: 'File is used by a published page' });
  }
  fs.unlinkSync(filePath);
  res.json({ message: 'Deleted' });
});

// Serve public pages (preserve existing design)
app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/article/:slug', (req, res) => {
  const [, slug] = resolveArticle(req.params.slug);
  if (!slug) return res.status(404).send('Article not found');
  if (slug !== req.params.slug) return res.redirect(302, '/article/' + encodeURIComponent(slug));
  res.sendFile(path.join(__dirname, 'article.html'));
});

app.get(['/about', '/about.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'about.html'));
});

app.get('/category/:slug', (req, res) => {
  res.sendFile(path.join(__dirname, 'category.html'));
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err instanceof multer.MulterError ? 400 : err.status || 500;
  console.error('Request failed', status, err.code || err.name);
  res.status(status).json({ error: 'Request failed' });
});

module.exports = { app, db };
if (require.main === module) app.listen(PORT, () => {
  console.log(`Dead Smile Labs server running on http://localhost:${PORT}`);
  console.log(`Dashboard: http://localhost:${PORT}/admin`);
});
