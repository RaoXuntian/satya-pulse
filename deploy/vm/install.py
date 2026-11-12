#!/usr/bin/env python3
"""Install an authenticated Satya Pulse release without changing existing Node, Xray or firewall rules."""

import argparse
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import platform
import pwd
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path("/opt/satya-pulse")
CONFIG = Path("/etc/satya-pulse")
PROXY_CONFIG = Path("/etc/satya-pulse-proxy/Caddyfile")
STATE = Path("/var/lib/satya-pulse")
MARKER = "# Managed by the Satya Pulse VM installer\n"
WEB = "satya-pulse-web.service"
PROXY = "satya-pulse-proxy.service"


def public_ip(value):
    address = ipaddress.IPv4Address(value)
    if not address.is_global:
        raise ValueError("A public IPv4 address is required")
    return str(address)


def origin_for(ip, port):
    if not 1024 <= port <= 65535 or port in (3000, 5432):
        raise ValueError("Choose an independent HTTPS port; 443 and existing backend ports are not replaced")
    return f"https://{public_ip(ip)}:{port}"


def proxy_config(ip, port):
    origin = origin_for(ip, port)
    return MARKER + f"""{{
    admin off
    auto_https disable_redirects
    log default {{
        format filter {{
            wrap json
            fields {{
                request>uri delete
                request>headers>Cookie delete
                request>headers>Authorization delete
            }}
        }}
    }}
}}

{origin} {{
    tls {{
        issuer acme {{
            dir https://acme-v02.api.letsencrypt.org/directory
            profile shortlived
            disable_tlsalpn_challenge
        }}
    }}
    reverse_proxy 127.0.0.1:3000 {{
        header_up X-Real-IP {{remote_host}}
        transport http {{
            dial_timeout 5s
            response_header_timeout 35s
        }}
    }}
}}

:80 {{
    redir {origin}{{uri}} 308
}}
"""


def web_unit():
    return MARKER + """[Unit]
Description=Satya Pulse web application
After=network-online.target postgresql@16-main.service
Wants=network-online.target
Requires=postgresql@16-main.service

[Service]
Type=simple
User=satya-pulse
Group=satya-pulse
WorkingDirectory=/opt/satya-pulse/current
EnvironmentFile=/etc/satya-pulse/app.env
ExecStartPre=/opt/satya-pulse/current/runtime/node scripts/migrate.mjs
ExecStart=/opt/satya-pulse/current/runtime/node scripts/remote-server.mjs
Restart=on-failure
RestartSec=5
TimeoutStartSec=90
TimeoutStopSec=45
MemoryHigh=512M
MemoryMax=768M
Nice=5
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/var/lib/satya-pulse
UMask=0077
LogRateLimitIntervalSec=30s
LogRateLimitBurst=100

[Install]
WantedBy=multi-user.target
"""


def proxy_unit():
    return MARKER + """[Unit]
Description=Satya Pulse IP HTTPS endpoint (independent of existing port 443)
After=network-online.target satya-pulse-web.service
Wants=network-online.target

[Service]
Type=simple
DynamicUser=true
StateDirectory=satya-pulse-proxy
StateDirectoryMode=0700
Environment=XDG_DATA_HOME=/var/lib/satya-pulse-proxy/data
Environment=XDG_CONFIG_HOME=/var/lib/satya-pulse-proxy/config
ExecStart=/opt/satya-pulse/current/proxy/caddy run --config /etc/satya-pulse-proxy/Caddyfile --adapter caddyfile
Restart=on-failure
RestartSec=5
MemoryMax=192M
NoNewPrivileges=true
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/var/lib/satya-pulse-proxy
UMask=0077
LogRateLimitIntervalSec=30s
LogRateLimitBurst=100

[Install]
WantedBy=multi-user.target
"""


