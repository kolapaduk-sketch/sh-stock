import { writeFile } from 'node:fs/promises';

const configured = process.env.LIVE_API_URL?.trim() || '';
let origin = '';
if (configured) {
  const url = new URL(configured);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('LIVE_API_URL에는 HTTPS Worker 주소(도메인까지만)를 입력하세요.');
  }
  origin = url.origin;
}

const script = `// Generated at deploy time. This is a public URL.\nwindow.SH_LIVE_API = ${JSON.stringify(origin)};\n`;
await writeFile(new URL('../app/live-config.js', import.meta.url), script);
