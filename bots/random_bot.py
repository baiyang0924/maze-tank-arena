"""示例一：基于种子和帧号挑选动作，同组观测重复运行会得到相同结果。"""
import random

from arena_sdk import run


def decide(observation):
    if not observation["self"]["alive"]:
        return {}
    # 保持约半秒的同一操作，避免逐帧随机导致原地抖动。
    group = observation["tick"] // 15
    rng = random.Random(f"{observation['config']['seed']}:{observation['self']['id']}:{group}")
    drive = rng.choice(("forward", "forward", "back", None))
    turn = rng.choice(("left", "right", None, None))
    return {"forward": drive == "forward", "back": drive == "back",
            "left": turn == "left", "right": turn == "right", "fire": rng.random() < 0.5}


if __name__ == "__main__":
    run(decide)
