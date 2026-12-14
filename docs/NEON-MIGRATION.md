# Martin OS — Neon y acceso único

La app conserva los motores V1, V2, V3, V4a y V4b. El navegador usa las rutas privadas `/api/trades`, `/api/accounts`, `/api/playbooks`, `/api/notes` y `/api/rules`. Solo el servidor conoce la conexión PostgreSQL. Las lecturas y escrituras fijan `SINGLE_USER_ID`; un `user_id` enviado por el cliente se rechaza.

## Variables del servidor

Configurar en `.env.local` y en Vercel, tanto Preview como Production:

| Variable | Valor |
| --- | --- |
| `DATABASE_URL` | Conexión Neon PostgreSQL con TLS, base `martin_os`. |
| `APP_PASSWORD` | Contraseña privada del único acceso. |
| `AUTH_SECRET` | Al menos 32 bytes aleatorios para firmar sesiones HS256. |
| `SINGLE_USER_ID` | UUID original de Martín: `2e75c8e4-9ceb-428e-a0fc-0ac6037dc103`. |
| `DEEPSEEK_API_KEY` | Clave existente de DeepSeek; necesaria para respuestas pagadas V4b. |

Ninguna variable necesita prefijo `NEXT_PUBLIC_`. Retirar las variables Supabase de Vercel al cambiar el despliegue. La sesión dura siete días; cookie `HttpOnly`, `SameSite=Strict`, `Secure` en producción. Logout elimina la cookie del navegador. Rotar `AUTH_SECRET` invalida todas las sesiones emitidas. El acceso limita globalmente a 50 intentos por 15 minutos, con contador PostgreSQL compartido entre instancias.

Se conservan las claves locales existentes, el respaldo JSON v3 y el UUID original para recuperar la caché del navegador. La caché local no sincroniza dispositivos; la persistencia remota pasa por Neon.

## Importación reproducible y reversible

1. Conservar originales JSON, SQL y manifest en `backups/` (ignorados por Git).
2. `node scripts/generate-neon-schema.mjs` reproduce `neon/schema.sql` desde migraciones archivadas. Mantiene constraints, índices, timestamps y cuerpos de funciones presupuestarias. Sustituye referencias de Auth por `profiles`, elimina políticas/roles Supabase y ejecuta funciones como invocador. El rol privado propietario mantiene acceso; `PUBLIC` no puede ejecutar funciones presupuestarias.
3. Usar una base Neon **vacía** y ejecutar `pnpm db:migrate <ruta-al-backup.json>`. Valida SHA-256 y tamaños de JSON/SQL, seis históricos `unclassified`, propietario existente y ausencia de imágenes pendientes. Una sola transacción crea esquema e importa todos los propietarios originales, sin reasignarlos.
4. Comparación PostgreSQL de cada columna original y conteo de cada tabla antes del commit. Cualquier diferencia provoca rollback. Ejecutar otra vez sobre base existente se rechaza.
5. `node --env-file=.env.local scripts/smoke-neon.mjs <ruta-al-backup.json>` comprueba filas exactas, bloqueo entre dos conexiones, liquidación y límites US$5/mes y 20/día. Todas las escrituras de prueba se revierten.

Las seis operaciones del respaldo inicial se reparten 4 para Martín y 2 para otro propietario. El respaldo del proyecto pausado, fechado **27 de noviembre de 2026**, conserva las cuatro de Martín y contiene diez posteriores del otro propietario; los dos históricos restantes se recuperaron del respaldo inicial. Resultado reconciliado: **16 operaciones, incluidos los seis históricos `unclassified`**, sin reasignar propietarios. La app muestra únicamente las cuatro del UUID configurado, por decisión del propietario del repositorio.

Los nuevos adjuntos PNG/JPEG/WebP se guardan en una columna adicional, `screenshot_data_url`, dentro de Postgres y se entregan solo mediante API autenticada. Límite de 2 MB de texto por imagen. Si un respaldo contiene referencias a Storage, el importador se detiene hasta migrar esos objetos.

## Ledger V4b y fuente pausada

El respaldo verificado del **2 de noviembre de 2026** tiene SHA-256 `26e93417edc95328d3ef6bd01775d0f6c56a434161486bf59de957a362813a99` y contiene 3 perfiles, 4 cuentas, 6 operaciones y 6 notas. No contiene `ai_usage_ledger`. Supabase `Trading-System` estaba pausado; su reactivación autorizada fue bloqueada por el límite de proyectos gratuitos activos. Se descargaron respaldo de base y objetos directamente desde el proyecto pausado, sin cambiar otros proyectos.

El archivo comprimido original del 27 de noviembre tiene SHA-256 `b36bb81895b8cb5e6cac38a9fc7f84548b5f4612a60b64af02ad72a69e409e2b`. `scripts/convert-paused-backup.mjs` importa únicamente los bloques COPY de las siete tablas públicas en PostgreSQL local; excluye Auth y sus credenciales. `scripts/reconcile-neon-backup.mjs` combina filas ausentes del respaldo inicial y rechaza conflictos en filas compartidas. Las tres imágenes referenciadas se recuperaron del ZIP de Storage, con SHA-256 por archivo y contenido original íntegro. Se conserva también el ZIP completo, que incluye un objeto sin referencia.

Respaldo reconciliado: SHA-256 `28948845fae46c760f2189dadf053eabca0272c4c97a8c65254225f7ebf89bc7`, 3 perfiles, 4 cuentas, 16 operaciones, 6 notas y **5 entradas de ledger**. `scripts/complete-neon-import.mjs` añade exclusivamente filas ausentes, compara todas las originales y confirma en una transacción. Nunca sobrescribe filas existentes. Los respaldos completos permanecen locales e ignorados por Git.

`private.migration_state.ledger_source_complete` impide habilitar llamadas pagadas con ledger incompleto. Tras recuperar y verificar las cinco entradas del respaldo pausado, el importador lo marca completo. No se infiere gasto cero ni se libera presupuesto por falta de historial. La clave DeepSeek no estaba configurada en el entorno local disponible: debe mantenerse en Vercel para respuestas pagadas; sin ella, el endpoint devuelve 503 y reembolsa la reserva sin llamar al proveedor.

Las funciones mantienen `pg_advisory_xact_lock`, US$5 mensuales globales, 20 consultas diarias y reservas retenidas ante resultado incierto del proveedor. No se cambian tarifas, fórmulas, prompt, filtros de entorno ni cálculos financieros.

## Comprobaciones y despliegue

```powershell
pnpm install --frozen-lockfile
pnpm exec next typegen
pnpm exec tsc --noEmit
pnpm lint
pnpm test
pnpm build
pnpm start --port 3107
# En otra terminal:
node --env-file=.env.local scripts/smoke-neon-http.mjs
```

`pnpm test` incluye pruebas PostgreSQL locales con PGlite: esquema real, CRUD, aislamiento, rollback, fechas NY, límites de IA y privilegios; además de regresión financiera existente y JWT. Las pruebas HTTP usan el servidor de producción y Neon real. No llaman a DeepSeek.

Next.js se actualiza de 16.4.2 a 16.4.6 para corregir vulnerabilidades detectadas al construir, incluida exposición de cookies en rutas Edge. Referencia: https://nextjs.org/blog/november-2026-security-release. Se conserva la serie 16.4.

Mantener PR sin fusionar. El cambio de producción requiere configurar las cinco variables y repetir smoke autenticado en el Preview de Vercel. Supabase permanece como fuente recuperable; esta PR no elimina proyecto, cuentas ni datos de origen.
