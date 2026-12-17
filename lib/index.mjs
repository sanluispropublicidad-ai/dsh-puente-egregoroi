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

const VERSION = '0.1.0';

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

function responder(res, codigo, cuerpo) {
  const texto = JSON.stringify(cuerpo);
  res.writeHead(codigo, { 'content-type': 'application/json; charset=utf-8' });
  res.end(texto);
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
          capacidades: {
            sessions: capacidades(ctx.sessions),
            agents: capacidades(ctx.agents),
          },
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
        return responder(res, 200, { ok: true, via: metodo, sesiones: valor ?? [] });
      }

      const mEventos = ruta.match(/^\/sesiones\/([^/]+)\/eventos$/);
      if (req.method === 'GET' && mEventos) {
        const id = decodeURIComponent(mEventos[1]);
        const desde = Number(url.searchParams.get('desde') || 0);
        const limite = Math.min(Number(url.searchParams.get('limite') || 200), 1000);
        const { metodo, valor } = await llamar(
          ctx.sessions,
          ['events', 'log', 'history', 'getEvents', 'readLog'],
          [id]
        );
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

      if (req.method === 'POST') {
        if (!escritura) {
          return responder(res, 501, {
            ok: false,
            error: 'escritura apagada en config (Fase 3, con acceso de Osiel)',
          });
        }
        return responder(res, 501, {
          ok: false,
          error: 'rutas de escritura aún no implementadas; dependen de la superficie real (Fase 0)',
        });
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
