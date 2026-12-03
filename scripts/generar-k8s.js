// Genera deploy/k8s/estarbien.yaml a partir del mapa de componentes, para que el despliegue nunca se desalinee del código.
// Topología: el gateway va solo (sin estado, con autoescalado horizontal) y el resto en los mismos 4 grupos del prototipo.
// Seguridad del despliegue: espacio de nombres con Pod Security "restricted", contenedores sin root, sistema de archivos de
// solo lectura, sin capacidades, cada pod recibe SOLO las claves de sus componentes, y NetworkPolicy que deja llegar a los
// sistemas existentes únicamente desde el pod del ESB.
const fs = require('fs'); const path = require('path');
const { COMPONENTES } = require('../lib/config');
const { GRUPOS } = require('../lib/modulos');

const NS = 'estarbien';
const IMAGEN = process.env.IMAGEN || 'estarbien/soa-prototipo:local';
const DESPLIEGUES = {
  gateway: ['gateway'],
  plataforma: GRUPOS.plataforma.filter((c) => c !== 'gateway'),
  'servicios-entidad': GRUPOS['servicios-entidad'],
  'servicios-tarea-utilidad': GRUPOS['servicios-tarea-utilidad'],
  legados: GRUPOS.legados,
};
const COMPARTEN_LEGADOS = ['plataforma', 'legados']; // el ESB y los sistemas existentes intercambian archivos (LIS, farmacia, contable)
const docs = [];
const y = (o) => docs.push(o);

y({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: NS, labels: { 'pod-security.kubernetes.io/enforce': 'restricted', 'pod-security.kubernetes.io/enforce-version': 'latest' } } });
y({ apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: 'datos-legados', namespace: NS }, spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: '1Gi' } } } });

for (const [nombre, comps] of Object.entries(DESPLIEGUES)) {
  const esGateway = nombre === 'gateway';
  const puertos = comps.map((c) => ({ name: c.slice(0, 15), containerPort: COMPONENTES[c].puerto }));
  if (esGateway) puertos.push({ name: 'https', containerPort: 8443 });
  // Mínimo privilegio con las claves: la CA, el certificado y la clave de SUS componentes, nada más
  const proyectados = [
    { secret: { name: 'soa-secretos', items: [{ key: 'boveda.json', path: 'boveda.json' }, { key: 'usuarios.json', path: 'usuarios.json' }] } },
    { secret: { name: 'soa-pki', items: [{ key: 'ca.crt', path: 'pki/ca.crt' }, ...comps.flatMap((c) => [{ key: `${c}.crt`, path: `pki/${c}.crt` }, { key: `${c}.key`, path: `pki/${c}.key` }])] } },
  ];
  if (esGateway) proyectados.push({ secret: { name: 'soa-tls', items: [{ key: 'gateway.crt', path: 'tls/gateway.crt' }, { key: 'gateway.key', path: 'tls/gateway.key' }] } });
  const montajes = [{ name: 'secretos', mountPath: '/app/.secretos', readOnly: true }, { name: 'datos', mountPath: '/app/datos' }];
  const volumenes = [{ name: 'secretos', projected: { sources: proyectados } }, { name: 'datos', emptyDir: {} }];
  if (COMPARTEN_LEGADOS.includes(nombre)) { montajes.push({ name: 'legados', mountPath: '/app/datos/legados' }); volumenes.push({ name: 'legados', persistentVolumeClaim: { claimName: 'datos-legados' } }); }
  const sondaTcp = { tcpSocket: { port: COMPONENTES[comps[comps.length - 1]].puerto }, periodSeconds: 5 };
  y({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: nombre, namespace: NS, labels: { app: nombre } },
    spec: { replicas: esGateway ? 2 : 1, selector: { matchLabels: { app: nombre } }, ...(esGateway ? {} : { strategy: { type: 'Recreate' } }),
      template: { metadata: { labels: { app: nombre, capa: esGateway ? 'borde' : nombre } },
        spec: { automountServiceAccountToken: false, securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
          containers: [{ name: nombre, image: IMAGEN, imagePullPolicy: 'IfNotPresent', args: comps, ports: puertos,
            env: [{ name: 'SOA_DNS', value: 'si' }, { name: 'SOA_ESCUCHAR', value: '0.0.0.0' }, { name: 'SOA_DEMO', value: 'no' }],
            securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
            // Solicitudes chicas para que quepa en un nodo de 2 núcleos (el runner del CI); el HPA mide el uso contra la solicitud del gateway
            resources: esGateway ? { requests: { cpu: '100m', memory: '96Mi' }, limits: { cpu: '1', memory: '256Mi' } } : { requests: { cpu: '50m', memory: '128Mi' }, limits: { cpu: '1', memory: '512Mi' } },
            readinessProbe: esGateway ? { httpGet: { path: '/auth/modo', port: 8080 }, periodSeconds: 3 } : sondaTcp,
            livenessProbe: { ...sondaTcp, initialDelaySeconds: 15, periodSeconds: 10 },
            volumeMounts: montajes }],
          volumes: volumenes } } } });
  for (const c of comps) {
    const ports = [{ name: 'p', port: COMPONENTES[c].puerto, targetPort: COMPONENTES[c].puerto }];
    if (c === 'gateway') ports.push({ name: 'https', port: 8443, targetPort: 8443 });
    y({ apiVersion: 'v1', kind: 'Service', metadata: { name: c, namespace: NS }, spec: { selector: { app: nombre }, ports } });
  }
}

