"""Local child only. Install pypdfium2==5.16.0 and Pillow==13.0.0 in BLD_QUALITY_PYTHON's venv."""
import math
import pathlib
import sys
import ctypes
import resource

# Enforce network isolation before loading a decoder, including native calls.
if sys.platform == 'darwin':
    lib = ctypes.CDLL('/usr/lib/libsandbox.dylib')
    if lib.sandbox_init(b'(version 1)(allow default)(deny network*)', 0, None):
        raise RuntimeError('sandbox')
elif sys.platform == 'linux':
    lib = ctypes.CDLL('libseccomp.so.2')
    lib.seccomp_init.restype = ctypes.c_void_p
    ctx = ctypes.c_void_p(lib.seccomp_init(0x7fff0000))
    if not ctx.value:
        raise RuntimeError('seccomp')
    for call in (b'socket', b'connect', b'socketpair', b'io_uring_setup'):
        if lib.seccomp_rule_add(ctx, 0x50001, lib.seccomp_syscall_resolve_name(call), 0):
            raise RuntimeError('network rule')
    if lib.seccomp_load(ctx):
        raise RuntimeError('network filter')
    resource.setrlimit(resource.RLIMIT_AS, (768 << 20, 768 << 20))
else:
    raise RuntimeError('unsupported sandbox')
resource.setrlimit(resource.RLIMIT_FSIZE, (8 << 20, 8 << 20))
from PIL import Image
import pypdfium2 as pdf

def dimensions(w, h):
    if not (0 < max(w, h) <= 8192 and 0 < w*h <= 32_000_000):
        raise ValueError()

source, mime, index, mode = sys.argv[1:]
index = int(index)
# Exit 2 is reserved for a rejected input. Sandbox, dependency and disk errors are retryable.
try:
    if mime == 'application/pdf':
        doc = pdf.PdfDocument(source)
        count = len(doc)
        if not 1 <= count <= 10:
            raise ValueError()
        page = doc[index]
        dimensions(*(math.ceil(value * 2) for value in page.get_size()))
        bitmap = page.render(scale=2)
        image = bitmap.to_pil()
    else:
        count = 1
        image = Image.open(source, formats=[{'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WEBP'}[mime]])
        dimensions(*image.size)
        if mode == 'photo' and max(image.size) > 1600:
            raise ValueError()
        if getattr(image, 'is_animated', False):
            raise ValueError()
        image.load()
    dimensions(*image.size)
except (ValueError, Image.DecompressionBombError, pdf.PdfiumError, SyntaxError):
    sys.exit(2)
except OSError as error:
    if error.errno is not None:
        raise
    sys.exit(2)  # Pillow decoder error without an OS errno
# The original remains untouched. Preserve full resolution for line drawings,
# but stop a high-entropy PNG before either RLIMIT_FSIZE or the PAGE constraint.
class PreviewTooLarge(Exception):
    pass

class PreviewWriter:
    def __init__(self, output):
        self.output = output

    def write(self, chunk):
        if self.output.tell() + len(chunk) > 8 << 20:
            raise PreviewTooLarge()
        return self.output.write(chunk)

def save_preview(image):
    with open('page', 'wb') as output:
        image.save(PreviewWriter(output), format='PNG', compress_level=1)

if mode != 'photo':
    if image.mode != 'RGB':
        image = image.convert('RGB')
    image.info.clear()
    try:
        save_preview(image)
    except PreviewTooLarge:
        # 2.6 MP RGB leaves over 500 KiB for scanline, deflate and PNG overhead.
        scale = math.sqrt(2_600_000 / (image.width * image.height))
        size = tuple(max(1, int(n * min(1, scale))) for n in image.size)
        image = image.resize(size, Image.Resampling.LANCZOS, reducing_gap=2)
        image.info.clear()
        try:
            save_preview(image)
        except PreviewTooLarge:
            sys.exit(3)
pathlib.Path('size').write_text(f'{count} {image.width} {image.height}')
