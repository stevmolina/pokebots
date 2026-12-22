#!/usr/bin/env python3
"""Exercise the real screen launcher with isolated fake display and driver processes."""
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import tempfile
import time

root = Path(__file__).resolve().parents[2]
launcher = Path(os.environ.get('SCREEN_E2E_LAUNCHER', root / 'scripts/hosting/openbot-agent-screen'))
with tempfile.TemporaryDirectory(prefix='screen-e2e-') as tmp:
    base = Path(tmp)
    bindir = base / 'bin'
    bindir.mkdir()
    (bindir / 'xdpyinfo').write_text('#!/bin/sh\nexit 0\n')
    (bindir / 'cua-driver').write_text('''#!/usr/bin/env python3
import json, socket, sys
path = sys.argv[sys.argv.index('--socket') + 1]
with socket.socket(socket.AF_UNIX) as s:
    if sys.argv[1] == 'serve':
        s.bind(path)
        s.listen(128)
        while True:
            conn, _ = s.accept()
            conn.close()
    else:
        request = json.loads(sys.stdin.readline())
        s.connect(path)
        print(json.dumps({'id': request['id'], 'result': 'ready'}))
''')
    for path in bindir.iterdir():
        path.chmod(0o755)
    env = dict(os.environ, PATH=f'{bindir}:{os.environ["PATH"]}',
               OPENBOT_AGENT_SCREEN_STATE=str(base / 'state'),
               OPENBOT_AGENT_SCREEN_RUNTIME=str(base / 'run'))
    request = '{"id":1,"method":"initialize"}\n'
    def call(agent):
        return subprocess.run([launcher, 'mcp', agent], input=request, text=True,
                              capture_output=True, env=env, timeout=20)
    def pid(agent):
        return int((base / 'state' / agent / 'driver.pid').read_text())
    def ready(result):
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout)['result'] == 'ready'
    pids = set()
    try:
        # All new assignments must finish within the caller's ten-second deadline.
        for number in range(2, 122):
            directory = base / 'state' / f'saved-{number}'
            directory.mkdir(parents=True)
            (directory / 'display').write_text(f':{number}\n')
        def assign(agent):
            return subprocess.check_output([launcher, 'assign', agent], env=env,
                                           text=True, timeout=10).strip()
        assert assign('saved-2') == ':2'
        first = assign('first')
        assert int(first.removeprefix(':')) >= 122
        assert assign('first') == first
        assert assign('other') != first
        ready(call('first'))
        old = pid('first')
        pids.add(old)
        ready(call('other'))
        other = pid('other')
        pids.add(other)
        os.kill(old, signal.SIGKILL)
        pids.remove(old)
        # Wait for a refused connection, not a fixed delay.
        path = str(base / 'run/first/driver.sock')
        deadline = time.monotonic() + 5
        while True:
            with socket.socket(socket.AF_UNIX) as client:
                try:
                    client.connect(path)
                except ConnectionRefusedError:
                    break
            assert time.monotonic() < deadline
        assert Path(path).is_socket()
        attempts = [subprocess.Popen([launcher, 'mcp', 'first'], stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
                    for _ in range(8)]
        for proc in attempts:
            out, err = proc.communicate(request, timeout=20)
            assert proc.returncode == 0, err
            assert json.loads(out)['result'] == 'ready'
        replacement = pid('first')
        pids.add(replacement)
        assert replacement != old
        ready(call('first'))
        assert pid('first') == replacement
        ready(call('other'))
        assert pid('other') == other
        blocked = base / 'run/blocked/driver.sock'
        blocked.parent.mkdir()
        blocked.write_text('do not remove')
        result = call('blocked')
        assert result.returncode != 0 and blocked.read_text() == 'do not remove'
        report = {'saved_displays': 120, 'unknown_socket_preserved': True, 'stale_socket_refused': True, 'concurrent_initializations': len(attempts),
                  'replacement_started': True, 'healthy_driver_reused': True,
                  'other_agent_preserved': True}
        artifact = root / '.openbot-build/agent-screen-e2e.json'
        artifact.parent.mkdir(exist_ok=True)
        artifact.write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps(report))
    finally:
        # Only signal the test drivers whose PIDs were created by this isolated run.
        for process in pids:
            command = subprocess.run(['ps', '-p', str(process), '-o', 'args='],
                                     capture_output=True, text=True).stdout
            if str(bindir / 'cua-driver') in command and str(base / 'run') in command:
                try:
                    os.kill(process, signal.SIGTERM)
                except ProcessLookupError:
                    pass
