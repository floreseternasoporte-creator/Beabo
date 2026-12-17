# Generar foto de perfil / portada con IA — Drex

En Foto de perfil y en Portada aparece «Generar con IA»: el usuario
describe la foto, la app muestra un círculo cristalino con porcentaje,
y al terminar puede usarla, generar otra o cambiar la descripción.

## Cómo funciona

1. El cliente llama a `DrexCloud.support.aiImageStatus()` /
   `aiImageGenerate(prompt, kind)` → `POST /ai/image/status` y
   `POST /ai/image` en esta Lambda, con el ID token de Cognito.
2. La Lambda llama a Gemini (`gemini-2.5-flash-image`, Google AI
   Studio) con la clave de la variable de entorno `GEMINI_API_KEY`.
   La clave **nunca** está en el cliente ni en el repo.
3. Límite: **2 imágenes cada 4 días por usuario**, contado en el
   servidor (ítem `aiimg#<sub>` en la tabla de tickets) solo cuando
   la generación sale bien. Al pasarse devuelve 429
   `ai_image_limit` con la fecha en que podrá generar otra.
4. Sin `GEMINI_API_KEY` devuelve 503 `ai_image_not_configured` y la
   app avisa que todavía no está activado.

## Activación (consola de AWS)

1. Lambda → Functions → `drex-support` → Code → Upload from →
   .zip file → sube `drex-support.zip` (esta carpeta). Deploy.
2. Configuration → Environment variables → añade `GEMINI_API_KEY`
   con la clave de Google AI Studio. Save.
3. Configuration → General configuration → Timeout: déjalo en
   **1 minuto** o más (generar la imagen puede tardar 10-30 s).
4. Verificar:
   `curl https://bdizwlwy6hq3o4wqgk47sb33ly0iouwi.lambda-url.us-east-1.on.aws/health`
   debe devolver `"geminiImage":true`.
5. Prueba real: Drex → Editar perfil → foto → Generar con IA →
   describe algo → Comenzar → Usar esta foto.

## Costo

Gemini 2.5 Flash Image cuesta unos $0.039 por imagen fuera del
nivel gratuito de AI Studio. Con el límite de 2 cada 4 días, el
gasto máximo por usuario es de unas 15 imágenes al mes.
