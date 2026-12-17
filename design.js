const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const multer = require('multer');
const { imageSize } = require('image-size');

const maxBytes = 25 * 1024 * 1024;
const images = {
  logo: { label: 'Logo', min: [120, 40], max: [4096, 4096] },
  background: { label: 'Fondo', min: [640, 160], max: [7680, 4320] }
};
const ranges = {
  width: { label: 'Ancho del logo', min: 120, max: 640, initial: 360, unit: 'px' },
  height: { label: 'Alto de la cabecera', min: 120, max: 420, initial: 190, unit: 'px' },
  opacity: { label: 'Opacidad de la capa', min: 0, max: 100, initial: 40, unit: '%' }
};
const palette = {
  text: ['Texto de artículos y About', '#dddddd'], title: ['Títulos', '#ffffff'],
  subtitle: ['Subtítulos', '#888888'], excerpt: ['Resúmenes', '#cccccc'],
  tag: ['Categorías', '#666666'], date: ['Fechas', '#555555'],
  menu: ['Menú', '#888888'], active: ['Menú activo', '#ffffff'],
  terminal: ['Terminal', '#999999'], footer: ['Pie de página', '#555555'],
  buttons: ['Botones superiores', '#ffffff'], action: ['Leer más y volver', '#000000'],
  link: ['Enlaces', '#5ab5ff'], hover: ['Enlaces al pasar el ratón', '#8acdff'],
  h1: ['Encabezados H1', '#f0f0f0'], h2: ['Encabezados H2', '#e0e0e0'], h3: ['Encabezados H3–H6', '#d0d0d0'],
  strong: ['Negritas y cabeceras de tabla', '#ffffff'], emphasis: ['Cursivas', '#cccccc'],
  quote: ['Citas', '#cccccc'], deleted: ['Tachado', '#888888'],
  code: ['Código en línea', '#ffd15a'], block: ['Bloques de código', '#a8ff5a'], status: ['Avisos', '#666666']
};
const featureDefaults = {
  label: 'Destacado', accent: '#eeeeee', background: '#101010', title: '#ffffff',
  summary: '#cccccc', titleSize: 28, showImage: true, showExcerpt: true
};
const defaults = { overlay: '#000000', logo: null, background: null, feature: featureDefaults };
for (const [key, range] of Object.entries(ranges)) defaults[key] = range.initial;
for (const [key, [, color]] of Object.entries(palette)) defaults[key] = color;

// Busboy signals the limit when it reaches the threshold, so allow exactly 25 MiB.
const parse = multer({ limits: { fileSize: maxBytes + 1, files: 2, fields: 1, fieldSize: 8192 } })
  .fields(Object.keys(images).map(name => ({ name, maxCount: 1 })));

function invalid(message) { throw Object.assign(new Error(message), { status: 400 }); }

async function validateImage(file, rule) {
  if (file.size > maxBytes) invalid(`${rule.label}: el archivo supera los 25 MB.`);
  const { fileTypeFromBuffer } = await import('file-type');
  const type = await fileTypeFromBuffer(file.buffer).catch(() => null);
  const ext = path.extname(file.originalname).slice(1).toLowerCase().replace(/^jpeg$/, 'jpg');
  if (!['png', 'jpg', 'webp', 'gif'].includes(ext) || type?.ext !== ext || type.mime !== file.mimetype) {
    invalid(`${rule.label}: usa PNG, JPEG, WebP o GIF.`);
  }
  let size;
  try { size = imageSize(file.buffer); } catch { invalid(`${rule.label}: imagen no válida.`); }
  if (![size.width, size.height].every((n, i) => n >= rule.min[i] && n <= rule.max[i])) {
    invalid(`${rule.label}: dimensiones permitidas de ${rule.min.join(' × ')} a ${rule.max.join(' × ')} px.`);
  }
  return `${randomUUID()}.${ext}`;
}

