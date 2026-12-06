# Backend de doblaje Drex

Backend AWS nuevo en esta carpeta, con integración de cliente en `drex-dubbing.js`. **Aún no está desplegado ni activado**: hay que crear los recursos manualmente y configurar `window.DREX_DUBBING_API_URL` en la carga de la app con la Function URL que entregue CloudFormation.

## Flujo y contrato HTTP

Todas las llamadas públicas son `POST` con `Authorization: Bearer <Cognito access token>` y JSON. La identidad se obtiene llamando a Cognito `GetUser` y leyendo el atributo `sub` de `UserAttributes`; se ignoran los UID del body. La Function URL es `AuthType: NONE`, por lo que el Bearer se valida en la Lambda y CORS limita los orígenes de navegador configurados. El template incluye los permisos de recurso `lambda:InvokeFunctionUrl` y `lambda:InvokeFunction`; este último queda limitado a invocaciones hechas mediante la Function URL con `InvokedViaFunctionUrl: true`, según la [documentación de Lambda](https://docs.aws.amazon.com/lambda/latest/dg/urls-auth.html).

Solicitud idempotente:

```json
{"action":"request","noteId":"id-de-la-nota","languages":["es","pt","zh"]}
```

Idiomas admitidos: `es`, `pt`, `zh`, `fr`, `en`; `languages` debe incluir entre uno y cinco códigos únicos. Se mantiene compatibilidad con el campo singular `language`. La nota debe existir en `communityNotes/<noteId>`, tener `authorId` igual al `sub` autenticado y disponer de al menos un chunk válido en `noteVideos/<noteId>/chunk_00000...`. `noteId` solo admite `[A-Za-z0-9_-]` (1–80 caracteres). Una solicitud para los mismos idiomas activos es idempotente; un conjunto distinto espera a que termine el trabajo de esa nota.

Consulta de pista:

```json
{"action":"track-url","noteId":"id-de-la-nota","language":"es"}
```

Devuelve una URL S3 GET firmada por 15 minutos únicamente si el post es del autor, público, de seguidores con relación comprobable, o privado del propio autor, y existe la pista marcada `ready`. Los posts de grupo/audiencia no verificable se deniegan. El objeto nunca se vuelve público. Seguidores se verifican con `followers/<authorId>/<viewerId>`.

### Estado DynamoDB y trabajo asíncrono

La tabla es `drex-kv`, con `pk` como colección, `sk` como resto de la ruta y `v` como **string JSON serializado**. Los posts que el adaptador de DrexCloud guarda en hojas se reconstruyen por prefijo para comprobar autoría/audiencia. El backend es el único escritor del documento completo en `communityNotes/<noteId>/video/dubbing` (pk `communityNotes`, sk `<noteId>/video/dubbing`); la UI lo lee, pero no escribe hijos `status` que puedan reemplazar ese documento. Las notificaciones usan `notifications/<owner>/<notificationId>` y se emiten una vez al finalizar el lote.

Step Functions Standard ejecuta `prepare → Wait/Choice(check) → Map(generate/publish por idioma) → complete`; así cada video se sube y transcribe una sola vez por lote, y las pistas se generan en paralelo limitado a dos idiomas. Los errores de un idioma se registran sin impedir que las demás pistas se publiquen; al final se notifica al creador si todas, algunas o ninguna quedaron listas. `prepare` consulta los chunks, recompone el MP4, sube la fuente privada y arranca Transcribe. `check` consulta el estado sin bloquear una invocación. Cada `generate` traduce segmentos y sintetiza voz Polly (`Lucia`, `Camila`, `Zhiyu`, `Lea`, `Joanna`), construyendo una pista WAV PCM mono de 16 kHz con pausas aproximadas. `publish` vuelve a comprobar autoría y deja metadatos en DynamoDB; el objeto S3 permanece privado y la app recibe una URL firmada temporal.

Se asume que cada valor `v` de `noteVideos` contiene base64 JSON (o un objeto JSON con `base64`, `data`, `chunk`, `body` o `value`). La implementación exige índices `chunk_00000...` contiguos y soporta hasta 256 MiB de fuente (configurable). Los medios de entrada son MP4; los chunks se almacenan concatenados en orden lexical.

## Archivos

- `lambda_function.py`: API Function URL y operaciones internas de Step Functions; solo boto3/runtime y biblioteca estándar.
- `template.yaml`: recursos CloudFormation (bucket privado cifrado, lifecycle, Lambda Python 3.12/timeout 900, Function URL/CORS, roles IAM y Step Functions Standard).
- `build-zip.sh`: crea el ZIP Lambda sin incluir pruebas.
- `tests/test_dubbing.py`: pruebas unitarias con clientes falsos.

## Pruebas locales y empaquetado

Desde esta carpeta:

```bash
python3 -m unittest discover -s tests -v
python3 -m py_compile lambda_function.py
./build-zip.sh
```

Las pruebas no necesitan credenciales AWS ni llaman a servicios reales. Para una comprobación completa con AWS hace falta una cuenta de prueba, Cognito y `drex-kv` con los datos de vídeo reales.

## Worker local offline (experimental)

`local_worker.py` procesa un archivo de vídeo que ya exista en el equipo y genera WAV PCM mono de 16 kHz para `en`, `es`, `pt`, `zh` y `fr`, además de `manifest.json`. Usa los snapshots locales de Faster-Whisper small, MADLAD-400 3B y Qwen3-TTS Base 0.6B; si falta un peso, falla sin descargarlo. El runner fuerza el modo offline y no contiene llamadas AWS, HTTP ni a la cola de Drex.

Ejecuta desde el entorno Python que ya tenga instalados Faster-Whisper, Transformers, PyTorch, Qwen3-TTS, NumPy, SciPy y SoundFile, junto con `ffmpeg`:

```bash
python lambda-drex-dubbing/local_worker.py video-local.mp4 \
  --cache-dir "$HF_HUB_CACHE" \
  --languages en es pt zh fr \
  --output-dir /tmp/drex-local-dubbing-test
```

Las pruebas de contrato que no cargan modelos pueden ejecutarse con `python3 -m unittest discover -s lambda-drex-dubbing/tests -p 'test_local_worker.py' -v`; la prueba real requiere los modelos ya cacheados y puede tardar en CPU.

**Límite conocido:** este worker es una prueba local manual, no una integración de producción. No escucha la cola de publicaciones, no escribe estados en Drex, no sube pistas ni notifica usuarios. El flujo web actual entrega videos/estados a Lambda y Step Functions, y usa S3/DynamoDB y servicios AWS; conectarlo con el worker local requeriría una cola/servicio persistente accesible y cambios de integración, que no se hacen en esta rama.

## Despliegue manual (no ejecutado)

Requisitos: AWS CLI configurado, permiso para CloudFormation/IAM, un bucket de artefactos existente y la tabla `drex-kv` existente en la misma región. Revisa primero `CorsOrigins`, `DrexTableName` y `CognitoUserPoolId`. Este template crea nombres de función/state machine derivados del stack y un bucket S3 privado propio.

```bash
cd lambda-drex-dubbing
./build-zip.sh
aws s3 cp dist/drex-dubbing.zip s3://MI-BUCKET-ARTEFACTOS/drex-dubbing/lambda-drex-dubbing.zip
aws cloudformation deploy \
  --template-file template.yaml \
  --stack-name drex-dubbing \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides \
    DrexTableName=drex-kv \
    CognitoUserPoolId=us-east-1_kDSYEBsnY \
    CorsOrigins=https://getdrex.com,https://www.getdrex.com \
    CodeS3Bucket=MI-BUCKET-ARTEFACTOS \
    CodeS3Key=drex-dubbing/lambda-drex-dubbing.zip
aws cloudformation describe-stacks --stack-name drex-dubbing \
  --query 'Stacks[0].Outputs'
```

El despliegue no se ejecutó en esta tarea. Antes de producción, validar especialmente: contenido real de `noteVideos` y su `v` serializado, audiencia/seguidores, política bucket↔Transcribe, límites por tamaño/idioma, duración y sincronización, permisos `dynamodb:LeadingKeys`, `CorsOrigins` y la URL que se configurará como `window.DREX_DUBBING_API_URL`. El permiso `polly:SynthesizeSpeech` usa `Resource: '*'` solo para esa acción porque Polly no admite limitar por ARN de voz estándar; consulta la [referencia de permisos de Polly](https://docs.aws.amazon.com/polly/latest/dg/api-permissions-reference.html). Las reglas eliminan fuente temporal y transcripciones tras 1 día; las pistas publicadas no caducan automáticamente para no dejar metadatos `ready` apuntando a objetos borrados. El almacenamiento de audio genera cargos variables.

## Coste y límites

El coste es **variable por uso y región**: Amazon Transcribe cobra por duración de audio procesada; Amazon Translate por caracteres; Amazon Polly por caracteres sintetizados; además hay invocaciones/tiempo de Lambda, transiciones Step Functions, lecturas/escrituras DynamoDB y almacenamiento/solicitudes S3. Los importes efectivos dependen de duración del vídeo, idioma, volumen de texto, número de reintentos y precios AWS vigentes; no se presupone ni garantiza un coste fijo. Usa AWS Pricing Calculator y presupuestos/alertas antes de activar el endpoint.

La Lambda tiene timeout máximo configurado de 900 segundos; la espera de Transcribe ocurre en Step Functions y cada idioma se procesa en una invocación separada del Map. La configuración de CORS no sustituye autenticación ni autorización. Errores públicos son genéricos y la URL firmada es temporal.
