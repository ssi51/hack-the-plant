#!/usr/bin/env python3
"""Small Modbus TCP client for Hack the Plant. Needs only Python 3.

  python plant.py IP scan                     find open TCP ports (1-1024)
  python plant.py IP read TABLE ADDR [COUNT]  read values
  python plant.py IP write TABLE ADDR VALUE   write one value

TABLE is coil, discrete, input or holding. Only coil and holding can be
written. Addresses start at 0. Coil values are 1/0 or on/off.
"""
import argparse
import socket
import struct
import sys
from concurrent.futures import ThreadPoolExecutor

READ_CODE = {"coil": 1, "discrete": 2, "holding": 3, "input": 4}
WRITE_CODE = {"coil": 5, "holding": 6}
ERRORS = {
    1: "the station does not support that function",
    2: "illegal address: part of that range does not exist, or is read-only",
    3: "illegal value or count",
    4: "the station could not do that",
    6: "busy: another player has this station",
}
CLOSED = ("The station closed the connection. Another player may have this seat.\n"
          "Check the station number, then ask a volunteer to reset it.")


def receive(sock, size):
    data = b""
    while len(data) < size:
        chunk = sock.recv(size - len(data))
        if not chunk:
            sys.exit(CLOSED)
        data += chunk
    return data


def request(args, code, first, second):
    try:
        with socket.create_connection((args.ip, args.port), timeout=5) as sock:
            sock.sendall(struct.pack(">HHHBBHH", 1, 0, 6, args.unit, code, first, second))
            length = struct.unpack(">HHHB", receive(sock, 7))[2]
            reply = receive(sock, length - 1)
    except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError):
        sys.exit(CLOSED)
    except OSError as error:
        sys.exit("Cannot reach %s port %d: %s" % (args.ip, args.port, error))
    if reply[0] & 0x80:
        sys.exit("Modbus error %d: %s" % (reply[1], ERRORS.get(reply[1], "unknown")))
    return reply


def read(args):
    reply = request(args, READ_CODE[args.table], args.addr, args.count)
    data = reply[2:]
    if args.table in ("coil", "discrete"):
        for i in range(args.count):
            print("%s %d = %d" % (args.table, args.addr + i, data[i // 8] >> (i % 8) & 1))
        return
    for i in range(args.count):
        pair = data[2 * i:2 * i + 2]
        text = "".join(chr(b) if 32 <= b < 127 else "." for b in pair)
        print("%s %d = %-5d  0x%s  %s" % (args.table, args.addr + i,
                                          struct.unpack(">H", pair)[0], pair.hex(), text))
    if args.count > 1:
        print("as text: " + "".join(chr(b) if 32 <= b < 127 else "." for b in data.rstrip(b"\0")))


def write(args):
    raw = args.value.lower()
    if args.table == "coil":
        if raw not in ("0", "1", "on", "off"):
            sys.exit("A coil is 1/0 or on/off")
        value = 0xFF00 if raw in ("1", "on") else 0
    else:
        try:
            value = int(raw, 0)
        except ValueError:
            sys.exit("Value must be a number")
        if not 0 <= value <= 65535:
            sys.exit("A register holds 0 to 65535")
    request(args, WRITE_CODE[args.table], args.addr, value)
    print("Wrote %s to %s %d" % (args.value, args.table, args.addr))


def scan(args):
    def is_open(port):
        try:
            with socket.create_connection((args.ip, port), timeout=1.5):
                return port
        except OSError:
            return None

    print("Scanning %s ports 1-1024..." % args.ip)
    with ThreadPoolExecutor(24) as pool:
        found = [p for p in pool.map(is_open, range(1, 1025)) if p]
    for port in found:
        print("port %d is open" % port)
    if not found:
        print("No open ports found. Check the IP and your WiFi.")


def address(text):
    value = int(text, 0)
    if not 0 <= value <= 65535:
        raise argparse.ArgumentTypeError("must be 0 to 65535")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("ip")
    parser.add_argument("--port", type=int, default=502, help=argparse.SUPPRESS)
    parser.add_argument("--unit", type=int, default=1, help="Modbus unit ID (default 1)")
    commands = parser.add_subparsers(dest="command", metavar="scan | read | write")
    commands.required = True
    commands.add_parser("scan").set_defaults(run=scan)
    p = commands.add_parser("read")
    p.add_argument("table", choices=sorted(READ_CODE))
    p.add_argument("addr", type=address)
    p.add_argument("count", type=int, nargs="?", default=1)
    p.set_defaults(run=read)
    p = commands.add_parser("write")
    p.add_argument("table", choices=sorted(WRITE_CODE))
    p.add_argument("addr", type=address)
    p.add_argument("value")
    p.set_defaults(run=write)
    args = parser.parse_args()
    if args.command == "read" and not 1 <= args.count <= 125:
        parser.error("count must be 1 to 125")
    args.run(args)


if __name__ == "__main__":
    main()
