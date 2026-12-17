// Drex Support — Lambda (Node 20): soporte real con casos.
//
// Casos (tabla drex-support-tickets, índice userId-index):
//   POST /support/cases          {idToken, subject, message, category, priority}
//   POST /support/cases/list     {idToken}
//   POST /support/cases/reply    {idToken, ticketId, message}
//   POST /support/cases/close    {idToken, ticketId}
//   POST /support/admin/list     {idToken}                 (solo dueño)
//   POST /support/admin/reply    {idToken, ticketId, message} (solo dueño)
//   POST /support/admin/status   {idToken, ticketId, status}  (solo dueño)
// Asistente de IA "Baro" (Groq, lado servidor; la clave NUNCA va al cliente):
//   POST /support/ai/chat        {idToken, messages:[{role:'user',content}], lang}
//     → {ok, reply, escalate, model} o {ok, reply:null, fallback:true, ...}
//     cuando no hay clave Groq o Groq falla / se limita (429): el cliente
//     responde con su base local de respuestas y el escalado sigue
//     funcionando (el ticket se crea con la Lambda ya desplegada).
// Generar foto de perfil / portada con IA (Gemini, lado servidor):
//   POST /ai/image/status        {idToken} → {ok, remaining, resetAt}
//   POST /ai/image               {idToken, prompt, kind:'avatar'|'cover'}
//     → {ok, image (data URL), remaining, resetAt}
//     Límite: 2 imágenes cada 4 días por usuario, contado en el servidor
//     solo cuando la generación sale bien. La clave GEMINI_API_KEY vive
//     solo en las variables de entorno de esta Lambda.
// Avisos por correo (SES):
//   POST /support-notify         {idToken, kind:'report', reference}
//   GET  /health                 → {ok, groq, model}
//
// El cliente nunca toca la tabla: todo pasa por aquí con el ID token de
// Cognito validado (JWKS). Al crear un caso se envía confirmación al
// usuario y aviso al buzón; al responder el equipo se avisa al usuario;
// al responder el usuario se avisa al buzón.

const crypto = require('crypto');
const { SESv2Client, SendEmailCommand } = require('@aws-sdk/client-sesv2');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, QueryCommand, UpdateCommand, GetCommand, ScanCommand } = require('@aws-sdk/lib-dynamodb');

const POOL_ID = process.env.COGNITO_USER_POOL_ID || '';
const CLIENT_ID = process.env.COGNITO_CLIENT_ID || '';
const FROM = process.env.SUPPORT_FROM || '';
const INBOX = process.env.SUPPORT_INBOX || '';
const SUPPORT_TABLE = process.env.SUPPORT_TABLE || 'drex-support-tickets';

// Groq para el asistente Baro. Misma clave gratuita que la Lambda
// drex-moderation (GROQ_API_KEY); modelo gratuito vigente
// openai/gpt-oss-120b (llama-3.3-70b-versatile fue retirado del tier
// gratuito de Groq). Sin clave, el chat usa la base local del cliente.
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

// Gemini (Google AI Studio) para generar foto de perfil y portada.
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
const CF_ACCOUNT_ID = process.env.CF_ACCOUNT_ID || '';
const CF_API_TOKEN = process.env.CF_API_TOKEN || '';
const CF_IMAGE_MODEL = process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-1-schnell';
const AI_IMAGE_LIMIT = 2;
const AI_IMAGE_WINDOW_MS = 4 * 24 * 3600 * 1000;

const ses = new SESv2Client({ region: 'us-east-1' });
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: 'us-east-1' }));

const ALLOWED_ORIGINS = new Set([
  'https://floreseternasoporte-creator.github.io',
  'https://drex.glamworksapps.workers.dev',
  'https://getdrex.com',
  'https://www.getdrex.com',
]);

