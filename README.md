<div align="center">

<img src="img/logo.png" alt="Dead Smile Labs Logo" width="400">

# Dead Smile Labs

**Terminal DENPA Micro Blog**

A retro terminal-styled micro blog with admin dashboard, built with Node.js, SQLite, and Vue.js.

[![Node.js](https://img.shields.io/badge/Node.js-20-green?logo=node.js)](https://nodejs.org)
[![Vue.js](https://img.shields.io/badge/Vue.js-3-brightgreen?logo=vue.js)](https://vuejs.org)
[![SQLite](https://img.shields.io/badge/SQLite-3-orange?logo=sqlite)](https://sqlite.org)
[![Docker](https://img.shields.io/badge/Docker-Ready-blue?logo=docker)](https://docker.com)

---

A brutalist, retro terminal-aesthetic blog platform featuring markdown support, image uploads, and a full admin dashboard.

</div>

## Features

- **Retro Terminal Design** — Black & white brutalist aesthetic with monospace fonts
- **Admin Dashboard** — Full CRUD for articles and categories
- **Markdown Editor** — Write content in markdown with live preview
- **Image Uploads** — Upload and manage images for articles
- **Authentication** — Secure login system for the dashboard
- **SQLite Database** — Lightweight, zero-config database
- **Docker Ready** — Deploy anywhere with Docker/Dokploy
- **Responsive** — Works on desktop and mobile

## Tech Stack

| Layer | Technology |
|-------|------------|
| Backend | Node.js + Express.js |
| Database | SQLite (better-sqlite3) |
| Frontend | HTML/CSS + Vue.js 3 |
| Markdown | marked.js |
| Uploads | Multer |
| Container | Docker |

## Quick Start

### Local Development

```bash
# Clone the repository
git clone https://github.com/yourusername/dead-smile-labs.git

# Navigate to the project
cd dead-smile-labs

# Install dependencies
npm install

# Generate private credentials locally. Save the password in a password manager.
node security.js
# Set ADMIN_USERNAME, ADMIN_PASSWORD_HASH and SESSION_SECRET in your environment.
npm start
```

Open [http://localhost:3000](http://localhost:3000)

## Dashboard Access

`http://localhost:3000/admin` uses the credentials configured above. Without them,
local login is disabled. Draft text stays in this browser's local storage until
saved or discarded. Covers must be reselected after reloading.

`node --test server.test.js` uses a disposable database and upload directory.
Public URLs use `/article/<normalized-title>`; numeric links redirect. Titles
that normalize identically are disambiguated by ID. Renaming a title changes its
URL. Numeric links remain stable across title edits.

## Project Structure

```
deadsmile-labs/
├── img/
│   └── logo.png              # Site logo
├── css/
│   └── dashboard.css         # Dashboard styles
├── public/
│   ├── admin/
│   │   └── index.html        # Vue.js dashboard
│   └── js/
│       ├── dashboard.js      # Vue.js app
│       ├── vue.global.prod.js
│       └── marked.min.js
├── uploads/                  # User uploads (persistent)
├── data/                     # SQLite database (persistent)
├── index.html                # Public homepage
├── project-*.html            # Article detail pages
├── style.css                 # Public styles
├── server.js                 # Express backend
├── package.json
├── Dockerfile
├── docker-compose.yml
└── .dockerignore
```

## Deploy to Dokploy

Before triggering any automatic deployment:

1. Keep the current Compose project and both existing volumes. Record actual
   sources with `docker inspect --format '{{json .Mounts}}' deadsmile-labs`.
   Verify `/app/data` and `/app/uploads` against the live instance. Do not run
   `down -v` or change the Compose project name.
2. Copy the new `backup.sh` alone to the VPS outside the checkout. Pause edits
   and run `sh backup.sh predeploy` on the Docker host with a private BACKUP_DIR
   outside the repo. Adjust CONTAINER if needed. Check the printed article count,
   copy the archive off-host, verify `sha256sum -c SHA256SUMS` inside the copy,
   and test restoring to an **isolated** directory. Confirm the expected articles,
   media, and tables (articles, categories, about). The script needs Docker, sh,
   GNU find, tar and sha256sum. It also works with the previous app image.
3. Generate NEW credentials privately using `node security.js`. In Dokploy set
   `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH` (salt:digest), `SESSION_SECRET`, and
   `TRUSTED_PROXY` (actual trusted reverse proxy IP or narrow CIDR, never all IPs).
   Save the displayed password privately, not in Compose. Treat previous credentials
   and DB snapshots in Git history as exposed. Restrict port 3001 to the proxy.
4. Require HTTPS at `https://deadsmile.org`. The proxy must overwrite forwarded
   client IP and protocol headers. Browser writes require the exact Origin. Cookies
   require HTTPS; sessions and limits are in memory for one app replica. Restarting
   signs users out. Content Security Policy is report-only except on uploads.
5. Production refuses to initialize missing SQLite data. It checks database integrity
   and required columns without seeding or performing schema migrations. This does
   not establish that a valid database is the intended volume. Compare mounts,
   `/api/health`, article counts, images and dashboard login after deploying.
   If a check fails, stop and inspect mounts and logs; do not initialize a new DB.

Schedule host backups separately, for example using cron with an absolute script path:

```cron
0 3 * * * /bin/sh /opt/deadsmile-backups/backup.sh daily
0 4 * * 0 /bin/sh /opt/deadsmile-backups/backup.sh weekly
0 5 1 * * /bin/sh /opt/deadsmile-backups/backup.sh monthly
```

Retention: 14 daily, 8 weekly, 6 monthly, manual predeploy backups kept indefinitely.
Monitor failures, available space and off-site copies. A Git push does not install cron.

## Markdown Support

The editor supports full markdown syntax:

```markdown
# Heading 1
## Heading 2

**Bold text** and *italic text*

![Image alt](https://example.com/image.jpg)

> Blockquote

- List item 1
- List item 2

`inline code`

[Link text](https://example.com)
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/login` | Authenticate user |
| POST | `/api/logout` | End session |
| GET | `/api/auth` | Check auth status |
| GET | `/api/health` | Health check |
| GET | `/api/articles` | List articles |
| POST | `/api/articles` | Create article |
| PUT | `/api/articles/:id` | Update article |
| DELETE | `/api/articles/:id` | Delete article |
| GET | `/api/categories` | List categories |
| POST | `/api/categories` | Create category |
| PUT | `/api/categories/:id` | Update category |
| DELETE | `/api/categories/:id` | Delete category |
| POST | `/api/upload` | Upload image |

## License

MIT

---

<div align="center">

**Dead Smile Labs** © 2026

*terminal.denpa.labs*

</div>
