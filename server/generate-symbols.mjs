import { readdir, readFile, writeFile } from 'node:fs/promises';
import { INDEX_SYMBOLS, stockSymbol } from './symbol-catalog.mjs';

const history = new URL('../app/history/', import.meta.url);
const snapshots = (await readdir(history)).filter(name => /^\d{4}-\d{2}-\d{2}\.js$/.test(name)).sort();
if (!snapshots.length) throw new Error('일별 종목 스냅샷을 찾을 수 없습니다.');

const latest = snapshots.at(-1);
const source = await readFile(new URL(latest, history), 'utf8');
const payload = source.match(/^\(window\.SNAPS = window\.SNAPS \|\| \{\}\)\["\d{4}-\d{2}-\d{2}"\] = (\{.*\});\s*$/s);
if (!payload) throw new Error('일별 스냅샷 형식을 읽을 수 없습니다.');
const snapshot = JSON.parse(payload[1]);
const code = snapshot.keys.indexOf('code');
const market = snapshot.keys.indexOf('market');
if (code < 0 || market < 0) throw new Error('스냅샷에 종목 또는 시장 열이 없습니다.');
const stocks = snapshot.rows.map(row => stockSymbol(String(row[code]), row[market])).filter(Boolean);
if (!stocks.length) throw new Error('스냅샷에서 종목을 읽을 수 없습니다.');
const ids = [...new Set([...INDEX_SYMBOLS, ...stocks])].sort();
const lines = [];
for (let i = 0; i < ids.length; i += 10) lines.push(`  ${ids.slice(i, i + 10).map(id => JSON.stringify(id)).join(', ')},`);
await writeFile(new URL('symbols.mjs', import.meta.url), `// Generated from app/history/${latest}\nexport const symbols = new Set([\n${lines.join('\n')}\n]);\n`);