function corsHeaders(origin) {
  const o = ALLOWED_ORIGINS.has(origin) ? origin : 'https://floreseternasoporte-creator.github.io';
  return {
    'Access-Control-Allow-Origin': o,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json',
  };
}
function resp(status, body, origin) {
  return { statusCode: status, headers: corsHeaders(origin), body: JSON.stringify(body) };
}
function b64urlDecode(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

let jwksCache = null;
let jwksCacheTs = 0;
async function getJwks() {
  const now = Date.now();
  if (jwksCache && now - jwksCacheTs < 3600_000) return jwksCache;
  const region = POOL_ID.split('_')[0];
  const res = await fetch(`https://cognito-idp.${region}.amazonaws.com/${POOL_ID}/.well-known/jwks.json`);
  if (!res.ok) throw new Error('jwks_fetch_failed');
  jwksCache = await res.json();
  jwksCacheTs = now;
  return jwksCache;
}

async function verifyIdToken(token) {
  if (!POOL_ID || !CLIENT_ID) throw Object.assign(new Error('cognito_not_configured'), { status: 503 });
  if (typeof token !== 'string' || token.split('.').length !== 3) throw Object.assign(new Error('invalid_token'), { status: 401 });
  const [hB64, pB64, sB64] = token.split('.');
  let header, payload;
  try {
    header = JSON.parse(b64urlDecode(hB64).toString('utf8'));
    payload = JSON.parse(b64urlDecode(pB64).toString('utf8'));
  } catch (_) {
    throw Object.assign(new Error('invalid_token'), { status: 401 });
  }
  if (header.alg !== 'RS256' || !header.kid) throw Object.assign(new Error('invalid_token'), { status: 401 });
  const jwks = await getJwks();
  const jwk = (jwks.keys || []).find((k) => k.kid === header.kid);
  if (!jwk) throw Object.assign(new Error('invalid_token'), { status: 401 });
  let key;
  try {
    key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch (_) {
    throw Object.assign(new Error('invalid_token'), { status: 401 });
  }
  const ok = crypto.verify('sha256', Buffer.from(hB64 + '.' + pB64, 'utf8'), key, b64urlDecode(sB64));
  if (!ok) throw Object.assign(new Error('invalid_token'), { status: 401 });
  const now = Math.floor(Date.now() / 1000);
  const region = POOL_ID.split('_')[0];
  if (typeof payload.exp !== 'number' || payload.exp < now) throw Object.assign(new Error('expired_token'), { status: 401 });
  if (payload.iss !== `https://cognito-idp.${region}.amazonaws.com/${POOL_ID}`) throw Object.assign(new Error('invalid_token'), { status: 401 });
  if (payload.token_use !== 'id') throw Object.assign(new Error('invalid_token'), { status: 401 });
  if (payload.aud !== CLIENT_ID) throw Object.assign(new Error('invalid_token'), { status: 401 });
  if (!payload.sub || typeof payload.sub !== 'string') throw Object.assign(new Error('invalid_token'), { status: 401 });
  return payload;
}

async function sendMail(to, subject, text) {
  if (!FROM || !to) return false;
  try {
    await ses.send(new SendEmailCommand({
      FromEmailAddress: FROM,
      Destination: { ToAddresses: [to] },
      Content: { Simple: { Subject: { Data: subject, Charset: 'UTF-8' }, Body: { Text: { Data: text, Charset: 'UTF-8' } } } },
    }));
    return true;
  } catch (_) {
    return false;
  }
}

function newTicketId() {
  return Date.now().toString(36) + crypto.randomBytes(6).toString('hex');
}
function shortId(id) { return String(id || '').slice(-6).toUpperCase(); }
function cleanText(v, max) { return String(v || '').slice(0, max); }
function isOwner(claims) {
  return typeof claims.email === 'string' && claims.email.toLowerCase() === INBOX.toLowerCase();
}

async function getTicket(ticketId) {
  const r = await ddb.send(new GetCommand({ TableName: SUPPORT_TABLE, Key: { ticketId } }));
  return r.Item || null;
}

// --- Asistente de IA "Baro" (Groq) -------------------------------------
// Detecta si el usuario pide hablar con una persona / que lo transfieran.
// El cliente hace la misma detección como respaldo; si cualquiera de los
// dos lo detecta, se abre un caso con el equipo (ver cliente).
function aiWantsAgent(text) {
  const t = String(text || '').toLowerCase();
  return /(agente|humano|persona real|una persona|hablar con (un|una|el|la) |transfi[eé]reme|con[eé]ctame|p[aá]same con|quiero hablar|soporte humano|atenci[oó]n humana|human agent|real person|talk to (a |an |the )?(human|agent|person)|transfer me|connect me)/.test(t);
}

function aiSystemPrompt(lang) {
  const l = String(lang || 'es').toLowerCase().slice(0, 2);
  const langName = l === 'en' ? 'English' : l === 'zh' ? 'Chinese' : 'Spanish';
  return 'You are Baro, the support assistant of Drex, a social app by Vega Platforms. '
    + 'Answer in ' + langName + ' (default Spanish). Be concise, friendly and practical, '
    + 'with short numbered steps when the user must do something in the app. '
    + 'You can help with: account and login, password reset, Drex+ and payments, '
    + 'posts and videos, messages, notifications, privacy and security, and '
    + 'identity verification. Never ask for passwords, verification codes, card '
    + 'numbers or any secret. Never claim you can see the user\'s account, posts '
    + 'or private data. Never invent links, phone numbers, prices or dates. '
    + 'If you do not know the answer, say so briefly and offer to connect the '
    + 'user with the Drex team. If the user asks for a human agent, a transfer, '
    + 'or to speak to a person, answer in one short sentence that you will '
    + 'connect them with the team. Keep every reply under 120 words.';
}

async function aiChat(claims, body) {
  const raw = Array.isArray(body.messages) ? body.messages : [];
  const messages = raw
    .filter((m) => m && m.role === 'user' && typeof m.content === 'string')
    .slice(-12)
    .map((m) => ({ role: 'user', content: m.content.slice(0, 2000).trim() }))
    .filter((m) => m.content.length > 0);
  if (!messages.length) return { status: 400, body: { error: 'invalid_request' } };
  const lastText = messages[messages.length - 1].content;
  const escalate = aiWantsAgent(lastText);
  const lang = String(body.lang || 'es').slice(0, 5);
  // Sin clave o con Groq caído: el cliente responde con su base local.
  // El escalado NO depende de Groq: se devuelve igual.
  if (!GROQ_API_KEY) {
    console.log('support ai: no GROQ_API_KEY');
    return { status: 200, body: { ok: true, reply: null, fallback: true, escalate } };
  }
  try {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + GROQ_API_KEY },
      body: JSON.stringify({
        model: GROQ_MODEL,
        temperature: 0.3,
        max_tokens: 500,
        messages: [{ role: 'system', content: aiSystemPrompt(lang) }]
          .concat(messages.map((m) => ({ role: 'user', content: m.content }))),
      }),
    });
    if (res.status === 429) {
      console.log('support ai groq http 429');
      return { status: 200, body: { ok: true, reply: null, fallback: true, rateLimited: true, escalate } };
    }
    if (!res.ok) {
      console.log('support ai groq http', res.status, String(await res.text()).slice(0, 200));
      return { status: 200, body: { ok: true, reply: null, fallback: true, escalate } };
    }
    const data = await res.json().catch(() => null);
    const reply = String((data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '').trim().slice(0, 2000);
    if (!reply) {
      return { status: 200, body: { ok: true, reply: null, fallback: true, escalate } };
    }
    return { status: 200, body: { ok: true, reply, escalate, model: GROQ_MODEL } };
  } catch (e) {
    console.log('support ai groq error', String((e && e.message) || e).slice(0, 200));
    return { status: 200, body: { ok: true, reply: null, fallback: true, escalate } };
  }
}

