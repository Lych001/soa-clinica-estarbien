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
npm run demo            # recorre una atención completa por el API y muestra cada paso
npm run pruebas         # 32 pruebas automáticas (TLS, mTLS, credenciales, idempotencia, 409, circuit breaker, DLQ, ABAC…)
npm run carga           # prueba de carga por HTTPS: RNF01, RNF04, RNF05 y reserva de extremo a extremo
npm run disponibilidad  # monitoreo sintético; con --caos mata un proceso y mide la recuperación automática (RNF02)
npm run certificar      # kit de certificación de contratos de las aseguradoras y del LIS
npm run reiniciar       # borra los datos y vuelve a empezar desde cero
```

Con la plataforma **detenida**:

```bash
npm run simulacro       # desastre y restauración: mide el RTO y el RPO (RNF08)
npm run evidencia       # TODO lo anterior desde cero; escribe docs/evidencia/EVIDENCIA.md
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

**No incluido en el prototipo:** la conexión real con SUNAT y con los proveedores reales (LIS, PACS e IAFAS: hay un kit para certificarlos contra su sandbox), PostgreSQL y el despliegue en la nube del piloto (fase 2 del plan).

---

## Evidencia reproducible

- **[`docs/evidencia/EVIDENCIA.md`](docs/evidencia/EVIDENCIA.md)**: el resultado de `npm run evidencia`, con todos los números de abajo. Cualquiera puede repetirlo con `npm install` y `npm run evidencia`.
- **GitHub Actions** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) lo vuelve a correr en cada cambio, en una máquina limpia, y además:
  - busca secretos en el código (gitleaks), vulnerabilidades en dependencias (`npm audit`) y defectos con análisis estático (Semgrep);
  - construye la imagen, la despliega en un clúster Kubernetes (kind), corre la prueba de carga a través del clúster y comprueba el autoescalado del gateway.
  La evidencia queda como artefacto descargable en cada ejecución.

## Seguridad del prototipo

| Control | Cómo está implementado |
|---|---|
| Credenciales | Contraseña aleatoria por usuario (scrypt), secretos TOTP y secreto por cliente OAuth, generados en `.secretos/` y fuera del repositorio |
| Borde | Gateway con TLS 1.3 únicamente y HSTS; modo producción sin endpoints de demostración |
| Entre componentes | **mTLS** (TLS 1.3 mutuo) con una CA interna y un certificado por componente (`.secretos/pki`); sin certificado no hay conexión |
| Token ligado al certificado | Un token de servicio solo vale si lo presenta el componente dueño del certificado |
| Solo el ESB toca los legados | Los sistemas existentes rechazan cualquier certificado que no sea el del ESB |
| En Kubernetes | Pod Security *restricted*, sin root, sistema de archivos de solo lectura, sin capacidades, cada pod recibe solo sus claves y NetworkPolicy que cierra todo salvo los caminos de la arquitectura |

## Disponibilidad y recuperación (RNF02, RNF08)

- **Supervisor:** si un proceso muere, `npm start` lo vuelve a levantar solo (lo que en Kubernetes hacen las sondas y `restartPolicy`).
- **`npm run disponibilidad -- --caos`:** sondea los 32 componentes y una transacción de negocio cada segundo, mata a la fuerza el proceso de los 10 servicios de entidad y mide cuánto tarda en volver.
- **Respaldos** cada 15 minutos en `respaldos/` con huella SHA-256 por archivo (RPO de 15 min). `npm run respaldo` toma uno a mano.
- **`npm run simulacro`:** respaldo, más operaciones, caída con pérdida total de datos, restauración verificada, arranque y comprobación. Mide el RTO real y muestra qué se pierde (solo lo posterior al último respaldo).

## Despliegue

