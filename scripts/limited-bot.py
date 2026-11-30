"""在当前进程中先施加系统资源上限，验证成功后才装入可信参赛脚本。"""
import ctypes as C
import os
import runpy
import sys

MEMORY_BYTES = 512 * 1024 * 1024


def limit_windows():
    from ctypes import wintypes as W

    class BasicLimits(C.Structure):
        _fields_ = [("process_time", C.c_longlong), ("job_time", C.c_longlong),
                    ("flags", W.DWORD), ("min_working_set", C.c_size_t),
                    ("max_working_set", C.c_size_t), ("active_processes", W.DWORD),
                    ("affinity", C.c_size_t), ("priority", W.DWORD), ("scheduling", W.DWORD)]

    class ExtendedLimits(C.Structure):
        _fields_ = [("basic", BasicLimits), ("io_counters", C.c_ulonglong * 6),
                    ("process_memory", C.c_size_t), ("job_memory", C.c_size_t),
                    ("peak_process_memory", C.c_size_t), ("peak_job_memory", C.c_size_t)]

    kernel = C.WinDLL("kernel32", use_last_error=True)

    def api(name, output, *args):
        function = getattr(kernel, name)
        function.argtypes, function.restype = args, output
        return function

    def check(ok):
        if not ok:
            raise C.WinError(C.get_last_error())
        return ok

    create = api("CreateJobObjectW", W.HANDLE, C.c_void_p, W.LPCWSTR)
    process = api("GetCurrentProcess", W.HANDLE)()
    affinity = api("GetProcessAffinityMask", W.BOOL, W.HANDLE, C.POINTER(C.c_size_t), C.POINTER(C.c_size_t))
    configure = api("SetInformationJobObject", W.BOOL, W.HANDLE, C.c_int, C.c_void_p, W.DWORD)
    assign = api("AssignProcessToJobObject", W.BOOL, W.HANDLE, W.HANDLE)
    query = api("QueryInformationJobObject", W.BOOL, W.HANDLE, C.c_int, C.c_void_p, W.DWORD, C.c_void_p)
    available, system = C.c_size_t(), C.c_size_t()
    check(affinity(process, C.byref(available), C.byref(system)))
    if not available.value:
        raise RuntimeError("无法确定可用的 Windows 处理器组")
    bit = available.value & -available.value
    job = check(create(None, None))
    limits = ExtendedLimits()
    # 同一个可用核心；每个作业只容纳当前解释器，同一选手的线程共用这份预算。
    limits.basic.flags = 0x08 | 0x10 | 0x100 | 0x200  # ACTIVE_PROCESS | AFFINITY | PROCESS_MEMORY | JOB_MEMORY
    limits.basic.active_processes, limits.basic.affinity = 1, bit
    limits.process_memory = limits.job_memory = MEMORY_BYTES
    info_class = 9  # JobObjectExtendedLimitInformation
    check(configure(job, info_class, C.byref(limits), C.sizeof(limits)))
    check(assign(job, process))
    result = ExtendedLimits()
    check(query(job, info_class, C.byref(result), C.sizeof(result), None))
    check(affinity(process, C.byref(available), C.byref(system)))
    if (result.basic.flags & limits.basic.flags != limits.basic.flags
            or result.basic.active_processes != 1 or available.value != bit
            or result.process_memory != MEMORY_BYTES or result.job_memory != MEMORY_BYTES):
        raise RuntimeError("Windows 未确认全部评测限制")
    # 保留作业句柄至进程结束。系统回收句柄，无需让策略接触它。
    return bit.bit_length() - 1


