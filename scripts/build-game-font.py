"""从基岩版字形表生成 T显预览用的游戏度量字体 public/fonts/mc-game-<版本>.woff2。

产物版本号由项目根目录 .env 的 MC_GAME_FONT_VERSION 决定（模板见 .env.example）。
字形取自基岩版 26.71（社区常称 1.26.71）资源包的 font/glyph_XX.png。按页覆盖 BMP：
每页 16×16 格，每格位图转成 TrueType 矩形轮廓，
步进与字形在盒内的位置按游戏内排版规则写入：

- UPM 1600，1 游戏基准像素 = 100 单位，像素行 14 上沿为基线 y=0；
- 半角字形：步进 = 墨迹宽 + 2，墨迹居中；
- 汉字（U+3400–4DBF、4E00–9FFF、F900–FAFF）：步进 16，保留源格横坐标；
- 其余东亚宽/全角字形：步进 = max(13, 墨迹宽 + 1)，墨迹居中；
  CJK 标点与 U+FF0C/FF0E/FF08/FF09/FF3B/FF3D/FF5B/FF5D 改为把 16px 源格居中放进步进盒；
- U+0020、U+00A0 是空白字形（步进 8）；U+FF0D 改用 glyph_00 的半角连字符（步进 8）；
- U+3000 不建映射；私有区、代理区、非字符（U+FFFE/U+FFFF）、控制/格式/空白类标注格与空格子不生成字形。

128×128 的 glyph_08 与 notfound.png 完全相同（整页同一个问号占位符），不做映射，避免把占位图当字形。
依赖 Python 3 与 fontTools（WOFF2 输出还需要 brotli）。中间 TTF 放缓存目录，
最终 WOFF2 先写同目录临时文件再原子替换；不写时间戳，重复生成得到相同字节。
"""

import argparse
import os
import re
import struct
import sys
import time
import unicodedata
import zlib
from collections import Counter

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

UPM = 1600
BASE_PX = 100
GRID = 16
LOGICAL_CELL_BASE_PX = 16
BASELINE_TOP_ROW = 14
SPACE_ADVANCE = 8 * BASE_PX
ASCENT = 1400
DESCENT = -600

HAN_RANGES = ((0x3400, 0x4DBF), (0x4E00, 0x9FFF), (0xF900, 0xFAFF))
# 这些全角/CJK 标点的游戏行为是把 16px 源格居中，而不是把墨迹居中
SOURCE_CELL_PUNCTUATION = {
    0xFF0C, 0xFF0E, 0xFF08, 0xFF09, 0xFF3B, 0xFF3D, 0xFF5B, 0xFF5D,
}
SPACE_CODEPOINTS = (0x0020, 0x00A0)
OMITTED_CODEPOINTS = {0x3000, 0xFFFE, 0xFFFF}

VERSION_RE = re.compile(r'^[0-9A-Za-z]+(?:[._-][0-9A-Za-z]+)*$')


def load_dotenv(path):
    """读取 KEY=VALUE 格式的 .env；已存在的环境变量优先。"""
    if not os.path.isfile(path):
        return
    with open(path, 'r', encoding='utf-8-sig') as fp:
        for line in fp:
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            if line.startswith('export '):
                line = line[7:].lstrip()
            if '=' not in line:
                continue
            key, value = line.split('=', 1)
            key = key.strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ('"', "'"):
                value = value[1:-1]
            if key and key not in os.environ:
                os.environ[key] = value


def resolve_version(explicit=None):
    version = (explicit or os.environ.get('MC_GAME_FONT_VERSION') or '').strip()
    if not version:
        raise ValueError('缺少 MC_GAME_FONT_VERSION，请在项目根目录 .env 中配置（模板见 .env.example）')
    if not VERSION_RE.fullmatch(version):
        raise ValueError('MC_GAME_FONT_VERSION 必须以字母或数字开头，且只能包含字母、数字、点、下划线和连字符')
    return version


def resolve_glyph_dir(explicit):
    raw = (explicit or '').strip()
    if not raw:
        return None
    candidate = os.path.abspath(os.path.join(ROOT, raw))
    if os.path.isfile(os.path.join(candidate, 'glyph_00.png')):
        return candidate
    return None


