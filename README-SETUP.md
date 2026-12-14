# KaziLink Setup Guide

## Prerequisites

- Node.js 20 or newer
- PostgreSQL 14 or newer
- npm 9 or newer

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

Copy `.env.example` to `.env` and fill in your values:

```bash
cp .env.example .env
```

At minimum, set:
- `DATABASE_URL` - PostgreSQL connection string
- `SESSION_SECRET` - A random 48-byte value (generate with the command below)
- `ADMIN_EMAIL` - Admin email address
- `ADMIN_PASSWORD` - Admin password (at least 8 characters)

Passwords are stored only as bcrypt hashes (cost 12). To set or change the admin password without writing it to a file, run `npm run admin:reset` and type it when asked. The typing is hidden and only the hash is saved.

Generate a secure SESSION_SECRET:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
```

### 3. Set Up PostgreSQL

Start PostgreSQL and create the database:

```bash
# Start PostgreSQL (if not running)
sudo systemctl start postgresql

# Create user and database (one time only)
sudo -u postgres psql -c "CREATE USER kazilink WITH PASSWORD 'kazilink';"
sudo -u postgres psql -c "CREATE DATABASE kazilink OWNER kazilink;"
```

If you use a different database name or credentials in `DATABASE_URL`, adjust the commands above accordingly.

### 4. Run in Development

Start both the API server and the client dev server:

```bash
npm run dev
```

- API server: http://localhost:4000
- Client dev server: http://localhost:5173

### 5. Production Build

```bash
npm run build
NODE_ENV=production npm start
```

On first start, the application will automatically:
- Create the database tables (migrations)
- Create the admin account (from ADMIN_EMAIL / ADMIN_PASSWORD in .env)

## Project Structure

```
kazilink/
├── client/          # React + Vite frontend
├── server/          # Express.js backend
│   ├── routes/      # API route handlers
│   ├── services/    # Business logic (auth, email, push)
│   ├── lib/         # Utilities and middleware
│   ├── db.js        # PostgreSQL database layer
│   ├── wallet.js    # Wallet and transaction logic
│   ├── config.js    # Configuration from environment
│   ├── index.js     # Server entry point
│   ├── migrate.js   # Database migrations
│   └── seed.js      # Static data seeding
├── data/            # Uploads and SQLite fallback
├── dist/            # Production build output
└── fixes/           # Reference fix documentation
```

## Environment Variables Reference

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | Yes | `postgresql://kazilink:kazilink@localhost:5432/kazilink` | PostgreSQL connection string |
| `SESSION_SECRET` | Yes (prod) | - | Session encryption key (48+ bytes) |
| `ADMIN_EMAIL` | Yes (prod) | `admin@kazilink.app` | Admin account email |
| `ADMIN_PASSWORD` | Yes (prod) | - | Admin account password |
| `PORT` | No | `4000` | API server port |
| `NODE_ENV` | No | `development` | `development` or `production` |
| `APP_ORIGIN` | No | `http://localhost:5173` | Client application URL |
| `UPLOADS_DIR` | No | `./data/uploads` | Screenshot upload directory |
| `TUMA_API_KEY` | Yes (payments) | - | Tuma API key (Developer section) |
| `TUMA_EMAIL` | Yes (payments) | - | Tuma business email |
| `TUMA_API_BASE` | No | `https://api.tuma.co.ke` | Tuma API root |
| `TUMA_CALLBACK_URL` | Yes (payments) | - | Must end with `/api/payments/tuma/callback` |
| `TUMA_WEBHOOK_SECRET` | No | - | Only if you add `?token=` to the callback URL |
| `TUMA_STATUS_FALLBACK` | No | `0` | `1` lets the server ask Tuma for status. Costs 1 credit per call |

## Payments (M-Pesa STK push)

No OTP and no PIN field on the site. The user enters the M-Pesa PIN only on their phone.

1. Set `TUMA_API_KEY` and `TUMA_EMAIL` in `.env`. The API base defaults to `https://api.tuma.co.ke`.
2. Set `TUMA_CALLBACK_URL=https://your-api-host/api/payments/tuma/callback`. This URL must point at the API host, not at Vercel.
3. Do not set `TUMA_WEBHOOK_SECRET` unless you also add `?token=...` to the callback URL. Tuma sends no token.
4. Leave `TUMA_STATUS_FALLBACK=0`. Every Tuma status call costs 1 credit, so the callback is the normal path.
5. If `TUMA_API_KEY` or `TUMA_EMAIL` is missing in production, payments fail with HTTP 503. The app does not activate accounts for free.

Flow: the client calls `POST /api/activation/initiate` (or `POST /api/sudoku/pay`). The server gets a Tuma token and calls `POST /payment/stk-push`. Tuma sends an M-Pesa prompt to the phone. The user enters the PIN on the phone only. Tuma then calls `POST /api/payments/tuma/callback`. The server checks the reference, the amount and the result code, marks the payment paid, and activates the account. The open page sees the new status on its next poll of the app.

## Security Notes

- **Never commit `.env` to version control** - it contains secrets
- **Always set `SESSION_SECRET` in production** - the server refuses to start without it
- **Change the default `ADMIN_PASSWORD`** - the server warns if it's still the default
- **Rotate VAPID keys** if they were ever shared or committed

## Troubleshooting

### Server won't start: "PostgreSQL is not running"

```bash
sudo systemctl start postgresql
```

### Server won't start: "Authentication failed"

Check your `DATABASE_URL` password in `.env`. The default is `kazilink`.

### Server won't start: "Database does not exist"

Create the database:
```bash
sudo -u postgres psql -c "CREATE DATABASE kazilink OWNER kazilink;"
```

### Live database: remove old OTP tables

Run this once on the live database. OTP is gone and nothing reads these tables:

```sql
DROP TABLE IF EXISTS login_challenges, password_change_requests, user_security;
```

### Client build fails: "Cannot resolve entry module index.html"

Make sure you're running `npm run build` from the project root, not from `client/`. The build script now uses the correct Vite config path.

### npm audit shows vulnerabilities

The project has been cleaned of unused dependencies that carried vulnerabilities. Run:
```bash
rm -rf node_modules package-lock.json
npm install
```

## API Endpoints

All API routes are prefixed with `/api`:

- `POST /api/auth/signup` - Create account
- `POST /api/auth/login` - Sign in
- `POST /api/auth/logout` - Sign out
- `GET /api/auth/me` - Get current user
- `GET /api/activation` - Activation status
- `POST /api/activation/initiate` - Start activation payment
- `GET /api/activation/payment/:id` - Check one activation payment
- `POST /api/activation/verify` - Activate after a confirmed payment
- `GET /api/sudoku/payment/:id` - Check one Sudoku entry payment
- `POST /api/payments/tuma/callback` - Tuma payment callback (also accepted at `/tuma/webhook`)
- `GET /api/wallet/dashboard` - Wallet dashboard
- `GET /api/wallet` - Wallet and buckets
- `POST /api/wallet/transfer` - Transfer to another user
- `POST /api/withdraw` - Request withdrawal
- `GET /api/leaderboard` - Monthly leaderboard
- `POST /api/leaderboard/claim` - Claim voucher
- `GET /api/admin/stats` - Admin statistics
- `GET /api/admin/users` - List users
- `DELETE /api/admin/users/:id` - Delete user

## Development

Run the server with auto-restart on file changes:

```bash
npm run dev:server
```

Run the client dev server only:

```bash
npm run dev:client
```

Run database migrations:

```bash
npm run migrate
```

Run static seed (creators, videos, products, courses):

```bash
npm run seed
```
