# Monetización y regalos en publicaciones — Drex (reconstrucción 2026-12-10)

Sistema reconstruido limpio sobre 33243a0 (v1.5.18). No es el prototipo
revertido (commits 962ccc2..5fb9e00): se reutilizó su diseño y se sustituyó
el adaptador sandbox por lecturas reales de DrexCloud.

## Qué hace

1. **Ajustes → Monetización** (`drex-monetization.js`): las cuentas elegibles
   pueden activar la monetización. Al activarla ven su estimado de ganancias.
2. **Botón de regalo en cada post** (`drex-post-gifts.js`): visible solo si
   el autor tiene monetización activa y quien mira no es el autor. Al tocarlo
   sube una hoja inferior (~55vh) con el catálogo de regalos.
3. **Catálogo** (GIF en `assets/drex-gifts/<id>.gif`, PNG de respaldo):

   | Regalo | Precio | Creador (50%) | Drex (50%) |
   |---|---|---|---|
   | Chispórbita | 20 monedas | 10 | 10 |
   | Lunacoral | 60 monedas | 30 | 30 |
   | Cometaluz | 120 monedas | 60 | 60 |
   | Prismaleta | 240 monedas | 120 | 120 |
   | Coronova | 500 monedas | 250 | 250 |
   | Orbitabismo | 1000 monedas | 500 | 500 |

   Todos los precios son pares: el reparto 50/50 es exacto en monedas
   enteras. Con un precio impar futuro, el creador recibe el piso y Drex el
   resto (misma regla en ambos módulos).

## Elegibilidad (v1, ver `docs/monetization-eligibility.md`)

Sesión activa + cuenta no bloqueada/desactivada + correo verificado +
identidad verificada (Drex Verify). La activación se guarda en
`users/<uid>/monetization` y se revalida antes de escribir. No se usan como
puerta la antigüedad (no comprobable desde el cliente) ni los seguidores
(sin umbral decidido).

## Libro de envíos (sin dinero real)

Cada envío confirmado escribe el mismo recibo en tres índices de DrexCloud,
clave `requestId` (= id del recibo):

- `postGiftReceipts/<requestId>` (canónico)
- `postGiftReceiptsByAuthor/<authorId>/<requestId>` (lo lee Ajustes)
- `postGiftReceiptsByPost/<postId>/<requestId>` (contador del post)

Recibo: `{id, requestId, postId, giftId, giftName, priceCoins,
creatorShareCoins, drexShareCoins, senderId, authorId,
status:"confirmed", createdAt}`. El autor se deriva del registro
`communityNotes/<postId>`, nunca del cliente sin verificar. Reintentar con
el mismo `requestId` devuelve el recibo existente sin duplicar
(idempotencia). Solo `status:"confirmed"` suma en el estimado.

**No existe saldo real de Monedas Drex en el cliente.** No hay cobro con
tarjeta ni débito de saldo: cada envío es un registro en Monedas Drex de
prueba, etiquetado así en la UI. Las ganancias son ESTIMADAS (estimadas /
pendientes / disponible, con fecha de actualización); disponible es siempre
0, "Aún no retirable".

## Qué falta para dinero real (decisión de Darel)

- Libro transaccional en servidor (hoy el cliente escribe su propia
  activación y los recibos).
- Alta de creadores, verificación, política (edad/antigüedad/seguidores/
  países, bruto vs neto), ventana de liquidación.
- Stripe Connect para desembolsos, fraude y reembolsos.
- Revisión Apple/Google Play: en Google Play el reparto 50/50 NO cumple la
  excepción de propinas, que exige 100% al creador.

## Tests

- `node tests/test-drex-monetization.cjs`
- `node tests/test-drex-post-gifts.js`

## Recorrido

- Ajustes → Monetización → (si eres elegible) Activar monetización →
  panel "Tus ganancias" con estimado/pendiente/disponible.
- Post de un creador con monetización activa → botón de regalo →
  elegir regalo → Revisar regalo (reparto 50/50 visible) → Enviar regalo →
  recibo con "Regalo n.º N en esta publicación".
