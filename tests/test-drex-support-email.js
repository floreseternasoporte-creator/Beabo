'use strict';

// Prueba local de la Lambda de soporte. Todos los clientes AWS se sustituyen
// por dobles en memoria; no usa credenciales ni envía correos reales.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');

const sentEmails = [];
const tickets = new Map();
let failSes = false;

class FakeCommand {
  constructor(input) { this.input = input; }
}
class SendEmailCommand extends FakeCommand {}
class PutCommand extends FakeCommand {}
class QueryCommand extends FakeCommand {}
class UpdateCommand extends FakeCommand {}
class GetCommand extends FakeCommand {}
class ScanCommand extends FakeCommand {}

class SESv2Client {
  async send(command) {
    sentEmails.push(command.input);
    if (failSes) throw new Error('ses_simulated_failure');
    return {};
  }
}
class DynamoDBClient {}
class FakeDocumentClient {
  async send(command) {
    const input = command.input;
    if (command instanceof PutCommand) {
      tickets.set(input.Item.ticketId, structuredClone(input.Item));
      return {};
    }
    if (command instanceof GetCommand) {
      const item = tickets.get(input.Key.ticketId);
      return item ? { Item: structuredClone(item) } : {};
    }
    if (command instanceof UpdateCommand) {
      const item = tickets.get(input.Key.ticketId);
      if (!item) return {};
      const values = input.ExpressionAttributeValues || {};
      if (values[':nm']) item.messages = [...(item.messages || []), ...values[':nm']];
      if (values[':st']) item.status = values[':st'];
      if (values[':now']) item.updatedAt = values[':now'];
      return { Attributes: structuredClone(item) };
    }
    if (command instanceof QueryCommand) {
      const userId = input.ExpressionAttributeValues[':u'];
      return { Items: [...tickets.values()].filter((item) => item.userId === userId).map((item) => structuredClone(item)) };
    }
    if (command instanceof ScanCommand) {
      return { Items: [...tickets.values()].slice(0, input.Limit || 100).map((item) => structuredClone(item)) };
    }
    throw new Error('unexpected_dynamodb_command:' + command.constructor.name);
  }
}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '@aws-sdk/client-sesv2') return { SESv2Client, SendEmailCommand };
  if (request === '@aws-sdk/client-dynamodb') return { DynamoDBClient };
  if (request === '@aws-sdk/lib-dynamodb') {
    return {
      DynamoDBDocumentClient: { from: () => new FakeDocumentClient() },
      PutCommand, QueryCommand, UpdateCommand, GetCommand, ScanCommand,
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const poolId = 'us-east-1_TESTPOOL';
const clientId = 'drex-test-client';
const issuer = `https://cognito-idp.us-east-1.amazonaws.com/${poolId}`;
process.env.COGNITO_USER_POOL_ID = poolId;
process.env.COGNITO_CLIENT_ID = clientId;
process.env.SUPPORT_FROM = 'noreply@example.com';
process.env.SUPPORT_INBOX = 'support@example.com';
process.env.SUPPORT_TABLE = 'drex-support-tickets';

const keyPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicJwk = keyPair.publicKey.export({ format: 'jwk' });
publicJwk.kid = 'support-email-test-key';
publicJwk.use = 'sig';
publicJwk.alg = 'RS256';
let jwksFetches = 0;
global.fetch = async (url) => {
  assert.equal(url, `${issuer}/.well-known/jwks.json`);
  jwksFetches += 1;
  return { ok: true, json: async () => ({ keys: [publicJwk] }) };
};

const { handler } = require('../lambda-drex-support/index.js');

function makeToken(overrides = {}) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: publicJwk.kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    sub: 'customer-123',
    email: 'person@example.com',
    email_verified: true,
    iss: issuer,
    token_use: 'id',
    aud: clientId,
    exp: Math.floor(Date.now() / 1000) + 900,
    ...overrides,
  })).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), keyPair.privateKey).toString('base64url');
  return `${unsigned}.${signature}`;
}

async function post(path, token, data = {}) {
  const response = await handler({
    headers: { origin: 'https://getdrex.com' },
    requestContext: { http: { method: 'POST', path } },
    rawPath: path,
    body: JSON.stringify({ idToken: token, ...data }),
  });
  return { status: response.statusCode, body: JSON.parse(response.body) };
}
function reset() {
  sentEmails.length = 0;
  tickets.clear();
  failSes = false;
}
function recipients(email) {
  return email.Destination.ToAddresses;
}

