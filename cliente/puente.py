#!/usr/bin/env python3
"""Cliente de Egrégoroi para el plugin dsh-puente-egregoroi (proyecto #38 OOAZ).

Solo stdlib. Lee del entorno:
  PUENTE_URL    base del plugin, ej. http://100.76.161.40:3444 (tailnet)
  PUENTE_TOKEN  token compartido (jamás en el repo ni en el chat)
  PUENTE_PROXY  "tailnet" para salir por el proxy Tailscale de la VM
                (puerto 3130 derivado de HTTPS_PROXY), una URL de proxy
                explícita, o vacío para conexión directa (localhost)

Uso:
  puente.py salud | superficie | inventario | sesiones | agentes
  puente.py eventos <id-sesion> [desde] [limite]
  puente.py crear <mensaje...>            (POST /sesiones, escritura)
  puente.py mensaje <id> <texto...>       (POST .../mensajes, queue)
  puente.py steer <id> <texto...>         (POST .../mensajes, steer)
  puente.py esperar <id> [segundos]       sondea eventos hasta que el
                                          registro deja de crecer
"""

import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request


def abridor():
    proxy = os.environ.get("PUENTE_PROXY", "").strip()
    if proxy == "tailnet":
        base = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or ""
        if not base:
            print("PUENTE_PROXY=tailnet pero no hay HTTPS_PROXY del que derivar el 3130.",
                  file=sys.stderr)
            return None
        proxy = base.rsplit(":", 1)[0] + ":3130"
    if proxy:
        return urllib.request.build_opener(
            urllib.request.ProxyHandler({"http": proxy, "https": proxy})
        )
    # Sin proxy explícito: conexión directa, sin heredar el proxy de egreso
    # del entorno (ese no alcanza la tailnet ni localhost del plugin).
    return urllib.request.build_opener(urllib.request.ProxyHandler({}))


def pedir(ruta, cuerpo=None):
    base = os.environ.get("PUENTE_URL", "").rstrip("/")
    token = os.environ.get("PUENTE_TOKEN", "")
    if not base or not token:
        print("Faltan PUENTE_URL y/o PUENTE_TOKEN en el entorno.", file=sys.stderr)
        return None
    opener = abridor()
    if opener is None:
        return None
    datos = None
    cabeceras = {"Authorization": f"Bearer {token}"}
    if cuerpo is not None:
        datos = json.dumps(cuerpo).encode("utf-8")
        cabeceras["Content-Type"] = "application/json"
    req = urllib.request.Request(base + ruta, data=datos, headers=cabeceras)
    try:
        with opener.open(req, timeout=20) as r:
            texto = r.read().decode("utf-8")
            print(texto)
            return texto
    except urllib.error.HTTPError as e:
        print(f"HTTP {e.code}: {e.read().decode('utf-8', 'replace')}", file=sys.stderr)
        return None
    except OSError as e:
        print(f"Sin conexión con el puente: {e}", file=sys.stderr)
        return None


def esperar(sid, segundos):
    """Sondea /eventos hasta que el total deja de crecer dos veces seguidas."""
    limite_tiempo = time.time() + segundos
    ultimo_total = -1
    quieto = 0
    while time.time() < limite_tiempo:
        texto = pedir_quieto(f"/sesiones/{urllib.parse.quote(sid, safe='')}/eventos?desde=0&limite=1")
        if texto is None:
            return 1
        total = json.loads(texto).get("total", 0)
        print(f"eventos: {total}", file=sys.stderr)
        if total == ultimo_total and total > 0:
            quieto += 1
            if quieto >= 2:
                return 0
        else:
            quieto = 0
        ultimo_total = total
        time.sleep(3)
    print("esperar: se agotó el tiempo sin quietud.", file=sys.stderr)
    return 1


def pedir_quieto(ruta):
    """Como pedir() pero sin imprimir el cuerpo (para sondeos)."""
    import io
    import contextlib
    bufer = io.StringIO()
    with contextlib.redirect_stdout(bufer):
        resultado = pedir(ruta)
    return resultado


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    cmd = argv[1]
    simples = {"salud": "/salud", "superficie": "/superficie",
               "inventario": "/inventario", "sesiones": "/sesiones",
               "agentes": "/agentes", "herramientas": "/herramientas",
               "plugins": "/plugins", "trabajos": "/trabajos",
               "comandos": "/comandos", "skills": "/skills"}
    if cmd in simples:
        return 0 if pedir(simples[cmd]) is not None else 1
    if cmd == "eventos" and len(argv) >= 3:
        desde = argv[3] if len(argv) > 3 else "0"
        limite = argv[4] if len(argv) > 4 else "200"
        sid = urllib.parse.quote(argv[2], safe="")
        return 0 if pedir(f"/sesiones/{sid}/eventos?desde={desde}&limite={limite}") is not None else 1
    if cmd == "crear" and len(argv) >= 3:
        return 0 if pedir("/sesiones", {"mensaje": " ".join(argv[2:])}) is not None else 1
    if cmd in ("mensaje", "steer") and len(argv) >= 4:
        sid = urllib.parse.quote(argv[2], safe="")
        cuerpo = {"mensaje": " ".join(argv[3:]),
                  "modo": "steer" if cmd == "steer" else "queue"}
        return 0 if pedir(f"/sesiones/{sid}/mensajes", cuerpo) is not None else 1
    if cmd == "esperar" and len(argv) >= 3:
        return esperar(argv[2], int(argv[3]) if len(argv) > 3 else 120)
    print(__doc__)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
