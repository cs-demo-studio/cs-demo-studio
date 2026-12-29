"""Puts the program icon into every file that needs it: Valve's bald man with a film reel in place of the valve.
Every size is a finished picture of its own in assets/icons, because a reel that is right on the desktop is only
a red spot in the title bar:
  icon-256, icon-512              the program's name is on the reel
  icon-128, icon-180, icon-192    a larger reel without the name
  icon-32, icon-48, icon-64       larger still
  icon-16, icon-24                the reel is set dot by dot
  icon-splash-192                 for the start-up screen: the shoulder fades into the black
  icon-maskable-512               on a tile, for launchers that cut icons to their own shape
Writes favicon.ico (16/32/48), apple-touch-icon.png (180), icon-192.png, icon-512.png, icon-splash-192.png and
icon-maskable-512.png into assets/public, and electron/build/icon.ico (program + installer).
Run: python tools/make-icon.py"""
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'assets' / 'icons'
PUBLIC = ROOT / 'assets' / 'public'
BUILD = ROOT / 'electron' / 'build'


def picture(name):
    """The PNG file as it is. The number at the end of its name has to be its size."""
    png = (SRC / f'{name}.png').read_bytes()
    size = int(name.rsplit('-', 1)[1])
    if struct.unpack('>II', png[16:24]) != (size, size):
        raise SystemExit(f'{name}.png is not {size} x {size}')
    return png


def write_ico(path, sizes):
    """ICO with one PNG frame per size, so each size keeps exactly the pixels made for it."""
    frames = [picture(f'icon-{s}') for s in sizes]
    head = struct.pack('<HHH', 0, 1, len(frames))
    offset = 6 + 16 * len(frames)
    entries = b''
    for s, f in zip(sizes, frames):
        entries += struct.pack('<BBBBHHII', s % 256, s % 256, 0, 0, 1, 32, len(f), offset)  # 256 is written as 0
        offset += len(f)
    path.write_bytes(head + entries + b''.join(frames))


write_ico(PUBLIC / 'favicon.ico', [16, 32, 48])
write_ico(BUILD / 'icon.ico', [16, 24, 32, 48, 64, 128, 256])
(PUBLIC / 'apple-touch-icon.png').write_bytes(picture('icon-180'))
for name in ('icon-192', 'icon-512', 'icon-splash-192', 'icon-maskable-512'):
    (PUBLIC / f'{name}.png').write_bytes(picture(name))
print('wrote favicon.ico, apple-touch-icon.png, icon-192/512/splash-192/maskable-512.png in assets/public and electron/build/icon.ico')
