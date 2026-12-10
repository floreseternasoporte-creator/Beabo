# Monetización en Drex — regla de elegibilidad y contrato del libro de regalos

Documento de trabajo para la pista 2 (Ajustes → Monetización). El prototipo
anterior (`5fb9e00`, `docs/post-gifts-monetization.md`) usaba cuentas ficticias
y un adaptador sandbox; este documento lo sustituye por lectura real del
código vivo (HEAD `33243a0`, v1.5.18) y define el contrato que la pista 3
(regalos en publicaciones) debe cumplir al escribir el libro.

## 1. Regla de elegibilidad elegida (v1, provisional, solo cliente)

La monetización tiene cuatro estados por usuario:

| Estado | Condición |
|---|---|
| `unavailable` (no disponible) | Sin sesión, o cuenta bloqueada/desactivada. |
| `ineligible` (no elegible) | Sesión activa y cuenta en buen estado, pero falta correo verificado o identidad verificada (Drex Verify). |
| `eligible` (elegible) | Pasa todas las comprobaciones y aún no activó. |
| `active` (activo) | Elegible y con la activación guardada (`users/<uid>/monetization.active === true`). |

La activación es un opt-in explícito con confirmación en dos pasos. Si una
cuenta activa pierde la elegibilidad (p. ej. se retira la verificación), el
estado vuelve a `ineligible` y la marca de activación se ignora hasta que
vuelva a ser elegible. La activación es idempotente: activar dos veces no
escribe dos veces.

### Señales reales usadas

| Señal | Fuente en el código vivo | Cómo se usa |
|---|---|---|
| Sesión | `DrexCloud.auth().currentUser` (`drex-cloud.js`, `makeCurrentUser`) | `uid` presente. Sin sesión → `unavailable`. |
| Correo verificado | `currentUser.emailVerified` (atributo Cognito `email_verified`) | Obligatorio. Sin él → `ineligible`. |
| Cuenta activa | Perfil `users/<uid>` (`accountStatus`, `modDeactivation`, `blocked`/`blockedUntil`); misma lógica que `drexIsDeactivatedAccountData` / `drexIsUnavailableAccountData` en `index.html` | `accountStatus` `deactivated` o `pending_deletion`, desactivación temporal vigente, o bloqueo vigente → `unavailable`. |
| Identidad verificada (Drex Verify) | Perfil `users/<uid>/verified` (booleano o `"true"`, misma lectura que `isTruthyVerified`) con respaldo en el índice `verifiedUsers/<uid>` (`{at, by}`) | Obligatorio. Sin ella → `ineligible`. |
| Activación guardada | `users/<uid>/monetization` = `{active, activatedAt, deactivatedAt, updatedAt}` (escritura de cliente, mismo patrón que `users/<uid>/isPrivate`) | Solo cuenta si la cuenta es elegible. |

Drex Verify es la señal fuerte: el flujo Didit exige 18+, liveness y face
match (ver `MEMORY.md`, 2026-11-25). Por eso la edad queda probada por la
verificación de identidad y no se exige una segunda comprobación de edad.

### Señales investigadas y NO usadas como puerta

| Señal | Qué se encontró | Decisión |
|---|---|---|
| Antigüedad de la cuenta | No hay `createdAt` en el perfil visible por el cliente (`users/<uid>`) ni en `currentUser` (Cognito no expone la fecha de creación). | No se puede comprobar desde el cliente. No es puerta. El servidor deberá fijar el mínimo si lo quiere. |
| Seguidores | Existe `users/<uid>/followersCount` (número, se lee en el perfil). | No hay umbral decidido por el producto. Se muestra como dato, no es puerta. |
| Fecha de nacimiento | Existe `users/<uid>/birthday` (`"YYYY-MM-DD"`), pero es autodeclarada y editable en Ajustes → Cuenta. | No es prueba de edad. Se usa solo como dato informativo; la edad probada es la de Drex Verify. |
| Drex Plus / saldo de Monedas | Plus y Monedas son pagos/consumo, no elegibilidad de creador. | No es puerta. |

## 2. Ganancias: lectura desde el libro (contrato compartido con la pista 3)

No hay datos de ejemplo en ningún sitio: sin regalos confirmados, las
ganancias son 0. La lectura es solo cliente y solo estimada.

### Escritura (pista 3, al confirmar cada envío de regalo)

Por cada envío confirmado, la pista 3 escribe el MISMO recibo en dos rutas
(idempotente por `requestId`: reintentar el mismo envío no crea un segundo
recibo):

- `postGiftReceipts/<receiptId>` — registro canónico por id.
- `postGiftReceiptsByAuthor/<authorUid>/<receiptId>` — mismo recibo, para
  leer las ganancias de un creador sin consultas.

