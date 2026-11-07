"""Linux test-only subreaper: retain orphan ownership before launching any child."""
import ctypes
import json
import os
import select
import signal
import subprocess
import sys
import time


def report(message):
    try:
        os.write(3, (json.dumps(message) + "\n").encode())
    except (BrokenPipeError, ConnectionResetError):
        pass


libc = ctypes.CDLL(None, use_errno=True)
if libc.prctl(36, 1, 0, 0, 0) != 0:  # PR_SET_CHILD_SUBREAPER, before even the launcher exists.
    report({"type": "error", "error": "Cannot establish kernel child ownership"})
    sys.exit(1)

try:
    launcher = subprocess.Popen(sys.argv[1:], start_new_session=True)
except OSError as error:
    report({"type": "error", "error": str(error)})
    sys.exit(1)

def forward(signum, _frame):
    if launcher.returncode is None:
        try:
            os.kill(launcher.pid, signum)
        except ProcessLookupError:
            pass


signal.signal(signal.SIGTERM, forward)
signal.signal(signal.SIGINT, forward)
report({"type": "ready", "pid": launcher.pid})


def reap():
    while True:
        try:
            pid, status = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            return
        if not pid:
            return
        if pid == launcher.pid:
            launcher.returncode = os.waitstatus_to_exitcode(status)
            code = launcher.returncode
            report({"type": "completed", "exitCode": code if code >= 0 else None,
                    "signal": signal.Signals(-code).name if code < 0 else None})


def descendants():
    # Kernel parentage stays rooted here even after setsid, closed pipes and launcher exit.
    owned, pending = set(), [os.getpid()]
    while pending:
        parent = pending.pop()
        try:
            threads = os.listdir(f"/proc/{parent}/task")
        except FileNotFoundError:
            continue
        children = []
        for thread in threads:
            try:
                with open(f"/proc/{parent}/task/{thread}/children", encoding="ascii") as source:
                    children.extend(int(value) for value in source.read().split())
            except FileNotFoundError:
                pass
        for child in children:
            if child not in owned:
                owned.add(child)
                pending.append(child)
    return owned


def stop(grace_ms, kill_ms):
    groups = set()
    escalated = False
    deadline = time.monotonic() + grace_ms / 1000
    kill_deadline = deadline + kill_ms / 1000
    while True:
        reap()
        owned = descendants()
        if not owned:
            return {"type": "stopped", "escalated": escalated, "groups": sorted(groups)}
        now = time.monotonic()
        if now >= kill_deadline:
            raise RuntimeError("Owned process tree did not terminate")
        force = now >= deadline
        escalated |= force
        current = set()
        for pid in owned:
            try:
                group = os.getpgid(pid)
                if group == os.getpgrp():
                    raise RuntimeError("Unexpected supervisor group membership")
                current.add(group)
            except ProcessLookupError:
                pass
        for group in current:
            if force or group not in groups:
                try:
                    os.killpg(group, signal.SIGKILL if force else signal.SIGTERM)
                except ProcessLookupError:
                    pass
        groups.update(current)
        time.sleep(0.02)


buffer = b""
while True:
    reap()
    if not select.select([3], [], [], 0.02)[0]:
        continue
    try:
        chunk = os.read(3, 65536)
    except ConnectionResetError:
        chunk = b""
    if not chunk:
        # Controller loss is not permission to leave an owned server behind.
        commands = [{"action": "stop", "graceMs": 5000, "killMs": 3000}]
    else:
        buffer += chunk
        lines = buffer.split(b"\n")
        buffer = lines.pop()
        commands = [json.loads(line) for line in lines]
    for command in commands:
        if command.get("action") == "stop":
            try:
                report(stop(command["graceMs"], command["killMs"]))
                sys.exit(0)
            except RuntimeError as error:
                report({"type": "shutdown-error", "error": str(error)})
                # Retain kernel ownership after a failed bounded shutdown.
                while True:
                    reap()
                    time.sleep(0.1)