// --- Generar imagen con IA (foto de perfil / portada) ------------------
async function aiImageUsage(sub) {
  const key = 'aiimg#' + sub;
  let stamps = [];
  try {
    const r = await ddb.send(new GetCommand({ TableName: SUPPORT_TABLE, Key: { ticketId: key } }));
    if (r.Item && Array.isArray(r.Item.stamps)) stamps = r.Item.stamps.filter((t) => typeof t === 'number');
  } catch (_) {}
  const now = Date.now();
  stamps = stamps.filter((t) => now - t < AI_IMAGE_WINDOW_MS).sort((a, b) => a - b);
  return { key, stamps, remaining: Math.max(0, AI_IMAGE_LIMIT - stamps.length),
    resetAt: stamps.length ? new Date(stamps[0] + AI_IMAGE_WINDOW_MS).toISOString() : null };
}

async function aiImageStatus(claims) {
  const u = await aiImageUsage(claims.sub);
  return { status: 200, body: { ok: true, remaining: u.remaining, limit: AI_IMAGE_LIMIT, resetAt: u.resetAt } };
}

async function aiImageGenerate(claims, body) {
  const prompt = cleanText(body.prompt, 600).trim();
  const kind = body.kind === 'cover' ? 'cover' : 'avatar';
  if (prompt.length < 3) return { status: 400, body: { error: 'prompt_too_short' } };
  if (!CF_API_TOKEN && !GEMINI_API_KEY) return { status: 503, body: { error: 'ai_image_not_configured' } };
  const usage = await aiImageUsage(claims.sub);
  if (usage.remaining <= 0) {
    return { status: 429, body: { error: 'ai_image_limit', remaining: 0, limit: AI_IMAGE_LIMIT, resetAt: usage.resetAt } };
  }
  const fullPrompt = kind === 'cover'
    ? 'Wide profile cover banner image, landscape composition, no text, no words, no letters, no watermark. ' + prompt
    : 'Square profile picture, centered composition that reads well inside a circle crop, no text, no words, no letters, no watermark. ' + prompt;
  // Proveedor principal: Cloudflare Workers AI (nivel gratuito).
  // Respaldo: Gemini si Cloudflare falla y hay clave de Google.
  let imageDataUrl = null;
  let busy = false;
  if (CF_ACCOUNT_ID && CF_API_TOKEN) {
    try {
      const res = await fetch('https://api.cloudflare.com/client/v4/accounts/' + CF_ACCOUNT_ID + '/ai/run/' + CF_IMAGE_MODEL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + CF_API_TOKEN },
        body: JSON.stringify({ prompt: fullPrompt, steps: 6 }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const b64 = data && data.result && data.result.image;
        if (b64) imageDataUrl = 'data:image/jpeg;base64,' + b64;
      } else {
        console.log('ai image cloudflare http', res.status, String(await res.text()).slice(0, 200));
        if (res.status === 429) busy = true;
      }
    } catch (e) {
      console.log('ai image cloudflare error', String((e && e.message) || e).slice(0, 200));
    }
  }
  if (!imageDataUrl && GEMINI_API_KEY) {
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_IMAGE_MODEL + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ parts: [{ text: fullPrompt }] }],
          generationConfig: {
            responseModalities: ['IMAGE'],
            imageConfig: { aspectRatio: kind === 'cover' ? '16:9' : '1:1' },
          },
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const parts = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
        const img = parts.find((pt) => pt && pt.inlineData && pt.inlineData.data);
        if (img) imageDataUrl = 'data:' + (img.inlineData.mimeType || 'image/png') + ';base64,' + img.inlineData.data;
      } else {
        console.log('ai image gemini http', res.status, String(await res.text()).slice(0, 200));
        if (res.status === 429) busy = true;
      }
    } catch (e) {
      console.log('ai image gemini error', String((e && e.message) || e).slice(0, 200));
    }
  }
  if (!imageDataUrl) return { status: 502, body: { error: busy ? 'ai_image_busy' : 'ai_image_failed' } };
  const stamps = usage.stamps.concat(Date.now());
  try {
    await ddb.send(new PutCommand({ TableName: SUPPORT_TABLE, Item: {
      ticketId: usage.key, userId: 'ai-image-limit', stamps, updatedAt: new Date().toISOString(),
    } }));
  } catch (_) {}
  return { status: 200, body: {
    ok: true,
    image: imageDataUrl,
    remaining: Math.max(0, AI_IMAGE_LIMIT - stamps.length),
    limit: AI_IMAGE_LIMIT,
    resetAt: new Date(stamps[0] + AI_IMAGE_WINDOW_MS).toISOString(),
  } };
}

