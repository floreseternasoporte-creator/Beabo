const SAMPLE="R0lGODlhHgAeAIEAAEnQvwAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAKAAAACwAAAAAHgAeAAAIMgABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTngwIACH5BAEoAAEALAAAAAAeAB4AgYEi3QAAAAAAAAAAAAgyAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWLGDNq3Mixo8ePIEOKHEmypMmTKFOeDAgAOw==";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const {join}=require("node:path"),{webcrypto}=require("node:crypto");
const src=fs.readFileSync(join(__dirname,"../index.html"),"utf8");
const extract=(a,b)=>{const i=src.indexOf(a),j=src.indexOf(b,i+1);assert(i>=0&&j>i,a);return src.slice(i,j)};
const original=Buffer.from(SAMPLE,"base64");
const genuine=new File([original],"animacion.gif",{type:"application/octet-stream"});
const photo=new File([new Uint8Array([255,216,255,12])],"foto.jpg",{type:"image/jpeg"});
const transcode=new File([photo],"foto.gif",{type:"image/jpeg"});
const warnings=[],imageFiles=[],photoInput={value:"selected"},stored=new Map();
const mock={
  console,URL,Date,Math,Uint8Array,crypto:webcrypto,setTimeout,clearTimeout,
  document:{getElementById:id=>id==="chat-photo-input"?photoInput:null},
  currentChatRoomId:"demo",chatPhotoAttachments:[],chatFileAttachments:[],
  DrexCloud:{auth:()=>({currentUser:{uid:"owner"}}),database:()=>({ref:path=>({
    set(v){stored.set(path,v);return Promise.resolve()},once(){
      const obj=Object.fromEntries([...stored].filter(([k])=>k.startsWith(path+"/")).map(([k,v])=>[k.slice(path.length+1),v]));
      return Promise.resolve({val:()=>obj});
    },remove(){return Promise.resolve()}
  })})},
  _renderChatPhotoThumbnails(){},_renderChatFileAttachments(){},updateChatToolbarMode(){},_revokeChatPhotoLocalUrl(){},escapeHtml:s=>s,
  escapeInlineSingleQuote:s=>s,showMiniToast:s=>warnings.push(s),appT:s=>s,
  processImageFile:async file=>{imageFiles.push(file.name);return "data:image/jpeg;base64,cGhvdG8="},
  readFileAsDataURL:async (file,mime)=>"data:"+mime+";base64,"+Buffer.from(await file.arrayBuffer()).toString("base64"),
  _chatFileQueueRunning:false, _chatFileMetaCache:{}, _chatFileDataUrlCache:{},_chatFileDataUrlCacheChunks:{},_chatFileDataUrlCacheOrder:[],_chatFileDataUrlPending:{},
  _CHAT_FILE_DATAURL_CACHE_MAX:4,CHAT_FILE_UPLOAD_CONCURRENCY:2,CHAT_FILE_CHUNK_CHARS:100
};
vm.createContext(mock);
vm.runInContext(extract("function processImageFilesLimited(","const VIDEO_POSTS_MAX_DURATION_S")+extract("const DREX_CHAT_GIF_MAX_BYTES=","function clearChatPhotoAttachment(")+extract("async function _pumpChatFileUploadQueue(","async function downloadChatFile(")+extract("let _drexChatGifObserver;","async function _groupAdminsOnlyBlocks("),mock);
(async()=>{
 assert(await mock.drexChatFileIsGif(genuine));
 await mock.handleChatPhotoAttachment({target:{files:[genuine,photo,transcode]}});
 for(let i=0;mock._chatFileQueueRunning&&i<30;i++)await new Promise(r=>setTimeout(r,1));
 assert.equal(photoInput.value,"");
 assert.deepEqual(imageFiles,["foto.jpg"]);
 assert.equal(mock.chatPhotoAttachments.length,1);
 assert.equal(mock.chatFileAttachments.length,1);
 assert.match(warnings[0],/GIF original/);
 const entry=mock.chatFileAttachments[0];
 assert.equal(entry.mime,"image/gif");
 assert(entry.chunks>2,"the real GIF traverses the chunk writer");
 const meta={fileId:entry.fileId,name:entry.name,size:entry.size,mime:entry.mime,chunks:entry.chunks};
 const card=mock._renderChatFileCardHtml(meta,true,"m");
 assert.match(card,/data-drex-chat-gif=/);
 const image={hidden:true,removeAttribute(){},set src(s){this.data=s;this.onload()}};
 const button={hidden:false};
 const bubble={isConnected:true,dataset:{drexChatGif:entry.fileId},querySelector:s=>s==="img"?image:button};
 await mock.drexLoadInlineChatGif(bubble);
 assert.equal(bubble.dataset.gifState,"ready");
 assert.equal(image.hidden,false);
 assert.equal(button.hidden,true);
 assert.deepEqual(Buffer.from(image.data.split(",")[1],"base64"),original,"both original frames and loop bytes are preserved");
 const oversized=new File([original,new Uint8Array(10*1024*1024)],"grande.gif",{type:"image/gif"});
 await mock.handleChatPhotoAttachment({target:{files:[oversized]}});
 assert.match(warnings.at(-1),/10 MB/);
 assert.equal(mock.chatFileAttachments.length,1);
 let release;
 const slowFile={name:"lento.gif",slice(){return{arrayBuffer:()=>new Promise(r=>release=r)}}};
 // Read the original header even when the file does not declare a MIME type.
 const detect=mock.drexChatFileIsGif(slowFile);
 assert.equal(typeof release,"function");release(original.subarray(0,6));assert(await detect);
 assert.match(src,/chatViewOnceActive&&pendingFiles\.some\(f=>f\.mime==="image\/gif"\)/);
 assert.match(src,/!msg\.viewOnce&&msg\.files&&msg\.files\.length/);
 assert.match(src,/currentChatRoomId===room&&DrexCloud\.auth\(\)\.currentUser\?\.uid===uid/);
 for(const [,attrs,code] of src.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g))
  if(!/\bsrc=|type="(?:module|application\/[^"]+)"/.test(attrs))new vm.Script(code);
 console.log("GIF de Galería: marcos intactos desde la selección hasta el chat; fotos, tamaños y privacidad comprobados.");
})().catch(e=>{console.error(e);process.exitCode=1});

