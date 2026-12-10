import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Minimal .env loader: no runtime dependency required.
const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(['\"])(.*)\1$/, '$2');
  }
}
const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);
const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.png':'image/png', '.svg':'image/svg+xml', '.css':'text/css; charset=utf-8', '.webmanifest':'application/manifest+json; charset=utf-8' };
const rate = new Map();
const WINDOW_MS = 60_000;
const MAX_REQUESTS = 12;

function send(res, status, payload, extra = {}) {
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', ...extra });
  res.end(JSON.stringify(payload));
}
function limited(ip) {
  const now = Date.now();
  const entry = rate.get(ip);
  if (!entry || now - entry.start >= WINDOW_MS) { rate.set(ip, { start:now, count:1 }); return false; }
  entry.count += 1;
  return entry.count > MAX_REQUESTS;
}
async function readBody(req, max = 30_000) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > max) throw Object.assign(new Error('Запрос слишком большой.'), { status:413 });
  }
  try { return JSON.parse(body || '{}'); }
  catch { throw Object.assign(new Error('Некорректный JSON.'), { status:400 }); }
}
async function geminiRequest(prompt, search) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw Object.assign(new Error('ИИ не настроен: администратору нужно добавить GEMINI_API_KEY в серверные переменные окружения.'), { status:503 });
  const body = { contents:[{ role:'user', parts:[{ text:prompt }] }], generationConfig:{ temperature:0.25, maxOutputTokens:5000 } };
  if (search) body.tools = [{ google_search:{} }];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method:'POST', headers:{ 'Content-Type':'application/json', 'x-goog-api-key':key }, body:JSON.stringify(body), signal:controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = response.status === 429 ? 'Превышен лимит запросов к ИИ. Попробуй позже.' : (data?.error?.message || `Ошибка сервиса ИИ (${response.status}).`);
      throw Object.assign(new Error(message), { status:response.status === 429 ? 429 : 502 });
    }
    const text = (data.candidates?.[0]?.content?.parts || []).map(part => part.text || '').join('\n').trim();
    if (!text) throw Object.assign(new Error('Модель вернула пустой ответ. Попробуй переформулировать запрос.'), { status:502 });
    const sources = (data.candidates?.[0]?.groundingMetadata?.groundingChunks || []).map(x => x.web).filter(x => x?.uri);
    return { text, sources };
  } catch (error) {
    if (error.name === 'AbortError') throw Object.assign(new Error('Сервис ИИ не ответил вовремя. Попробуй ещё раз.'), { status:504 });
    throw error;
  } finally { clearTimeout(timeout); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy','geolocation=(self), camera=(), microphone=()');
  if (req.method === 'GET' && url.pathname === '/api/status') {
    send(res, 200, { configured:Boolean(process.env.GEMINI_API_KEY), model }); return;
  }
  if (req.method === 'POST' && url.pathname === '/api/ai') {
    const ip = req.socket.remoteAddress || 'unknown';
    if (limited(ip)) { send(res,429,{ error:'Слишком много запросов. Подожди минуту и попробуй снова.' },{ 'Retry-After':'60' }); return; }
    try {
      const body = await readBody(req);
      if (typeof body.prompt !== 'string' || !body.prompt.trim()) { send(res,400,{ error:'Напиши запрос для ИИ.' }); return; }
      if (body.prompt.length > 12_000) { send(res,413,{ error:'Текст запроса слишком длинный (максимум 12 000 символов).' }); return; }
      if (body.search !== undefined && typeof body.search !== 'boolean') { send(res,400,{ error:'Некорректный параметр поиска.' }); return; }
      const result = await geminiRequest(body.prompt.trim(), Boolean(body.search));
      send(res,200,result);
    } catch (error) { send(res,error.status || 500,{ error:error.message || 'Внутренняя ошибка сервера.' }); }
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405,{ Allow:'GET, HEAD' }); res.end('Method not allowed'); return; }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); res.end('Bad request'); return; }
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(root, relative);
  if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(file,(error,data)=>{
    if(error){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('Not found');return;}
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});
    if (req.method === 'HEAD') res.end(); else res.end(data);
  });
});
server.listen(port,'0.0.0.0',()=>console.log(`MY DAY доступен на http://localhost:${port}`));
