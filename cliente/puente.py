#!/usr/bin/env python3
"""Cliente de Egrégoroi para el plugin dsh-puente-egregoroi (proyecto #38 OOAZ).

Solo stdlib. Lee del entorno:
  PUENTE_URL    base del plugin, ej. https://<host>.ts.net:3444 (tailnet)
  PUENTE_TOKEN  token compartido (jamás en el repo ni en el chat)

Uso:
  puente.py salud
  puente.py sesiones
  puente.py eventos <id-sesion> [desde] [limite]
"""

import json
import os
import sys
import urllib.error
import urllib.request


def pedir(ruta):
    base = os.environ.get("PUENTE_URL", "").rstrip("/")
    token = os.environ.get("PUENTE_TOKEN", "")
    if not base or not token:
        print("Faltan PUENTE_URL y/o PUENTE_TOKEN en el entorno.", file=sys.stderr)
        return 2
    req = urllib.request.Request(
        base + ruta, headers={"Authorization": f"Bearer {token}"}
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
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
        return pedir(f"/sesiones/{argv[2]}/eventos?desde={desde}&limite={limite}")
    print(__doc__)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
