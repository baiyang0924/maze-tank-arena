"""打包可搬到另一台 Windows x64 电脑的离线游戏，不收集本机房间或个人战绩。"""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
dest = root / "dist"
dest.mkdir(exist_ok=True)
required = ["启动游戏.bat","停止游戏.bat","开始算法比赛.bat","运行测试.bat","先看我.txt",
            "README.md","package.json","package-lock.json","Dockerfile","compose.yaml",".dockerignore",
            "web","server","engine","bots","scripts","tests","deploy","runtime","docs",
            "node_modules/ws","node_modules/playwright-core"]
for name in ("runtime/node.exe","runtime/NODE-LICENSE.txt","runtime/python/python.exe","runtime/python/LICENSE.txt",
             "runtime/tunnel/cloudflared.exe","runtime/tunnel/CLOUDFLARED-LICENSE.txt",
             "runtime/tunnel/lt/node_modules/localtunnel/package.json"):
    if not (root / name).is_file():
        raise SystemExit("缺少随附运行时文件 "+name)
out = dest / "迷宫坦克竞技场-Win64.zip"
temp = out.with_suffix(".tmp")
with ZipFile(temp,"w",ZIP_DEFLATED,compresslevel=5) as z:
    for name in required:
        source = root / name
        if not source.exists():
            raise SystemExit("缺少 "+name)
        files = sorted(source.rglob("*")) if source.is_dir() else [source]
        for f in files:
            if not f.is_file():
                continue
            rel = f.relative_to(root)
            if "__pycache__" in rel.parts or f.name.startswith("failure-") or f.suffix==".pyc" or f.name=="便携包验收.json":
                continue
            z.write(f, "TankTroubleArena/"+rel.as_posix())
with ZipFile(temp) as z:
    bad = z.testzip()
    if bad:
        raise SystemExit("压缩包校验失败 "+bad)
temp.replace(out)
print(out.name,out.stat().st_size)
