# Evidencia de ejecución del prototipo

Generada con `npm run evidencia` · commit `90cc845` · 3/12/2026, 1:54:15 a. m. (hora de Lima)
Equipo: Intel(R) Xeon(R) Processor @ 2.30GHz · 2 núcleos · 8 GB · linux · Node v22.23.5
Duración total: 161 s. Todo se ejecutó desde cero: datos, credenciales y certificados propios de esta corrida.

## Resumen frente a los requisitos

| Requisito | Meta | Resultado medido | Estado |
|---|---|---|---|
| Pruebas funcionales y de seguridad | todas | 32 de 32 superadas | ✅ Cumple |
| RNF01 Rendimiento | p95 < 400 ms a 120 pet/s | p95 6.9 ms · 3600 consultas · 0 errores | ✅ Cumple |
| RNF01 a 250 pet/s (holgura) | — | p95 12.1 ms · 0 errores | — |
| RNF04 Seguridad en tránsito | TLS 1.3 | TLSv1.3 en el borde; mTLS TLS 1.3 entre componentes | ✅ Cumple |
| RNF05 Trazabilidad | 100 % con X-Correlation-ID | 3600 de 3600 | ✅ Cumple |
| Reserva de extremo a extremo | en segundos | p95 18.8 ms (23 reservas) | ✅ Cumple |
| RNF02 Disponibilidad (ventana de 60 s con una falla inyectada) | 99,5 % mensual | 98.75 % de la transacción · recuperación automática en 0.8 s | se verifica en el piloto |
| RNF08 RTO | 2 h | 3.6 s del desastre al servicio verificado | ✅ Cumple |
| RNF08 RPO | 15 min | respaldos cada 15 min; se perdió solo lo posterior al último respaldo (4 de 4) | ✅ Cumple |
| Contratos de proveedores (simuladores) | todos | 23 de 24 casos | 1 hallazgo(s) |

## Pruebas automáticas

- ✅ **Seguridad (sección 9)** · Sin token → 401
- ✅ **Seguridad (sección 9)** · MFA obligatorio para roles clínicos — Este rol requiere segundo factor (código TOTP)
- ✅ **Seguridad (sección 9)** · Bloqueo tras 5 intentos fallidos → 429
- ✅ **Seguridad (sección 9)** · Alcance insuficiente (médico → bitácora de auditoría) → 403
- ✅ **Seguridad (sección 9)** · Rol no autorizado (farmacia inicia una atención) → 403
- ✅ **Seguridad (sección 9)** · Mensaje fuera de contrato → 400 (validación de esquema)
- ✅ **Seguridad (sección 9)** · Versión inexistente → 404 en el gateway
- ✅ **Seguridad (sección 9)** · La entrega de eventos no se expone afuera → 403
- ✅ **Seguridad (sección 9)** · Un paciente no puede reservar para otra persona → 403
- ✅ **Seguridad (sección 9)** · TLS: el gateway rechaza TLS 1.2 y acepta solo TLS 1.3 (RNF04) — TLS 1.2 rechazado · TLS 1.3 aceptado
- ✅ **Seguridad (sección 9)** · HTTPS: el gateway envía HSTS y cabeceras de seguridad — max-age=31536000
- ✅ **Seguridad (sección 9)** · Sin credenciales compartidas: cada usuario tiene contraseña propia y aleatoria — 8 usuarios, la clave de uno no abre la cuenta de otro
- ✅ **Seguridad (sección 9)** · Cada cliente OAuth tiene su secreto: el del portal no sirve para suplantar al ESB
- ✅ **Seguridad (sección 9)** · mTLS: un servicio interno rechaza la conexión sin certificado de cliente — rechazado (ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED)
- ✅ **Seguridad (sección 9)** · mTLS: solo el ESB llega a los sistemas existentes (otro certificado → 403) — pruebas no es el ESB
- ✅ **Seguridad (sección 9)** · Token ligado al certificado: el token de un servicio no sirve desde otro componente — token de svc:reserva-cita, certificado de pruebas
- ✅ **Seguridad (sección 9)** · WS-Security: la aseguradora rechaza un UsernameToken inválido
- ✅ **Reserva, agenda y cobertura (RF01–RF03)** · Idempotency-Key: reintentar no duplica la cita — misma cita 4a66c82b
- ✅ **Reserva, agenda y cobertura (RF01–RF03)** · Bloqueo optimista: dos reservas simultáneas del mismo horario → una 201 y una 409 — HORARIO_OCUPADO
- ✅ **Reserva, agenda y cobertura (RF01–RF03)** · Cita duplicada del mismo paciente el mismo día → 409
- ✅ **Reserva, agenda y cobertura (RF01–RF03)** · Cobertura NO vigente (IAFAS-04) → 422 antes de reservar
- ✅ **Reserva, agenda y cobertura (RF01–RF03)** · Caché de cobertura de 15 minutos — origen CACHE
- ✅ **Reserva, agenda y cobertura (RF01–RF03)** · Paciente que no está en el EMPI se importa del HIS (estrangulador) — EMPI
- ✅ **ESB, resiliencia y eventos (sección 7)** · Circuit breaker: con IAFAS-03 caída, tras 3 fallos responde PENDIENTE sin esperar — PENDIENTE en 7 ms, circuito ABIERTO
- ✅ **ESB, resiliencia y eventos (sección 7)** · Archivo del LIS con formato cambiado → cola de errores y alerta (no falla en silencio) — Alerta de integración en ADP-LIS: versión de formato no soportada: V2 (se esperaba V1)
- ✅ **ESB, resiliencia y eventos (sección 7)** · Orden de laboratorio: 202 y resultado por evento ResultadoValidado — Hemoglobina=15.4, Colesterol total=191.4
- ✅ **ESB, resiliencia y eventos (sección 7)** · Sin stock suficiente → 409 al dispensar — MED-0008 (pide 99, hay 6)
- ✅ **ESB, resiliencia y eventos (sección 7)** · Liquidación sin autorización previa → glosa de la aseguradora — S/ 72 glosado
- ✅ **Historia clínica y auditoría (RF06, RF10)** · ABAC: médico sin relación asistencial → 403
- ✅ **Historia clínica y auditoría (RF06, RF10)** · Acceso de emergencia con justificación → 200, auditado como EMERGENCIA
- ✅ **Historia clínica y auditoría (RF06, RF10)** · Bitácora encadenada por hash: íntegra — 38 registros
- ✅ **Historia clínica y auditoría (RF06, RF10)** · Contrato OpenAPI 3.1 publicado en el registro — 8 rutas

