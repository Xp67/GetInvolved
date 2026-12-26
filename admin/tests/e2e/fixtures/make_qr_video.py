"""Fake camera for the scanner e2e test: an MJPEG whose frames show the QR of a ticket.

Chromium/Edge read it with --use-file-for-fake-video-capture. Regenerate with
`backend/.venv/Scripts/python admin/tests/e2e/fixtures/make_qr_video.py`.
"""
import io
from pathlib import Path

import qrcode
from PIL import Image

CODE = '0b9c3c1e-6a1d-4f63-9a51-5f3f2d1f9a10'
OUT = Path(__file__).with_name('ticket_qr.mjpeg')

qr = qrcode.make(CODE, box_size=8, border=4).convert('RGB')
frame = Image.new('RGB', (640, 480), 'white')
qr = qr.resize((360, 360), Image.NEAREST)
frame.paste(qr, ((640 - 360) // 2, (480 - 360) // 2))
buf = io.BytesIO()
for _ in range(3):
    frame.save(buf, format='JPEG', quality=90)
OUT.write_bytes(buf.getvalue())
print(OUT, OUT.stat().st_size)
