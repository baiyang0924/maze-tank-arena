"""被评测启动器加载的验收夹具，向操作系统询问权限并申请一次超额私有内存。"""
import ctypes as C
import json
import mmap
import os
import subprocess
import sys

attempt = 513 * 1024 * 1024
if sys.platform == "win32":
    kernel = C.WinDLL("kernel32", use_last_error=True)
    affinity, machine = C.c_size_t(), C.c_size_t()
    ok = kernel.GetProcessAffinityMask(C.c_void_p(-1), C.byref(affinity), C.byref(machine))
    assert ok
    cpus = affinity.value.bit_count()
    # MEM_COMMIT|MEM_RESERVE；内核在接触实际内存页之前检查作业的提交上限。
    kernel.VirtualAlloc.restype = C.c_void_p
    addr = kernel.VirtualAlloc(None, C.c_size_t(attempt), 0x3000, 4)
    denied_memory = addr is None
    if addr:
        kernel.VirtualFree(C.c_void_p(addr), 0, 0x8000)
else:
    cpus = len(os.sched_getaffinity(0))
    try:
        mapping = mmap.mmap(-1, attempt)
    except (OSError, MemoryError):
        denied_memory = True
    else:
        mapping.close()
        denied_memory = False

try:
    child = subprocess.run([sys.executable, "-c", "print('CHILD_STARTED')"],
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=3)
    denied_child = b"CHILD_STARTED" not in child.stdout
except OSError:
    denied_child = True
print(json.dumps({"logicalProcessors": cpus, "denied513MiB": denied_memory,
                  "deniedExtraProcess": denied_child}))
