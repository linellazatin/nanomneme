"""Approve only the test-installed hooks through Codex's real review dialog."""
import os
import sys
import time

import pexpect
import pyte


host, project, home = sys.argv[1:]
child = pexpect.spawn(host, ['--no-alt-screen'], cwd=project, encoding='utf-8',
                      dimensions=(36, 120), env={
                          'PATH': os.environ['PATH'], 'HOME': os.path.dirname(home),
                          'CODEX_HOME': home, 'TERM': 'xterm-256color',
                      })
screen = pyte.Screen(120, 36)
stream = pyte.Stream(screen)


def wait_for(*markers):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        frame = '\n'.join(screen.display)
        if all(marker in frame for marker in markers):
            return
        try:
            stream.feed(child.read_nonblocking(8192, 0.2))
        except pexpect.TIMEOUT:
            continue
        except pexpect.EOF:
            break
    raise AssertionError(f'Codex did not render {markers!r}:\n' + '\n'.join(screen.display))


try:
    wait_for('Hooks need review', '3 hooks are new or changed', '2. Trust all and continue')
    child.send('\x1b[B')
    wait_for('› 2. Trust all and continue')
    child.send('\r')
    wait_for('Ask Codex to do anything')
    child.sendcontrol('d')
    child.expect(pexpect.EOF, timeout=10)
    child.close()
    assert child.exitstatus == 0, f'Codex review exit: {child.exitstatus}'
finally:
    child.close(force=True)
