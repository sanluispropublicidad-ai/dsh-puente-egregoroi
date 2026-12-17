#!/usr/bin/env python3
"""Cliente de Egrégoroi para el plugin dsh-puente-egregoroi (proyecto #38 OOAZ).

Solo stdlib. Lee del entorno:
  PUENTE_URL    base del plugin, ej. http://100.76.161.40:3444 (tailnet)
  PUENTE_TOKEN  token compartido (jamás en el repo ni en el chat)
  PUENTE_PROXY  "tailnet" para salir por el proxy Tailscale de la VM
                (puerto 3130 derivado de HTTPS_PROXY), una URL de proxy
                explícita, o vacío para conexión directa (localhost)

Uso:
  puente.py salud
  puente.py sesiones
  puente.py eventos <id-sesion> [desde] [limite]
"""

import os
import sys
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


def pedir(ruta):
    base = os.environ.get("PUENTE_URL", "").rstrip("/")
    token = os.environ.get("PUENTE_TOKEN", "")
    if not base or not token:
        print("Faltan PUENTE_URL y/o PUENTE_TOKEN en el entorno.", file=sys.stderr)
        return 2
    opener = abridor()
    if opener is None:
        return 2
    req = urllib.request.Request(
        base + ruta, headers={"Authorization": f"Bearer {token}"}
    )
    try:
        with opener.open(req, timeout=20) as r:
            print(r.read().decode("utf-8"))
            return 0
    except urllib.error.HTTPError as e:
        print(f"HTTP {e.code}: {e.read().decode('utf-8', 'replace')}", file=sys.stderr)
        return 1
    except OSError as e:
        print(f"Sin conexión con el puente: {e}", file=sys.stderr)
        return 1


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    cmd = argv[1]
    if cmd == "salud":
        return pedir("/salud")
    if cmd == "sesiones":
        return pedir("/sesiones")
    if cmd == "eventos" and len(argv) >= 3:
        desde = argv[3] if len(argv) > 3 else "0"
        limite = argv[4] if len(argv) > 4 else "200"
        sid = urllib.parse.quote(argv[2], safe="")
        return pedir(f"/sesiones/{sid}/eventos?desde={desde}&limite={limite}")
    print(__doc__)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
