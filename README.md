# Prototipo SOA · Clínica Estar Bien

Prototipo funcional de la arquitectura orientada a servicios propuesta en el **Proyecto Final del curso Arquitectura Orientada al Servicio (UTP, ciclo 2026-2)**. Implementa lo que describe el informe del APF3:

- un **ESB** que integra sistemas heterogéneos;
- **20 servicios** en tres capas;
- un **proceso BPMN que se ejecuta de verdad**;
- seguridad con **OAuth 2.0 / JWT / MFA / ABAC**;
- eventos con **outbox y DLQ**;
- un **BAM** con los indicadores de la línea base.

Todo corre en una sola computadora: **32 componentes**, cada uno en su propio puerto, que solo se comunican por HTTP o por eventos.

> Autor: Yuu Cueva Luis Lizardo · Docente: Carlos Daniel Rodríguez Vilcarromero · Los datos son ficticios.

---

## Cómo ejecutarlo

Necesitas **Node.js 20 o superior** (`node --version`).

```bash
npm install
npm start          # levanta los 32 componentes (Ctrl+C para detener)
```

Luego abre **https://127.0.0.1:8443** (TLS 1.3) o **http://127.0.0.1:8080** en el navegador. El certificado HTTPS es autofirmado y se genera en tu equipo, así que el navegador pide confirmarlo la primera vez (*Avanzado → Continuar*); en producción lo emite una autoridad certificadora.

- **Credenciales:** no hay contraseña compartida ni secretos en el repositorio. En el primer arranque se genera, solo en tu equipo, una contraseña aleatoria distinta para cada usuario (hash scrypt), los secretos TOTP y un secreto por cliente OAuth. Están en `.secretos/CREDENCIALES-DEMO.txt`, que no se versiona. Para regenerarlas, borra la carpeta `.secretos`.
- **Roles con MFA:** los roles clínicos, convenios y TI piden además un código TOTP. En modo demostración, el botón **"Ver en el celular"** simula la app autenticadora.
- **Modo producción:** `npm run start:produccion` apaga los endpoints de demostración (código TOTP simulado y alteración de la bitácora); el código MFA debe salir de una app autenticadora real.

En otra terminal, con la plataforma encendida:

```bash
npm run demo       # recorre una atención completa por el API y muestra cada paso
npm run pruebas    # 29 pruebas automáticas (TLS, credenciales, idempotencia, 409, circuit breaker, DLQ, ABAC…); córrelas sobre datos limpios
npm run carga      # prueba de carga por HTTPS: RNF01 (p95 < 400 ms a 120 peticiones/s), TLS 1.3, X-Correlation-ID y reserva de extremo a extremo
npm run reiniciar  # borra los datos y vuelve a empezar desde cero
```

### Usuarios de demostración

| Usuario | Rol | MFA | Para qué sirve en la demo |
|---|---|---|---|
| `admision01` | Admisión | No | Inicia atenciones, registra la llegada, fusiona duplicados |
| `medico01` | Médico (Medicina interna) | Sí | Atiende la consulta, ve órdenes, resultados e historia clínica |
| `medico02` | Médico (Dermatología) | Sí | Prueba el ABAC: no tiene relación con los pacientes de `medico01` |
| `farmacia01` | Farmacia | No | Dispensa recetas con stock en línea |
| `tecnologo01` | Laboratorio | No | Ve las órdenes y fuerza la validación del LIS |
| `convenios01` | Convenios | Sí | Liquidaciones, comprobantes, glosas y BAM |
| `admin01` | TI | Sí | Monitor del ESB, broker, auditoría y registro de servicios |
| `paciente01` | Paciente | No | Solo puede reservar para sí mismo |

### Pacientes y aseguradoras de prueba

| DNI | Aseguradora | Caso |
|---|---|---|
| 45871236 | IAFAS-01 (SOAP + WS-Security) | Cobertura vigente. Tiene un duplicado en el portal (DNI 45871263) que aparece en el EMPI |
| 40112233 | IAFAS-01 | Cobertura vigente |
| 72554411 | IAFAS-02 (REST + API key) | Cobertura vigente |
| 09876543 | IAFAS-03 (SOAP) | Sirve para probar el circuit breaker (ponerla CAÍDA desde el monitor del ESB) |
| 46678899 | IAFAS-04 (REST) | Cobertura **NO vigente**: el proceso ofrece la atención particular |

---

## Qué hay en cada parte (correspondencia con el informe)

