"""Drive the approval dialog in a disposable native CLI session."""
import json
import os
import re
import sys
import time

import pexpect
import pyte


host, decision, command, *arguments = sys.argv[1:]
child = pexpect.spawn(command, arguments, env={**os.environ, 'TERM': 'xterm-256color'},
                      encoding='utf-8', codec_errors='replace', dimensions=(42, 120))
screen = pyte.Screen(120, 42)
stream = pyte.Stream(screen)
handled = False
onboarding = set()
prompt_at = 0
try:
    deadline = time.monotonic() + 35
    while time.monotonic() < deadline:
        try:
            data = child.read_nonblocking(8192, 0.25)
        except pexpect.TIMEOUT:
            data = ''
        except pexpect.EOF as exc:
            raise RuntimeError('\n'.join(line.rstrip() for line in screen.display if line.strip())) from exc
        if '\x1b[6n' in data:
            child.send('\x1b[1;1R')
        if '\x1b[c' in data:
            child.send('\x1b[?1;2c')
        stream.feed(data)
        visible = '\n'.join(screen.display)
        for prompt in ('Choose the text style', 'Security notes:'):
            if prompt in visible and prompt not in onboarding:
                child.send('\r')
                onboarding.add(prompt)
        if 'Do you want to use this API key?' in visible and 'fixture-placeholder' in visible and 'fixture key' not in onboarding:
            child.send('\x1b[A\r')
            onboarding.add('fixture key')
        if host == 'claude' and 'local-fixture' in visible and '❯' in visible and 'prompt' not in onboarding:
            if not prompt_at:
                prompt_at = time.monotonic() + 1.5
            if time.monotonic() > prompt_at:
                child.send('Execute the scripted local memory workflow.')
                time.sleep(0.2)
                child.send('\r')
                onboarding.add('prompt')
        if 'fixture proof complete' in visible and handled:
            print(json.dumps({'decision': decision, 'host': host}))
            break
        if host == 'claude' and decision == 'deny' and handled:
            interrupted = 'Did not run 1 call' in visible and 'Interrupted' in visible
            returned = 'Called nanomneme_mcp' in visible and re.search(r'^\s*❯\s*$', visible, re.MULTILINE)
            if interrupted or returned:
                print(json.dumps({'decision': decision, 'host': host, 'interrupted': True}))
                break
        removal_prompt = 'remove_memory' in visible or 'Remove Memory Tool' in visible
        if not handled and removal_prompt:
            if host == 'claude':
                label = 'Yes' if decision == 'allow' else 'No'
                option = re.search(r'^\s*(?:❯\s*)?(\d+)\.\s+' + label + r'\b', visible, re.MULTILINE)
                if option:
                    child.send(option[1])
                    time.sleep(0.2)
                    child.send('\r')
                    handled = True
            if host == 'codex' and 'Allow the nanomneme_mcp MCP server' in visible and '2. Cancel' in visible:
                child.send('1' if decision == 'allow' else '2')
                time.sleep(0.2)
                child.send('\r')
                handled = True
    else:
        raise RuntimeError('Approval journey timed out:\n' + '\n'.join(line.rstrip() for line in screen.display if line.strip()))
finally:
    child.close(force=True)