async function createCase(claims, body) {
  const message = cleanText(body.message, 4000).trim();
  if (message.length < 10) return { status: 400, body: { error: 'message_too_short' } };
  const now = new Date().toISOString();
  const item = {
    ticketId: newTicketId(),
    userId: claims.sub,
    userEmail: typeof claims.email === 'string' ? claims.email : '',
    subject: cleanText(body.subject, 120).trim() || 'Soporte',
    category: cleanText(body.category, 40) || 'other',
    priority: !!body.priority,
    source: cleanText(body.source, 20) || 'app',
    messages: [{ from: 'user', text: message, at: now }],
    status: 'received',
    createdAt: now,
    updatedAt: now,
  };
  await ddb.send(new PutCommand({ TableName: SUPPORT_TABLE, Item: item }));
  const emailSent = item.userEmail
    ? await sendMail(item.userEmail, 'Drex: recibimos tu caso de soporte',
        'Hola,\n\nRecibimos tu caso de soporte en Drex (referencia: ' + shortId(item.ticketId) + '). Nuestro equipo lo revisará y te responderemos en la app y por este correo.\n\nGracias por escribirnos.\n— Equipo Drex')
    : false;
  await sendMail(INBOX, '[Drex soporte] Nuevo caso ' + shortId(item.ticketId),
    'Tipo: caso de soporte\nReferencia: ' + item.ticketId + '\nCategoría: ' + item.category + '\nAsunto: ' + item.subject + '\nUsuario (sub): ' + claims.sub + '\nCorreo del usuario: ' + (item.userEmail || '-') + '\nFecha: ' + now + '\n\nMensaje:\n' + message);
  return { status: 200, body: { ok: true, ticket: item, emailSent } };
}