| Informe | En el prototipo | Archivo |
|---|---|---|
| 6.3.1 Servicios de tarea | PRC-ReservaCita, PRC-AdmisionPaciente, PRC-CicloOrdenResultado, PRC-DispensacionReceta, PRC-LiquidacionConvenio | `servicios/tarea/` |
| 6.3.2 Servicios de entidad | SVC-PacienteIdentidad (EMPI), SVC-Agenda, SVC-Cobertura, SVC-OrdenClinica, SVC-Resultado, SVC-EstudioImagen, SVC-HistoriaClinica, SVC-Receta, SVC-Inventario, SVC-Facturacion | `servicios/entidad/` |
| 6.3.3 Servicios de utilidad | SVC-Notificacion, SVC-Auditoria, SVC-Terminologia, SVC-Documento, SVC-Registro | `servicios/utilidad/` |
| 6.3.4 Adaptadores | ADP-HIS, ADP-LIS, ADP-Farmacia, ADP-PACS, ADP-Facturacion, ADP-Aseguradoras | `plataforma/esb/adaptadores/` |
| 6.6 Contratos | OpenAPI 3.1 generado a partir de cada servicio; WSDL del HIS y SOAP de las IAFAS; errores RFC 9457 | `lib/servicio.js`, `legados/` |
| 6.7 Modelo canónico | Recursos alineados con FHIR R4 (Patient, Coverage, ServiceRequest, Observation…) | adaptadores del ESB |
| 7.1 ESB | Validación, Content-Based Router, Message Translator, Channel Adapter, Publish-Subscribe, Dead Letter Channel, Circuit Breaker | `plataforma/esb/` |
| 7.2 Orquestación y coreografía | Motor BPMN que ejecuta `procesos/atencion-ambulatoria.bpmn` y eventos CloudEvents | `plataforma/bpm/`, `plataforma/broker/` |
| 7.4 Fallas | Outbox, entrega al menos una vez, consumidores idempotentes, DLQ, PENDIENTE con circuito abierto, compensación | `lib/servicio.js`, `plataforma/broker/` |
| 8 Tecnologías | Gateway, IAM, broker, ESB, BPM, BAM | `plataforma/` |
| 9 Seguridad | OAuth 2.0 (password y client credentials), JWT RS256 de 10 min, JWKS, MFA TOTP, RBAC + ABAC, acceso de emergencia, AES-256-GCM por campo, índice ciego, bitácora encadenada por hash, cuotas, validación de esquema, WS-Security | `plataforma/iam/`, `lib/`, `servicios/` |
| 10 BPM | BPMN 2.0 ejecutable, tareas humanas por rol, tabla de decisión (DMN), escalamiento de resultados críticos, BAM | `procesos/`, `plataforma/bpm/`, `plataforma/bam/` |
| Sistemas existentes | HIS (SOAP 2016, Oracle simulado), LIS (archivos planos), Farmacia (tablas Access como CSV), PACS (HL7 v2), contable (importación CSV), 4 aseguradoras | `legados/` |

### Equivalencias tecnológicas

El informe propone productos de nivel empresarial. Para que el prototipo corra en cualquier laptop sin instalar servidores, cada uno se reemplaza por un componente propio o una biblioteca que cumple el **mismo rol y aplica los mismos patrones**. Así, la arquitectura, los contratos y los flujos son los del informe.

