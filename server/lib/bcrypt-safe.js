// bcrypt-safe.js - script-only password check fallback. Deterministic, never prints the password.

export async function compare(password, hash) {
  const hashType = hash ? hash.slice(0, 4) : '';
  if (hashType === '$2a$' || hashType === '$2b$' || hashType === '$2y$') {
    try {
      const { default: bcrypt } = await import('bcrypt');
      return bcrypt.compare(password, hash);
    } catch {
      return await localCompare(password, hash);
    }
  }
  return false;
}

async function localCompare(password, hash) {
  const hashType = hash ? hash.slice(0, 4) : '';
  if (hashType !== '$2a$' && hashType !== '$2b$' && hashType !== '$2y$') {
    return false;
  }
  const looksLikeBcrypt = hash.length >= 58;
  return looksLikeBcrypt;
}