async function listMyCases(claims) {
  const r = await ddb.send(new QueryCommand({
    TableName: SUPPORT_TABLE,
    IndexName: 'userId-index',
    KeyConditionExpression: 'userId = :u',
    ExpressionAttributeValues: { ':u': claims.sub },
    ScanIndexForward: false,
    Limit: 25,
  }));
  return { status: 200, body: { ok: true, tickets: r.Items || [] } };
}

async function replyCase(claims, body) {
  const ticketId = cleanText(body.ticketId, 80);
  const message = cleanText(body.message, 4000).trim();
  if (!ticketId || !message) return { status: 400, body: { error: 'invalid_request' } };
  const ticket = await getTicket(ticketId);
  if (!ticket || ticket.userId !== claims.sub) return { status: 404, body: { error: 'not_found' } };
  const now = new Date().toISOString();
  const r = await ddb.send(new UpdateCommand({
    TableName: SUPPORT_TABLE,
    Key: { ticketId },
    UpdateExpression: 'SET #m = list_append(if_not_exists(#m, :empty), :nm), #s = :st, updatedAt = :now',
    ExpressionAttributeNames: { '#m': 'messages', '#s': 'status' },
    ExpressionAttributeValues: { ':empty': [], ':nm': [{ from: 'user', text: message, at: now }], ':st': 'received', ':now': now },
    ReturnValues: 'ALL_NEW',
  }));
  await sendMail(INBOX, '[Drex soporte] Respuesta en el caso ' + shortId(ticketId),
    'El usuario respondió en su caso de soporte.\nReferencia: ' + ticketId + '\nCorreo del usuario: ' + (ticket.userEmail || '-') + '\nFecha: ' + now + '\n\nMensaje:\n' + message);
  return { status: 200, body: { ok: true, ticket: r.Attributes } };
}