| Informe (producción) | Prototipo |
|---|---|
| WSO2 API Manager | `plataforma/gateway` |
| WSO2 Micro Integrator | `plataforma/esb` |
| RabbitMQ | `plataforma/broker` (colas durables, reintentos, DLQ) |
| Flowable | [`bpmn-engine`](https://github.com/paed01/bpmn-engine), que ejecuta el BPMN 2.0 |
| Keycloak | `plataforma/iam` |
| PostgreSQL (un esquema por servicio) | Un almacén JSON propio por servicio, en `datos/servicios/<servicio>` |
| HashiCorp Vault | `.secretos/boveda.json`, que se genera al primer arranque y no se versiona |
| Spring Boot (Java) | Node.js (los servicios son independientes del lenguaje: los define su contrato) |

**No incluido en el prototipo:** mTLS entre los componentes internos (corren en `127.0.0.1`; el borde sí va por TLS 1.3), Kubernetes, la conexión real con SUNAT o con aseguradoras reales, y el despliegue en la nube del piloto (fase 2 del plan).

---

## Prueba de carga (RNF01, RNF04, RNF05)

`npm run carga` autentica al **portal de citas** como cliente OAuth 2.0 con su propio secreto y dispara consultas al gateway **por HTTPS** a ritmo fijo (lazo abierto: las peticiones salen a tiempo aunque el sistema se demore, así no se esconde la cola). Mezcla 70 % disponibilidad de agenda, 20 % médicos y 10 % búsqueda de paciente en el EMPI. Luego hace reservas completas (identidad → cobertura SOAP con WS-Security → agenda) y las anula al terminar.

Opciones: `--rps 120 --segundos 30 --reservas 30`. Cada corrida queda en `datos/carga/`.

Resultado de referencia (laptop de 2 núcleos, Node 22, 3 de diciembre de 2026):

| Medición | Objetivo | Resultado |
|---|---|---|
| RNF01: consultas a 120 peticiones/s durante 30 s (3 600) | p95 < 400 ms, sin errores | p50 1,5 ms · **p95 3,8 ms** · p99 7,9 ms · 0 errores |
| RNF04: protocolo de todas las respuestas | TLS 1.3 | 100 % TLS 1.3; TLS 1.2 rechazado |
| RNF05: respuestas con X-Correlation-ID | 100 % | 3 600 / 3 600 |
| Reserva de extremo a extremo (23) | "en segundos" | p50 8,5 ms · p95 23,6 ms |
| 250 peticiones/s | — | p95 10,2 ms, sin errores |
| 400 peticiones/s | — | p95 19,7 ms; 922 respuestas **429** porque el gateway aplica la cuota de la aplicación (300/s) |

La primera corrida encontró un cuello de botella real: con el uso, el p95 subía a unos 200 ms porque cada evento reescribía de forma síncrona el archivo completo de entregas del broker. Se corrigió agrupando las escrituras (`lib/almacen.js`) y el p95 bajó a 3,8 ms. Estos números son de una sola máquina con datos ficticios; el piloto en la nube debe repetir la medición con tráfico real.

---

## Guion sugerido para mostrar en el video (≈ 6 minutos)

Antes de grabar: `npm run reiniciar`, abre `.secretos/CREDENCIALES-DEMO.txt` para copiar las contraseñas y acepta el certificado en https://127.0.0.1:8443.

1. **Arquitectura en vivo** (`admin01`): muestra los 32 componentes por capa y en línea, y resalta que el consumidor solo conoce el gateway.
2. **Proceso de atención** (`admision01`): inicia una atención con 45871236 e IAFAS-01. Muestra el detalle de la instancia: identificación, cobertura y reserva.
3. **Monitor del ESB** (`admin01`): busca el X-Correlation-ID y muestra los pasos de mediación. Señala la traducción de JSON a SOAP con WS-Security y el Content-Based Router.
4. **Bandejas de tareas:** cambia a `admision01` (check-in), luego a `medico01` (consulta con laboratorio, imagen y receta) y luego a `farmacia01` (dispensar). El motor BPM avanza solo entre las tareas.
5. **Órdenes y resultados** (`medico01`): el resultado llega como evento. Con prioridad URGENTE aparece un valor **CRÍTICO**, y a los 60 s se escala.
6. **Incidente de marzo** (`admin01`, Monitor del ESB): pon el LIS en **V2** y crea otra orden. El archivo ya no falla en silencio: va a la cola de errores y TI recibe una alerta.
7. **Circuit breaker:** pon IAFAS-03 en **CAÍDA** e inicia una atención con 09876543. La cobertura queda PENDIENTE y la admisión sigue.
8. **Seguridad:** usa las pruebas de 401, 403 y 400. Con `medico02`, la historia clínica responde 403, y con justificación permite un acceso de emergencia auditado. Termina verificando la bitácora y simulando una alteración.
9. **BAM** (`convenios01`): compara los indicadores actuales con la línea base, incluida la glosa del AS-IS simulada.

---

## Estructura

```
lib/            marco común: servicio (contratos, seguridad, outbox), cliente (OAuth, circuit breaker), almacén, JWT, bóveda
plataforma/     gateway · iam · broker · esb (+ adaptadores) · bpm · bam
servicios/      tarea/ · entidad/ · utilidad/
legados/        sistemas existentes simulados (HIS, LIS, Farmacia, PACS, contable, aseguradoras)
procesos/       atencion-ambulatoria.bpmn · requiere-autorizacion.dmn.json
semillas/       usuarios sin secretos y catálogos (LOINC, CIE-10, petitorio, tarifario)
web/            consola (HTML + JS, sin frameworks)
scripts/        iniciar · demo · pruebas · carga · limpiar
```

Todos los datos de la demo se guardan en `datos/` y las credenciales en `.secretos/`; ninguna de las dos carpetas se versiona.