def read_png_alpha(path):
    """读取 PNG 的 alpha 通道，返回 (width, height, alpha)；只支持非隔行 PNG。"""
    with open(path, 'rb') as fp:
        data = fp.read()
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        raise ValueError('%s 不是 PNG' % path)

    pos = 8
    idat = bytearray()
    palette = b''
    transparency = b''
    while pos < len(data):
        (size,) = struct.unpack('>I', data[pos:pos + 4])
        tag = data[pos + 4:pos + 8]
        chunk = data[pos + 8:pos + 8 + size]
        if tag == b'IHDR':
            width, height, depth, color_type, _, _, interlace = struct.unpack('>IIBBBBB', chunk)
        elif tag == b'PLTE':
            palette = chunk
        elif tag == b'tRNS':
            transparency = chunk
        elif tag == b'IDAT':
            idat += chunk
        elif tag == b'IEND':
            break
        pos += 12 + size

    if interlace != 0:
        raise ValueError('%s 使用了隔行扫描' % path)
    if depth not in (1, 2, 4, 8):
        raise ValueError('%s 的位深 %d 不受支持' % (path, depth))

    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color_type]
    bits_per_pixel = channels * depth
    stride = (width * bits_per_pixel + 7) // 8
    bpp = max(1, (bits_per_pixel + 7) // 8)
    raw = zlib.decompress(bytes(idat))

    lines = []
    prev = bytearray(stride)
    p = 0
    for _ in range(height):
        filt = raw[p]
        p += 1
        line = bytearray(raw[p:p + stride])
        p += stride
        if filt == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 0xFF
        elif filt == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif filt == 3:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 0xFF
        elif filt == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 0xFF
        lines.append(line)
        prev = line

    alpha = bytearray(width * height)
    if color_type == 3:
        # 调色板页用 tRNS 给出各索引的不透明度，透明即无墨迹
        lut = bytes(transparency[i] if i < len(transparency) else 255 for i in range(256))
        if depth == 8:
            for y, line in enumerate(lines):
                alpha[y * width:(y + 1) * width] = line.translate(lut)
        else:
            mask = (1 << depth) - 1
            for y, line in enumerate(lines):
                base = y * width
                for x in range(width):
                    bit = x * depth
                    index = (line[bit >> 3] >> (8 - depth - (bit & 7))) & mask
                    alpha[base + x] = lut[index]
    elif color_type == 6:
        for y, line in enumerate(lines):
            base = y * width
            for x in range(width):
                alpha[base + x] = line[x * 4 + 3]
    elif color_type == 4:
        for y, line in enumerate(lines):
            base = y * width
            for x in range(width):
                alpha[base + x] = line[x * 2 + 1]
    else:
        alpha = bytearray([255]) * (width * height)
    return width, height, alpha


def cell_pixels(alpha, width, cell, index):
    """取出一个格子里所有不透明像素的格内坐标 (x, y)。"""
    col, row = index % GRID, index // GRID
    pixels = []
    for y in range(cell):
        start = (row * cell + y) * width + col * cell
        for x in range(cell):
            if alpha[start + x]:
                pixels.append((x, y))
    return pixels


def rects_for(pixels):
    """把像素按行取游程、再纵向合并成矩形，返回半开区间 (y0, y1, x0, x1)。"""
    rows = {}
    for x, y in pixels:
        rows.setdefault(y, []).append(x)
    runs = {}
    for y, xs in rows.items():
        xs.sort()
        merged, start, prev = [], xs[0], xs[0]
        for x in xs[1:]:
            if x != prev + 1:
                merged.append((start, prev + 1))
                start = x
            prev = x
        merged.append((start, prev + 1))
        runs[y] = merged

    rects = []
    for y in sorted(runs):
        for run in runs[y]:
            for rect in reversed(rects):
                if rect[1] == y and rect[2] == run:
                    rect[1] = y + 1
                    break
            else:
                rects.append([y, y + 1, run])
    return [(y0, y1, x0, x1) for y0, y1, (x0, x1) in rects]


def classify(cp):
    if cp in SPACE_CODEPOINTS:
        return 'space'
    if cp == 0xFF0D:
        return 'ff0d'
    if any(start <= cp <= end for start, end in HAN_RANGES):
        return 'han'
    if 0x3000 <= cp <= 0x303F or cp in SOURCE_CELL_PUNCTUATION:
        return 'wide_cell'
    if unicodedata.east_asian_width(chr(cp)) in ('W', 'F'):
        return 'wide'
    return 'half'


def build_glyph(pixels, scale, mode):
    """把一格位图转成矩形轮廓字形，返回 (glyph, advance)。scale 是每个源像素占的字体单位。"""
    if not pixels:
        return TTGlyphPen(None).glyph(), SPACE_ADVANCE

    xs = [x for x, _ in pixels]
    min_x, max_x = min(xs), max(xs)
    ink_px = ((max_x - min_x + 1) * scale) // BASE_PX
    if mode == 'han':
        advance = LOGICAL_CELL_BASE_PX * BASE_PX
        offset = 0
    elif mode == 'wide':
        advance = max(13, ink_px + 1) * BASE_PX
        offset = (advance - ink_px * BASE_PX) // 2
    elif mode == 'wide_cell':
        advance = max(13, ink_px + 1) * BASE_PX
        offset = (advance - LOGICAL_CELL_BASE_PX * BASE_PX) // 2
    elif mode == 'ff0d':
        advance = 8 * BASE_PX
        offset = (advance - ink_px * BASE_PX) // 2
    else:
        advance = (ink_px + 2) * BASE_PX
        offset = (advance - ink_px * BASE_PX) // 2

    pen = TTGlyphPen(None)
    baseline = BASELINE_TOP_ROW * BASE_PX
    for y0, y1, x0, x1 in rects_for(pixels):
        if mode == 'han':
            left, right = x0 * scale, x1 * scale
        elif mode == 'wide_cell':
            left, right = x0 * scale + offset, x1 * scale + offset
        else:
            left = (x0 - min_x) * scale + offset
            right = (x1 - min_x) * scale + offset
        top = baseline - y0 * scale
        bottom = baseline - y1 * scale
        pen.moveTo((left, bottom))
        pen.lineTo((left, top))
        pen.lineTo((right, top))
        pen.lineTo((right, bottom))
        pen.closePath()
    return pen.glyph(), advance


def build_font(glyph_dir, output, ttf_path, version):
    started = time.time()
    pages = list(range(0x00, 0xD8)) + list(range(0xF9, 0x100))
    glyphs = {'.notdef': TTGlyphPen(None).glyph()}
    advances = {'.notdef': SPACE_ADVANCE}
    order = ['.notdef']
    cmap = {}
    groups = Counter()
    empty_cells = 0
    hyphen_pixels = None

    for page in pages:
        path = os.path.join(glyph_dir, 'glyph_%02X.png' % page)
        if not os.path.exists(path):
            continue
        if page == 0x08:
            print('[game-font] 跳过 glyph_08.png：整页是 notfound 问号占位图', file=sys.stderr)
            continue
        width, height, alpha = read_png_alpha(path)
        if width != height or width % GRID:
            raise ValueError('%s 不是 %d×%d 等分网格（%d×%d）' % (path, GRID, GRID, width, height))
        cell = width // GRID
        scale, remainder = divmod(LOGICAL_CELL_BASE_PX * BASE_PX, cell)
        if remainder:
            raise ValueError('%s 的格宽 %dpx 无法映射到 16 基准像素' % (path, cell))

        for index in range(256):
            cp = page * 256 + index
            if (cp in OMITTED_CODEPOINTS or 0xD800 <= cp <= 0xDFFF
                    or 0xE000 <= cp <= 0xF8FF):
                continue

            if cp in SPACE_CODEPOINTS:
                name = 'uni%04X' % cp
                glyphs[name] = TTGlyphPen(None).glyph()
                advances[name] = SPACE_ADVANCE
                order.append(name)
                cmap[cp] = name
                groups['space'] += 1
                continue
            # 这些码位在字形表里是 NUL/ZWSP/EN QUAD 等调试标注格，不能当可见字形塞进预览字体
            if unicodedata.category(chr(cp)) in ('Cc', 'Cf', 'Zs', 'Zl', 'Zp'):
                continue

            pixels = cell_pixels(alpha, width, cell, index)
            if page == 0x00 and index == 0x2D:
                # U+FF0D 在游戏里回退成半角连字符，预先留一份 glyph_00 的 '-' 字形
                hyphen_pixels = pixels
            if cp == 0xFF0D:
                if hyphen_pixels is None:
                    raise ValueError('资源包缺少 glyph_00.png 里的半角连字符字形')
                mode = 'ff0d'
                glyph, advance = build_glyph(hyphen_pixels, BASE_PX, mode)
            else:
                if not pixels:
                    empty_cells += 1
                    continue
                mode = classify(cp)
                glyph, advance = build_glyph(pixels, scale, mode)

            name = 'uni%04X' % cp
            glyphs[name] = glyph
            advances[name] = advance
            order.append(name)
            cmap[cp] = name
            groups[mode] += 1

    if len(cmap) != len(order) - 1:
        raise ValueError('cmap 与字形数量不一致')

    fb = FontBuilder(UPM, isTTF=True)
    fb.updateHead(created=0, modified=0)
    fb.setupGlyphOrder(order)
    fb.setupGlyf(glyphs)
    glyf = fb.font['glyf']
    # hmtx 的 lsb 必须是轮廓的 xMin，否则浏览器与终端会把字形横向错位
    metrics = {
        name: (advances[name], glyf[name].xMin if glyf[name].numberOfContours else 0)
        for name in order
    }
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=ASCENT, descent=DESCENT, lineGap=0)
    fb.setupCharacterMap(cmap)
    fb.setupNameTable({
        'familyName': 'MC Game',
        'styleName': 'Regular',
        'uniqueFontIdentifier': 'MCGame-%s' % version,
        'fullName': 'MC Game',
        'psName': 'MCGame-Regular',
        'version': 'Version 1.0',
    })
    fb.setupOS2(
        version=1,
        sTypoAscender=ASCENT,
        sTypoDescender=DESCENT,
        sTypoLineGap=0,
        usWinAscent=ASCENT,
        usWinDescent=-DESCENT,
        usWeightClass=400,
        usWidthClass=5,
        fsType=0,
        fsSelection=0x40,
        achVendID='LNZV',
    )
    os2 = fb.font['OS/2']
    if hasattr(os2, 'updateFirstAndLastCharIndex'):
        os2.updateFirstAndLastCharIndex(fb.font)
    # 字体不需要字形名表，format 3 可省掉几万条名字
    fb.setupPost(keepGlyphNames=False)

    ttf_dir = os.path.dirname(os.path.abspath(ttf_path))
    os.makedirs(ttf_dir, exist_ok=True)
    ttf_tmp = '%s.tmp-%d' % (ttf_path, os.getpid())
    out_dir = os.path.dirname(os.path.abspath(output))
    os.makedirs(out_dir, exist_ok=True)
    out_tmp = '%s.tmp-%d' % (output, os.getpid())
    try:
        fb.font.save(ttf_tmp)
        os.replace(ttf_tmp, ttf_path)

        woff = TTFont(ttf_path, recalcTimestamp=False)
        woff.flavor = 'woff2'
        woff.save(out_tmp)
        os.replace(out_tmp, output)
    finally:
        for leftover in (ttf_tmp, out_tmp):
            if os.path.exists(leftover):
                os.remove(leftover)

    elapsed = time.time() - started
    print('[game-font] 字形 %d：汉字 %d / 宽 %d / 宽源格标点 %d / 半角 %d / FF0D %d / 空白 %d；跳过空格 %d'
          % (len(order) - 1, groups['han'], groups['wide'], groups['wide_cell'],
             groups['half'], groups['ff0d'], groups['space'], empty_cells))
    print('[game-font] 耗时 %.1fs，TTF %.1f MB，WOFF2 %.1f MB → %s'
          % (elapsed, os.path.getsize(ttf_path) / 1048576.0, os.path.getsize(output) / 1048576.0, output))


