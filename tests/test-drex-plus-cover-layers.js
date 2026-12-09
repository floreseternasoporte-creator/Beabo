"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
for(const file of ["index.html","404.html"]){
 const html=fs.readFileSync(path.join(__dirname,"..",file),"utf8");
 const css=html.match(/<style id="drex-plus-profile-themes">([\s\S]*?)<\/style>/)?.[1];
 assert(css,file+" profile themes");
 const cover=css.match(/\.xp-cover\[data-drex-theme\]\{([^}]+)\}/)?.[1]||"";
 const tint=css.match(/\.xp-cover\[data-drex-theme\]::after\{([^}]+)\}/)?.[1]||"";
 assert.match(cover,/isolation:isolate/);
 assert.match(cover,/background:var\(--dp-cover-art\)/);
 assert.match(tint,/radial-gradient\(/);
 assert.match(tint,/transparent 86%/);
 assert.match(tint,/pointer-events:none/);
 assert.doesNotMatch(tint,/border|box-shadow|inset:auto/);
 assert.match(css,/\.xp-cover\[data-drex-theme\]>\.xp-cover-edit\{z-index:2\}/);
 assert.match(css,/\.xp-cover\[data-drex-theme\]\+\.xp-head\{position:relative;z-index:1\}/);
 for(const id of ["my-profile-cover","author-profile-cover"]){
  const match=html.match(new RegExp('<div id="'+id+'" class="xp-cover"[\\s\\S]*?</div>\\s*(?:<!--[\\s\\S]*?-->\\s*)?<div class="xp-head">'));
  assert(match,id+" overlaps the sibling header");
  assert(match[0].includes('id="'+id+'-img"'),id+" preserves uploaded cover image");
 }
}
console.log("Drex+ · portada sin línea sólida, foto conservada y avatar encima");