def linux_process_policy():
    """禁止创建额外的进程或扩大 CPU 亲和性；保留共享同一地址空间的线程。"""
    import errno
    import platform

    # Linux 内核原生 64 位 ABI：架构号、fork/vfork、sched_setaffinity、clone、setrlimit、prlimit64。
    abis = {"x86_64": (0xc000003e, (57, 58), 203, 56, 160, 302),
            "aarch64": (0xc00000b7, (), 122, 220, 164, 261)}
    abi = abis.get(platform.machine())
    if not abi or C.sizeof(C.c_void_p) != 8 or sys.byteorder != "little":
        raise RuntimeError("本机 Linux 架构尚无已定义的单进程评测策略")
    arch, forks, affinity, clone, set_limit, prlimit = abi
    ld, equal, has_bits, ret = 0x20, 0x15, 0x45, 0x06
    allow = 0x7fff0000
    deny = 0x00050000 | errno.EPERM
    no_entry = 0x00050000 | errno.ENOSYS
    # 拒绝替代 ABI。clone3 的结构参数无法由此短过滤器读取；返回 ENOSYS 后，
    # glibc 的线程创建会回退到可检查 CLONE_THREAD 标志的 clone。
    rules = [(ld, 0, 0, 4), (equal, 1, 0, arch), (ret, 0, 0, deny), (ld, 0, 0, 0),
             (has_bits, 0, 1, 0x40000000), (ret, 0, 0, deny)]
    for number in (*forks, affinity, set_limit):
        rules.extend([(equal, 0, 1, number), (ret, 0, 0, deny)])
    rules.extend([(equal, 0, 1, 435), (ret, 0, 0, no_entry),  # clone3
                  (equal, 0, 4, clone), (ld, 0, 0, 16), (has_bits, 1, 0, 0x10000),
                  (ret, 0, 0, deny), (ret, 0, 0, allow),
                  (equal, 0, 6, prlimit), (ld, 0, 0, 32), (equal, 1, 0, 0),
                  (ret, 0, 0, deny), (ld, 0, 0, 36), (equal, 1, 0, 0),
                  (ret, 0, 0, deny), (ret, 0, 0, allow)])

    class Filter(C.Structure):
        _fields_ = [("code", C.c_ushort), ("jt", C.c_ubyte), ("jf", C.c_ubyte), ("k", C.c_uint32)]

    class Program(C.Structure):
        _fields_ = [("length", C.c_ushort), ("filter", C.POINTER(Filter))]

    instructions = (Filter * len(rules))(*(Filter(*args) for args in rules))
    prog = Program(len(rules), instructions)
    prctl = C.CDLL(None, use_errno=True).prctl
    prctl.argtypes = [C.c_int, C.c_ulong, C.c_ulong, C.c_ulong, C.c_ulong]
    for args in [(38, 1, 0, 0, 0), (22, 2, C.addressof(prog), 0, 0)]:
        if prctl(*args) != 0:
            code = C.get_errno()
            raise OSError(code, os.strerror(code))


def limit_linux():
    import resource

    cpu = min(os.sched_getaffinity(0))
    if any(value != resource.RLIM_INFINITY and value < MEMORY_BYTES
           for value in resource.getrlimit(resource.RLIMIT_AS)):
        raise RuntimeError("宿主进程已有更低的内存上限，无法提供统一的 512 MiB 配额")
    os.sched_setaffinity(0, {cpu})
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    linux_process_policy()
    if (os.sched_getaffinity(0) != {cpu}
            or resource.getrlimit(resource.RLIMIT_AS) != (MEMORY_BYTES, MEMORY_BYTES)):
        raise RuntimeError("Linux 未确认全部评测限制")
    return cpu


def main():
    try:
        if sys.platform == "win32":
            cpu = limit_windows()
        elif sys.platform == "linux":
            cpu = limit_linux()
        else:
            raise RuntimeError("本地公平评测仅支持 Windows 或 Linux x86-64/ARM64")
    except (OSError, RuntimeError, ValueError) as error:
        print(f"算法资源限制未生效，取消本场：{error}", file=sys.stderr, flush=True)
        return 78
    if sys.argv[1:] == ["--check"]:
        print(f"CPU={cpu} logicalProcessors=1 memoryBytes={MEMORY_BYTES} processes=1")
        return 0
    if len(sys.argv) < 2:
        return 2
    script = os.path.abspath(sys.argv[1])
    sys.argv = [script, *sys.argv[2:]]
    sys.path.insert(0, os.path.dirname(script))
    runpy.run_path(script, run_name="__main__")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
