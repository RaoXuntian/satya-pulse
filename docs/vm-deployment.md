# Ubuntu VM deployment without replacing existing services

## Selected topology and limits

Target: an existing **Ubuntu 24.04 x86_64 VM**, with 2 vCPUs, 4 GiB RAM and an SSD.
Other applications already use memory and port 443. Do not stop them or replace the
server's root-owned NVM Node installation.

```text
Public TCP 80              -> Caddy ACME HTTP challenge / HTTPS redirect
Public TCP 8443 (HTTPS)    -> dedicated Caddy -> 127.0.0.1:3000 (Next.js)
Private 127.0.0.1:5432    -> local PostgreSQL 16
Existing TCP 443          -> existing application, unchanged
```

No Render/Neon account, new managed database, paid certificate, or additional VM is required.
Existing VM, storage, bandwidth and snapshot charges still follow the owner's cloud plan;
this is not a claim that those existing resources are free.

The packaged runtime is Node 22, isolated beneath `/opt/satya-pulse`. The web service has a
384 MiB V8 heap target and 768 MiB process-group hard limit. PostgreSQL starts with small
buffers and a 20-connection limit. These are conservative starting settings for a small site,
not proof that any traffic level fits the host. Existing swap is not modified. Builds and
full acceptance should run elsewhere, not compete with existing VM workloads.

## 1. Build or download a trusted private package

The maintainer can build the package outside the VM:

```sh
docker build -f deploy/vm/Package.Dockerfile \
  --build-arg SOURCE_REVISION="$(git rev-parse HEAD)" \
  --target artifacts --output type=local,dest=.test-build/vm-artifacts .
```

Use a reviewed clean checkout. Docker is a **build-time** tool here; it is not installed on
the target VM and does not change its forwarding/firewall rules.

The output contains:

- `satya-pulse-vm.tgz`: production Next.js output/dependencies, Node 22 with its license,
  pinned Caddy with its license, migrations and runtime scripts.
- `satya-pulse-vm.tgz.sha256`: package checksum.
- `install-vm.py`: the reviewed root installer.

Never substitute an arbitrary third-party installer/archive. Obtain these files from the
authenticated project repository's maintainer-produced artifact. Database backups,
environment files, `.git`, browser test output and production credentials are not packaged.

If GitHub CLI on the VM is not authenticated, use `gh auth login --web --git-protocol https`
and complete the device flow yourself. Do not post the resulting token in chat. Download
the exact artifact version supplied by the maintainer, not an unreviewed branch.

The repository includes a manual **Package Ubuntu VM** Actions workflow. It has read-only
repository permissions, no production secrets, no deployment step and no Release writes.
Check that the account has free Actions quota before choosing **Run workflow** on `main`;
do not enable paid usage if that quota is unavailable. The private artifact is named
`satya-pulse-vm-<full source commit>` and expires after one day to minimize storage use.
Download it from the successful run's Artifacts section or with:

```sh
gh run download RUN_ID --repo RaoXuntian/satya-pulse \
  --name satya-pulse-vm-FULL_COMMIT_SHA
```

The current cloud-agent channel cannot modify GitHub Releases. This workflow does not
attempt to bypass that restriction or publish a release; it produces an ordinary private
Actions build artifact after the owner explicitly starts it.

## 2. Firewall and IP-only HTTPS

Allow inbound **TCP 80 and 8443** for this site in the cloud firewall. Preserve existing
rules and port 443's service. Do not expose port 3000 or PostgreSQL 5432 publicly.
Keep SSH restricted to the owner's approved source addresses; this installer does not
open SSH to the world or change cloud/security-group rules.

Let's Encrypt publicly supports [six-day IP certificates](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability/).
The pinned Caddy version uses the `shortlived` ACME profile and **HTTP-01 only**; TLS-ALPN
validation is disabled so it never needs the existing service's port 443.
The persistent Caddy state directory preserves account/certificate state and renewal.
Leave TCP 80 reachable for renewals, keep the service running, and keep the VM clock accurate.

No `tls internal`, browser warning bypass, or insecure-cookie downgrade is used.
Issuance still needs a reachable public IP and a successful CA challenge. It is not proven
until an external client validates `https://PUBLIC_IP:8443/api/health` normally.
Administrator login uses the site's own password session; no X OAuth callback is required.

