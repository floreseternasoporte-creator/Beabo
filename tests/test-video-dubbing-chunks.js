const assert = require("assert");
const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const start = html.indexOf("function splitDataUrlIntoChunks(");
const end = html.indexOf("function writeVideoChunksToDb(", start);
assert(start >= 0 && end > start, "No se encontró el helper de chunks de video");
const helperSource = html.slice(start, end);
const splitDataUrlIntoChunks = new Function(
  "VIDEO_POSTS_CHUNK_CHARS",
  `${helperSource}; return splitDataUrlIntoChunks;`
)(300 * 1024);

const original = Buffer.alloc(350000);
for (let i = 0; i < original.length; i += 1) original[i] = (i * 31) % 256;
const encoded = original.toString("base64");
const dataUrl = `data:video/mp4;base64,${encoded}`;
const parts = splitDataUrlIntoChunks(dataUrl);
assert(parts.length > 1, "El ejemplo debe cruzar el tamaño de chunk configurado");
assert(parts[0].startsWith("data:video/mp4;base64,"), "El primer chunk debe conservar el encabezado");
const payloadParts = parts.map((part, index) => index === 0 ? part.split(",", 2)[1] : part);
for (const part of payloadParts) {
  assert.strictEqual(part.length % 4, 0, "Cada fragmento base64 debe terminar en un límite de 4 caracteres");
}
for (const part of parts) {
  assert(part.length <= 300 * 1024, "Los chunks deben caber en el límite de almacenamiento actual");
}
assert.strictEqual(Buffer.from(payloadParts.join(""), "base64").compare(original), 0, "Los chunks deben reconstituir el video original byte por byte");

assert(html.includes("VIDEO_POSTS_ABS_MAX_BYTES=256*1024*1024"), "El cliente debe usar el máximo de 256 MiB");
assert(html.includes("file.size>256*1024*1024"), "La selección inicial también debe respetar 256 MiB");
assert(html.includes("máx. 256 MiB"), "La UI debe comunicar el máximo de backend");
assert(html.includes('set(obj,{rollbackOnFailure:true})'), "La escritura de video debe pedir rollback de claves parciales si falla");

const uploadStart = html.indexOf("async function drexUploadDraftMedia(");
const uploadEnd = html.indexOf("function processVideoFile(", uploadStart);
assert(uploadStart >= 0 && uploadEnd > uploadStart, "No se encontró el flujo de carga multimedia del borrador");
const uploadSource = html.slice(uploadStart, uploadEnd);
const chunkWriteAt = uploadSource.indexOf("await writeVideoChunksToDb(noteKey,chunks)");
const videoMetadataAt = uploadSource.indexOf("media.video={", chunkWriteAt);
assert(chunkWriteAt >= 0 && videoMetadataAt > chunkWriteAt, "La metadata del video no debe asignarse antes de completar todos los chunks");
assert(uploadSource.includes('catch(e=>{throw _vStage("subida",e)})'), "Los fallos de escritura deben seguir reportándose en la etapa de subida");

console.log("OK: chunks base64 alineados, reconstrucción íntegra, límite 256 MiB, rollback y metadata tras la escritura");