def environment_text(origin, database_password):
    return MARKER + f"""NODE_ENV=production
NEXT_TELEMETRY_DISABLED=1
NODE_OPTIONS=--max-old-space-size=384
PORT=3000
SATYA_PULSE_DEPLOYMENT=remote
SATYA_PULSE_MODE=live
SATYA_PULSE_BIND_ADDRESS=127.0.0.1
SATYA_PULSE_PUBLIC_ORIGIN={origin}
DATABASE_URL=postgresql://satya_pulse:{database_password}@127.0.0.1:5432/satya_pulse
SATYA_PULSE_ADMIN_PASSWORD_HASH=
SATYA_PULSE_AUTH_SECRET={secrets.token_urlsafe(32)}
SATYA_PULSE_TRUST_PROXY_IP=true
SATYA_PULSE_LIVE_SETTINGS_FILE=/etc/satya-pulse/live-settings.json
SATYA_PULSE_X_SEND_ENABLED=false
X_BEARER_TOKEN=
"""


def migrate_admin_environment(text):
    retired = re.compile(r"^\s*(SATYA_PULSE_ADMIN_TOKEN|X_OAUTH_CLIENT_ID|X_OAUTH_CLIENT_SECRET)\s*=")
    lines = [line for line in text.splitlines() if not retired.match(line)]
    for key, value in (("SATYA_PULSE_ADMIN_PASSWORD_HASH", ""),
                       ("SATYA_PULSE_AUTH_SECRET", secrets.token_urlsafe(32)),
                       ("SATYA_PULSE_TRUST_PROXY_IP", "true")):
        if not any(re.match(rf"^\s*{key}\s*=", line) for line in lines):
            lines.append(f"{key}={value}")
    return "\n".join(lines) + "\n"


def run(args, *, input_text=None, capture=False, environment=None):
    return subprocess.run(args, input=input_text, text=True, check=True,
                          stdout=subprocess.PIPE if capture else None,
                          env=environment).stdout


