# drex-python-core — núcleo Python de servidor de Drex

Lo visual de Drex sigue en JavaScript (el navegador y el teléfono no
ejecutan Python). Esto es lo que obligatoriamente debe vivir en el
servidor, como hace Meta: integridad, tendencias, búsqueda de personas
y estadísticas. Una sola Lambda Python 3.12, solo boto3 del runtime +
stdlib, sin dependencias.

## Funciones (POST JSON a la Function URL)

Todas exigen `accessToken` de Cognito (el cliente lo obtiene con
`DrexCloud.auth().getAccessToken()`); se valida con Cognito `GetUser`,
mismo patrón que `lambda-drex-data-export`. Sin token válido: `401`.

### 1. `integrity_check` — anti-spam antes de publicar
```json
{"action":"integrity_check","accessToken":"…","text":"…","kind":"post"}
→ {"score":0-100,"decision":"allow|review|block","reasons":["many_links",…]}
```
Puntúa enlaces/menciones/hashtags en masa, caracteres repetidos,
mayúsculas gritadas, patrones de estafa obvios ES/EN (frases, no
palabras sueltas) y texto duplicado por huella normalizada del propio
usuario (24 h, guardada en `pythonCore/integrity/<uid>/<hash>`).
Solo bloquea lo flagrante (`score ≥ 70`). El cliente falla abierto:
si el servidor no responde, se publica igual que hoy.

### 2. `trends` — tendencias reales
```json
{"action":"trends","accessToken":"…","limit":10}
→ {"trends":[{"tag":"…","count":3,"score":1.87}],"cached":false}
```
Hashtags de posts públicos reales de las últimas 48 h
(`communityNotes`, hojas `content`/`timestamp`/`audience/id`), con
decaimiento temporal (vida media 12 h) y mínimo 2 publicaciones.
Excluye grupos y audiencia no pública. Caché en Dynamo
(`pythonCore/trendsCache`, TTL lógico 10 min) para no escanear en cada
petición. Sin posts con hashtags: lista vacía, nada inventado.

### 3. `search_suggest` — sugerencias de personas
```json
{"action":"search_suggest","accessToken":"…","q":"dare","limit":10}
→ {"people":[{"uid":"…","username":"…","displayName":"…","avatar":"https://…","verified":true}]}
```
Prefijo + subcadena + fuzzy (`difflib`) sobre el índice real
`usernames`. Solo campos públicos (`displayName`/`name`,
`profileImage`/`photoURL` si es URL http(s) corta, `verified`).
Nunca emails ni datos privados. No se sugiere a uno mismo.

### 4. `insights_me` — estadísticas del creador
```json
{"action":"insights_me","accessToken":"…"}
→ {"insights":{"posts":12,"postsLast30d":3,"followers":40,"following":18,
   "upvotesReceived":…,"downvotesReceived":…,"commentsReceived":…,
   "ecosReceived":…,"viewsReceived":…,"topPost":{…}}}
```
Solo datos reales del usuario del token: índice `notesByAuthor`,
contadores guardados en cada post (`upvotes`, `commentsCount`,
`ecosCount`, `viewCount`) y hojas `followers`/`following`. Si un campo
no existe en el esquema, se omite. Agrega los 100 posts más recientes;
si hay más, marca `truncated:true` y `aggregatedPosts`.

Rate limit por usuario/minuto (integridad 30, tendencias 30, personas
60, insights 20) y por IP (180), ventana fija atómica en
`ratelimit/pycore-*`, fail-open ante errores de BD.
CORS restringido a los orígenes oficiales de Drex.

## Variables de entorno
| Variable | Default | Qué es |
|---|---|---|
| `DREX_TABLE` | `drex-kv` | Tabla DynamoDB |
| `CORS_ORIGINS` | orígenes oficiales | Lista separada por comas |

## IAM mínimo exacto (rol de la Lambda)
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:Query",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem"
      ],
      "Resource": "arn:aws:dynamodb:us-east-1:002493750027:table/drex-kv"
    }
  ]
}
```
Cognito `GetUser` con el access token del usuario es API pública: no
necesita permiso IAM. Los logs van con la política básica de ejecución
de Lambda (`AWSLambdaBasicExecutionRole`).

## Despliegue en AWS (cuando Darel lo apruebe; aún NO desplegado)
1. Lambda → Create function → Author from scratch:
   nombre `drex-python-core`, runtime **Python 3.12**, arquitectura x86_64.
2. Rol: crear rol nuevo con `AWSLambdaBasicExecutionRole` y añadir la
   política en línea de arriba.
3. Code → Upload from → .zip file: `drex-python-core.zip`
   (contiene `lambda_function.py` en la raíz).
   Handler: `lambda_function.lambda_handler`. Timeout: **30 s**
   (insights/trends leen varias hojas). Memoria: 256 MB.
4. Configuration → Environment variables: `DREX_TABLE=drex-kv`
   (opcional, es el default).
5. Configuration → Function URL → Create: Auth type **NONE**
   (la función valida el token por sí misma). CORS de la Function URL:
   no configurar; el código emite las cabeceras.
6. Copiar la Function URL y ponerla en el cliente
   (`DREX_PYTHON_CORE_URL` en el parche preparado, ver
   `../client/CLIENT-INTEGRATION.md`), publicar el cliente con su
   sello `DREX_BUILD` + `version.json` + copia exacta en `404.html`.

## Tests
```bash
python3 ~/workspace/drex-python-core/tests/test_lambda.py
# OK auth / integrity allow-review-block / duplicado / trends+cache /
# search_suggest / insights / rate limit → ALL_TESTS_OK
```
DynamoDB y Cognito falsos con valores tipados como el cliente real.

## Riesgos y límites honestos
- Tendencias escanea hasta 6.000 hojas recientes de `communityNotes`
  al recalcular (cada 10 min como máximo gracias a la caché); con
  mucho volumen habrá que crear un índice por fecha. Hoy es suficiente
  y acotado.
- `search_suggest` lee hasta 3.000 usernames por petición (con rate
  limit); si Drex crece a decenas de miles, tocará índice por prefijo
  + caché. Busca solo por username, no por nombre visible.
- Insights depende del índice `notesByAuthor` (posts viejos sin índice
  no cuentan) y de contadores guardados (`commentsCount` etc.).
- La huella anti-duplicado es por usuario: no detecta spam coordinado
  entre cuentas distintas. Es v1, como la de Meta al principio.
- `review` hoy no bloquea ni encola moderación: es señal para el
  cliente/futuro panel. Solo `block` detiene la publicación.
