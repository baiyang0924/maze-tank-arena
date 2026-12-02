"""我的参赛坦克。可以只编辑 decide，接收观测和发送动作由 SDK 负责。"""
from arena_sdk import run
from chase_bot import decide as shortest_path


def decide(observation):
    """每次收到观测调用一次，返回需要按住的按钮。缺省按钮会自动松开。

    observation["tick"] 是逻辑帧号，30 帧等于一秒。
    observation["self"] 有自己的 x、y、angle、alive、cooldown 和武器状态。
    observation["enemies"]、["allies"]、["bullets"]、["items"] 是可见对象。
    迷宫墙体为 observation["maze"]["walls"]，每面墙提供 x1、y1、x2、y2。
    x 向右，y 向下；朝向以弧度计，0 指向右边。炮弹速度以单位/秒计。
    observation.get("storm") 提供毒圈阶段、圆心 x/y、半径 radius 和宽限帧数 graceTicks。
    self 的 stormTicks 表示已连续暴露的帧数，关闭毒圈时 storm 为 None。
    比分、剩余帧数可以从 observation["scores"] 和 ["remainingTicks"] 读取。
    """
    if not observation["self"]["alive"]:
        return {}
    # 这个模板本身就是可以参赛的寻路坦克。
    # 例如只想练习射击，可把下面一行改成 return {"right": True, "fire": True}。
    # 五个按钮分别是前进 forward、后退 back、左转 left、右转 right 和开火 fire。
    return shortest_path(observation)


if __name__ == "__main__":
    run(decide)