Forma del recibo:

```json
{
  "id": "recibo-uuid",
  "requestId": "uuid-de-idempotencia-del-envio",
  "postId": "id-de-la-publicacion",
  "giftId": "chisporbita",
  "giftName": "Chispórbita",
  "priceCoins": 20,
  "creatorShareCoins": 10,
  "drexShareCoins": 10,
  "senderId": "uid-del-que-envia",
  "authorId": "uid-del-creador",
  "status": "confirmed",
  "createdAt": 1765248000000
}
```

Reparto: `creatorShareCoins = floor(priceCoins / 2)` y
`drexShareCoins = priceCoins - creatorShareCoins`. Los precios del catálogo
(20, 60, 120, 240, 500, 1000) son pares, así que el reparto es exacto; con un
precio impar, la moneda sobrante es para Drex. `status` solo admite
`"confirmed"` como contable; `"refunded"` y `"reversed"` se excluyen de las
sumas. `createdAt` es milisegundos desde epoch (UTC).

### Lectura (pista 2, `drex-monetization.js`)

- Una lectura `DrexCloud.database().ref("postGiftReceiptsByAuthor/" + uid).once("value")`.
- Se suman los `creatorShareCoins` de los recibos con `status === "confirmed"`,
  `authorId` igual al uid leído y forma válida. Si falta `creatorShareCoins`
  pero `priceCoins` es válido, se deriva con el reparto 50/50. Los recibos
  mal formados o de otro autor se ignoran y se cuentan aparte.
- Si la ruta no existe o la lectura falla, el panel muestra error con
  reintento; nunca se inventan cifras. Sin recibos, las ganancias son 0.
- Tres cifras separadas, siempre en Monedas Drex (nunca dólares):
  - **Estimadas**: suma de la parte del creador de todos los recibos
    confirmados. Puede cambiar (reembolsos, reversiones).
  - **Pendientes**: igual a las estimadas. Nada está liquidado ni es
    retirable aún, así que todo lo estimado sigue pendiente.
  - **Disponible**: siempre 0, etiquetado "Aún no retirable".
- La fecha y hora de la lectura se muestran junto a las cifras
  ("Actualizado: …").

## 3. Honestidad sobre el dinero

- La UI etiqueta las cifras como "Estimado" y "Aún no retirable". No hay
  cobros con tarjeta, no hay retiros, no hay conversión a dólares ni a
  ninguna moneda real. Los paquetes de Monedas se venden a tasas distintas,
  así que estimar dólares desde el catálogo sería falso.
- El módulo no toca Stripe, no pide datos bancarios ni fiscales y no promete
  pagos. La activación solo permite recibir regalos en publicaciones.

## 4. Qué falta para cobros y retiros reales (no implementado)

- Libro transaccional en el servidor (DynamoDB/Lambda): la escritura de
  recibos y la activación no pueden quedar en manos del cliente; hoy
  cualquiera podría escribir su propio `monetization.active` o recibos.
- Alta de creadores en el servidor con verificación de identidad, edad y
  residencia; la elegibilidad de cliente es provisional y debe confirmarla
  el servidor antes de cualquier pago.
- Política decidida: edad mínima, antigüedad mínima de cuenta, mínimo de
  seguidores, países admitidos, quién asume comisiones e impuestos, y si el
  50/50 se calcula sobre importe bruto o neto.
- Desembolsos: Stripe Connect (o equivalente) con verificación, cuentas
  bancarias, calendario de pagos, ventana de liquidación (para separar
  estimado / pendiente / disponible de verdad), fraude, reembolsos y
  devoluciones.
- Separar crédito promocional de crédito respaldado por pagos reales.
- Revisión por canal de la facturación de bienes digitales y regalos: Apple
  App Review 3.1 y política de pagos de Google Play. En Google Play, el
  reparto 50/50 NO cumple la excepción de propinas, que exige que el 100%
  vaya al creador; el modelo de reparto debe cambiar o excluirse en Android
  según lo que decida el producto.
- Conciliación y auditoría: saldos no negativos, reversiones, registro de
  cada cambio de estado.

## 5. Integración en `index.html` (la hace el coordinador)

Ver las instrucciones exactas al final de `drex-monetization.js`
(comentario `INTEGRACIÓN`) y en el informe de entrega de la pista 2:
etiqueta `<script>` con `defer`, fila "Monetización" en Ajustes antes de la
tarjeta de pagos, y `"monetization-settings-view"` en
`closeAllSettingsSubViews()`. La vista se crea sola al abrirse; no hace
falta pegar su HTML.
