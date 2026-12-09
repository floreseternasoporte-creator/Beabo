# Regalos en publicaciones y Monetización de Drex

Este cambio es un **prototipo probado con Monedas de ejemplo**. No usa Stripe, DynamoDB, fondos reales, claves, ni usuarios reales. No se activa con cuentas de producción. Drex Coins compradas, regalos de Live y suscripciones no cambian.

## Recorrido
1. Una cuenta marcada como elegible en el entorno de prueba abre Ajustes → Monetización y confirma la activación.
2. Otra cuenta abre el regalo de una publicación pública, elige un GIF y confirma el envío simulado.
3. El recibo aplica la mitad exacta al creador y la otra mitad a Drex; las ganancias aparecen en Monedas de prueba. Ejemplo: Chispórbita cuesta 20, suma 10 a cada parte. Reintentar el mismo envío no debita dos veces.
4. La demostración no convierte Monedas en efectivo ni permite retirar. Su estado se reinicia al recargar.

## Antes de habilitar cobros o retiros
- Acordar países, requisitos verificables de elegibilidad y edad, quién asume comisiones/impuestos y si el 50/50 se calcula sobre importe bruto o neto. No estimar dólares desde la tabla de precios del catálogo: los paquetes actuales venden Monedas a tasas distintas.
- Implementar un libro transaccional en el servidor, identificador único por envío, precio fijado en un catálogo canónico, autor derivado del registro de la publicación, balance no negativo, devoluciones/reversiones y conciliación. Separar crédito promocional de crédito respaldado por pagos. Registrar estimado, pendiente y disponible como estados distintos, no como balances intercambiables.
- Verificar con el proveedor el alta de creadores, verificación, jurisdicciones, desembolsos, fraude y reembolsos antes de activar el interruptor para cuentas reales.
- Revisar por canal la facturación de bienes digitales y regalos: [Apple App Review, 3.1](https://developer.apple.com/app-store/review/guidelines/#payments) y [política de pagos de Google Play](https://support.google.com/googleplay/android-developer/answer/10281818). En Google Play, el 50/50 no cumple la excepción de propinas que exige que el 100% vaya al creador.
