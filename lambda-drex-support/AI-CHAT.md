# Asistente de soporte con IA "Baro" — Drex v1.5.28

Chat de soporte con IA dentro de Soporte (vista `help-ai` en `index.html`):
animación de bienvenida estilo Drex Wrapped 2026 ("Welcome, To Support
by AI Baro", texto cristalino), mensajes automáticos de Baro, indicador
de "escribiendo…", y escalado automático a un caso real con el equipo
cuando el usuario pide un agente o que lo transfieran (el equipo
responde en un máximo de 6 horas y su respuesta aparece también en el
chat, en vivo).

## Cómo responde Baro

1. El cliente llama a `DrexCloud.support.aiChat()` → `POST /support/ai/chat`
   en esta Lambda, con el ID token de Cognito (igual que los casos).
2. La Lambda llama a Groq (`https://api.groq.com/openai/v1/chat/completions`,
   modelo `openai/gpt-oss-120b`, el gratuito vigente; `llama-3.3-70b-versatile`
   fue retirado del tier gratuito). La clave **nunca** está en el cliente.
3. Si no hay clave, Groq falla o responde 429, la Lambda devuelve
   `{reply: null, fallback: true}` y el cliente responde con su base
   local de respuestas (cuenta, contraseña, Drex+, publicaciones,
   verificación, eliminar cuenta). El escalado a un agente **no**
   depende de Groq: se detecta en el servidor y en el cliente.

## Despliegue (consola de AWS, como las demás Lambdas)

1. Lambda → Functions → función `drex-support` (Function URL
   `https://bdizwlwy6hq3o4wqgk47sb33ly0iouwi.lambda-url.us-east-1.on.aws/`).
2. Code → Upload from → .zip file → sube `drex-support.zip` (esta
   carpeta). Deploy.
3. Configuration → Environment variables → añade `GROQ_API_KEY` con
   la misma clave gratuita de Groq que ya usa la Lambda
   `drex-moderation` (y `GROQ_MODEL` solo si se quiere otro modelo).
   Save. La función se actualiza sola.
4. Verificar:
   `curl https://bdizwlwy6hq3o4wqgk47sb33ly0iouwi.lambda-url.us-east-1.on.aws/health`
   debe devolver `"groq":true` y `"model":"openai/gpt-oss-120b"`.
5. Prueba real: abre Drex → Soporte → Asistente de soporte, espera
   la animación y pregunta algo; luego escribe "conéctame con un
   agente" y comprueba que se crea el caso (Mis solicitudes) con
   `source: "ai-baro"`.

Sin este paso, el chat ya funciona en vivo con la base local de
respuestas y el escalado a casos reales (eso usa la Lambda ya
desplegada); solo las respuestas generadas por Groq esperan a la
clave.

## Pruebas locales

```bash
node --check index.js
```

El harness de pruebas (JWT RS256 firmado + Groq simulado) y el smoke
test del cliente en jsdom están en `/tmp/ai-check/` (no se publican):
`test-lambda.js` (13 casos) y `test-client.js` (24 casos).