async function testVerifiedCaseGetsReceipt() {
  reset();
  const result = await post('/support/cases', makeToken(), {
    subject: 'Acceso a mi cuenta', message: 'No puedo entrar desde ayer.', category: 'account',
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.ticket.userEmail, 'person@example.com');
  assert.equal(result.body.ticket.userEmailVerified, true);
  assert.equal(result.body.emailSent, true);
  assert.equal(sentEmails.length, 2, 'la confirmación al usuario y el aviso al equipo usan SES simulado');
  assert.deepEqual(recipients(sentEmails[0]), ['person@example.com']);
  assert.deepEqual(recipients(sentEmails[1]), ['support@example.com']);
}

async function testUnverifiedCaseNeverEmailsAccountAddress() {
  const claimCases = [
    { email_verified: false },
    { email_verified: 'true' },
    { email_verified: true, email: 'person@example.com\r\nBcc: attacker@example.com' },
  ];
  for (const claims of claimCases) {
    reset();
    const result = await post('/support/cases', makeToken(claims), {
      subject: 'Consulta de cuenta', message: 'Necesito ayuda con mi perfil.',
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.ticket.userEmail, '');
    assert.equal(result.body.ticket.userEmailVerified, false);
    assert.equal(result.body.emailSent, false);
    assert.equal(sentEmails.length, 1, 'solo debe llegar el aviso interno al buzón de soporte');
    assert.deepEqual(recipients(sentEmails[0]), ['support@example.com']);
  }
}

async function testTeamReplyIncludesPlainTextResponseForVerifiedTicket() {
  reset();
  tickets.set('ticket-verified-1', {
    ticketId: 'ticket-verified-1', userId: 'customer-123', userEmail: 'person@example.com',
    userEmailVerified: true, subject: 'Acceso a mi cuenta', messages: [], status: 'received',
  });
  const reply = 'El acceso quedó corregido.\r\nPrueba de nuevo.\u0000';
  const result = await post('/support/admin/reply', makeToken({ email: 'support@example.com' }), {
    ticketId: 'ticket-verified-1', message: reply,
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.emailSent, true);
  assert.equal(sentEmails.length, 1);
  assert.deepEqual(recipients(sentEmails[0]), ['person@example.com']);
  const body = sentEmails[0].Content.Simple.Body;
  assert.equal(body.Html, undefined, 'la respuesta se envía como texto plano, no como HTML ejecutable');
  assert.match(body.Text.Data, /Respuesta del equipo:\n\nEl acceso quedó corregido\.\nPrueba de nuevo\./);
  assert.equal(body.Text.Data.includes('\u0000'), false, 'el cuerpo de correo no conserva controles NUL');
}

async function testLegacyTicketWithoutVerificationIsNotEmailed() {
  reset();
  tickets.set('ticket-legacy-1', {
    ticketId: 'ticket-legacy-1', userId: 'customer-123', userEmail: 'old@example.com',
    subject: 'Caso anterior', messages: [], status: 'received',
  });
  const result = await post('/support/admin/reply', makeToken({ email: 'support@example.com' }), {
    ticketId: 'ticket-legacy-1', message: 'El equipo revisó el caso y necesita un dato adicional.',
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.emailSent, false);
  assert.equal(sentEmails.length, 0, 'un ticket antiguo sin marca verificable no autoriza enviar a esa dirección');
}

async function testReportAndResolutionRequireVerifiedEmail() {
  reset();
  let result = await post('/support-notify', makeToken(), { kind: 'report', reference: 'R-100' });
  assert.equal(result.body.userEmailSent, true);
  assert.deepEqual(recipients(sentEmails[0]), ['person@example.com']);
  assert.deepEqual(recipients(sentEmails[1]), ['support@example.com']);

  reset();
  result = await post('/support-notify', makeToken({ email_verified: false }), {
    kind: 'report', reference: 'R-101\r\nBcc: attacker@example.com',
  });
  assert.equal(result.body.userEmailSent, false);
  assert.equal(sentEmails.length, 1);
  assert.deepEqual(recipients(sentEmails[0]), ['support@example.com']);
  assert.equal(sentEmails[0].Content.Simple.Subject.Data, '[Drex soporte] Nuevo reporte');
  assert.match(sentEmails[0].Content.Simple.Body.Text.Data, /Referencia: R-101 Bcc: attacker@example\.com/);
  assert.equal(sentEmails[0].Content.Simple.Body.Text.Data.includes('\nBcc: attacker@example.com'), false);

  reset();
  tickets.set('ticket-resolved-1', {
    ticketId: 'ticket-resolved-1', userId: 'customer-123', userEmail: 'person@example.com',
    userEmailVerified: true, subject: 'Caso', messages: [], status: 'reviewing',
  });
  result = await post('/support/admin/status', makeToken({ email: 'support@example.com' }), {
    ticketId: 'ticket-resolved-1', status: 'resolved',
  });
  assert.equal(result.body.emailSent, true);
  assert.deepEqual(recipients(sentEmails[0]), ['person@example.com']);
}

async function testSesFailureIsReportedAsNotSent() {
  reset();
  failSes = true;
  const result = await post('/support/cases', makeToken(), {
    subject: 'Consulta', message: 'Tengo una pregunta sobre mi cuenta.',
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.emailSent, false);
  assert.equal(sentEmails.length, 2, 'la caída de SES se simuló localmente para ambos intentos');
}

async function run() {
  await testVerifiedCaseGetsReceipt();
  await testUnverifiedCaseNeverEmailsAccountAddress();
  await testTeamReplyIncludesPlainTextResponseForVerifiedTicket();
  await testLegacyTicketWithoutVerificationIsNotEmailed();
  await testReportAndResolutionRequireVerifiedEmail();
  await testSesFailureIsReportedAsNotSent();
  assert.equal(jwksFetches, 1, 'la validación usa JWKS local simulado');
  console.log('Drex Support email tests: 6 escenarios OK; AWS/SES nunca se invocaron de forma real.');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
