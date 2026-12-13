# Fix Verification Checklist

## Package.json
- [x] Build script uses `--config client/vite.config.js`
- [x] Dev:client script runs from client directory
- [x] Dev:server watches client folder
- [x] Removed: dbus-next, qrcode, speakeasy, uuid
- [x] Updated: multer ^2.0.2, nodemon ^3.1.9
- [x] Added: web-push ^3.6.7, react-router-dom ^6.30.1
- [x] Removed: overrides section

## Server Configuration
- [x] config.js: Default DATABASE_URL uses kazilink user
- [x] config.js: sessionSecret defaults to empty (must set in prod)
- [x] config.js: adminPassword defaults to empty (must set in prod)
- [x] index.js: Better database error messages with setup commands
- [x] index.js: attachUser wrapped with error handling
- [x] index.js: Production security checks for SESSION_SECRET and ADMIN_PASSWORD

## Database Layer
- [x] db.js: Type parsers for numeric types (already correct)
- [x] db.js: json_extract regex is case-insensitive (already correct)
- [x] db.js: ON CONFLICT placed before RETURNING (already correct)
- [x] db.js: Wallet functions re-exported (already correct)

## Wallet Logic
- [x] wallet.js: ensureWallet uses INSERT ... ON CONFLICT DO NOTHING
- [x] wallet.js: debitWallet is atomic (UPDATE before INSERT)

## Authentication
- [x] auth.js: Removed duplicate function declarations
- [x] auth.js: Added imports from security.js (getSecurity, verifyTotp, challengeMethod)
- [x] auth.js: attachUser is proper async function

## Routes
- [x] activation.js: Removed duplicate imports
- [x] leaderboard.js: PostgreSQL-valid GROUP BY query

## Seed
- [x] seed.js: Admin password not printed to console
- [x] seed.js: Proper async execution with error handling

## New Files
- [x] .env.example created
- [x] README-SETUP.md created

## Vercel
- [x] vercel.json updated for proper deployment

## Syntax Checks
- [x] package.json is valid JSON
- [x] All server JS files pass syntax check
