# dsh-puente-egregoroi

Plugin **host-only** de DeepSeek Harness (DSH): inyecta los servicios
`sessions` y `agents` de Cordis y expone una API HTTP pequeña con token, para
que un operador externo liste sesiones, lea su registro de eventos y —solo
con escritura autorizada— cree sesiones con contrato y recoja resultados,
sin manejar la interfaz de DSH como humano.

## Seguridad por defecto

- Sin token configurado no hay servidor: falla cerrado.
- Autenticación `Authorization: Bearer <token>`, comparación en tiempo
  constante. Sin token o con token equivocado: `401`.
- Escritura apagada por defecto (`escritura: false`): las rutas POST
  responden `501` hasta que el dueño la encienda expresamente.
- El servidor escucha en `127.0.0.1`. Quién lo expone fuera del equipo es
  el transporte que el dueño elija (tailnet o equivalente), nunca este
  plugin. No lo expongas a internet público.

## Instalación (DSH-Android)

1. En DSH-Android: **Plugins → Add plugin**.
2. Pega el link de este repo:
   `https://github.com/sanluispropublicidad-ai/dsh-puente-egregoroi`
3. Crea una sesión nueva para que el bundle cargue.

## Configuración

En `cordis.patch.yml`, fila `puente-egregoroi`:

- `puerto`: puerto local (por defecto `3444`).
- `tokenEnv`: nombre de la variable de entorno con el token
  (por defecto `PUENTE_EGREGOROI_TOKEN`), o `tokenArchivo`: ruta a un
  archivo que contiene solo el token.
- `escritura`: `false` por defecto. Enciéndela solo cuando quieras que el
  operador pueda crear sesiones y mandar mensajes.
- `espaciosPermitidos`: lista blanca de espacios para escritura.

El token jamás va en el repo ni en el chat: vive en el equipo y en el
operador, y se rota cuando haga falta.

## Rutas

- `GET /salud` — versión, estado de escritura y mapa de capacidades reales
  de `ctx.sessions` / `ctx.agents` en la instalación.
- `GET /sesiones` — lista de sesiones, si el servicio lo expone; si no,
  `501` honesto con el mapa de capacidades.
- `GET /sesiones/:id/eventos?desde=&limite=` — cola paginada del registro
  de eventos de una sesión (límite máximo 1000).
- `POST /sesiones`, `POST /sesiones/:id/mensajes` — escritura; `501`
  mientras `escritura` esté apagada.

## Cliente

`cliente/puente.py` (solo stdlib): lee `PUENTE_URL` y `PUENTE_TOKEN` del
entorno. Comandos: `salud`, `sesiones`, `eventos <id> [desde] [limite]`.

## Estado

v0.1.0, solo lectura. DSH es developer preview: verifica la superficie con
`/salud` en tu instalación antes de confiar en una ruta.
