"""Subset M PLUS Rounded 1c to what the app needs, as TTF (Android takes TTF/OTF only).

Kept: ASCII, Latin-1 symbols, all JIS X 0208 non-kanji rows (kana, punctuation,
full-width forms, symbols) and JIS level 1 kanji (rows 16-47).

    python -m pip install fonttools==4.55.3
    python scripts/subset-fonts.py <dir with the full MPLUSRounded1c-*.ttf>

The full fonts come from https://github.com/google/fonts/tree/main/ofl/mplusrounded1c (OFL 1.1).
"""

import sys
from pathlib import Path

from fontTools import subset

WEIGHTS = ["Regular", "Medium", "Bold", "ExtraBold"]
OUT = Path(__file__).resolve().parent.parent / "src" / "assets" / "fonts"


def jis_chars() -> set[str]:
    chars: set[str] = set()
    rows = list(range(1, 9)) + list(range(16, 48))
    for ku in rows:
        for ten in range(1, 95):
            try:
                chars.add(bytes([0xA0 + ku, 0xA0 + ten]).decode("euc_jp"))
            except UnicodeDecodeError:
                pass
    return chars


def main() -> None:
    src = Path(sys.argv[1])
    text = set(chr(c) for c in range(0x20, 0x7F)) | set(chr(c) for c in range(0xA0, 0x100))
    text |= jis_chars()
    text |= set("〜～・ー々〆ヶ")
    options = subset.Options()
    options.hinting = False  # TrueType hints are a large share of the file and phones do not need them
    options.name_IDs = ["*"]
    options.notdef_outline = True
    OUT.mkdir(parents=True, exist_ok=True)
    for w in WEIGHTS:
        font = subset.load_font(str(src / f"MPLUSRounded1c-{w}.ttf"), options)
        s = subset.Subsetter(options)
        s.populate(text="".join(sorted(text)))
        s.subset(font)
        out = OUT / f"MPLUSRounded1c-{w}.subset.ttf"
        subset.save_font(font, str(out), options)
        print(f"{out.name}: {out.stat().st_size} bytes, {len(text)} chars requested")


if __name__ == "__main__":
    main()