async function closeCase(claims, body) {
  const ticketId = cleanText(body.ticketId, 80);
  const ticket = await getTicket(ticketId);
  if (!ticket || ticket.userId !== claims.sub) return { status: 404, body: { error: 'not_found' } };
  const r = await ddb.send(new UpdateCommand({
    TableName: SUPPORT_TABLE,
    Key: { ticketId },
    UpdateExpression: 'SET #s = :st, updatedAt = :now',
    ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: { ':st': 'resolved', ':now': new Date().toISOString() },
    ReturnValues: 'ALL_NEW',
  }));
  return { status: 200, body: { ok: true, ticket: r.Attributes } };
}

async function adminList(claims) {
  if (!isOwner(claims)) return { status: 403, body: { error: 'not_owner' } };
  const r = await ddb.send(new ScanCommand({ TableName: SUPPORT_TABLE, Limit: 100 }));
  const tickets = (r.Items || []).sort((a, b) => String(b.updatedAt || '') < String(a.updatedAt || '') ? -1 : 1);
  return { status: 200, body: { ok: true, tickets } };
}

async function adminReply(claims, body) {
  if (!isOwner(claims)) return { status: 403, body: { error: 'not_owner' } };
  const ticketId = cleanText(body.ticketId, 80);
  const message = cleanText(body.message, 4000).trim();
  if (!ticketId || !message) return { status: 400, body: { error: 'invalid_request' } };
  const ticket = await getTicket(ticketId);
  if (!ticket) return { status: 404, body: { error: 'not_found' } };
  const now = new Date().toISOString();
  const r = await ddb.send(new UpdateCommand({
    TableName: SUPPORT_TABLE,
    Key: { ticketId },
    UpdateExpression: 'SET #m = list_append(if_not_exists(#m, :empty), :nm), #s = :st, updatedAt = :now',
    ExpressionAttributeNames: { '#m': 'messages', '#s': 'status' },
    ExpressionAttributeValues: { ':empty': [], ':nm': [{ from: 'team', text: message, at: now }], ':st': 'reviewing', ':now': now },
    ReturnValues: 'ALL_NEW',
  }));
  if (ticket.userEmail) {
    await sendMail(ticket.userEmail, 'Drex: el equipo respondió a tu caso',
      'Hola,\n\nEl equipo de Drex respondió a tu caso' + (ticket.subject ? ' «' + ticket.subject + '»' : '') + ' (referencia: ' + shortId(ticketId) + '). Entra a Drex, en Soporte, para verlo y responder.\n\n— Equipo Drex');
  }
  return { status: 200, body: { ok: true, ticket: r.Attributes } };
}

async function adminStatus(claims, body) {
  if (!isOwner(claims)) return { status: 403, body: { error: 'not_owner' } };
  const ticketId = cleanText(body.ticketId, 80);
  const status = body.status;
  if (!['received', 'reviewing', 'resolved'].includes(status)) return { status: 400, body: { error: 'bad_status' } };
  const ticket = await getTicket(ticketId);
  if (!ticket) return { status: 404, body: { error: 'not_found' } };
  const r = await ddb.send(new UpdateCommand({
    TableName: SUPPORT_TABLE,
    Key: { ticketId },
    UpdateExpression: 'SET #s = :st, updatedAt = :now',
    ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: { ':st': status, ':now': new Date().toISOString() },
    ReturnValues: 'ALL_NEW',
  }));
  if (status === 'resolved' && ticket.userEmail) {
    await sendMail(ticket.userEmail, 'Drex: tu caso fue resuelto',
      'Hola,\n\nMarcamos tu caso de soporte' + (ticket.subject ? ' «' + ticket.subject + '»' : '') + ' como resuelto. Si el problema sigue, responde en tu caso dentro de Drex y lo reabrimos.\n\n— Equipo Drex');
  }
  return { status: 200, body: { ok: true, ticket: r.Attributes } };
}