// Autoescalado horizontal del borde: el gateway no guarda estado, así que puede tener varias réplicas.
// Los servicios con datos escalarán igual cuando su estado viva en PostgreSQL (fase 2); en el prototipo guardan archivos.
y({ apiVersion: 'autoscaling/v2', kind: 'HorizontalPodAutoscaler', metadata: { name: 'gateway', namespace: NS },
  spec: { scaleTargetRef: { apiVersion: 'apps/v1', kind: 'Deployment', name: 'gateway' }, minReplicas: 2, maxReplicas: 6, // dos como mínimo: si una réplica cae, el borde sigue atendiendo (RNF02)
    metrics: [{ type: 'Resource', resource: { name: 'cpu', target: { type: 'Utilization', averageUtilization: 60 } } }],
    behavior: { scaleDown: { stabilizationWindowSeconds: 60 } } } });

// Red: todo cerrado por defecto y solo los caminos que la arquitectura permite
const desde = (...apps) => apps.map((a) => ({ podSelector: { matchLabels: { app: a } } }));
y({ apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'cerrado-por-defecto', namespace: NS }, spec: { podSelector: {}, policyTypes: ['Ingress'] } });
y({ apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'gateway-publico', namespace: NS },
  spec: { podSelector: { matchLabels: { app: 'gateway' } }, policyTypes: ['Ingress'], ingress: [{ ports: [{ port: 8080 }, { port: 8443 }] }] } });
y({ apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'plataforma-y-servicios', namespace: NS },
  spec: { podSelector: { matchExpressions: [{ key: 'app', operator: 'In', values: ['plataforma', 'servicios-entidad', 'servicios-tarea-utilidad'] }] }, policyTypes: ['Ingress'],
    ingress: [{ from: desde('gateway', 'plataforma', 'servicios-entidad', 'servicios-tarea-utilidad') }] } });
y({ apiVersion: 'networking.k8s.io/v1', kind: 'NetworkPolicy', metadata: { name: 'legados-solo-desde-el-esb', namespace: NS },
  spec: { podSelector: { matchLabels: { app: 'legados' } }, policyTypes: ['Ingress'], ingress: [{ from: desde('plataforma') }] } });

// Prueba de carga DENTRO del clúster (sin túneles): un Job con la misma imagen que ataca al Service del gateway
const trabajoCarga = (nombre, rps, segundos) => ({ apiVersion: 'batch/v1', kind: 'Job', metadata: { name: nombre, namespace: NS },
  spec: { backoffLimit: 0, template: { metadata: { labels: { app: 'prueba-carga' } }, spec: { restartPolicy: 'Never', automountServiceAccountToken: false,
    securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
    containers: [{ name: 'carga', image: IMAGEN, imagePullPolicy: 'IfNotPresent', command: ['node', 'scripts/carga.js', '--rps', String(rps), '--segundos', String(segundos), '--reservas', '20'],
      env: [{ name: 'CARGA_HOST', value: 'gateway' }],
      securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
      resources: { requests: { cpu: '50m', memory: '128Mi' }, limits: { cpu: '1', memory: '256Mi' } },
      volumeMounts: [{ name: 'secretos', mountPath: '/app/.secretos', readOnly: true }, { name: 'datos', mountPath: '/app/datos' }] }],
    volumes: [{ name: 'secretos', projected: { sources: [{ secret: { name: 'soa-secretos', items: [{ key: 'boveda.json', path: 'boveda.json' }, { key: 'usuarios.json', path: 'usuarios.json' }] } },
      { secret: { name: 'soa-tls', items: [{ key: 'gateway.crt', path: 'tls/gateway.crt' }] } }] } }, { name: 'datos', emptyDir: {} }] } } } });
const pruebas = [trabajoCarga('carga-rnf01', 120, 60), trabajoCarga('carga-autoescalado', 280, 180)];
fs.writeFileSync(path.join(__dirname, '..', 'deploy', 'k8s', 'pruebas-carga.yaml'), `# Generado por scripts/generar-k8s.js: no editar a mano.\n${pruebas.map((d) => `---\n${JSON.stringify(d, null, 1)}`).join('\n')}\n`);

// YAML sin dependencias: JSON es YAML válido, un documento por objeto
const salida = path.join(__dirname, '..', 'deploy', 'k8s', 'estarbien.yaml');
fs.mkdirSync(path.dirname(salida), { recursive: true });
fs.writeFileSync(salida, `# Generado por scripts/generar-k8s.js: no editar a mano.\n${docs.map((d) => `---\n${JSON.stringify(d, null, 1)}`).join('\n')}\n`);
console.log(`${docs.length} objetos en ${path.relative(process.cwd(), salida)}`);
