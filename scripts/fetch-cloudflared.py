"""开发者用于复现 Windows 包的隧道组件。玩家使用随包文件，无需下载。"""
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen
import os
import shutil
import subprocess

VERSION = "2026.11.2"
DIGEST = "555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113"
API = "https://api.github.com/repos/cloudflare/cloudflared/releases/assets/783002883"
ASSET = f"https://github.com/cloudflare/cloudflared/releases/download/{VERSION}/cloudflared-windows-amd64.exe"
RAW = f"https://raw.githubusercontent.com/cloudflare/cloudflared/{VERSION}/"
RUNTIME = Path(__file__).resolve().parents[1] / "runtime" / "tunnel"


def fetch():
    RUNTIME.mkdir(parents=True, exist_ok=True)
    target = RUNTIME / "cloudflared.exe"
    if not target.exists() or sha256(target.read_bytes()).hexdigest() != DIGEST:
        errors = []
        for url in (ASSET, API):
            request = Request(url, headers={"Accept": "application/octet-stream", "User-Agent": "maze-tank-arena-packager"})
            try:
                with NamedTemporaryFile(dir=RUNTIME, delete=False) as out:
                    temp = Path(out.name)
                try:
                    with urlopen(request, timeout=45) as req, temp.open("wb") as out:
                        shutil.copyfileobj(req, out)
                    if sha256(temp.read_bytes()).hexdigest() != DIGEST:
                        raise ValueError("下载文件与官方发行摘要不符")
                    os.replace(temp, target)
                    break
                finally:
                    temp.unlink(missing_ok=True)
            except (OSError, ValueError) as error:
                errors.append(str(error))
        else:
            raise SystemExit("获取隧道组件失败：" + "；".join(errors))
    with urlopen(RAW + "LICENSE", timeout=20) as reply:
        license_text = reply.read()
    if b"Apache License" not in license_text or b"Version 2.0" not in license_text:
        raise ValueError("未读取到发行版许可证")
    (RUNTIME / "CLOUDFLARED-LICENSE.txt").write_bytes(license_text)
    print(f"cloudflared {VERSION} sha256 {DIGEST}")
    deps = Path(__file__).resolve().parent / "tunnel-deps"
    backup = RUNTIME / "lt"
    backup.mkdir(exist_ok=True)
    for name in ("package.json", "package-lock.json"):
        shutil.copy2(deps / name, backup / name)
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise SystemExit("制作发行包需要 npm 还原锁定的备用组件")
    env = dict(os.environ, npm_config_cache=str(RUNTIME.parents[1] / ".cache/npm"))
    subprocess.run([npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund"],
                   cwd=backup, env=env, check=True)


if __name__ == "__main__":
    fetch()
