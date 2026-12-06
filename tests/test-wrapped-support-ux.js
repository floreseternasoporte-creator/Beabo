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
for (const selector of ['drex-support-drex-ui', '.drex-support-cats', '.drex-support-case', '.drex-support-thread', '.drex-help-topic-list', '.drex-help-contact']) {
  assert.ok(html.includes(selector), `Falta el estilo de soporte: ${selector}`);
}
const supportCss = html.match(/<style id="drex-support-drex-ui">([\s\S]*?)<\/style>/);
assert.ok(supportCss, 'Debe existir la hoja de estilos Drex de Soporte');
assert.match(supportCss[1], /var\(--drex-brand\)/, 'La UI debe usar el color de marca de Drex');
assert.doesNotMatch(supportCss[1], /#1d9bf0|rgba\(29,155,240/i, 'No debe conservar el azul de Twitter');
// Los bloques introductorios conservan el borde neutro de Drex, sin barras moradas.
for (const selector of ['.drex-support-intro', '.drex-help-landing-head']) {
  const rule = html.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{([^}]*)\\}'));
  assert.ok(rule, `Falta el estilo de ${selector}`);
  assert.doesNotMatch(rule[1], /border-left\s*:/, `${selector} no debe tener un marco lateral`);
  assert.match(rule[1], /border:1px solid var\(--theme-border\)/, `${selector} usa el borde neutro de Drex`);
}
const selectedSupportCat = supportCss[1].match(/\.drex-support-cat\.is-selected\{([^}]*)\}/);
assert.ok(selectedSupportCat, 'Debe existir el estilo de categoría seleccionada');
assert.doesNotMatch(selectedSupportCat[1], /box-shadow\s*:\s*inset/, 'La categoría seleccionada no debe tener una barra lateral');
assert.match(selectedSupportCat[1], /border-color:var\(--theme-border\)/, 'La selección conserva el borde neutro');
assert.match(html, /function renderHelpCenterTopics\([\s\S]*?function drexHelpContact\(/, 'El centro debe ofrecer búsqueda por temas y una ruta de contacto');

// Insignia de verificación inspirada en Instagram: roseta azul y check blanco.
assert.match(html, /viewBox="0 0 48 48"[^>]*><path d="M[\d.]+ [\d.]+ L[\d.]+ [\d.]+[\s\S]*?fill="#0095f6"\/>[\s\S]*?stroke="#ffffff"/);
console.log('Wrapped, Soporte y verificación: pruebas correctas.');
