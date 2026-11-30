"""示例二：通过公开迷宫做广度优先搜索，沿最短格路追近对手。"""
import math
from collections import deque
from functools import lru_cache

from arena_sdk import run


@lru_cache(maxsize=12)
def build_graph(cols, rows, cell, walls):
    """墙可以横跨多个格。先记下不通的边，再从每个格的四邻居中剔除。"""
    blocked = set()
    for x1, y1, x2, y2 in walls:
        if x1 == x2:
            x = round(x1 / cell)
            for y in range(round(min(y1, y2) / cell), round(max(y1, y2) / cell)):
                blocked.add(((x - 1, y), (x, y)))
        else:
            y = round(y1 / cell)
            for x in range(round(min(x1, x2) / cell), round(max(x1, x2) / cell)):
                blocked.add(((x, y - 1), (x, y)))
    graph = {}
    for y in range(rows):
        for x in range(cols):
            origin = (x, y)
            graph[origin] = []
            for dest in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= dest[0] < cols and 0 <= dest[1] < rows:
                    if (origin, dest) not in blocked and (dest, origin) not in blocked:
                        graph[origin].append(dest)
    return graph


def next_cell(graph, start, goal):
    frontier = deque([start])
    first = {start: start}
    while frontier:
        here = frontier.popleft()
        if here == goal:
            return first[here]
        for step in graph.get(here, ()):
            if step not in first:
                first[step] = step if here == start else first[here]
                frontier.append(step)
    return start


def steer(tank, x, y, attack=False):
    angle = math.atan2(y - tank["y"], x - tank["x"])
    turn = (angle - tank["angle"] + math.pi) % (2 * math.pi) - math.pi
    distance = math.hypot(x - tank["x"], y - tank["y"])
    return {"left": turn < -0.055, "right": turn > 0.055,
            "forward": abs(turn) < 0.55 and distance > (30 if attack else 3),
            "fire": attack and abs(turn) < math.atan2(9, max(1, distance))}


def decide(observation):
    tank = observation["self"]
    enemies = [enemy for enemy in observation["enemies"] if enemy["alive"]]
    if not tank["alive"] or not enemies:
        return {}
    enemy = min(enemies, key=lambda e: math.hypot(e["x"] - tank["x"], e["y"] - tank["y"]))
    maze = observation["maze"]
    size = maze["cell"]
    start = int(tank["x"] // size), int(tank["y"] // size)
    goal = int(enemy["x"] // size), int(enemy["y"] // size)
    walls = tuple((w["x1"], w["y1"], w["x2"], w["y2"]) for w in maze["walls"])
    graph = build_graph(maze["cols"], maze["rows"], size, walls)
    if goal == start or goal in graph.get(start, ()):
        return steer(tank, enemy["x"], enemy["y"], attack=True)
    nx, ny = next_cell(graph, start, goal)
    cx, cy = (start[0] + .5) * size, (start[1] + .5) * size
    # 贴墙仍需留出车身宽度。穿过门前先回到当前走廊的中线。
    if (nx != start[0] and abs(cy - tank["y"]) > size * .24
            or ny != start[1] and abs(cx - tank["x"]) > size * .24):
        return steer(tank, cx, cy)
    return steer(tank, (nx + .5) * size, (ny + .5) * size)


if __name__ == "__main__":
    run(decide)
