// dsh-puente-egregoroi — API HTTP con token sobre sessions/agents de Cordis.
// Proyecto #38 de OOAZ. Sin dependencias fuera de Node.
// Falla cerrado: sin token configurado no levanta servidor.
// Escritura apagada por defecto: las rutas POST responden 501 hasta que la
// config traiga escritura: true (Fase 3, con acceso de Osiel).

import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const name = 'puente-egregoroi';
export const inject = ['sessions', 'agents'];

const VERSION = '0.5.2';

function leerToken(config) {
  if (config.token) {
    const t = String(config.token).trim();
    if (t) return t;
  }
  if (config.tokenArchivo) {
    try {
      const t = readFileSync(config.tokenArchivo, 'utf8').trim();
      if (t) return t;
    } catch { /* sigue al entorno */ }
  }
  const env = config.tokenEnv || 'PUENTE_EGREGOROI_TOKEN';
  const t = (process.env[env] || '').trim();
  return t || null;
}

function tokenValido(req, esperado) {
  const cab = req.headers.authorization || '';
  const dado = cab.startsWith('Bearer ') ? cab.slice(7) : '';
  const a = Buffer.from(dado);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

function capacidades(servicio) {
  if (!servicio || (typeof servicio !== 'object' && typeof servicio !== 'function')) return [];
  const nombres = new Set(Object.keys(servicio));
  let proto = Object.getPrototypeOf(servicio);
  while (proto && proto !== Object.prototype) {
    for (const n of Object.getOwnPropertyNames(proto)) nombres.add(n);
    proto = Object.getPrototypeOf(proto);
  }
  return [...nombres].filter((n) => n !== 'constructor' && !n.startsWith('_')).sort();
}

async function llamar(servicio, candidatos, args) {
  for (const metodo of candidatos) {
    if (servicio && typeof servicio[metodo] === 'function') {
      return { metodo, valor: await servicio[metodo](...args) };
    }
  }
  return { metodo: null, valor: undefined };
}

function leerCuerpo(req) {
  return new Promise((resolve) => {
    let datos = '';
    let excedido = false;
    req.on('data', (trozo) => {
      if (excedido) return;
      datos += trozo;
      if (datos.length > 1_000_000) { excedido = true; resolve({ __excedido: true }); }
    });
    req.on('end', () => {
      try { resolve(datos ? JSON.parse(datos) : {}); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

function responder(res, codigo, cuerpo) {
  const texto = JSON.stringify(cuerpo);
  res.writeHead(codigo, { 'content-type': 'application/json; charset=utf-8' });
  res.end(texto);
}

const METODOS_EXT = [
  'android/ext/list', 'android/ext/install', 'android/ext/update', 'android/ext/updates',
  'android/ext/remove', 'android/ext/resume', 'android/ext/cancel', 'android/ext/inspect',
  'android/ext/setEnabled', 'android/ext/setRowEnabled', 'android/ext/askBeforeCall',
  'android/ext/market/setIndexes', 'android/ext/skills/setEnabled',
  'android/ext/detail', 'android/ext/log', 'android/ext/resolve', 'android/ext/commands',
  'android/ext/config/get', 'android/ext/config/set',
  'android/ext/skills/list', 'android/ext/skills/import', 'android/ext/skills/preview', 'android/ext/skills/remove',
  'android/ext/mcp/status', 'android/ext/mcp/install', 'android/ext/mcp/parse', 'android/ext/mcp/remove', 'android/ext/mcp/test',
  'android/ext/market/indexes', 'android/ext/market/search', 'android/ext/market/entry',
  'android/models/list', 'android/models/reasoning', 'android/reasoning/translate',
  'android/session/fork', 'android/session/mode', 'android/session/model',
  'android/session/permission', 'android/session/title',
];

function resolverExt(ctx, metodo) {
  try {
    const sdk = ctx.get ? ctx.get('sdkExtensions') : null;
    const viaSdk = sdk?.resolve?.(metodo);
    if (typeof viaSdk === 'function') return viaSdk;
  } catch { /* sigue por bail */ }
  try {
    const viaBail = ctx.bail ? ctx.bail('sdk-extensions/resolve', metodo) : undefined;
    if (typeof viaBail === 'function') return viaBail;
  } catch { /* sin resolver */ }
  return null;
}

export function apply(ctx, config = {}) {
  const puerto = Number(config.puerto || 3444);
  const escritura = config.escritura === true;
  const token = leerToken(config);
  if (!token) {
    throw new Error(
      'puente-egregoroi: sin token (campo token en Settings, variable ' +
      (config.tokenEnv || 'PUENTE_EGREGOROI_TOKEN') +
      ' o tokenArchivo). Falla cerrado: no se levanta servidor.'
    );
  }

  const servidor = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const ruta = url.pathname;

      if (!tokenValido(req, token)) {
        return responder(res, 401, { ok: false, error: 'token inválido o ausente' });
      }

      if (req.method === 'GET' && ruta === '/salud') {
        return responder(res, 200, {
          ok: true,
          plugin: 'dsh-puente-egregoroi',
          version: VERSION,
          escritura,
          rutas: ['/salud', '/superficie', '/inventario', '/sesiones',
            '/sesiones/:id/eventos', '/agentes', '/herramientas', '/plugins',
            '/trabajos', '/comandos', '/skills', '/almacenadas',
            '/almacenadas/:id/eventos', '/ext',
            'POST /sesiones', 'POST /sesiones/:id/mensajes', 'POST /ext'],
          capacidades: {
            sessions: capacidades(ctx.sessions),
            agents: capacidades(ctx.agents),
          },
        });
      }

      if (req.method === 'GET' && ruta === '/superficie') {
        const firmas = (servicio, metodos) => Object.fromEntries(
          metodos
            .filter((m) => servicio && typeof servicio[m] === 'function')
            .map((m) => [m, {
              aridad: servicio[m].length,
              firma: String(servicio[m]).slice(0, 400),
            }]),
        );
        const candidatos = [
          'sessions', 'agents', 'sessionController', 'goals', 'jobs', 'tasks',
          'approval', 'tools', 'fs', 'llm', 'schedule', 'cron', 'subagents',
          'workingDirectory', 'sessionPersistence', 'sessionQuery', 'commands',
          'webhookRuntime', 'systemPrompt', 'skills', 'web', 'connection',
        ];
        const servicios = {};
        for (const nombre of candidatos) {
          let servicio = null;
          try { servicio = (ctx.get ? ctx.get(nombre) : null) || ctx[nombre] || null; } catch { servicio = null; }
          if (servicio) servicios[nombre] = capacidades(servicio);
        }
        return responder(res, 200, {
          ok: true,
          servicios,
          sessions: firmas(ctx.sessions, ['create', 'get', 'list', 'fork', 'enter', 'prepare']),
          agents: firmas(ctx.agents, ['create', 'get', 'list', 'register', 'resume']),
        });
      }

      if (req.method === 'GET' && ruta === '/inventario') {
        const obtener = (nombre) => {
          try { return (ctx.get ? ctx.get(nombre) : null) || ctx[nombre] || null; }
          catch { return null; }
        };
        const candidatos = [
          'sessions', 'agents', 'sessionController', 'goals', 'jobs', 'tasks',
          'approval', 'tools', 'fs', 'llm', 'schedule', 'cron', 'subagents',
          'workingDirectory', 'sessionPersistence', 'sessionQuery', 'commands',
          'webhookRuntime', 'systemPrompt', 'skills', 'web', 'connection',
          'pluginManager', 'profileContext', 'workspaceRegistry', 'bash',
          'sandbox', 'codeRuntime', 'compact', 'planMode', 'userQuestions',
          'attachments', 'mcpResources', 'lsp', 'tokenMeter', 'agentLoop', 'androidExtensions', 'sdkExtensions', 'loader',
        ];
        const servicios = {};
        for (const nombre of candidatos) {
          const servicio = obtener(nombre);
          if (servicio) servicios[nombre] = capacidades(servicio);
        }
        // Tools: enumerar el registro por las formas conocidas, con honestidad
        const registroTools = obtener('tools');
        let tools = { presente: Boolean(registroTools), nombres: [], via: null };
        if (registroTools) {
          for (const metodo of ['definitions', 'list', 'getAll', 'all', 'entries', 'names']) {
            if (typeof registroTools[metodo] === 'function') {
              try {
                const valor = await registroTools[metodo]();
                const lista = Array.isArray(valor) ? valor : Object.values(valor || {});
                tools = {
                  presente: true,
                  via: metodo,
                  total: lista.length,
                  nombres: lista.map((x) => (typeof x === 'string' ? x : x?.name ?? x?.id ?? null)).filter(Boolean),
                };
                break;
              } catch { /* siguiente forma */ }
            }
          }
          if (!tools.via && registroTools.tools && typeof registroTools.tools === 'object') {
            const claves = registroTools.tools instanceof Map
              ? [...registroTools.tools.keys()]
              : Object.keys(registroTools.tools);
            tools = { presente: true, via: 'propiedad tools', total: claves.length, nombres: claves };
          }
        }
        // Plugins: pluginManager si la composición lo monta
        const gestor = obtener('pluginManager');
        let plugins = { presente: Boolean(gestor), lista: null };
        if (gestor) {
          for (const metodo of ['list', 'listPlugins', 'installed', 'all']) {
            if (typeof gestor[metodo] === 'function') {
              try {
                const valor = await gestor[metodo]();
                const cruda = Array.isArray(valor) ? valor : Object.values(valor || {});
                plugins = {
                  presente: true,
                  via: metodo,
                  total: cruda.length,
                  lista: cruda.map((x) => (typeof x === 'string'
                    ? x
                    : {
                        entrada: x?.entryId ?? x?.id ?? null,
                        modulo: x?.moduleName ?? x?.name ?? null,
                        activo: x?.enabled ?? null,
                        fase: x?.fiberPhase ?? null,
                      })),
                };
                break;
              } catch { /* siguiente forma */ }
            }
          }
        }
        return responder(res, 200, {
          ok: true,
          version: VERSION,
          servicios,
          totalServicios: Object.keys(servicios).length,
          tools,
          plugins,
        });
      }

      if (req.method === 'GET' && ruta === '/sesiones') {
        const { metodo, valor } = await llamar(ctx.sessions, ['list', 'all', 'entries', 'listSessions'], []);
        if (!metodo) {
          return responder(res, 501, {
            ok: false,
            error: 'ctx.sessions no expone método de listado conocido; ver /salud',
            capacidades: capacidades(ctx.sessions),
          });
        }
        const lista = Array.isArray(valor) ? valor : [];
        const ligero = url.searchParams.get('completo') !== '1';
        const sesiones = ligero
          ? lista.map((s) => ({
              id: s?.id ?? s?.sessionId ?? s?.name ?? null,
              claves: s && typeof s === 'object' ? Object.keys(s) : [],
              eventos: Array.isArray(s?.log) ? s.log.length : null,
              ultimoTipo: Array.isArray(s?.log) && s.log.length ? s.log[s.log.length - 1]?.type : null,
            }))
          : lista;
        return responder(res, 200, { ok: true, via: metodo, total: lista.length, sesiones });
      }

      if (ruta === '/almacenadas') {
        const consulta = (() => {
          try { return (ctx.get ? ctx.get('sessionQuery') : null) || ctx.sessionQuery || null; }
          catch { return null; }
        })();
        if (!consulta?.listSessions) {
          return responder(res, 501, { ok: false, error: 'sessionQuery.listSessions no disponible' });
        }
        let crudas = await consulta.listSessions();
        let lista = Array.isArray(crudas) ? crudas : (crudas?.sessions ?? Object.values(crudas || {}));
        let via = 'sessionQuery.listSessions';
        if (!lista.length) {
          for (const intento of [{}, { limit: 200 }, { includeArchived: true }]) {
            try {
              const r = await consulta.listSessions(intento);
              const l = Array.isArray(r) ? r : (r?.sessions ?? []);
              if (l.length) { lista = l; via = 'sessionQuery.listSessions(args)'; break; }
            } catch { /* siguiente forma */ }
          }
        }
        if (!lista.length) {
          const persistencia = (() => {
            try { return (ctx.get ? ctx.get('sessionPersistence') : null) || ctx.sessionPersistence || null; }
            catch { return null; }
          })();
          for (const metodo of ['list', 'listSessionDirs', 'listProjectDirs']) {
            if (!persistencia?.[metodo]) continue;
            try {
              const r = await persistencia[metodo]();
              const l = Array.isArray(r) ? r : (r?.sessions ?? r?.dirs ?? []);
              if (l.length) { lista = l; via = 'sessionPersistence.' + metodo; break; }
            } catch { /* siguiente método */ }
          }
        }
        const sesiones = [];
        for (const s of lista) {
          const id = s?.id ?? s?.sessionId ?? (typeof s === 'string' ? s : null);
          if (!id) continue;
          let titulo = s?.title ?? s?.name ?? null;
          if (!titulo && consulta.readTitle) {
            try { titulo = await consulta.readTitle(id); } catch { /* sin título legible */ }
          }
          sesiones.push({ id, titulo: typeof titulo === 'string' ? titulo : (titulo?.title ?? null) });
        }
        return responder(res, 200, { ok: true, via, total: sesiones.length, sesiones });
      }

      const mAlmacenada = ruta.match(/^\/almacenadas\/([^/]+)\/eventos$/);
      if (mAlmacenada) {
        const sessionId = decodeURIComponent(mAlmacenada[1]);
        const consulta = (() => {
          try { return (ctx.get ? ctx.get('sessionQuery') : null) || ctx.sessionQuery || null; }
          catch { return null; }
        })();
        if (!consulta?.listEvents) {
          return responder(res, 501, { ok: false, error: 'sessionQuery.listEvents no disponible' });
        }
        const crudos = await consulta.listEvents(sessionId);
        const eventos = Array.isArray(crudos) ? crudos : (crudos?.events ?? []);
        const desde = Math.max(0, Number(url.searchParams.get('desde') || 0));
        const limite = Math.min(500, Math.max(1, Number(url.searchParams.get('limite') || 100)));
        return responder(res, 200, {
          ok: true, via: 'sessionQuery.listEvents', sessionId,
          total: eventos.length, desde, eventos: eventos.slice(desde, desde + limite),
        });
      }

      const mEventos = ruta.match(/^\/sesiones\/([^/]+)\/eventos$/);
      if (req.method === 'GET' && mEventos) {
        const id = decodeURIComponent(mEventos[1]);
        const desde = Number(url.searchParams.get('desde') || 0);
        const limite = Math.min(Number(url.searchParams.get('limite') || 200), 1000);
        let metodo = null;
        let valor;
        if (ctx.sessions && typeof ctx.sessions.get === 'function') {
          const sesion = await ctx.sessions.get(id);
          if (sesion && Array.isArray(sesion.log)) {
            metodo = 'get().log';
            valor = sesion.log;
          }
        }
        if (!metodo) {
          ({ metodo, valor } = await llamar(
            ctx.sessions,
            ['events', 'log', 'history', 'getEvents', 'readLog'],
            [id]
          ));
        }
        if (!metodo) {
          return responder(res, 501, {
            ok: false,
            error: 'ctx.sessions no expone método de eventos conocido; ver /salud',
            capacidades: capacidades(ctx.sessions),
          });
        }
        const eventos = Array.isArray(valor) ? valor : (valor?.events ?? valor?.eventos ?? []);
        return responder(res, 200, {
          ok: true,
          via: metodo,
          sesion: id,
          total: eventos.length,
          eventos: eventos.slice(desde, desde + limite),
        });
      }

      const lecturas = {
        '/herramientas': ['tools', ['definitions', 'schemas']],
        '/plugins': ['pluginManager', ['listPlugins', 'list']],
        '/trabajos': ['jobs', ['list']],
        '/comandos': ['commands', ['list']],
        '/skills': ['skills', ['list']],
      };
      if (req.method === 'GET' && lecturas[ruta]) {
        const [nombreServicio, metodos] = lecturas[ruta];
        let servicio = null;
        try { servicio = (ctx.get ? ctx.get(nombreServicio) : null) || ctx[nombreServicio] || null; }
        catch { servicio = null; }
        if (!servicio) {
          return responder(res, 501, { ok: false, error: `servicio ${nombreServicio} no montado en esta composición` });
        }
        const { metodo, valor } = await llamar(servicio, metodos, []);
        if (!metodo) {
          return responder(res, 501, { ok: false, error: `${nombreServicio} sin método de listado conocido`, capacidades: capacidades(servicio) });
        }
        const lista = Array.isArray(valor) ? valor : Object.values(valor || {});
        return responder(res, 200, {
          ok: true,
          via: `${nombreServicio}.${metodo}`,
          total: lista.length,
          elementos: lista.map((x) => (typeof x === 'string' ? x : {
            nombre: x?.name ?? x?.moduleName ?? x?.id ?? x?.entryId ?? null,
            activo: x?.enabled ?? null,
            claves: x && typeof x === 'object' ? Object.keys(x) : [],
          })),
        });
      }

      if (req.method === 'GET' && ruta === '/agentes') {
        const { metodo, valor } = await llamar(ctx.agents, ['list', 'all', 'entries'], []);
        if (!metodo) {
          return responder(res, 501, {
            ok: false,
            error: 'ctx.agents no expone método de listado conocido; ver /salud',
            capacidades: capacidades(ctx.agents),
          });
        }
        const lista = Array.isArray(valor) ? valor : Object.values(valor || {});
        return responder(res, 200, {
          ok: true,
          via: metodo,
          total: lista.length,
          agentes: lista.map((a) => ({
            id: a?.id ?? a?.agentId ?? a?.name ?? null,
            sesion: a?.sessionId ?? a?.session?.id ?? null,
            claves: a && typeof a === 'object' ? Object.keys(a) : [],
          })),
        });
      }

      if (req.method === 'GET' && ruta === '/ext') {
        const disponibles = METODOS_EXT.filter((m) => resolverExt(ctx, m));
        return responder(res, 200, { ok: true, via: 'sdk-extensions/resolve', total: disponibles.length, metodos: disponibles });
      }

      if (req.method === 'POST') {
        if (!escritura) {
          return responder(res, 501, {
            ok: false,
            error: 'escritura apagada en config (Fase 3, con acceso de Osiel)',
          });
        }
        const cuerpo = await leerCuerpo(req);

        if (ruta === '/ext') {
          const metodo = typeof cuerpo.metodo === 'string' ? cuerpo.metodo : '';
          if (!METODOS_EXT.includes(metodo)) {
            return responder(res, 400, { ok: false, error: 'método fuera del catálogo android/ext', metodo });
          }
          const handler = resolverExt(ctx, metodo);
          if (!handler) {
            return responder(res, 501, { ok: false, error: 'método no resoluble en esta composición', metodo });
          }
          const resultado = await handler(cuerpo.params ?? {});
          return responder(res, 200, { ok: true, metodo, resultado });
        }

        if (cuerpo.__excedido) {
          return responder(res, 413, { ok: false, error: 'cuerpo mayor a 1 MB' });
        }
        const texto = String(cuerpo.mensaje || cuerpo.prompt || '').trim();
        if (!texto) {
          return responder(res, 400, { ok: false, error: 'falta mensaje' });
        }
        const controlador = (() => {
          try { return (ctx.get ? ctx.get('sessionController') : null) || ctx.sessionController || null; }
          catch { return null; }
        })();
        const contenido = [{ type: 'text', text: texto }];

        if (ruta === '/sesiones') {
          if (controlador && typeof controlador.create === 'function' && typeof controlador.prompt === 'function') {
            const creada = await controlador.create({
              ...(cuerpo.cwd ? { cwd: cuerpo.cwd } : {}),
              ...(cuerpo.agentPreset ? { agentPreset: cuerpo.agentPreset } : {}),
            });
            const sessionId = creada?.sessionId ?? creada?.id;
            await controlador.prompt({
              requestId: globalThis.crypto?.randomUUID?.() || String(Date.now()),
              sessionId,
              mode: 'queue',
              content: contenido,
              clientTimeZone: 'America/Mexico_City',
            }, new AbortController().signal);
            return responder(res, 200, { ok: true, via: 'sessionController', sessionId });
          }
          if (ctx.agents && typeof ctx.agents.create === 'function') {
            let provider = cuerpo.provider;
            let model = cuerpo.model;
            if (!provider || !model) {
              try {
                const existentes = await ctx.sessions.list();
                for (const s of existentes || []) {
                  const sel = [...(s?.log || [])].reverse().find((e) => e?.type === 'model/selection');
                  if (sel?.data?.provider && sel?.data?.model) {
                    provider = provider || sel.data.provider;
                    model = model || sel.data.model;
                    break;
                  }
                }
              } catch { /* sin selección previa */ }
            }
            if (!provider || !model) {
              // sessions.list() solo trae vivas; la selección vive en las
              // almacenadas: sessionQuery.listSessions + listEvents.
              try {
                const consulta = (ctx.get ? ctx.get('sessionQuery') : null) || ctx.sessionQuery || null;
                const almacenadas = consulta?.listSessions ? await consulta.listSessions() : [];
                const lista = Array.isArray(almacenadas) ? almacenadas : Object.values(almacenadas || {});
                for (const sAlm of lista.slice(0, 8)) {
                  const idAlm = sAlm?.id ?? sAlm?.sessionId ?? (typeof sAlm === 'string' ? sAlm : null);
                  if (!idAlm || !consulta.listEvents) continue;
                  const eventos = await consulta.listEvents(idAlm);
                  const evLista = Array.isArray(eventos) ? eventos : (eventos?.events ?? []);
                  const sel = [...evLista].reverse().find((e) => e?.type === 'model/selection');
                  if (sel?.data?.provider && sel?.data?.model) {
                    provider = provider || sel.data.provider;
                    model = model || sel.data.model;
                    break;
                  }
                }
              } catch { /* sin selección almacenada legible */ }
            }
            if (!provider || !model) {
              return responder(res, 501, {
                ok: false,
                error: 'sin sessionController y sin provider/model conocidos; mándalos en el cuerpo',
              });
            }
            const sessionId = cuerpo.sessionId
              || `puente-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const handle = await ctx.agents.create({
              sessionId,
              agentOptions: { provider, model },
              ...(cuerpo.cwd ? { meta: { cwd: cuerpo.cwd } } : {}),
            });
            const agente = handle?.agent || handle;
            agente.followup({
              id: globalThis.crypto?.randomUUID?.() || String(Date.now()),
              role: 'user',
              content: contenido,
              source: { kind: 'user' },
            });
            return responder(res, 200, { ok: true, via: 'agents.create', sessionId, provider, model });
          }
          return responder(res, 501, {
            ok: false,
            error: 'sin sessionController ni agents.create en esta composición; ver /superficie',
          });
        }

        const mMensajes = ruta.match(/^\/sesiones\/([^/]+)\/mensajes$/);
        if (mMensajes) {
          const sessionId = decodeURIComponent(mMensajes[1]);
          const modo = cuerpo.modo === 'steer' ? 'steer' : 'queue';
          if (controlador && typeof controlador.prompt === 'function') {
            await controlador.prompt({
              requestId: globalThis.crypto?.randomUUID?.() || String(Date.now()),
              sessionId,
              mode: modo,
              content: contenido,
              clientTimeZone: 'America/Mexico_City',
            }, new AbortController().signal);
            return responder(res, 200, { ok: true, via: 'sessionController.prompt', sessionId, modo });
          }
          let agente = ctx.agents?.get?.(sessionId);
          let via = 'agents.followup';
          if (!agente && ctx.agents && typeof ctx.agents.resume === 'function') {
            const handle = await ctx.agents.resume({ resumeSessionId: sessionId });
            agente = handle?.agent ?? handle;
            via = 'agents.resume+followup';
          }
          if (agente && typeof agente.followup === 'function') {
            const mensaje = { content: contenido, source: { kind: 'user' } };
            if (modo === 'steer' && typeof agente.steer === 'function') agente.steer(mensaje);
            else agente.followup(mensaje);
            return responder(res, 200, { ok: true, via, sessionId, modo });
          }
          return responder(res, 404, {
            ok: false,
            error: 'sin sessionController ni agente vivo para esa sesión',
            sessionId,
          });
        }

        return responder(res, 404, { ok: false, error: 'ruta POST no existe', ruta });
      }

      return responder(res, 404, { ok: false, error: 'ruta no existe', ruta });
    } catch (e) {
      return responder(res, 500, { ok: false, error: String(e?.message || e) });
    }
  });

  servidor.listen(puerto, config.host || '127.0.0.1');
  ctx.effect?.(() => () => servidor.close());
  return servidor;
}
