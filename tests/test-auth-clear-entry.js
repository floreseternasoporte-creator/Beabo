'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
const html=read('index.html');assert.equal(html,read('404.html'));
const cut=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert(i>=0&&j>i);return html.slice(i,j)};
const entry=cut('id="auth-options"','id="login-options"');
const login=cut('id="login-options"','id="email-step"');
const reg=cut('id="reg-name-step"','id="reg-birthdate-step"');
for(const provider of ['Google']){
 const pattern=new RegExp('signInWith'+provider+'\\(\\)');
 assert.match(entry,pattern);assert.match(login,pattern);assert.doesNotMatch(reg,pattern);
}
assert.match(login,/Correo, usuario o teléfono/);
assert.doesNotMatch(html,/signInWithFacebook|FacebookProvider|id="(?:continueWithPhone|goToFacebookBtn|socialBtn-facebook)"/);
assert.match(html,/continueWithEmail\.addEventListener\("click",\(\)=>\{showAuthSection\(emailStep\)\}\)/);
assert.match(html,/id="emailInput"[^>]+placeholder="Teléfono, correo electrónico o nombre de usuario"/);
assert.match(reg,/<label for="regFirstName"[^>]*>Nombre<\/label>/);
assert.match(reg,/id="regNameError" role="alert"/);
assert.match(login,/id="loginForgotBtn"/);
let activated=0,prevented=0;
const action=reg.match(/id="regFirstName"[^>]* onkeydown="([^"]+)"/)[1];
vm.runInNewContext(action,{event:{key:'Enter',preventDefault(){prevented++}},document:{getElementById(id){assert.equal(id,'regNameContinue');return{click(){activated++}}}}});
assert.equal(activated,1);assert.equal(prevented,1);
const steps=[...html.matchAll(/data-drex-reg-progress="(\d)" aria-hidden="true">([\s\S]*?)<\/div>\n      <\/div>/g)];
assert.equal(steps.length,7);
for(const [,i,row] of steps){assert.equal((row.match(/rounded-full/g)||[]).length,7);assert.equal((row.match(/background:#2F33B8/g)||[]).length,+i);}
assert.match(html,/id="passwordInput"[^>]+autocomplete="current-password"/);
assert.match(html,/id="regVerifyCode"[^>]+autocomplete="one-time-code"/);
console.log('OK: acceso claro, Enter en registro, siete indicadores y métodos de acceso conservados.');
