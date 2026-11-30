"""给双击启动器使用。接收网页复制的 JSON，以数据传给 SDK。"""
import json
import sys
from pathlib import Path

# Windows 嵌入版解释器使用隔离路径，需要显式加入本程序目录。
sys.path.insert(0, str(Path(__file__).resolve().parent))
from arena_sdk import run
from my_bot import decide


def main():
    print("连接我的算法坦克")
    print("在房间里找到自定义算法席位，点“复制接入信息”。")
    raw = input("在这里粘贴，再按回车：\n").strip()
    try:
        invite = json.loads(raw)
        if not isinstance(invite, dict) or not all(
                isinstance(invite.get(k), str) and invite[k] for k in ("url", "code", "seat", "key")):
            raise ValueError()
        if not invite["url"].startswith(("ws://", "wss://")):
            raise ValueError()
    except ValueError:
        print("没有读到完整的接入信息。请重新点房间里的复制按钮，再双击本文件。")
        return 1
    run(decide, ["--url", invite["url"], "--code", invite["code"], "--seat", invite["seat"],
                 "--key", invite["key"]], stay=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (KeyboardInterrupt, EOFError):
        print("\n已离开。")