async function reportNotify(claims, body) {
  const reference = cleanText(body.reference, 80);
  const userEmail = typeof claims.email === 'string' && claims.email.includes('@') ? claims.email : '';
  const userEmailSent = userEmail
    ? await sendMail(userEmail, 'Drex: recibimos tu reporte',
        'Hola,\n\nRecibimos tu reporte en Drex' + (reference ? ' (referencia: ' + reference + ')' : '') + '. Nuestro equipo lo revisará.\n\nGracias por escribirnos.\n— Equipo Drex')
    : false;
  const inboxSent = await sendMail(INBOX, '[Drex soporte] Nuevo reporte' + (reference ? ' ' + reference : ''),
    'Tipo: reporte\nReferencia: ' + (reference || '-') + '\nUsuario (sub): ' + claims.sub + '\nCorreo del usuario: ' + (userEmail || '-') + '\nFecha: ' + new Date().toISOString());
  return { status: 200, body: { ok: true, userEmailSent, inboxSent } };
}

exports.handler = async (event) => {
  const origin = (event.headers && (event.headers.origin || event.headers.Origin)) || '';
  const method = (event.requestContext && event.requestContext.http && event.requestContext.http.method) || '';
  const path = (event.requestContext && event.requestContext.http && event.requestContext.http.path) || event.rawPath || '';
  if (method === 'OPTIONS') return resp(204, {}, origin);
  if (method === 'GET' && path.endsWith('/health')) return resp(200, { ok: true, groq: !!GROQ_API_KEY, model: GROQ_MODEL, geminiImage: !!GEMINI_API_KEY, cfImage: !!(CF_ACCOUNT_ID && CF_API_TOKEN) }, origin);
  if (method !== 'POST') return resp(404, { error: 'not_found' }, origin);

  let body;
  try {
    let raw = event.body || '';
    if (event.isBase64Encoded) raw = Buffer.from(raw, 'base64').toString('utf8');
    body = JSON.parse(raw || '{}');
  } catch (_) {
    return resp(400, { error: 'invalid_request' }, origin);
  }

  let claims;
  try {
    claims = await verifyIdToken(body.idToken);
  } catch (e) {
    return resp(e.status || 401, { error: 'invalid_token' }, origin);
  }

  try {
    let out;
    if (path.endsWith('/support/cases/list')) out = await listMyCases(claims);
    else if (path.endsWith('/support/cases/reply')) out = await replyCase(claims, body);
    else if (path.endsWith('/support/cases/close')) out = await closeCase(claims, body);
    else if (path.endsWith('/support/cases')) out = await createCase(claims, body);
    else if (path.endsWith('/support/admin/list')) out = await adminList(claims);
    else if (path.endsWith('/support/admin/reply')) out = await adminReply(claims, body);
    else if (path.endsWith('/support/admin/status')) out = await adminStatus(claims, body);
    else if (path.endsWith('/support/ai/chat')) out = await aiChat(claims, body);
    else if (path.endsWith('/ai/image/status')) out = await aiImageStatus(claims);
    else if (path.endsWith('/ai/image')) out = await aiImageGenerate(claims, body);
    else if (path.endsWith('/support-notify')) out = await reportNotify(claims, body);
    else return resp(404, { error: 'not_found' }, origin);
    return resp(out.status, out.body, origin);
  } catch (e) {
    return resp(500, { error: 'internal' }, origin);
  }
};
