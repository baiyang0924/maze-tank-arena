"""迷宫坦克算法接口。参赛程序只需提供 decide(observation) 函数。"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

# 纯 Python 依赖可以直接从 wheel 导入，离线电脑无需联网装包。
WHEEL = Path(__file__).resolve().parent / "lib/websocket_client-1.8.0-py3-none-any.whl"
sys.path.insert(0, str(WHEEL))
from websocket import WebSocketException, create_connection

ACTIONS = ("forward", "back", "left", "right", "fire")


def decision_reply(message, decide):
    """缺省按键等于松开。策略异常时通知裁判，由裁判统一执行空动作、记一次异常。"""
    reply = {"type": "decision", "frame": message["frame"]}
    try:
        observation = message["observation"]
        if observation["version"] != 1:
            raise ValueError("不支持的观测协议版本")
        action = decide(observation)
        if not isinstance(action, dict) or any(
            key not in ACTIONS or not isinstance(value, bool) for key, value in action.items()
        ):
            raise ValueError("动作只能包含五个布尔按键")
        reply["action"] = {key: action.get(key, False) for key in ACTIONS}
    except Exception as error:
        print(f"决策异常（请求 {message['frame']}） {error}", file=sys.stderr, flush=True)
        reply["error"] = True
    return reply


def run(decide, argv=None, stay=False):
    parser = argparse.ArgumentParser(description="连接迷宫坦克竞技场，认领本房间的算法席位")
    parser.add_argument("--url", default="ws://127.0.0.1:8787/ws", help="游戏 WebSocket 地址")
    parser.add_argument("--code", required=True, help="房间码")
    parser.add_argument("--seat", required=True, help="席位编号，例如 p2")
    parser.add_argument("--key", default=os.environ.get("ARENA_BOT_KEY"), help="房主提供的席位密钥")
    # 房间使用 24 字节的 base64url 密钥，首字符也可能是减号。
    argv = list(sys.argv[1:] if argv is None else argv)
    for i, value in enumerate(argv[:-1]):
        if value == "--key" and re.fullmatch(r"-[A-Za-z0-9_-]{31}", argv[i + 1]):
            argv[i:i + 2] = ["--key=" + argv[i + 1]]
            break
    args = parser.parse_args(argv)
    if not args.key:
        parser.error("请提供 --key 或设置环境变量 ARENA_BOT_KEY")
    ws = None
    try:
        ws = create_connection(args.url, timeout=8, suppress_origin=True)
        ws.send(json.dumps({"type": "algorithm", "code": args.code, "seatId": args.seat, "key": args.key}))
        # 房主可以长时间停在大厅或暂停；连接只等待消息，不代替裁判推进帧。
        ws.settimeout(None)
        while True:
            raw = ws.recv()
            if not raw:
                raise ConnectionError("连接已关闭")
            message = json.loads(raw)
            kind = message.get("type")
            if kind == "observe":
                ws.send(json.dumps(decision_reply(message, decide), separators=(",", ":")))
            elif kind == "welcome":
                print(f"算法已连接房间 {args.code}，席位 {args.seat}", flush=True)
            elif kind == "over":
                print("比赛结束", flush=True)
                if not stay:
                    return
                print("仍在本房间，等待房主再来一局。", flush=True)
            elif kind == "error":
                raise ValueError(message.get("message") or message.get("error") or "服务器拒绝请求")
    except (OSError, WebSocketException, ValueError) as error:
        print(f"算法已退出：{error}", file=sys.stderr, flush=True)
        raise SystemExit(1)
    finally:
        if ws is not None:
            ws.close()
