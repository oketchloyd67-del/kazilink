# SemaPlugs Fixes Applied

This folder contains documentation of all fixes applied to the Kazilink/SemaPlugs project.

## Summary of Fixes

### 1. Package.json
- Fixed build script to pass `--config client/vite.config.js`
- Fixed dev:client script to run from client directory with correct config
- Fixed dev:server to watch client folder as well
- Removed unused packages: dbus-next, qrcode, speakeasy, uuid
- Updated multer to ^2.0.2 (security)
- Updated nodemon to ^3.1.9 (security)
- Added web-push ^3.6.7
- Updated react-router-dom to ^6.30.1
- Removed overrides section (no longer needed)

### 2. server/config.js
- Changed default database URL to `postgresql://kazilink:kazilink@localhost:5432/kazilink`
- Changed sessionSecret default to empty string (must be set in production)
- Changed adminPassword default to empty string (must be set in production)
- Removed _sessionSecretValid function (replaced with inline check)

### 3. server/index.js
- Added wrap import from lib/util.js
- Added detach import from db.js
- Improved database connection error messages with setup commands
- Added proper initialization logging
- Wrapped attachUser middleware with wrap() for error handling
- Fixed production security checks to use config.sessionSecret directly
- Changed admin password warning to check for default 'Vermon0)0@2' or short passwords

### 4. server/db.js
- Type parsers already correct (uses pg.types.typeIDs)
- json_extract regex already case-insensitive
- ON CONFLICT ordering already correct (before RETURNING)
- Wallet functions already re-exported

### 5. server/wallet.js
- Fixed ensureWallet with better comment
- Fixed debitWallet to be truly atomic: UPDATE first, then INSERT transaction
- This prevents race conditions where two withdrawals could both succeed

### 6. server/services/auth.js
- Removed duplicate block of functions (createLoginChallenge, verifyLoginChallenge, etc. were duplicated)
- Added imports for getSecurity, verifyTotp, challengeMethod from security.js
- Fixed attachUser to be a proper async function that loads user from session

### 7. server/routes/activation.js
- Removed duplicate imports of createSession, revokeAllSessions, registerKnownDevice
- creditWallet is already imported from wallet.js

### 8. server/routes/leaderboard.js
- Query already has proper PostgreSQL-compatible GROUP BY
- Uses to_char with Africa/Nairobi timezone

### 9. server/seed.js
- Admin password no longer printed to console
- Seed execution now properly awaited with error handling
- Uses for-loop for course insertion (already correct)

### 10. New Files Created
- .env.example - Template with all required environment variables
- README-SETUP.md - Complete setup guide

### 11. vercel.json
- Updated build configuration for proper server and client builds