module.exports = function registerDesign(app, db, uploadsDir, requireAuth) {
  function current() {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='site_design'").get()) return defaults;
    const row = db.prepare('SELECT settings FROM site_design WHERE id=1').get();
    const stored = JSON.parse(row?.settings || '{}');
    return { ...defaults, ...stored, feature: { ...featureDefaults, ...stored.feature } };
  }

  app.get('/api/design', requireAuth, (req, res) => {
    res.json({ settings: current(), defaults, images, ranges, palette, maxBytes });
  });

  app.get('/design.css', (req, res) => {
    const theme = current();
    const vars = Object.keys(palette).map(key => `--ds-${key}:${theme[key]};`);
    vars.push(`--logo-width:${theme.width}px;`, `--header-height:${theme.height}px;`,
      `--overlay:${theme.overlay};`, `--overlay-opacity:${theme.opacity / 100};`);
    if (theme.background) vars.push(`--header-image:url('/uploads/${theme.background}');`);
    if (!theme.logo && theme.background) vars.push('--logo-blend:screen;');
    if (theme.logo) vars.push('--logo-filter:none; --logo-rendering:auto;');
    res.type('css').set('Cache-Control', 'no-cache').send(`:root{${vars.join('')}}`);
  });

  app.get('/site-logo', (req, res) => {
    const { logo } = current();
    res.set('Cache-Control', 'no-cache').sendFile(logo && fs.existsSync(path.join(uploadsDir, logo))
      ? path.join(uploadsDir, logo) : path.join(__dirname, 'img/logo.png'));
  });

  app.put('/api/design', requireAuth, (req, res, next) => parse(req, res, async err => {
    if (err) return res.status(400).json({ error: 'Selecciona una imagen por campo, de hasta 25 MB cada una.' });
    const created = [];
    try {
      let input;
      try { input = JSON.parse(req.body?.settings); } catch { invalid('Configuración no válida.'); }
      const settings = {};
      for (const [key, { min, max, label }] of Object.entries(ranges)) {
        const value = input?.[key];
        if (!Number.isInteger(value) || value < min || value > max) invalid(`${label}: usa un valor de ${min} a ${max}.`);
        settings[key] = value;
      }
      for (const key of ['overlay', ...Object.keys(palette)]) {
        if (typeof input[key] !== 'string' || !/^#[a-f0-9]{6}$/i.test(input[key])) invalid('Color no válido.');
        settings[key] = input[key];
      }
      const feature = input.feature ?? current().feature;
      if (typeof feature.label !== 'string' || !feature.label.trim() || feature.label.length > 32 ||
          !Number.isInteger(feature.titleSize) || feature.titleSize < 20 || feature.titleSize > 42 ||
          typeof feature.showImage !== 'boolean' || typeof feature.showExcerpt !== 'boolean') {
        invalid('Revisa la etiqueta y el tamaño del título destacado.');
      }
      settings.feature = { label: feature.label.trim(), titleSize: feature.titleSize,
        showImage: feature.showImage, showExcerpt: feature.showExcerpt };
      for (const key of ['accent', 'background', 'title', 'summary']) {
        if (typeof feature[key] !== 'string' || !/^#[a-f0-9]{6}$/i.test(feature[key])) invalid('Color no válido.');
        settings.feature[key] = feature[key];
      }
      for (const [key, rule] of Object.entries(images)) {
        const file = req.files?.[key]?.[0];
        if (file) settings[key] = await validateImage(file, rule);
      }
      const previous = current();
      for (const key of Object.keys(images)) {
        if (!settings[key]) {
          settings[key] = input[key] === null ? null : previous[key];
          continue;
        }
        const dest = path.join(uploadsDir, settings[key]);
        await fs.promises.writeFile(dest, req.files[key][0].buffer, { flag: 'wx' });
        created.push(dest);
      }
      db.exec('CREATE TABLE IF NOT EXISTS site_design (id INTEGER PRIMARY KEY CHECK (id=1), settings TEXT NOT NULL)');
      db.prepare('INSERT INTO site_design VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET settings=excluded.settings').run(JSON.stringify(settings));
      created.length = 0;
      res.json(settings);
    } catch (error) {
      await Promise.allSettled(created.map(file => fs.promises.unlink(file)));
      if (error.status === 400) return res.status(400).json({ error: error.message });
      next(error);
    }
  }));

  function usedInDesign(filename) {
    const { logo, background } = current();
    return filename === logo || filename === background;
  }
  return { current, usedInDesign };
};
