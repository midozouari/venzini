"""One command makes both clean tables again from the raw files: python ml/src/build.py"""

import shutil

from ecuador import build_ecuador
from paths import CLEAN, ML
from steps import Steps
from uk import build_uk

UK_FILE, ECUADOR_FILE = CLEAN / "uk_daily.parquet", CLEAN / "ecuador_daily.parquet"
PUBLIC_UK_FILE = ML / "data" / "uk_daily.parquet"  # every source of this table is under an open licence
MAX_PUBLIC_MB = 20


def save_uk(table, steps):
    CLEAN.mkdir(parents=True, exist_ok=True)
    table.to_parquet(UK_FILE, index=False, compression="zstd", compression_level=19)
    size = UK_FILE.stat().st_size / 1e6
    public = size < MAX_PUBLIC_MB
    if public:
        PUBLIC_UK_FILE.parent.mkdir(exist_ok=True)
        shutil.copyfile(UK_FILE, PUBLIC_UK_FILE)
    steps.add("save", f"Parquet; on GitHub only under {MAX_PUBLIC_MB} MB", rows_out=len(table), megabytes=round(size, 2))
    steps.save()
    return size


def save_ecuador(table, steps):
    CLEAN.mkdir(parents=True, exist_ok=True)
    table.to_parquet(ECUADOR_FILE, index=False, compression="zstd")
    steps.add("save", "Parquet, in private-data only: the licence of Favorita does not allow sharing", rows_out=len(table))
    steps.save()


if __name__ == "__main__":
    uk_steps, ecuador_steps = Steps("uk"), Steps("ecuador")
    uk = build_uk(uk_steps)
    print(f"UK: {len(uk):,} rows, {save_uk(uk, uk_steps):.1f} MB")
    ecuador = build_ecuador(ecuador_steps)
    save_ecuador(ecuador, ecuador_steps)
    print(f"Ecuador: {len(ecuador):,} rows")
