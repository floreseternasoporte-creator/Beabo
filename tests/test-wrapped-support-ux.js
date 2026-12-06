'use strict';
const assert = require('assert');
const fs = require('fs');
const html = fs.readFileSync('index.html', 'utf8');

// El acceso Wrapped sigue en las pestañas; solo se elimina la tarjeta grande.
assert.match(html, /function insertChip\(\)[\s\S]*?className="dw-chip"[\s\S]*?addEventListener\("click",openWrapped\)/);
assert.match(html, /insertChip\(\); setInterval\(insertChip,2500\);/);
assert.doesNotMatch(html, /function insertCard\(\)|insertCard\(/);
assert.match(html, /function openWrapped\(/);

// El rediseño es visual: las operaciones existentes de casos y respuestas siguen disponibles.
for (const fn of ['submitSupportCase', '_drexSupportLoadCases', 'submitCaseReply', 'closeMySupportCase']) {
  assert.match(html, new RegExp(`function\\s+${fn}\\s*\\(`), `${fn} debe conservarse`);
}
for (const selector of ['drex-support-twitter-ui', '.drex-support-cats', '.drex-support-case', '.drex-support-thread']) {
  assert.ok(html.includes(selector), `Falta el estilo de soporte: ${selector}`);
}

// Insignia de verificación inspirada en Instagram: roseta azul y check blanco.
assert.match(html, /viewBox="0 0 48 48"[^>]*><path d="M[\d.]+ [\d.]+ L[\d.]+ [\d.]+[\s\S]*?fill="#0095f6"\/>[\s\S]*?stroke="#ffffff"/);
console.log('Wrapped, Soporte y verificación: pruebas correctas.');
