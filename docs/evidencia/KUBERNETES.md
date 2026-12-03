# Evidencia del despliegue en Kubernetes

Ejecución de GitHub Actions del 3 de diciembre de 2026 (job **Despliegue en Kubernetes (kind) y autoescalado**, commit `de799e6`), en un clúster kind de un nodo dentro del runner de GitHub. Cada cambio en `main` repite este procedimiento y su resultado se ve en la pestaña **Actions** del repositorio.

## Qué se hizo

1. Se construyó la imagen (`Dockerfile`) y se cargó en el clúster.
2. Se generaron los secretos de esa instalación (`scripts/preparar-secretos.js`) y se crearon como Secrets de Kubernetes. Nunca están en el repositorio.
3. Se aplicó `deploy/k8s/estarbien.yaml` en un espacio de nombres con Pod Security **restricted**. Todos los pods fueron admitidos: corren sin root, con el disco de solo lectura y sin capacidades.
4. La prueba de carga corrió como un **Job dentro del clúster**, contra el Service del gateway y sin túneles.

## Resultados

| Medición | Resultado |
|---|---|
| RNF01: 120 pet/s durante 60 s (7 200 consultas) | p50 1,6 ms · **p95 4,2 ms** · p99 8,8 ms · 0 errores |
| RNF04 / RNF05 | 100 % TLS 1.3 · 7 200 de 7 200 respuestas con X-Correlation-ID |
| Reserva de extremo a extremo (20) | p95 28,8 ms |
| Autoescalado: 280 pet/s sostenidas durante 3 min (50 400 consultas) | El HPA llevó el gateway de **2 a 6 réplicas** (CPU 106 % → 60–80 %); 0 errores; p95 68 ms |
| NetworkPolicy | Un servicio de entidad que intenta llegar al HIS queda **bloqueado** (timeout): solo el pod del ESB llega a los sistemas existentes |

## Evolución del HPA del gateway (meta: 60 % de CPU)

```
cpu: 41%/60%   réplicas 3
cpu: 50%/60%   réplicas 3
cpu: 106%/60%  réplicas 3
cpu: 70%/60%   réplicas 6
cpu: 82%/60%   réplicas 6
cpu: 59%/60%   réplicas 6
cpu: 11%/60%   réplicas 6   (fin de la carga)
```

## Límites

Es un clúster de un solo nodo de 2 núcleos. El autoescalado de los servicios con datos espera a que su estado viva en PostgreSQL (fase 2). En el prototipo, ese estado se guarda en archivos.
