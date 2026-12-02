// The migrations parse and apply the same with LF, CRLF or CR line endings (a Windows checkout failed with CRLF:
// comment stripping missed lines ending in \r\n), and the splitter respects comments and quoted text.
import fs from 'node:fs';
import { suite, makeD1, splitSql, migrationFiles, migrationStatements, applySchema, MIGRATIONS } from './harness.mjs';
const { ok, done } = suite();
const EOL = { LF: '\n', CRLF: '\r\n', CR: '\r' };
const norm = a => a.map(s => s.replace(/\s+/g, ' '));

console.log('1. the splitter');
const sample = ["-- header; with a semicolon", "CREATE TABLE a (", "  x TEXT, -- trailing; comment", "  y TEXT CHECK (y IN ('a;b', '--not a comment', 'it''s'))", ");", "/* block ; comment", "   over lines */", "CREATE INDEX a_x ON a (x); -- end", ""];
for (const [name, e] of Object.entries(EOL)){
  const st = splitSql(sample.join(e));
  ok(st.length === 2 && st[0].startsWith('CREATE TABLE a') && st[1] === 'CREATE INDEX a_x ON a (x)' && st[0].includes("'a;b'") && st[0].includes("'--not a comment'") && st[0].includes("'it''s'") && !/trailing|header|block/.test(st.join()) && !st.join().includes('\r'),
    name + ': comments dropped, quoted semicolons and dashes kept, no carriage return left', st);
}

console.log('2. the migrations, under every line ending');
const files = migrationFiles();
ok(files.length >= 1 && files[0] === '0001_init.sql', 'migration files in order', files);
const base = migrationStatements('\n');
ok(base.length >= 12 && base.every(s => /^(CREATE (UNIQUE )?(TABLE|INDEX)|ALTER TABLE|INSERT |DROP )/.test(s)), 'every statement is a schema statement', base.filter(s => !/^(CREATE|ALTER|INSERT|DROP)/.test(s)));
for (const [name, e] of Object.entries(EOL)) ok(JSON.stringify(norm(migrationStatements(e))) === JSON.stringify(norm(base)), name + ': the same statements');
ok(JSON.stringify(norm(migrationStatements())) === JSON.stringify(norm(base)), 'as checked out on this machine (' + (fs.readFileSync(new URL(files[0], MIGRATIONS), 'utf8').includes('\r\n') ? 'CRLF' : 'LF') + '): the same statements');

console.log('3. applied to a database');
let first = null;
for (const [name, e] of Object.entries(EOL)){
  const { mf, db } = await makeD1({ empty: true });
  let error = '';
  try { await applySchema(db, e); } catch (x){ error = x.message; }
  const shape = (await db.prepare('SELECT type, name FROM sqlite_master ORDER BY type, name').all()).results.filter(r => !/^(_|sqlite_)/.test(r.name)).map(r => r.type + ':' + r.name).join();
  first = first || shape;
  ok(!error && shape === first && /table:grants/.test(shape) && /table:events/.test(shape), name + ': applies, same tables and indexes', error || shape);
  await mf.dispose();
}
process.exit(done() ? 1 : 0);
