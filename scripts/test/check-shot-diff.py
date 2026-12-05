#!/usr/bin/env python
"""截图基线对比（可复现性守卫，2026-12-03）。

为什么不能直接 sha256：
  同一份代码连跑两次，浏览器反锯齿会让十几个像素差 1 个色阶
  （本轮实测：memory-view 的「待我处理」胶囊边缘 16 px）。sha256 必红，
  但语义上没变。所以按「每像素最大通道差 ≤ --max-delta」且
  「超差像素数 ≤ --max-px」判，超了才红，并报 bbox + 数量。

用法：
  python scripts/test/check-shot-diff.py <baseline-dir> <current-dir>
  python scripts/test/check-shot-diff.py --self-test
"""
import sys
import tempfile
from pathlib import Path

try:
    from PIL import Image, ImageChops
except ImportError:
    print('FAIL  需要 Pillow（load_workspace_dependencies 里带）')
    sys.exit(2)


def over_mask(a: Image.Image, b: Image.Image, max_delta: int) -> Image.Image:
    """逐像素取三通道最大差，> max_delta 的置 255。"""
    diff = ImageChops.difference(a.convert('RGB'), b.convert('RGB'))
    r, g, bl = diff.split()
    mx = ImageChops.lighter(ImageChops.lighter(r, g), bl)
    return mx.point(lambda v: 255 if v > max_delta else 0)


def compare(base: Path, cur: Path, max_px: int, max_delta: int) -> tuple[bool, str]:
    a = Image.open(base)
    b = Image.open(cur)
    if a.size != b.size:
        return False, f'尺寸不同 {a.size} vs {b.size}'
    if a.mode != b.mode:
        # 只比较颜色，不因 PNG 模式不同假红
        pass
    mask = over_mask(a, b, max_delta)
    bbox = mask.getbbox()
    count = sum(mask.histogram()[1:])  # 255 的像素数
    if bbox is None or count == 0:
        return True, '像素一致'
    ok = count <= max_px
    detail = f'超差 {count} px（≤{max_px}）bbox={bbox}'
    return ok, detail


def main() -> int:
    args = [x for x in sys.argv[1:]]
    if '--self-test' in args:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            (d / 'a').mkdir()
            (d / 'b').mkdir()
            (d / 'c').mkdir()
            # 1 px 差 1 色阶 → 应通过
            Image.new('RGB', (20, 20), (250, 250, 250)).save(d / 'a' / 'x.png')
            im = Image.new('RGB', (20, 20), (250, 250, 250))
            im.putpixel((5, 5), (251, 250, 250))
            im.save(d / 'b' / 'x.png')
            # 9 px 差 50 色阶 → 应失败
            im2 = Image.new('RGB', (20, 20), (250, 250, 250))
            for i in range(9):
                im2.putpixel((i, 0), (200, 200, 200))
            im2.save(d / 'c' / 'x.png')
            ok1, d1 = compare(d / 'a' / 'x.png', d / 'b' / 'x.png', 100, 2)
            ok2, d2 = compare(d / 'a' / 'x.png', d / 'c' / 'x.png', 3, 2)
            print('PASS  反例自证：1 px / 1 色阶 → 通过' if ok1 else 'FAIL  1 px 应通过：' + d1)
            print('PASS  反例自证：9 px / 50 色阶 → 失败' if not ok2 else 'FAIL  9 px 应失败：' + d2)
            return 0 if ok1 and not ok2 else 1

    if len(args) < 2:
        print('用法：python scripts/test/check-shot-diff.py <baseline-dir> <current-dir> [--max-px N] [--max-delta N]')
        return 2
    base_dir, cur_dir = Path(args[0]), Path(args[1])
    max_px = int(args[args.index('--max-px') + 1]) if '--max-px' in args else 100
    max_delta = int(args[args.index('--max-delta') + 1]) if '--max-delta' in args else 2
    if not base_dir.is_dir() or not cur_dir.is_dir():
        print(f'FAIL  目录不存在：{base_dir} / {cur_dir}')
        return 2

    files = sorted(p for p in base_dir.iterdir() if p.suffix.lower() in ('.png', '.jpg', '.jpeg', '.webp'))
    if not files:
        print(f'FAIL  {base_dir} 里没有截图')
        return 2
    pass_n = fail_n = 0
    for f in files:
        other = cur_dir / f.name
        if not other.exists():
            print(f'FAIL  {f.name}  当前目录里没有这张图')
            fail_n += 1
            continue
        ok, detail = compare(f, other, max_px, max_delta)
        print(f'{"PASS" if ok else "FAIL"}  {f.name}  {detail}')
        pass_n += 1 if ok else 0
        fail_n += 0 if ok else 1
    print(f'RESULT {pass_n} / {fail_n}')
    return 0 if fail_n == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
