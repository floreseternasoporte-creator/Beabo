/* Drex 2027. The session hook loads this file only during the local holiday window. */
(()=>{
 const $=id=>document.getElementById(id);
 const seen=new Set(), loading=new Set();
 const current=()=>window.DrexCloud?.auth()?.currentUser?.uid;
 const active=()=>{const d=new Date();return d>=new Date(2026,11,30)&&d<new Date(2027,0,4)};
 const home=()=>!document.hidden&&$("auth-form")?.classList.contains("hidden")&&
   (!$("splash-screen")||!$("splash-screen").getClientRects().length)&&
   $("home-community-feed")?.getClientRects().length&&$("top-nav")?.getClientRects().length&&
   !$("note-creation-fullscreen")?.classList.contains("active")&&
   !Array.from(document.querySelectorAll('#profile-view,#search-view,#chat-inbox-view,#creator-hub-view,#drex-long-video-banner,[aria-modal="true"]:not(.hidden):not([hidden])')).some(node=>node.getClientRects().length&&getComputedStyle(node).visibility!=="hidden");
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 async function launch(uid){
   if(!uid||seen.has(uid)||loading.has(uid)||!active())return;
   const key="drex.2027."+uid;
   try{if(localStorage.getItem(key))return}catch{}
   loading.add(uid);
   try{
     for(let i=0;i<120&&!home();i++){
       if(current()!==uid)return;
       await wait(500)
     }
     if(!home()||current()!==uid||!active())return;
     const db=DrexCloud.database(),user=db.ref("users/"+uid);
     const snap=await user.once("value"),data=snap.val();
     if(!data||data.drexYear2027||current()!==uid)return;
     const sheet=new Image();
     sheet.src="year27.webp";
     await sheet.decode();
     const avatar=new Image();
     avatar.referrerPolicy="no-referrer";
     const url=getSafeMediaUrlRaw(data.profileImage||DrexCloud.auth().currentUser.photoURL);
     if(url){avatar.src=url;await Promise.race([avatar.decode().catch(()=>{}),wait(900)])}
     const scene=prepare(data,sheet,avatar,uid);
     if(!home()||current()!==uid||!active())return;
     const claim=await user.child("drexYear2027").transaction(v=>v?undefined:Date.now());
     if(!claim.committed||current()!==uid)return;
     seen.add(uid);
     try{localStorage.setItem(key,"1")}catch{}
     if(home())scene()
   }catch(err){console.debug("Drex 2027 unavailable",err?.name)}
   finally{loading.delete(uid)}
 }
 function prepare(data,sheet,avatar,uid){
   const lang=getAppLanguage(),idx=Math.max(0,["es","en","pt","fr","zh","ja","ko"].indexOf(lang));
   const word=s=>s.split("|")[idx];
   const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
   const host=document.createElement("div");
   host.id="drex-year27";
   host.style.cssText="position:fixed;inset:0;z-index:100005;isolation:isolate;overflow:hidden;color:white;font-family:system-ui,sans-serif";
   const root=host.attachShadow({mode:"open"});
   root.innerHTML=`<style>
 *{box-sizing:border-box}canvas,.sky,.story{position:absolute;inset:0;width:100%;height:100%}
 .sky{background:radial-gradient(ellipse at 92% 14%,#17d2e2aa,transparent 52%),radial-gradient(ellipse at 8% 86%,#ff4687cc,transparent 52%),radial-gradient(ellipse at 10% 10%,#6839ef,transparent 65%),linear-gradient(155deg,#121042,#281455 57%,#fd8556)}
 .story{display:flex;align-items:center;justify-content:center;flex-direction:column;text-align:center;padding:22px;opacity:0}
 .portrait{width:min(34vw,22vh,162px);aspect-ratio:1;border-radius:50%;padding:4px;background:linear-gradient(125deg,#ffdf83,#ff649a,#ae85ff,#02f6ff);box-shadow:0 0 45px #ffbc7360;display:grid;place-items:center}
 .portrait>*{border-radius:50%;width:100%;height:100%;object-fit:cover;aspect-ratio:1;border:4px solid #241750;background:#302061;display:grid;place-items:center;font-size:40px}
 .name{max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:clamp(18px,5vw,27px);margin:15px 0 22px;font-weight:650}
 .count{font-size:clamp(36px,12vw,76px);font-weight:850;letter-spacing:-.045em;line-height:1.1;font-variant-numeric:tabular-nums}
 .label{font-size:19px;margin-top:6px}
 .year{margin-top:clamp(14px,5vh,54px);color:#ffe196;font-weight:700;font-size:clamp(19px,6vw,35px)}
 .controls{position:absolute;top:calc(env(safe-area-inset-top,0px) + 12px);left:16px;right:16px;display:flex;align-items:center;justify-content:space-between}
 button{color:white;background:#0d083a66;border-radius:25px;border:1px solid #ffffff50;min-height:44px;min-width:44px;font:600 15px system-ui;padding:0 15px;cursor:pointer}
 button:first-child{display:grid;place-items:center;padding:0}
 button[aria-pressed=true] path:last-child{display:none}
 .brand{position:absolute;top:calc(12px + env(safe-area-inset-top,0px));line-height:44px;left:50%;transform:translateX(-50%);font-weight:800;font-size:22px;letter-spacing:-1px}
 </style><div class="sky"></div><canvas aria-hidden="true"></canvas>
 <div class="story"><div class="portrait"></div><div class="name"></div><div class="count"></div><div class="label"></div><div class="year"></div></div>
 <div class="brand">Drex</div><div class="controls"><button type="button"><svg width="21" height="21" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14"/><path d="M2 2l20 20"/></svg></button><button type="button"></button></div>`;
   const el=s=>root.querySelector(s),canvas=el("canvas"),ctx=canvas.getContext("2d");
   if(!ctx)throw Error("canvas");
   const sky=el(".sky"),story=el(".story"),controls=el(".controls"),brand=el(".brand");
   const name=String(data.username||data.name||"Drex");
   const count=Math.max(0,Math.floor(Number(data.followersCount)||0));
   const number=count.toLocaleString(lang);
   const followers=count===1?word("seguidor|follower|seguidor|abonné|粉丝|フォロワー|팔로워"):word("seguidores|followers|seguidores|abonnés|粉丝|フォロワー|팔로워");
   const greeting=word("¡Feliz 2027!|Happy 2027!|Feliz 2027!|Bonne année 2027 !|2027 新年快乐！|2027年 おめでとう！|2027 새해 복 많이 받으세요!");
   if(number.length>9)el(".count").style.fontSize="9vw";
   const initial=document.createElement("span");initial.textContent=Array.from(name)[0];
   avatar.alt="";el(".portrait").append(avatar.naturalWidth?avatar:initial);
   el(".name").textContent=data.username?"@"+name:name;
   el(".count").textContent=number;el(".label").textContent=followers;el(".year").textContent=greeting;
   host.setAttribute("role","dialog");host.setAttribute("aria-label",greeting+" "+name+", "+number+" "+followers);
   const [sound,skip]=root.querySelectorAll("button");
   sound.setAttribute("aria-label",word("Sonido|Sound|Som|Son|声音|音声|소리"));
   skip.textContent=word("Omitir|Skip|Pular|Passer|跳过|スキップ|건너뛰기");
   let audio,voice,frame,guard,exited=false,done=false,start,spoken=false,enabled=false;
   const previous=document.activeElement;
   function silence(){
     if(voice&&window.speechSynthesis&&(speechSynthesis.speaking||speechSynthesis.pending))speechSynthesis.cancel();
     voice=null;
     if(audio)audio.close().catch(()=>{});
     audio=null
   }
   function speak(){
     if(!enabled||!window.speechSynthesis||speechSynthesis.speaking||speechSynthesis.pending)return;
     try{
       voice=new SpeechSynthesisUtterance(word("Dos mil veintiséis|Twenty twenty-six|Dois mil e vinte e seis|Deux mille vingt-six|二零二六年|二千二十六年|이천이십육년"));
       voice.lang=lang;voice.rate=1.09;voice.volume=.8;speechSynthesis.speak(voice)
     }catch{}
   }
   function enable(){
     try{
       audio=new (window.AudioContext||window.webkitAudioContext)();
       audio.resume().catch(()=>{});
       enabled=true;sound.setAttribute("aria-pressed","true");
       audio.onstatechange=()=>{if(audio?.state==="running"&&enabled&&!spoken&&performance.now()-start<1450){spoken=true;sound.setAttribute("aria-pressed","true");speak()}}
     }catch{}
   }
   function hit(freq,level,duration){
     if(!enabled||audio?.state!=="running")return;
     const gain=audio.createGain(),osc=audio.createOscillator(),now=audio.currentTime;
     osc.type="sine";osc.frequency.setValueAtTime(freq,now);osc.frequency.exponentialRampToValueAtTime(38,now+duration);
     gain.gain.setValueAtTime(level,now);gain.gain.exponentialRampToValueAtTime(.0001,now+duration);
     osc.connect(gain).connect(audio.destination);osc.start();osc.stop(now+duration)
   }
   sound.onclick=()=>{
     if(enabled&&audio?.state==="running"){enabled=false;silence();sound.setAttribute("aria-pressed","false")}
     else{silence();enable();if(performance.now()-start<1800){spoken=true;sound.setAttribute("aria-pressed","true");speak()}hit(260,.14,.24)}
   };
   function release(){
     if(exited)return;
     exited=true;host.style.pointerEvents="none";host.setAttribute("aria-hidden","true");
     controls.hidden=true;controls.style.display="none";
     if(previous?.isConnected&&document.activeElement===host)previous.focus({preventScroll:true})
   }
   function stop(){
     if(done)return;done=true;cancelAnimationFrame(frame);clearTimeout(guard);
     release();host.remove();silence();
     document.removeEventListener("keydown",key);document.removeEventListener("visibilitychange",visibility);
     window.removeEventListener("pagehide",stop)
   }
   function key(e){if(e.key==="Escape")stop();else if(!exited&&e.key==="Tab"){e.preventDefault();(root.activeElement===skip?sound:skip).focus()}}
   function visibility(){if(document.hidden)stop()}
   skip.onclick=stop;
   let W,H,scale;
   const clamp=x=>Math.min(1,Math.max(0,x)),ease=x=>x*x*(3-2*x);
   const palette=["#ffd670","#fb70bb","#7ffaff","#f9f6ff","#bd9aff"];
   const stars=Array.from({length:105},()=>[Math.random(),Math.random(),Math.random()]);
   const bursts=[[.86,.50,.52,0],[2.57,.5,.52,2],[2.85,.84,.43,0],[3.13,.14,.39,1],
     [6.92,.23,.23,0],[7.14,.76,.36,2],[7.45,.47,.54,1],[7.83,.86,.19,3],[8.15,.12,.5,2],[8.54,.66,.31,0],[8.89,.37,.2,4],[9.18,.72,.53,1],[9.35,.23,.41,0]]
     .map(([at,x,y,color],i)=>({at,x,y,color,particles:Array.from({length:i<2?46:78},(_,j)=>{
       const a=Math.PI*2*(j/(i<2?46:78)+Math.random()*.014),r=(.35+.65*Math.random())*(i<2?1.5:.9);
       return [Math.cos(a)*r,Math.sin(a)*r,Math.random(),Math.random()]
     })}));
   function sparks(t){
     ctx.globalCompositeOperation="lighter";
     for(const b of bursts){
       const age=t-b.at,x=W*b.x,y=H*b.y;
       if(age<-.36||age>1.55)continue;
       if(age<0){
         if(b.at<6)continue;
         const pos=y+(H-y)*Math.pow(age/.36,2);
         const tail=ctx.createLinearGradient(0,pos,0,pos+70);
         tail.addColorStop(0,"#ffedb8");tail.addColorStop(1,"#ffb74700");ctx.fillStyle=tail;ctx.fillRect(x,pos,2,70);continue
       }
       if(!b.fired){b.fired=true;hit(b.at<3?205:125,b.at<3?.38:.15,.55)}
       const radius=Math.min(W,H*.65)*.43;
       const glow=ctx.createRadialGradient(x,y,0,x,y,radius*.65);
       glow.addColorStop(0,palette[b.color]+"b0");glow.addColorStop(1,palette[b.color]+"00");
       ctx.globalAlpha=Math.exp(-age*6);ctx.fillStyle=glow;ctx.fillRect(x-radius,y-radius,2*radius,2*radius);
       for(const [vx,vy,len,f] of b.particles){
         const life=1-age/(.82+.7*len);if(life<=0)continue;
         const prev=Math.max(0,age-.07-.095*f);
         const r=radius*(1-Math.exp(-age*3.5)),r0=radius*(1-Math.exp(-prev*3.5));
         const px=x+r*vx,py=y+r*vy+radius*age*age*.42;
         ctx.globalAlpha=life*(.74+.26*Math.cos(27*age+10*f));
         ctx.strokeStyle=t>7.4?["#ff8400","#f92082","#0281ef","#9954ff","#ec3062"][b.color]:(f>.8?"#fff7df":palette[b.color]);ctx.lineWidth=1.2+len*1.7;
         ctx.beginPath();ctx.moveTo(x+r0*vx,y+r0*vy+radius*prev*prev*.42);ctx.lineTo(px,py);ctx.stroke();
         ctx.fillStyle="#fff";ctx.fillRect(px-1,py-1,2,2)
       }
       ctx.globalAlpha=1
     }
     ctx.globalCompositeOperation="source-over"
   }
   function digits(t,gold){
     const relative=t-(gold?1.94:.04);
     if(relative<0||relative>(gold?2.65:2.95))return;
     const span=Math.min(W*.965,H*.85,740);
     const size=span/3.98,dh=size*1.61;
     for(let i=0;i<4;i++){
       const u=relative-i*.067;
       if(u<0)continue;
       const bounce=u-.63;
       const fall=clamp(u/.63);
       const drop=gold?0:Math.max(0,t-2.53-i*.035);
       let y=H*.485-(1-fall*fall)*(H*.54+dh);
       if(bounce>0)y-=Math.abs(Math.sin(bounce*13))*dh*.25*Math.exp(-bounce*5);
       y+=drop*drop*H*5;
       const x=W/2+(i-1.5)*size*.94;
       ctx.save();ctx.translate(x,y);ctx.rotate((1-fall)*(i%2?.48:-.56)+drop*(i-1.5));
       ctx.globalAlpha=gold?1-ease(clamp((relative-2)/.58)):1-clamp(drop*3);
       const z=gold?1+clamp((u-.68)*.14):.94;
       ctx.scale(z,z);ctx.shadowColor=gold?"#ff953999":"#1307399e";ctx.shadowBlur=16*scale;ctx.shadowOffsetY=7*scale;
       ctx.drawImage(sheet,[0,1,0,2][i]*360,gold?440:0,360,440,-dh*360/880,-dh/2,dh*360/440,dh);
       ctx.restore()
     }
   }
   function paint(now){
     if(done)return;
     if(current()!==uid||!active()||(!exited&&document.hidden)||(exited&&!home()))return stop();
     const t=(now-start)/1000;
     if(t>=(reduced?4:11))return stop();
     if(W!==host.clientWidth||H!==host.clientHeight){
       W=host.clientWidth;H=host.clientHeight;scale=Math.min(2,devicePixelRatio||1);
       canvas.width=W*scale;canvas.height=H*scale;ctx.setTransform(scale,0,0,scale,0,0);ctx.lineCap="round"
     }
     const fade=reduced?1:1-ease(clamp((t-6.95)/.97));
     sky.style.opacity=brand.style.opacity=fade;
     if(!reduced)sky.style.transform="scale(1.28) translate("+8*Math.sin(t*1.2)+"%,"+6*Math.cos(t*1.3)+"%)";
     const enter=reduced?1:ease(clamp((t-4.18)/.67));
     story.style.opacity=enter*fade;
     story.style.transform="translateY("+((1-enter)*44)+"px) scale("+(.92+.08*enter)+")";
     if(!reduced){
       if(t>.4&&audio?.state!=="running")sound.setAttribute("aria-pressed","false");
       if(t>.45&&t<1.45&&!spoken&&audio?.state==="running"){spoken=true;sound.setAttribute("aria-pressed","true");speak()}
       if(t>=7.9)release();
       ctx.clearRect(0,0,W,H);
       if(fade>0){
         ctx.fillStyle="#fff";
         for(const [x,y,k] of stars){
           ctx.globalAlpha=fade*(.46+.34*Math.sin(t*3+x*100));
           ctx.beginPath();ctx.arc(x*W,((y+1-t*(.012+.032*k))%1)*H,.45+1.45*k,0,Math.PI*2);ctx.fill()
         }
         ctx.globalAlpha=1
       }
       sparks(t);digits(t,false);digits(t,true)
     }
     frame=requestAnimationFrame(paint)
   }
   return ()=>{
     document.body.appendChild(host);skip.focus({preventScroll:true});
     document.addEventListener("keydown",key);document.addEventListener("visibilitychange",visibility);
     window.addEventListener("pagehide",stop);
     start=performance.now();guard=setTimeout(stop,12500);
     if(!reduced){enable();if(audio?.state!=="running")sound.setAttribute("aria-pressed","false")}
     else sound.style.visibility="hidden";
     frame=requestAnimationFrame(paint)
   }
 }
 window.drexYear27=launch;
 launch(current())
})();
