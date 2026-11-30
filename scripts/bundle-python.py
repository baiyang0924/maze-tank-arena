"""从本机已安装的官方 Windows CPython 复制独立运行环境。只打包标准库。"""
import shutil
import sys
import zipfile
from pathlib import Path

if sys.platform != "win32" or sys.implementation.name != "cpython":
    raise SystemExit("需要在 Windows CPython 中运行此脚本")
root = Path(__file__).resolve().parents[1]
source = Path(sys.base_prefix)
dest = root / "runtime" / "python"
dest.mkdir(parents=True, exist_ok=True)
tag = f"python{sys.version_info.major}{sys.version_info.minor}"
for name in ("python.exe", "python3.dll", tag+".dll", "LICENSE.txt", "vcruntime140.dll", "vcruntime140_1.dll"):
    shutil.copy2(source / name, dest / name)
for item in (source / "DLLs").iterdir():
    if item.suffix.lower() in {".dll", ".pyd"} and not item.stem.startswith(("tk", "tcl", "_tkinter", "_test")):
        shutil.copy2(item, dest / item.name)
lib = source / "Lib"
omit = {"site-packages","__pycache__","idlelib","test","tkinter","turtledemo","ensurepip","venv"}
with zipfile.ZipFile(dest / (tag+".zip"),"w",zipfile.ZIP_DEFLATED,compresslevel=5) as archive:
    for item in sorted(lib.rglob("*.py")):
        rel = item.relative_to(lib)
        if not (set(rel.parts) & omit):
            archive.write(item, rel.as_posix())
    for item in (lib/"importlib"/"metadata").glob("*.json"):
        archive.write(item,item.relative_to(lib).as_posix())
(dest/(tag+"._pth")).write_text(tag+".zip\n.\n../../bots\n",encoding="ascii")
print("Python",sys.version.split()[0],dest)