- `Dockerfile`: una sola imagen; cada Deployment la arranca con sus componentes.
- `deploy/k8s/estarbien.yaml`: generado con `node scripts/generar-k8s.js` desde el mapa de componentes (no se edita a mano). Para instalarlo: `node scripts/preparar-secretos.js`, crea los secretos `soa-secretos`, `soa-pki` y `soa-tls` desde `.secretos/` y aplica el archivo (ver el job `kubernetes` del CI).
- El gateway escala solo (HPA de 2 a 6 réplicas). Resultado en el CI: con 280 pet/s pasó de 2 a 6 réplicas sin errores, y el RNF01 medido dentro del clúster dio un p95 de 4,2 ms ([`docs/evidencia/KUBERNETES.md`](docs/evidencia/KUBERNETES.md)). Los servicios con datos quedan en una réplica porque en el prototipo guardan archivos; escalarán cuando su estado viva en PostgreSQL.

## Certificación de proveedores

`npm run certificar` comprueba el contrato que espera el ESB: campos y tipos, afiliado no encontrado, WS-Security inválido, mensajes repetidos, liquidación con y sin autorización, tiempo de respuesta y formato del archivo del LIS. Hoy corre contra los simuladores; en el piloto se apunta al sandbox de cada proveedor:

```bash
npm run certificar -- --iafas IAFAS-01 --url https://sandbox.proveedor.pe/cobertura --doc 12345678
npm run certificar -- --lis archivo-real-del-lis.txt
```

Contra los simuladores ya deja un hallazgo real: la API de IAFAS-04 responde sin ninguna credencial, y eso debe resolverse antes de producción.

## Prueba de carga (RNF01, RNF04, RNF05)

`npm run carga` autentica al **portal de citas** como cliente OAuth 2.0 con su propio secreto y dispara consultas al gateway **por HTTPS** a ritmo fijo (lazo abierto: las peticiones salen a tiempo aunque el sistema se demore, así no se esconde la cola). Mezcla 70 % disponibilidad de agenda, 20 % médicos y 10 % búsqueda de paciente en el EMPI. Luego hace reservas completas (identidad → cobertura SOAP con WS-Security → agenda) y las anula al terminar.

Opciones: `--rps 120 --segundos 30 --reservas 30`. Cada corrida queda en `datos/carga/`.

Resultado de referencia (máquina de 2 núcleos, Node 22, 3 de diciembre de 2026; el más reciente está en `docs/evidencia/`):

| Medición | Objetivo | Resultado |
|---|---|---|
| RNF01: consultas a 120 peticiones/s durante 30 s (3 600) | p95 < 400 ms, sin errores | p50 2 ms · **p95 5,6 ms** · p99 11,8 ms · 0 errores |
| RNF04: protocolo de todas las respuestas | TLS 1.3 | 100 % TLS 1.3; TLS 1.2 rechazado |
| RNF05: respuestas con X-Correlation-ID | 100 % | 3 600 / 3 600 |
| Reserva de extremo a extremo (23) | "en segundos" | p50 9,3 ms · p95 34 ms |
| 250 peticiones/s | — | p95 12,9 ms, sin errores |
| 400 peticiones/s | — | p95 19,7 ms; 922 respuestas **429** porque el gateway aplica la cuota de la aplicación (300/s) |

La primera corrida encontró un cuello de botella real: con el uso, el p95 subía a unos 200 ms porque cada evento reescribía de forma síncrona el archivo completo de entregas del broker. Se corrigió agrupando las escrituras (`lib/almacen.js`) y el p95 bajó a unos pocos milisegundos. Estos números son de una sola máquina con datos ficticios; el piloto en la nube debe repetir la medición con tráfico real.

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
scripts/        iniciar · demo · pruebas · carga · disponibilidad · simulacro · certificar-proveedor · evidencia · generar-k8s
deploy/k8s/     manifiestos de Kubernetes (generados)
docs/evidencia/ resultados de la última corrida de npm run evidencia
```

Los datos de la demo se guardan en `datos/`, los respaldos en `respaldos/` y las credenciales y certificados en `.secretos/`; ninguna de esas carpetas se versiona.
