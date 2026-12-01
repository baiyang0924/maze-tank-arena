"""示例三：用迷宫中的二维运动预测未来约半秒，比较原地、前进、后退的净空。"""
import math

from arena_sdk import run
from chase_bot import decide as chase


def ray_wall(x, y, vx, vy, horizon, walls):
    """返回下一个碰壁时间和需要反向的速度分量。只对朝向墙面的运动求交。"""
    earliest = horizon
    flip_x = flip_y = False
    for wall in walls:
        x1, x2, y1, y2 = wall["x1"], wall["x2"], wall["y1"], wall["y2"]
        vertical = x1 == x2
        if vertical and vx != 0:
            t = (x1 - math.copysign(5, vx) - x) / vx
            other = y + vy * t
            lo, hi = sorted((y1, y2))
        elif not vertical and vy != 0:
            t = (y1 - math.copysign(5, vy) - y) / vy
            other = x + vx * t
            lo, hi = sorted((x1, x2))
        else:
            continue
        if 0.00001 < t <= earliest + 1e-9 and lo - 4 <= other <= hi + 4:
            if t < earliest - 1e-9:
                flip_x = flip_y = False
            earliest = t
            flip_x |= vertical
            flip_y |= not vertical
    return earliest, flip_x, flip_y


def future_segments(bullet, walls, max_bounces):
    x, y, vx, vy = (bullet[k] for k in ("x", "y", "vx", "vy"))
    horizon = min(0.65, bullet["life"] / 30)
    now = 0
    for _ in range(max(0, max_bounces - bullet["bounces"]) + 1):
        dt, reflect_x, reflect_y = ray_wall(x, y, vx, vy, horizon - now, walls)
        yield now, dt, x, y, vx, vy
        now += dt
        if now >= horizon or not (reflect_x or reflect_y):
            return
        x, y = x + vx * dt, y + vy * dt
        vx, vy = (-vx if reflect_x else vx), (-vy if reflect_y else vy)


def drive_limit(tank, dx, dy, walls):
    """坦克沿当前轴最多可以匀速移动多久，近似留出墙厚和车身半径。"""
    limit = .65
    for w in walls:
        if w["x1"] == w["x2"] and dx:
            t = (w["x1"] - math.copysign(14, dx) - tank["x"]) / dx
            lateral = tank["y"] + t * dy
            lo, hi = sorted((w["y1"], w["y2"]))
        elif w["y1"] == w["y2"] and dy:
            t = (w["y1"] - math.copysign(14, dy) - tank["y"]) / dy
            lateral = tank["x"] + t * dx
            lo, hi = sorted((w["x1"], w["x2"]))
        else:
            continue
        if -.001 <= t < limit and lo - 12 <= lateral <= hi + 12:
            limit = max(0, t)
    return limit


def clearance(tank, segments, vx, vy, limit):
    nearest = math.inf
    for t0, duration, bx, by, bxv, byv in segments:
        # 遇墙前后速度不同，两段分别解相对运动的最近点。
        for a, b, moving in ((t0, min(limit, t0 + duration), True),
                              (max(t0, limit), t0 + duration, False)):
            if b < a:
                continue
            rx = bx + bxv * (a - t0) - tank["x"] - vx * min(a, limit)
            ry = by + byv * (a - t0) - tank["y"] - vy * min(a, limit)
            ux, uy = bxv - (vx if moving else 0), byv - (vy if moving else 0)
            denom = ux * ux + uy * uy
            dt = max(0, min(b - a, -(rx * ux + ry * uy) / denom)) if denom else 0
            nearest = min(nearest, math.hypot(rx + dt * ux, ry + dt * uy))
    return nearest


def decide(observation):
    tank = observation["self"]
    if not tank["alive"]:
        return {}
    walls = observation["maze"]["walls"]
    settings = observation["config"]
    move_speed = settings["tankSpeed"] * (1.5 if tank.get("boost", 0) > 0 else 1)
    segments = []
    for bullet in observation["bullets"]:
        if bullet["owner"] == tank["id"] and not settings["selfDamage"]:
            continue
        # 只取在预测时段内可能到达附近的弹，控制计算量。
        if math.hypot(bullet["x"] - tank["x"], bullet["y"] - tank["y"]) <= (
                .65 * (math.hypot(bullet["vx"], bullet["vy"]) + move_speed) + 18):
            segments.extend(future_segments(bullet, walls, settings["maxBounces"]))
    if clearance(tank, segments, 0, 0, 0) >= 23:
        return chase(observation)
    options = []
    for speed in (move_speed, -move_speed, 0):
        vx, vy = speed * math.cos(tank["angle"]), speed * math.sin(tank["angle"])
        limit = drive_limit(tank, vx, vy, walls)
        options.append((clearance(tank, segments, vx, vy, limit), speed))
    _, speed = max(options)
    return {"forward": speed > 0, "back": speed < 0}


if __name__ == "__main__":
    run(decide)
