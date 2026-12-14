<div align="center">

<img src="public/logo.png" alt="Arine" width="84" />

# Arine Bookstore

**An Arabic-first online bookstore for Morocco: storefront, admin panel and REST API.**

[![Live](https://img.shields.io/badge/live-arine.ma-6d28d9?style=flat-square)](https://arine.ma)
![React](https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646cff?style=flat-square&logo=vite&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-Express-3c873a?style=flat-square&logo=nodedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma-336791?style=flat-square&logo=postgresql&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-38bdf8?style=flat-square&logo=tailwindcss&logoColor=white)

<br />

<img src="docs/screenshots/store-home.webp" alt="Storefront home page" width="100%" />

</div>

---

## Overview

Arine is a complete e-commerce system for an Islamic bookstore in Morocco. It has three parts:

| App | Path | What it does |
| --- | --- | --- |
| **Storefront** | [`src/`](src) | Right-to-left Arabic shop: catalog, book bundles, cart, cash-on-delivery checkout, order tracking |
| **Admin panel** | [`admin/`](admin) | Orders, catalog, stock, suppliers, finance, live visitors, marketing and team management (Arabic, French, English) |
| **API** | [`server/`](server) | Express + Prisma REST API on PostgreSQL. Session auth, role-based permissions, courier integration |

## Screenshots

<table>
  <tr>
    <td width="72%"><img src="docs/screenshots/store-book.webp" alt="Book page" /></td>
    <td width="28%"><img src="docs/screenshots/store-mobile.webp" alt="Mobile storefront" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Book page</sub></td>
    <td align="center"><sub>Mobile</sub></td>
  </tr>
</table>

<img src="docs/screenshots/admin-dashboard.webp" alt="Admin dashboard" width="100%" />
<p align="center"><sub>Admin dashboard</sub></p>

<img src="docs/screenshots/admin-visitors.webp" alt="Live visitors map" width="100%" />
<p align="center"><sub>Live visitors: who is on the store right now, where they are and how far they got</sub></p>

<img src="docs/screenshots/admin-orders.webp" alt="Orders" width="100%" />
<p align="center"><sub>Orders with inline status changes</sub></p>

> Admin screenshots use demo data.

## Features

### Storefront
- Arabic RTL interface built for phones first
- Catalog with categories, search, sorting, favorites and book bundles ("packages")
- Cash-on-delivery checkout. Prices, shipping and totals are always recalculated on the server
- Order tracking page with five clear delivery steps
- Responsive WebP images, lazy-loaded pages and a long-cached vendor bundle
- Meta Pixel and Conversions API events (view, add to cart, checkout, purchase)

### Admin panel
- **Orders:** status changes from the list, mobile order cards, orders typed in by hand (WhatsApp, phone, shop), including books not listed on the site
- **Delivery:** confirmed orders are registered with the courier (Digylog). Status updates come back through a webhook and a 15-minute sync
- **Catalog:** books, bundles, categories, banners, images stored on Cloudflare R2
- **Stock and procurement:** stock movements, low-stock alerts, suppliers, purchase orders, supplier payments and returns
- **Finance:** profit per order, extra charges, and a configurable charity share (sadaqa) taken from profit
- **Live visitors:** map of visitors by city, cart and checkout funnel, traffic sources, devices and most-viewed books. Only the city is stored, never the IP address
- **Team:** admin accounts with role-based permissions, activity log, browser push notifications for new orders
- Arabic, French and English. Light and dark themes
- **AI assistant (MCP):** connect Claude to the panel with a revocable key. It can read the store and edit books, bundles and stock. It cannot delete anything or touch orders, and every action is in the activity log

### API
- Consistent JSON envelope: `{ success, data }` / `{ success: false, error: { code, message } }`
- Input validation with Zod, Helmet security headers, rate limiting
- Sessions stored in PostgreSQL. Short in-memory cache for public catalog endpoints, cleared on every admin write
- 40+ Prisma models with versioned migrations

## Tech stack

| Layer | Tools |
| --- | --- |
| Frontend | React 19, React Router 7, Vite 8, Tailwind CSS 4, Lucide icons, Leaflet |
| Backend | Node.js, Express 4, Prisma 6, Zod, express-session, Helmet, sharp, web-push |
| Data | PostgreSQL (Neon in production), Cloudflare R2 for uploads |
| Hosting | Vercel (storefront and admin), Railway (API) |

```
Storefront (Vercel) ─┐
                     ├──▶  API (Railway, Express + Prisma)  ──▶  PostgreSQL (Neon)
Admin panel (Vercel) ┘              │
                                    ├──▶  Cloudflare R2 (images)
                                    └──▶  Digylog (delivery)
```

## Getting started

**Requirements:** Node.js 20+ and PostgreSQL 14+ (or Docker).

```bash
# 1. Database
docker compose up -d

# 2. API  →  http://localhost:4000/api
cd server
npm install
cp .env.example .env
npm run db:migrate
npm run db:seed
npm run dev

# 3. Storefront  →  http://localhost:5173
cd ..
npm install
cp .env.example .env
npm run dev

# 4. Admin panel  →  http://localhost:5174
cd admin
npm install
cp .env.example .env
npm run dev
```

Create a local admin account with `node server/scripts/seed-admin.js`.

### Environment variables

Only the database and session settings are required locally. The others turn on optional integrations.

| Where | Variables |
| --- | --- |
| `server/.env` (required) | `DATABASE_URL`, `DIRECT_URL`, `SESSION_SECRET`, `PORT`, `FRONTEND_URL`, `ADMIN_URL` |
| `server/.env` (optional) | `R2_*` (image storage), `DIGYLOG_*` (delivery), `META_*` (Meta Pixel / Conversions API), `VAPID_*` (push notifications), `TRUST_PROXY` |
| `.env`, `admin/.env` | `VITE_API_URL` |

Never commit real `.env` files. They are git-ignored.

## Scripts

| Command | Where | Description |
| --- | --- | --- |
| `npm run dev` | root, `admin/`, `server/` | Start in development mode |
| `npm run build` | root, `admin/` | Production build |
| `npm run lint` | root, `admin/` | Lint with oxlint |
| `npm run db:migrate` | `server/` | Apply migrations and generate the Prisma client |
| `npm run db:migrate:dev` | `server/` | Create a new migration |
| `npm run db:seed` | `server/` | Load the sample catalog |

Integration tests live in `server/scripts/test-*.mjs`. They refuse to run unless `DATABASE_URL` points to a database whose name contains `test`.

## Project structure

```
├── src/              Storefront (React)
├── admin/            Admin panel (React)
├── server/
│   ├── prisma/       Schema, migrations, seed
│   ├── scripts/      Tests and maintenance scripts
│   └── src/
│       ├── routes/       Public, admin and webhook routes
│       ├── controllers/
│       ├── services/     Orders, shipping, stock, procurement, analytics, marketing
│       ├── middleware/   Auth, permissions, validation, caching, errors
│       └── lib/          Prisma, sessions, storage
├── docs/             Guides, architecture notes, screenshots
└── docker-compose.yml
```

More documentation is in [`docs/`](docs/README.md).

## License

Private project. All rights reserved.