## Prueba de carga (lazo abierto, por HTTPS, cliente OAuth del portal)

| Ritmo | Consultas | p50 | p95 | p99 | Máximo | Errores |
|---|---|---|---|---|---|---|
| 120 pet/s | 3600 | 2.1 ms | 6.9 ms | 18.4 ms | 54.3 ms | 0 |
| 249.9 pet/s | 3750 | 2.1 ms | 12.1 ms | 23.9 ms | 55.5 ms | 0 |

## Disponibilidad con falla inyectada

Se mató a la fuerza el proceso de los 10 servicios de entidad. El supervisor lo volvió a levantar solo.
Detección: 0 s · recuperación: 0.8 s · segundos sin servicio: 0.75 · disponibilidad de la ventana: 98.75 %.

## Simulacro de desastre y restauración

Respaldo → más operaciones → caída con pérdida total de datos → restauración verificada con SHA-256 → arranque y verificación.
RTO 3.6 s · 8 de 8 citas anteriores al respaldo recuperadas · bitácora íntegra (838 registros) · restauración idéntica: sí.

## Certificación de contratos de proveedores

- ✅ IAFAS-01 · Afiliado de prueba: respuesta con todos los campos del contrato — Estado=VIGENTE Plan=PLAN SALUD TOTAL Cobertura=0.8
- ✅ IAFAS-01 · Tipos: porcentaje entre 0 y 1 y copago numérico
- ✅ IAFAS-01 · Documento no afiliado → Estado NO_AFILIADO (no un error)
- ✅ IAFAS-01 · WS-Security con clave equivocada → SOAP Fault FailedAuthentication
- ✅ IAFAS-01 · Mensaje con marca de tiempo vencida (repetición) → rechazado
- ✅ IAFAS-01 · Liquidación: con autorización se acepta y sin autorización se glosa — aceptados=1
- ✅ IAFAS-01 · Tiempo de respuesta dentro del timeout del ESB (4 s) — máximo 35 ms
- ✅ IAFAS-02 · Afiliado de prueba: respuesta con todos los campos del contrato — VIGENTE GOLD
- ✅ IAFAS-02 · Documento no afiliado → NO_AFILIADO (no un error)
- ✅ IAFAS-02 · API key equivocada → 401 — HTTP 401
- ✅ IAFAS-02 · Tiempo de respuesta dentro del timeout del ESB (4 s) — máximo 6 ms
- ✅ IAFAS-03 · Afiliado de prueba: respuesta con todos los campos del contrato — Estado=VIGENTE Plan=PLAN EMPRESARIAL Cobertura=0.85
- ✅ IAFAS-03 · Tipos: porcentaje entre 0 y 1 y copago numérico
- ✅ IAFAS-03 · Documento no afiliado → Estado NO_AFILIADO (no un error)
- ✅ IAFAS-03 · WS-Security con clave equivocada → SOAP Fault FailedAuthentication
- ✅ IAFAS-03 · Mensaje con marca de tiempo vencida (repetición) → rechazado
- ✅ IAFAS-03 · Liquidación: con autorización se acepta y sin autorización se glosa — aceptados=1
- ✅ IAFAS-03 · Tiempo de respuesta dentro del timeout del ESB (4 s) — máximo 2 ms
- ✅ IAFAS-04 · Afiliado de prueba: respuesta con todos los campos del contrato — NO_VIGENTE PLAN ESENCIAL
- ✅ IAFAS-04 · Documento no afiliado → NO_AFILIADO (no un error)
- ⚠️ IAFAS-04 · Sin credencial → debe rechazar — HALLAZGO: la API responde sin ninguna credencial; exigir API key o mTLS antes de producción
- ✅ IAFAS-04 · Tiempo de respuesta dentro del timeout del ESB (4 s) — máximo 5 ms
- ✅ LIS · El archivo cumple el formato V1 y se convierte a Observation FHIR — 2 observaciones de la orden ORD-PRUEBA
- ✅ LIS · Un archivo con el formato cambiado se rechaza con un motivo claro (no en silencio) — versión de formato no soportada: V2 (se esperaba V1)

## Límites de esta evidencia

- Son mediciones en una sola máquina con datos ficticios y sistemas existentes simulados: no se extrapolan a producción.
- La disponibilidad mensual (RNF02), el autoescalado con tráfico real y las integraciones con los proveedores reales se verifican en el piloto (fase 2 del plan).
- Para repetirla: `npm install` y `npm run evidencia` (con la plataforma detenida).

Códigos de salida: pruebas=0 · carga=0 · carga250=0 · certificar=0 · disponibilidad=0 · simulacro=0
