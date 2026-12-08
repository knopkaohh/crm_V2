#!/usr/bin/env bash
# Почему с компьютера CRM открывается, а с телефона нет.
# На FirstVDS чаще всего два случая:
#   1. У домена есть IPv6 (AAAA), а nginx слушает только IPv4. Телефон идёт по IPv6 и зависает.
#   2. Nginx отдаёт сайт по HTTP/2. Safari на iPhone обрывает соединение, Chrome на компьютере нет.
#
# Запуск на сервере от root, из корня репозитория или по прямой ссылке:
#   bash scripts/fix-phone-access.sh
# Скрипт делает копию конфигов nginx, правит только сайты CRM (proxy на 3000/3001)
# и откатывает правку, если nginx -t не проходит.

set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Нужны права root. В ISPmanager откройте оболочку от root и запустите снова." >&2
  exit 1
fi

if ! command -v nginx >/dev/null 2>&1; then
  echo "nginx не найден. На этом сервере сайт отдаёт не nginx, скрипт его не трогает." >&2
  exit 1
fi

python3 - << 'PY'
import datetime
import glob
import os
import re
import shutil
import socket
import subprocess

CRM_PORTS = ("3000", "3001")
backup_root = "/root/crm-nginx-backup-" + datetime.datetime.now().strftime("%Y%m%d-%H%M%S")

def run(cmd):
    return subprocess.run(cmd, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

def listening_v6_443():
    out = run(["ss", "-lnt"]).stdout
    return any(re.search(r"\[::\]:443\b", line) or re.search(r"\[::ffff:0:0\]:443", line) for line in out.splitlines())

def local_ipv6():
    out = run(["ip", "-6", "addr", "show", "scope", "global"]).stdout
    return re.findall(r"inet6 ([0-9a-f:]+)/", out)

def nginx_files():
    roots = [
        "/etc/nginx/vhosts",
        "/etc/nginx/vhosts-resources",
        "/etc/nginx/conf.d",
        "/etc/nginx/sites-enabled",
        "/etc/nginx/sites-available",
    ]
    found = []
    for root in roots:
        found.extend(glob.glob(root + "/**/*.conf", recursive=True))
        found.extend(glob.glob(root + "/*.conf"))
    # uniq, keep stable order
    seen = set()
    ordered = []
    for path in found:
        if path not in seen and os.path.isfile(path):
            seen.add(path)
            ordered.append(path)
    return ordered

def is_crm_config(text):
    return any(f":{port}" in text or f"localhost:{port}" in text or f"127.0.0.1:{port}" in text for port in CRM_PORTS)

def server_names(text):
    names = []
    for match in re.finditer(r"^\s*server_name\s+([^;]+);", text, re.M):
        for name in match.group(1).split():
            if name not in ("_", "localhost") and "." in name:
                names.append(name)
    return names

def dig_aaaa(name):
    out = run(["dig", "+short", name, "AAAA"]).stdout
    return [line.strip().rstrip(".") for line in out.splitlines() if line.strip() and " " not in line.strip()]

changed = []
crm_names = []
candidates = [path for path in nginx_files() if is_crm_config(open(path, encoding="utf-8", errors="replace").read())]

if not candidates:
    print("Не нашёл конфиг nginx, который проксирует CRM на порт 3000 или 3001.")
    print("Проверьте, что frontend запущен: ss -lntp | grep -E '3000|3001'")
else:
    os.makedirs(backup_root, exist_ok=True)
    print(f"Копия конфигов: {backup_root}")
    for path in candidates:
        original = open(path, encoding="utf-8", errors="replace").read()
        crm_names.extend(server_names(original))
        updated = original
        updated = re.sub(r"(\blisten\b[^;]*?)\s+http2\b", r"\1", updated)
        updated = re.sub(r"^\s*http2\s+on\s*;\s*\n", "", updated, flags=re.M)
        server_extra = []
        if "large_client_header_buffers" not in updated:
            server_extra.append("    large_client_header_buffers 8 32k;")
        if "proxy_buffer_size" not in updated and "proxy_pass" in updated:
            server_extra.append("    proxy_buffer_size 32k;")
            server_extra.append("    proxy_buffers 8 32k;")
            server_extra.append("    proxy_busy_buffers_size 64k;")
        if server_extra:
            updated = re.sub(
                r"(server\s*\{)",
                r"\1\n" + "\n".join(server_extra),
                updated,
                count=1,
            )
        if updated != original:
            shutil.copy2(path, os.path.join(backup_root, path.replace("/", "_")))
            open(path, "w", encoding="utf-8").write(updated)
            changed.append(path)
            print(f"Обновлён {path}: выключен HTTP/2, увеличены буферы заголовков.")
        else:
            print(f"Без изменений: {path}")

    test = run(["nginx", "-t"])
    print(test.stdout.strip())
    if test.returncode != 0:
        print("nginx -t не прошёл, возвращаю копию.")
        for path in changed:
            backup = os.path.join(backup_root, path.replace("/", "_"))
            shutil.copy2(backup, path)
        raise SystemExit(1)
    if changed:
        reload = run(["nginx", "-s", "reload"])
        print(reload.stdout.strip() or "nginx перезагружен.")
    else:
        print("HTTP/2 уже выключен, буферы на месте. Конфиг не менял.")

print()
print("Порты CRM на сервере:")
ports = run(["ss", "-lntp"])
for line in ports.stdout.splitlines():
    if any(f":{port}" in line for port in ("80", "443", "3000", "3001")):
        print(" ", line)

print()
names = []
seen = set()
for name in crm_names:
    if name not in seen:
        seen.add(name)
        names.append(name)

v6_listen = listening_v6_443()
local6 = local_ipv6()
if not names:
    print("Домен в конфиге nginx не найден, IPv6 не с чем сравнить.")
else:
    for name in names:
        aaaa = []
        try:
            aaaa = dig_aaaa(name)
        except Exception as error:
            print(f"{name}: dig не выполнился ({error})")
            continue
        print(f"{name}: AAAA = {', '.join(aaaa) if aaaa else 'нет'}")
        if not aaaa:
            continue
        if not local6:
            print(f"  У сервера нет своего IPv6, а у {name} есть AAAA. Телефон идёт на IPv6 и не открывает сайт.")
            print(f"  Удалите AAAA для {name} в ISPmanager → Управление DNS, либо в DNS FirstVDS/REG.RU.")
        elif not v6_listen:
            print(f"  nginx не слушает [::]:443, а AAAA есть. Телефон подключается по IPv6 в пустоту.")
            print(f"  Удалите AAAA для {name} или добавьте в server {{ }} строку: listen [::]:443 ssl;")
        else:
            extra = [addr for addr in aaaa if addr not in local6]
            if extra:
                print(f"  AAAA {', '.join(extra)} не совпадает с IPv6 этого сервера ({', '.join(local6)}).")
                print("  Удалите чужую AAAA-запись.")
            else:
                print("  IPv6 совпадает, nginx слушает 443. Это не причина.")

print()
if not any(f":3000" in line for line in ports.stdout.splitlines()):
    print("Frontend (порт 3000) не слушает. Сайт не откроется ни с телефона, ни с нового компьютера.")
    print("Из каталога CRM: pm2 status && pm2 restart crm-frontend crm-backend")
PY
