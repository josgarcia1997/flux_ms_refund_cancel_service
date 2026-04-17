# flux_ms_refund_cancel_service

Microservicio interno para cancelaciones y reembolsos de operaciones PayZen.

## Descripcion

Este servicio gestiona el flujo de `cancel` y `refund` despues de la confirmacion del pago.

- Valida si procede `cancel` o `refund` segun `payments.payzen_payment_orders.internal_status`.
- Impide operaciones duplicadas activas por `payment_intent_id`.
- Soporta refund parcial respetando el monto disponible.
- Ejecuta la operacion via `flux_ms_payzen_adapter_service`.
- Actualiza estados y persiste trazabilidad en tablas operativas y de auditoria.

## Endpoints internos

- `POST /payments/:id/cancel`
- `POST /payments/:id/refund`
- `GET /refunds/:id`
- `PATCH /refunds/:id/approve`

Header requerido en todos:

- `x-tenant-id: <tenant_uuid>`

Ejemplo JSON (`POST /payments/:id/cancel`):

```json
{
  "reason": "cliente solicito anulacion",
  "requested_by": "9d72e8a1-0c70-4f33-9c57-5f1de8c8f111"
}
```

Ejemplo JSON (`POST /payments/:id/refund`):

```json
{
  "requested_amount_cents": 15000,
  "reason": "ajuste parcial",
  "requested_by": "a6f0e6f2-7a3f-43c5-97e2-5f1de8c8f222",
  "bill_refund_request_id": null,
  "require_approval": true
}
```

Ejemplo JSON (`PATCH /refunds/:id/approve`):

```json
{
  "approved_by": "7f1f5f8a-3d8c-4fb9-a8c0-5f1de8c8f333",
  "reason": "aprobado por mesa de control"
}
```

## Reglas e invariantes

- `tenant_id` se obtiene de `x-tenant-id` (no del body).
- `amount_cents` siempre en centavos (BIGINT logico).
- No se permiten dos requests activas (`created|processing`) para el mismo pago.
- Four-eyes para aprobacion manual:
  - `requested_by != approved_by`
  - ambos deben existir en `iam.users`
  - ambos deben tener rol `refund_approver`
- Refund parcial no puede superar el saldo disponible del pago.

## Tablas que escribe

- `payments.payzen_refund_requests`
- `payments.payzen_payment_orders`
- `payments.payment_intents`
- `bill.bill_audit_events`

## Variables de entorno

```env
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=flux_core
DB_USER=postgres
DB_PASSWORD=postgres


PAYZEN_ADAPTER_BASE_URL=http://127.0.0.1:3005
```

Compatibilidad soportada:

- DB: `DB_NAME` o `DB_DATABASE`
- Usuario: `DB_USER` o `DB_USERNAME`

## Estructura actual

```text
src/
├── app.controller.ts
├── app.module.ts
├── app.service.ts
├── main.ts
├── common/
│   └── database/
│       └── postgres.service.ts
└── refund_cancel/
    ├── controllers/
    │   └── refund-cancel.controller.ts
    ├── dtos/
    ├── interfaces/
    ├── repositories/
    ├── services/
    └── refund-cancel.module.ts
```

## Docker

Levantar:

```bash
cp .env.example .env
docker compose up -d --build
```

Logs:

```bash
docker compose logs -f refund-cancel
```

Bajar:

```bash
docker compose down
```
