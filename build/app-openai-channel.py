"""Pass only connections from the launched Electron main to the isolated TLS worker."""
import os
import socket
import struct
import subprocess
import sys


def launch(args):
    split = args.index('--app-command')
    worker, gate = socket.socketpair(type=socket.SOCK_SEQPACKET)
    with worker, gate, subprocess.Popen(args[:split], stdin=worker) as relay_process:
        worker.close()
        try:
            gate.settimeout(5)
            if gate.recv(1) != b'R':
                raise RuntimeError('relay unavailable')
            gate.setblocking(True)
            sys.exit(subprocess.call(args[split + 1:], stdin=gate))
        finally:
            relay_process.terminate()


def run_main(command):
    channel = socket.socket(fileno=0)
    listener = socket.socket(socket.AF_UNIX)
    listener.bind('\0archos-openai')  # Abstract names are local to the private network namespace.
    listener.listen(4)
    main = os.getpid()
    if os.fork() == 0:
        while True:
            client, _ = listener.accept()
            with client:
                pid, _, _ = struct.unpack('3i', client.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
                if pid == main:
                    socket.send_fds(channel, [b'C'], [client.fileno()])
    listener.close()
    channel.close()
    if os.open('/dev/null', os.O_RDONLY) != 0:
        raise RuntimeError('stdin not closed')
    os.set_inheritable(0, True)
    os.execv(command[0], command)


def relay(destination):
    channel = socket.socket(fileno=0)
    if not os.access('/usr/bin/socat', os.X_OK) or not os.path.getsize('/ca.pem'):
        raise RuntimeError('TLS unavailable')
    channel.sendall(b'R')
    target = (f'OPENSSL:{destination}:443,verify=1,cafile=/ca.pem,min-version=TLS1.2,'
              'snihost=api.openai.com,commonname=api.openai.com,connect-timeout=10')
    while True:
        data, fds, flags, _ = socket.recv_fds(channel, 1, 1)
        if data != b'C' or len(fds) != 1 or flags & socket.MSG_CTRUNC:
            return
        with socket.socket(fileno=fds[0]) as client:
            subprocess.run(['/usr/bin/socat', '-T120', 'STDIO', target], stdin=client, stdout=client)


if sys.argv[1] == 'main':
    run_main(sys.argv[2:])
elif sys.argv[1] == 'relay':
    relay(sys.argv[2])
else:
    launch(sys.argv[1:])
