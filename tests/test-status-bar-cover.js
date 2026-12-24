'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),fallback=fs.readFileSync(path.join(__dirname,'../404.html'),'utf8');
assert.equal(fallback,html,'404 must be an exact copy of index');
// Darel decidio que la portada NO traspase la barra de estado (2026-12-23):
// estilo default, sin velo. La portada llega hasta arriba del contenido.
assert(html.includes('<meta name="apple-mobile-web-app-status-bar-style" content="default" />'));
assert(!html.includes('black-translucent'));
assert(!html.includes('drex-status-bar-css'));
console.log('Barra de estado normal: la portada no traspasa la hora. 404 identico: OK');