def active(unit):
    return subprocess.run(["systemctl", "is-active", "--quiet", unit],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0


def owned_write(path, content, mode=0o644):
    if path.exists() and not path.read_text().startswith(MARKER):
        raise RuntimeError(f"Refusing to overwrite an unmanaged file: {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content)
    path.chmod(mode)


def preflight(ip, port):
    origin = origin_for(ip, port)
    if os.geteuid() != 0:
        raise RuntimeError("Run the reviewed installer with sudo")
    if platform.machine() != "x86_64":
        raise RuntimeError("This release requires x86_64")
    release = dict(line.split("=", 1) for line in Path("/etc/os-release").read_text().splitlines() if "=" in line)
    if release.get("ID", "").strip('"') != "ubuntu" or release.get("VERSION_ID", "").strip('"') != "24.04":
        raise RuntimeError("This installer is scoped to Ubuntu 24.04")
    for candidate, owner in ((80, PROXY), (port, PROXY), (3000, WEB)):
        occupied = run(["ss", "-H", "-ltn", f"sport = :{candidate}"], capture=True).strip()
        if occupied and not active(owner):
            raise RuntimeError(f"Port {candidate} is occupied by an existing service; nothing will be stopped")
    current = ROOT / "current"
    if current.exists() and (not current.is_symlink() or not current.resolve().is_relative_to(ROOT / "releases")):
        raise RuntimeError("Existing application path is not a managed release link")
    env_file = CONFIG / "app.env"
    if env_file.exists():
        existing = env_file.read_text()
        if not existing.startswith(MARKER) or f"SATYA_PULSE_PUBLIC_ORIGIN={origin}\n" not in existing:
            raise RuntimeError("Existing deployment origin/config differs; review it instead of overwriting secrets")
    elif shutil.which("psql") or Path("/etc/postgresql").exists():
        raise RuntimeError("An existing PostgreSQL installation needs review before adoption; it will not be overwritten")
    else:
        if any(directory.exists() and any(directory.iterdir()) for directory in (ROOT, CONFIG, STATE)):
            raise RuntimeError("Unmanaged application files already exist; review them before installation")
        try:
            pwd.getpwnam("satya-pulse")
            raise RuntimeError("An unmanaged satya-pulse account already exists")
        except KeyError:
            pass
    for managed in (PROXY_CONFIG, *(Path("/etc/systemd/system") / name for name in (WEB, PROXY))):
        if managed.exists() and not managed.read_text().startswith(MARKER):
            raise RuntimeError(f"Existing unmanaged service/configuration requires review: {managed}")
    return origin


def verify_archive(archive):
    checksum = archive.with_name(archive.name + ".sha256")
    expected = checksum.read_text().split()[0]
    if not re.fullmatch(r"[a-f0-9]{64}", expected):
        raise RuntimeError("Invalid artifact checksum")
    h = hashlib.sha256()
    with archive.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    if h.hexdigest() != expected:
        raise RuntimeError("Artifact checksum mismatch")
    return expected


def install(args):
    archive = Path(args.archive).resolve()
    checksum = verify_archive(archive)
    origin = preflight(args.public_ip, args.port)
    # Extraction is confined to a fresh temporary directory and rejects escaping links and paths.
    with tempfile.TemporaryDirectory(prefix="satya-pulse-install-") as directory:
        staging = Path(directory)
        with tarfile.open(archive, "r:gz") as package:
            package.extractall(staging, filter="data")
        app = staging / "satya-pulse"
        metadata = json.loads((app / "release.json").read_text())
        revision = metadata.get("sourceRevision", "")
        if not re.fullmatch(r"[a-f0-9]{40}", revision) or metadata.get("arch") != "x64" or not metadata.get("nodeVersion", "").startswith("v22."):
            raise RuntimeError("Unexpected release manifest")
        if run([str(app / "runtime/node"), "--version"], capture=True).strip() != metadata["nodeVersion"]:
            raise RuntimeError("Packaged Node version does not match the manifest")
        config_test = staging / "Caddyfile"
        config_test.write_text(proxy_config(args.public_ip, args.port))
        # Adapt parses configuration only; it does not request a certificate or bind server ports.
        run([str(app / "proxy/caddy"), "adapt", "--config", str(config_test), "--adapter", "caddyfile"], capture=True)
        first_install = not (CONFIG / "app.env").exists()
        if first_install:
            apt_env = {**os.environ, "DEBIAN_FRONTEND": "noninteractive", "NEEDRESTART_MODE": "l"}
            run(["apt-get", "update"], environment=apt_env)
            run(["apt-get", "install", "-y", "--no-install-recommends", "postgresql-16", "postgresql-client-16"], environment=apt_env)
            # This branch is reached only when preflight found no pre-existing PostgreSQL installation.
            for key, value in {
                "listen_addresses": "localhost", "shared_buffers": "64MB", "work_mem": "2MB",
                "maintenance_work_mem": "32MB", "max_connections": "20",
            }.items():
                run(["pg_conftool", "16", "main", "set", key, value])
            run(["systemctl", "restart", "postgresql@16-main.service"])
            pg_env = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"}
            psql = ["runuser", "-u", "postgres", "--", "psql", "-X",
                    "--host=/var/run/postgresql", "--port=5432", "--username=postgres", "--dbname=postgres"]
            existing = run(psql + ["-At", "-c", "SELECT 1 FROM pg_roles WHERE rolname='satya_pulse'"],
                           capture=True, environment=pg_env).strip()
            if existing:
                raise RuntimeError("Application database role already exists; refusing to reset its password")
            password = secrets.token_hex(32)
            run(psql + ["--set=ON_ERROR_STOP=1"],
                input_text=f"CREATE ROLE satya_pulse LOGIN PASSWORD '{password}' CONNECTION LIMIT 10;\n", environment=pg_env)
            run(["runuser", "-u", "postgres", "--", "createdb", "--host=/var/run/postgresql", "--port=5432",
                 "--username=postgres", "--maintenance-db=postgres", "--owner=satya_pulse", "satya_pulse"], environment=pg_env)
            try:
                pwd.getpwnam("satya-pulse")
                raise RuntimeError("An unmanaged satya-pulse account already exists")
            except KeyError:
                run(["useradd", "--system", "--home-dir", str(STATE), "--create-home", "--shell", "/usr/sbin/nologin", "satya-pulse"])
            CONFIG.mkdir(mode=0o750, parents=True, exist_ok=True)
            user = pwd.getpwnam("satya-pulse")
            os.chown(CONFIG, 0, user.pw_gid)
            owned_write(CONFIG / "app.env", environment_text(origin, password), 0o600)
            (CONFIG / "live-settings.json").touch(mode=0o640)
            os.chown(CONFIG / "live-settings.json", 0, user.pw_gid)

        environment_file = CONFIG / "app.env"
        previous_environment = environment_file.read_text()
        updated_environment = migrate_admin_environment(previous_environment)
        if updated_environment != previous_environment:
            owned_write(environment_file, updated_environment, 0o600)
        user = pwd.getpwnam("satya-pulse")
        cache = STATE / "cache"
        cache.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.chown(cache, user.pw_uid, user.pw_gid)
        release_dir = ROOT / "releases" / f"{revision[:12]}-{checksum[:12]}"
        ROOT.mkdir(mode=0o755, parents=True, exist_ok=True)
        ROOT.chmod(0o755)
        release_dir.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        release_dir.parent.chmod(0o755)
        if not release_dir.exists():
            shutil.copytree(app, release_dir, symlinks=True)
            for root, dirs, files in os.walk(release_dir):
                Path(root).chmod(0o755)
                for name in files:
                    file = Path(root) / name
                    if not file.is_symlink():
                        file.chmod(0o755 if os.access(file, os.X_OK) else 0o644)
            next_cache = release_dir / ".next/cache"
            if next_cache.exists():
                raise RuntimeError("Packaged build must not contain a mutable build cache")
            next_cache.symlink_to(cache)
        owned_write(PROXY_CONFIG, proxy_config(args.public_ip, args.port))
        PROXY_CONFIG.parent.chmod(0o755)
        for name, content in ((WEB, web_unit()), (PROXY, proxy_unit())):
            owned_write(Path("/etc/systemd/system") / name, content)
        next_link = ROOT / "current.next"
        if next_link.exists() or next_link.is_symlink():
            raise RuntimeError("Unexpected pending release link; inspect before retrying")
        next_link.symlink_to(release_dir)
        next_link.replace(ROOT / "current")
        run(["systemctl", "daemon-reload"])
        run(["systemctl", "enable", WEB, PROXY])
        run(["systemctl", "restart", WEB])
        run(["systemctl", "restart", PROXY])
        print(f"Installed source revision {revision}. Existing Node and port 443 services were not changed.")
        print(f"Endpoint: {origin}; open only TCP 80 and {args.port} in the cloud firewall for this application.")
        print("Health checks and HTTPS issuance are not proof of real X data. X sends remain disabled until explicit activation.")
        print("Secrets: /etc/satya-pulse/app.env (edit privately; never paste it into chat).")
        print("Set SATYA_PULSE_ADMIN_PASSWORD_HASH using scripts/hash-admin-password.mjs; use /admin/login for all sync operations.")
        print("Activation settings: /etc/satya-pulse/live-settings.json. An empty file deliberately leaves Live unavailable.")
        print(f"Read migration metadata with: journalctl -u {WEB} -n 40 --no-pager")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", required=True)
    parser.add_argument("--public-ip", required=True)
    parser.add_argument("--port", type=int, default=8443)
    args = parser.parse_args()
    try:
        install(args)
    except Exception as error:
        # Never print generated passwords, environment contents or SQL stdin.
        print(f"Installation stopped ({type(error).__name__}). No unrelated service will be stopped.", file=sys.stderr)
        if isinstance(error, (ValueError, RuntimeError, FileNotFoundError)):
            print(str(error), file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