Different ports are not a browser-cookie isolation boundary. Keep other applications on the
same IP under the same trusted administration; separate hostnames are needed if untrusted
applications must be isolated from this login session.

## 3. Install from the VM administrator terminal

Place the three artifact files together, review the installer, then run:

```sh
sudo python3 install-vm.py --archive satya-pulse-vm.tgz --public-ip PUBLIC_IP
```

The public IP is a runtime argument, not hardcoded into the repository.

The installer:

1. Verifies the package checksum, platform, bundled Node and Caddy configuration.
2. Stops before changing anything if required application ports are occupied by unmanaged
   services or if an unreviewed PostgreSQL installation already exists.
3. Installs the Ubuntu PostgreSQL 16 packages when absent. It does not install/upgrade system
   Node, install Docker, edit Xray, or alter firewall/NAT rules.
4. Creates a dedicated database role/database, random private credentials, a non-login
   application user and versioned application release directory.
5. Adds `satya-pulse-web.service` and `satya-pulse-proxy.service`. Collection starts only through
   the authenticated `/admin` page; no recurring collection timer is installed.
6. Keeps X sending disabled and activation settings empty. Migration creates schema, not
   synthetic posts or a successful Live acceptance record.

The root environment file is `/etc/satya-pulse/app.env` with mode `0600`. The JSON activation
file is `/etc/satya-pulse/live-settings.json`, readable only by root and the app group.
The public proxy configuration is separate at `/etc/satya-pulse-proxy/Caddyfile`.
Do not paste any environment-file contents or private keys into chat.

If installation stops part-way, inspect the reported phase before retrying. It deliberately
refuses to reset existing database passwords, drop databases or overwrite unmanaged files.
Do not delete PostgreSQL data or unrelated services to make an installation retry succeed.

## 4. Verify infrastructure, then activate real data

```sh
sudo systemctl status satya-pulse-web satya-pulse-proxy --no-pager
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS https://PUBLIC_IP:8443/api/health
sudo journalctl -u satya-pulse-web -n 40 --no-pager
```

The migration log includes the non-secret database identity needed by the settings file.
`/api/health` proves only process liveness. A page showing **Live unavailable** at this stage
is expected; it is not a reason to enable sample fallback or invent approvals.

Continue with [Live activation](live-activation.md): configure app-only X credentials and admin login,
the exact deployed revision from `/opt/satya-pulse/current/release.json`, content policy,
scope/evidence and bounded credits. Secrets stay on the VM. The default example grants no
permissions and intentionally has no retention period.

After activation, run one explicitly authorized import and verify real source IDs,
`usedSampleData=false`, database persistence and anonymous refresh denial. Do not claim
real data based only on package tests or a green health endpoint.

## 5. Updates, rollback and backup

Updates use a new verified artifact with the same public origin. Release directories are
versioned; the installer does not replace the global Node binary or erase database state.
The running application version is checked against its activation scope. Review/update that
scope for a new build rather than silently carrying old approvals forward.

The ST-21 completion-contract release includes migrations 008 and 009. The normal
checksum-tracked migration step applies them before the new application starts; they update
cold-start status metadata and add provider-warning/author-error progress fields while preserving
collected rows. Take a policy-approved backup and review migration compatibility before upgrade.
Roll forward rather than running an older application against the new `incomplete` status.

For rollback, disable X sends, restore the previous managed `current` release link, restart
only the two Satya Pulse services, and verify migration compatibility. Do not drop the database,
turn Live into Demo, or stop the existing port 443 application.

Keep PostgreSQL on local-only listeners. Monitor disk usage, service memory/restarts, query
latency, certificate expiry and the durable read budget. Do not enable verbose SQL logging
that records post bodies or credentials.

After the content/backup policy is approved, an administrator can use `pg_dump -Fc` through
the local `postgres` peer account to make a private backup. Store backups in a root-only
directory, not the web root or repository. A backup on the same VM does not protect against
disk/VM loss; copy it to an owner-controlled private location and test restoration separately.
Retention and deletion obligations apply to backups too. No paid object-storage service or
automatic backup retention period is provisioned by this installer.
