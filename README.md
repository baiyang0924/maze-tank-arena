# 迷宫坦克算法竞技场 · Ricochet Arena

Windows 玩家双击 **启动游戏.bat**。这台电脑上的交付目录含 Node、Python、WebSocket 库与网页，默认地址为 http://127.0.0.1:8787；浏览器客户端不安装软件。使用方法见 [先看我.txt](先看我.txt)。

给另一台 Windows x64 电脑使用时，可以复制 dist 下的便携压缩包，完整解压后双击同一启动文件。便携包附游戏、算法、运行时和验收资料，新电脑的比赛档案从空白开始。开发者可以运行 scripts/package-windows.py 重新打包。

## 运行与源码

| 入口 | 用途 |
|---|---|
| 启动游戏.bat / 停止游戏.bat | 在后台启动本项目的服务并打开浏览器；通过实例记录识别本项目启动的进程 |
| 运行测试.bat | 用随附 Node 运行自动化，再用本机的 Chrome 或 Edge 做浏览器验收。证据写入 docs/evidence |
| 开始算法比赛.bat | 使用随附 Python 启动本地选手，默认 100 场，结束打开 HTML 报告 |
| bots/连接算法.bat | 粘贴房主页复制的信息，启动自己电脑上的可信 Python 选手 |
| web / engine / server | 原创浏览器界面、固定帧物理和内置策略、房间协议与记录服务 |
| data/records / data/tournaments | 落盘的逐帧录像与索引、每轮批量赛的机器可读和网页版报告 |
| vendor-research / docs | 候选工程研究副本、选型、授权、架构及实测证据 |

开发环境为 Windows x64、Node 24.21.0、Python 3.12.7；随附 JavaScript 库版本锁在 package-lock.json，Python 库 websocket-client 1.8.0 的 wheel 已随 SDK 附带。已安装的系统浏览器仅供操作或自动化验收。大体积运行时、依赖缓存、原始研究副本、用户比赛数据都保留在交付目录，Git 管理项目源码、锁文件、SDK 和验收证据。

从仅含 Git 文件的检出重建开发环境，需要 Node 22 以上、npm、Python 3.10 以上及 Chrome/Edge。执行 `npm ci`，然后 `npm start`。Windows 可把经验证的 x64 Node 可执行文件放在 runtime/node.exe，并从已安装的官方 Windows Python 运行 `py -3.12 scripts/bundle-python.py` 复建独立解释器。Node 许可在 runtime/NODE-LICENSE.txt，Python 许可在 runtime/python/LICENSE.txt。运行脚本优先使用随附运行时。可用 ARENA_BROWSER 指定浏览器路径，ARENA_PYTHON 指定用于批量赛的 Python，ARENA_NO_OPEN=1 供无人值守运行。

## 对局、输入与断线

真人开局、重开和每个新回合先用三秒展示出生位置。倒数来自服务器的 countdownTicks，此时物理、比分、回合计时、算法与录像均不推进。暂停会保留剩余倒数。纯算法比赛直接开赛。默认坦克速度为 56 单位/秒，炮弹为 120 单位/秒。地图按每个浏览器实际控制的席位标记自己、队友和敌方。

护盾抵消一次有效命中，速射持续 8 秒，缩短射击间隔并额外允许 3 发在场炮弹。两者驶入拾取后自动使用。快速开战启用道具，其他房间按自己的开关和道具池设置。

默认 2 至 8 席。在高级设置可把上限调整到 16。房主拥有全部本地真人席，远程真人用房间码认领一个远程席，每位算法使用自己席位的密钥。房主可以调整席位的类型、队伍、外观和规则。真实外部选手都连入后开局。远程真人需要准备。观众只能观看。同屏第一位使用 WASD 与空格，第二位使用方向键与回车。所有本地席位均可重新绑定键位。

服务器以 30 Hz 处理动作、移动、反弹、道具、命中及回合结束。每三帧征询一次算法，单次限时 80 毫秒。计时结束后若多方仍存活，该回合平局。达到目标分数即结束，否则由回合上限时的最高分决定胜者，同分并列第一的队伍或个人打平。第一版全图可见，内置策略与外部算法均只使用公开观测。移动、单发致命、反弹自伤、组队等规则见 [仿真说明](docs/仿真.md)。

重载页面会尝试恢复会话，凭据在同一浏览器标签页保存，服务器保留 60 秒。房主断线会暂停比赛；原房主及时重连后恢复。普通席位掉线后按键松开。房主主动离开会关闭房间。停止服务会结束正在进行的房间；完整对局的录像和统计已经写入磁盘。排行榜以昵称汇总，同局昵称互异。

## 算法协议 v1

WebSocket 路径为 /ws。传输 UTF-8 JSON 文本。外部进程只能提交自己席位的动作。房间码可发给参赛者，算法密钥及浏览器重连令牌仅交给相应持有者。公共网页没有上传和执行程序的接口。选手自行运行信任的文件。

1. 连接 ws://主机:8787/ws 或公网的 wss://域名/ws，发送 `{"type":"algorithm","code":"房间码","seatId":"p1","key":"席位密钥"}`。
2. 服务端响应 welcome 并等待房主开赛。收到 observe 时，使用 observation 做一次决策。消息的 frame 是要原样回传的请求编号；observation.tick 才是物理帧号。
3. 返回 `{"type":"decision","frame":123,"action":{"forward":true,"fire":true}}`。可用 forward、back、left、right、fire 五个布尔按键。省略等于松开。过期与重复回应会被忽略；超时、异常、掉线时执行空动作，分别统计。策略内部出错也可返回 `{"type":"decision","frame":123,"error":true}`。
4. 收到 over 表示比赛已经结束。重新参赛时，用房主提供的席位信息再连接一次。

