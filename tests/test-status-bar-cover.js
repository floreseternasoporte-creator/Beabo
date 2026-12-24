'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),fallback=fs.readFileSync(path.join(__dirname,'../404.html'),'utf8');
assert.equal(fallback,html,'404 must be an exact copy of index');
// La portada traspasa la barra de estado en la PWA de iOS
assert(html.includes('<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />'));
assert(!html.includes('apple-mobile-web-app-status-bar-style" content="default"'));
assert(html.includes('viewport-fit=cover'),'cover needs viewport-fit=cover');
assert(html.includes('id="drex-status-bar-css"'));
assert(html.includes('@media (display-mode:standalone){body::before'));
console.log('Portada detras de la barra de estado (black-translucent) con velo de lectura. 404 identico: OK');