def main(argv=None):
    load_dotenv(os.path.join(ROOT, '.env'))
    parser = argparse.ArgumentParser(description='生成游戏度量字体 public/fonts/mc-game-<版本>.woff2')
    parser.add_argument('--glyph-dir', default=os.environ.get('MC_GLYPH_DIR'),
                        help='glyph_XX.png 所在目录，默认读根目录 .env 的 MC_GLYPH_DIR')
    parser.add_argument('--version', default=os.environ.get('MC_GAME_FONT_VERSION'),
                        help='产物版本号，默认读根目录 .env 的 MC_GAME_FONT_VERSION')
    parser.add_argument('--output', default=None,
                        help='WOFF2 输出路径，默认 public/fonts/mc-game-<版本>.woff2')
    parser.add_argument('--ttf', default=None,
                        help='中间 TTF 缓存路径（不提交），默认随版本号放在 node_modules/.cache/lonzovtool/')
    args = parser.parse_args(argv)

    try:
        version = resolve_version(args.version)
    except ValueError as error:
        print('[game-font] %s' % error, file=sys.stderr)
        return 1

    output = args.output or os.path.join(ROOT, 'public', 'fonts', 'mc-game-%s.woff2' % version)
    ttf = args.ttf or os.path.join(ROOT, 'node_modules', '.cache', 'lonzovtool', 'mc-game-%s.ttf' % version)

    glyph_dir = resolve_glyph_dir(args.glyph_dir)
    if glyph_dir is None:
        raw = (args.glyph_dir or '').strip()
        if raw:
            print('[game-font] MC_GLYPH_DIR 指向的目录缺少 glyph_00.png：%s'
                  % os.path.abspath(os.path.join(ROOT, raw)), file=sys.stderr)
        else:
            print('[game-font] 未配置 MC_GLYPH_DIR，请在项目根目录 .env 中配置字形资源目录（模板见 .env.example）',
                  file=sys.stderr)
        return 2
    build_font(glyph_dir, os.path.abspath(output), os.path.abspath(ttf), version)
    return 0


if __name__ == '__main__':
    sys.exit(main())
