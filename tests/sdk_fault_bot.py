"""测试夹具：连续覆盖正常按下、超时、决策异常、再次按下、进程退出。"""
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "bots"))
from arena_sdk import run

calls = 0


def decide(_observation):
    global calls
    calls += 1
    if calls == 2:
        time.sleep(.13)
    if calls == 3:
        raise ArithmeticError("测试决策异常")
    if calls == 5:
        os._exit(0)
    return {"fire":True}


if __name__ == "__main__":
    run(decide)