| observation 字段 | 含义 |
|---|---|
| version、tick、round、phase、remainingTicks | 版本、逻辑帧、回合、当前阶段和剩余时限 |
| self | 位置 x/y、角度 angle、alive、cooldown、shield、rapid、比分、统计与席位信息 |
| maze | 行列、每格尺寸和边界，每面墙带 x1/y1/x2/y2 |
| allies / enemies | 此时存活的队友和对手。第一版采用同一张完全公开的地图 |
| bullets | 炮弹所有者 owner、位置、速度、已反弹次数、剩余寿命 |
| items / scores / config | 地图补给、席位累计得分、公开的规则值 |

坐标向右、向下增加。角度单位弧度。速度以世界单位/秒表示，计时和武器冷却以逻辑帧表示。同一局所有选手拥有相同的物理属性。

修改 [bots/my_bot.py](bots/my_bot.py) 的 decide 即可。另有 [随机动作](bots/random_bot.py)、[寻路追击](bots/chase_bot.py)、[弹道躲避](bots/dodge_bot.py)。开发者也可以直接用 `python bots/my_bot.py --url ws://127.0.0.1:8787/ws --code 房间码 --seat p1 --key 席位密钥`，或通过环境变量 ARENA_BOT_KEY 提供密钥。房间配置为“自定义算法 + 首领”即可挑战首领。类 Laika 是依据公开行为重新实现的策略，来源与研究结论见 [选型与许可](docs/选型与许可.md)。

## 批量评测、导出和复现

默认两位外部 Python 算法在 50 张固定测试图上各交换一次出生位置，共 100 场。每场重新启动选手进程。训练和测试的种子分别带有 arena-v1/train/ 与 arena-v1/test/ 前缀，地图与出生点的生成彼此独立。每轮比赛时限 25 秒。所有算法都只从同一帧的公开观测做出动作。

在 scripts/tournament-config.json 设置 games、mapsPerSplit、cols、rows、roundSeconds 和 competitors。script 指向作者信任的本地 Python 文件；内置基准条目可写 `{"name":"首领","difficulty":"boss"}`。增加选手即可循环赛，每对选手双向换位。请求的总局数会向上取整至完整双循环。命令行示例 `node scripts/tournament.mjs --config scripts/tournament-config.json --split train --games 100`。资源边界及混合基准的解释见 [资源限制](docs/资源限制.md)。

每次运行的 report.json 含逐局种子、出生顺序、录像 ID、统计、四种结局比例和 Wilson 95% 区间；report.html 可直接阅读。自杀率按自杀/死亡，超时、异常率按对应次数/决策数。无法开赛或裁判未能完成记为未决。已开赛的掉线会记录并以松键继续。相同地图的换位对局存在相关性，所以区间仅描述该次配置。

完整比赛记录保存在原子写入的 gzip JSON 与摘要中。录像记录引擎/协议版本、配置、种子、出生偏移和每帧全部席位的动作位图。低位依次为 forward、back、left、right、fire。回看时用原版引擎重演这些动作；长录像每 900 帧设一个恢复点。算法文件和运行速度均不会改变已经保存的比赛。浏览器提供暂停、倍速、逐帧和 JSON 导出。当前比赛写入引擎版本 1.1.0。已有 1.0.0 录像会选择随包保留的原引擎，保持原有的速度、道具和比分。

## 服务与部署

Windows 房主从本机环回地址创建房间后，可在房间里生成临时的「异地邀请链接」。复制整段给访客即可，网址内包含房间码。访客在自己电脑打开后仍需选择加入或观战。入口使用独立的本地监听端口，只服务这间房间及其产生的比赛记录。房主主动关闭邀请、离开或断线超期会关掉入口。第三方临时服务的速度、可用性及可能出现的访客密码见 [公网服务](docs/公网服务.md)。

默认监听所有网卡的 8787 端口。用 PORT、HOST、ARENA_DATA 覆盖端口、监听地址、数据目录。局域网访客打开分享的主机地址，家庭网络需允许设备互访。公开部署可设置 ARENA_PUBLIC=1，隐藏服务器的局域网地址。房间码负责加入对局，完整对局的档案与排行榜对该服务的访问者可读。

公网单机部署已提供 Dockerfile、compose.yaml 以及 deploy/Caddyfile。准备将域名指向的 Linux 主机，开放 80 和 443，设置 ARENA_DOMAIN 为自己的域名，在项目目录执行 `docker compose up -d --build`。Caddy 负责 HTTPS 和 WebSocket 转发，matches 卷持久化录像，certificates 卷持久化证书。镜像只包含服务端、网页和生产依赖，作者可以在自己电脑上运行算法。也可直接运行 Node 进程并在自己的反向代理转发 / 和 /ws。横向多实例部署需要另行实现房间路由，本版采用单个权威进程。

/api/info 提供默认规则与分享地址；/api/records 与 /api/leaderboard 列出战绩；/api/records/比赛ID 导出 JSON；/api/replays/比赛ID?tick=帧号&count=帧数 可获取从指定帧开始的至多 120 个快照。房间协议处理在 server/rooms.mjs，算法收发与时限在 server/protocol.mjs。浏览器只发送意图和所属席位编号，服务器单独验证身份、房间阶段、递增序号、字段与大小，单条上行消息最大 16 KiB。

## 验收

双击“运行测试”可重复运行核心测试。自动化用独立临时数据目录启动服务，覆盖物理、房间、外部进程、断线故障、浏览器与批量赛。不同网络与机器的验证范围、浏览器截图以及当前限制详见 [交付验收](docs/交付验收.md)。阶段记录见 [进度](docs/进度.md)。
