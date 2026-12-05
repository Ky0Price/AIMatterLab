"""Run the Linux relay and verify real child exit receipts."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import unittest


source = Path(__file__).resolve().parents[2] / 'desktop/platform/terminal-service/native-ssh-relay.py'


@unittest.skipUnless(sys.platform == 'linux' and os.access('/bin/sh', os.X_OK), 'Linux SSH relay required')
class NativeRelayTests(unittest.TestCase):
    def test_raw_login_pty_carries_one_long_multiline_exec_packet(self):
        import pty
        master, slave = pty.openpty()
        try:
            with subprocess.Popen([sys.executable, '-u', str(source), 'multiline'], stdin=slave,
                                  stdout=subprocess.PIPE) as relay:
                deadline = threading.Timer(5, relay.kill)
                deadline.start()
                try:
                    def frame():
                        line = relay.stdout.readline()
                        while line and not line.strip():
                            line = relay.stdout.readline()
                        self.assertTrue(line.endswith(b':__AIM_END__\r\n'), line)
                        return json.loads(line.split(b'__:', 1)[1].rsplit(b':__AIM_END__', 1)[0])[1:]

                    self.assertEqual(frame(), ['ready','multiline'])
                    program = ('# bounded inventory line ' + 'x' * 640 + '\n') * 27
                    program += "for name in alpha beta; do printf '%s\\n' \"$name\"; done | wc -l\nprintf done\nexit 7"
                    packet = json.dumps(['exec',1,program]).encode() + b'\n'
                    self.assertGreater(len(packet), 16384)
                    for offset in range(0, len(packet), 101):
                        self.assertEqual(os.write(master, packet[offset:offset+101]),len(packet[offset:offset+101]))
                    self.assertEqual(frame()[:2], ['opened',1])
                    output = bytearray()
                    while True:
                        kind, channel, value = frame()
                        self.assertEqual(channel, 1)
                        if kind == 'exit':
                            self.assertEqual(value,7)
                            break
                        self.assertEqual(kind, 'data')
                        output.extend(base64.b64decode(value))
                    self.assertEqual(output.strip(), b'2\ndone')
                finally:
                    relay.terminate()
                    relay.wait()
                    deadline.cancel()
        finally:
            os.close(master)
            os.close(slave)

    def test_eof_and_cancellation_preserve_independent_exit_receipts(self):
        requests = [
            ['open', 'early-eof', 100, 30, 'printf before; exec 0<&- 1>&- 2>&-; sleep .15; exit 0'],
            ['exec', 'plain', 'test ! -t 0 && test ! -t 1 && printf plain; exit 7'],
            ['exec', 'cancelled', 'sleep 4; printf unexpected'],
            ['exec', 'other', "sleep .25; printf '%01024d' 0"],
            ['close', 'cancelled'],
        ]
        with subprocess.Popen([sys.executable, '-u', str(source), 'fixture'], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, text=True) as relay:
            deadline = threading.Timer(5, relay.kill)
            deadline.start()
            try:
                previous = 0

                def read_frame():
                    nonlocal previous
                    line = relay.stdout.readline().rstrip('\r\n')
                    while not line:
                        next_line = relay.stdout.readline()
                        self.assertTrue(next_line, 'relay stopped before returning all exit receipts')
                        line = next_line.rstrip('\r\n')
                    prefix, suffix = '__AIM_RELAY_fixture__:', ':__AIM_END__'
                    self.assertTrue(line.startswith(prefix) and line.endswith(suffix))
                    self.assertLess(len(line), 500)
                    sequence, *body = json.loads(line[len(prefix):-len(suffix)])
                    self.assertEqual(sequence, previous + 1)
                    previous = sequence
                    return body

                self.assertEqual(read_frame(), ['ready', 'fixture'])
                relay.stdin.write(''.join(json.dumps(request) + '\n' for request in requests))
                relay.stdin.flush()
                receipts, output = {}, {}
                while len(receipts) < 4:
                    event, channel, *args = read_frame()
                    if event == 'data':
                        output[channel] = output.get(channel, b'') + base64.b64decode(args[0])
                    if event == 'exit':
                        receipts[channel] = args[0]
                self.assertEqual({k: receipts[k] for k in ['early-eof', 'plain', 'other']},
                                 {'early-eof': 0, 'plain': 7, 'other': 0})
                self.assertEqual(output, {'early-eof': b'before', 'plain': b'plain', 'other': b'0' * 1024})
            finally:
                relay.stdin.close()
                relay.wait()
                deadline.cancel()


if __name__ == '__main__':
    unittest.main()
