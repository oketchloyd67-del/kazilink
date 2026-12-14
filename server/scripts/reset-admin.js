// Reset the admin login without writing the password anywhere.
// The password is read with echo off, hashed with bcrypt (cost 12), and only the hash is stored.
// Usage: npm run admin:reset
import bcrypt from 'bcryptjs';
import readline from 'node:readline';
import { db, start, ensureWallet } from '../db.js';
import { config } from '../config.js';
import { makePublicId } from '../lib/util.js';

const MIN_LENGTH = 10;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let muted = false;
rl._writeToOutput = (text) => {
  if (!muted) process.stdout.write(text);
};

function ask(question, hidden = false) {
  return new Promise((resolve) => {
    muted = hidden;
    rl.question(question, (answer) => {
      if (hidden) process.stdout.write('\n');
      muted = false;
      resolve(answer);
    });
  });
}

async function main() {
  const email = String(process.env.ADMIN_EMAIL || config.adminEmail || '').trim().toLowerCase();
  if (!email) {
    console.error('[admin] Set ADMIN_EMAIL first.');
    process.exit(1);
  }

  // In CI the value can come from an environment secret, so it is never typed or printed.
  let password = process.env.ADMIN_PASSWORD || '';
  if (!password) {
    password = await ask(`New password for ${email} (typing is hidden): `, true);
    const again = await ask('Type it again: ', true);
    if (password !== again) {
      console.error('[admin] The two passwords do not match.');
      process.exit(1);
    }
  }
  if (password.length < MIN_LENGTH) {
    console.error(`[admin] The password must have at least ${MIN_LENGTH} characters.`);
    process.exit(1);
  }
  rl.close();

  const hash = bcrypt.hashSync(password, 12);
  await start();

  const existing = await db.prepare('SELECT id FROM users WHERE role = ? LIMIT 1').get('admin');
  if (existing) {
    await db.prepare('UPDATE users SET email = ?, password_hash = ?, status = ? WHERE id = ?')
      .run(email, hash, 'active', existing.id);
    await db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(new Date().toISOString(), existing.id).catch(() => {});
    console.log(`[admin] Password updated for ${email}. Old sessions were closed.`);
  } else {
    const now = new Date().toISOString();
    const created = await db.prepare(`INSERT INTO users
      (public_id, email, username, password_hash, first_name, last_name, phone, role, status, created_at, activated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', 'active', ?, ?)`)
      .run(makePublicId(), email, 'kazilink_admin', hash, 'KaziLink', 'Admin', '254700000000', now, now);
    await ensureWallet(Number(created.lastInsertRowid));
    console.log(`[admin] Admin account created for ${email}.`);
  }

  process.exit(0);
}

main().catch((error) => {
  console.error('[admin] Reset failed:', error.message);
  process.exit(1);
});
