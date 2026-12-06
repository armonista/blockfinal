import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dbFile = path.resolve(here, '..', 'data', 'aarogyan.sqlite');

if (fs.existsSync(dbFile)) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(path.dirname(dbFile), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, `aarogyan-${stamp}.sqlite`);
  fs.copyFileSync(dbFile, backupPath);
  console.log('Backed up previous database to:', backupPath);
  fs.rmSync(dbFile, { force: true });
}

const { dbPath, get } = await import('../src/database.js');
console.log('Reset AAROGYAN database to shared team demo state.');
console.log('Path:', dbPath());
console.log('Schema version:', get('SELECT value FROM meta WHERE key=?', ['schema_version'])?.value || 'unknown');
