# CPU time of a workerd process's event loop thread (where the Worker's JavaScript runs), without any waiting.
# stdin: "<pid>" per line; stdout: milliseconds since that thread started. Used by cpu_bench.mjs.
# Windows: the thread's cycle counter (its ordinary CPU times move in steps of 15.6 ms). Linux: schedstat, nanoseconds.
import glob, sys, time

def linux():
    def best(pid):
        t = {}
        for p in glob.glob('/proc/%d/task/*/schedstat' % pid):
            try: t[p] = int(open(p).read().split()[0])
            except OSError: pass   # a thread that has just ended
        return max(t, key=t.get)
    seen = {}
    def read(pid):
        seen.setdefault(pid, best(pid)); return int(open(seen[pid]).read().split()[0]) / 1e6
    return read

def windows():
    import ctypes as C, ctypes.wintypes as W
    k = C.WinDLL('kernel32', use_last_error=True)
    k.OpenThread.restype = k.CreateToolhelp32Snapshot.restype = k.GetCurrentThread.restype = W.HANDLE
    k.QueryThreadCycleTime.argtypes = [W.HANDLE, C.POINTER(C.c_ulonglong)]
    k.Thread32First.argtypes = k.Thread32Next.argtypes = [W.HANDLE, C.c_void_p]; k.CloseHandle.argtypes = [W.HANDLE]
    class Entry(C.Structure): _fields_ = [('size', W.DWORD), ('usage', W.DWORD), ('tid', W.DWORD), ('pid', W.DWORD), ('pri', W.LONG), ('delta', W.LONG), ('flags', W.DWORD)]
    def cycles(h): v = C.c_ulonglong(); k.QueryThreadCycleTime(h, C.byref(v)); return v.value
    me, rate = k.GetCurrentThread(), 0
    for _ in range(5):   # cycles in 100 busy milliseconds; the fastest slice is the counter's rate
        a, t = cycles(me), time.perf_counter()
        while time.perf_counter() - t < 0.1: pass
        rate = max(rate, (cycles(me) - a) / (time.perf_counter() - t))
    def busiest(pid):
        s, e, out = k.CreateToolhelp32Snapshot(4, 0), Entry(), []; e.size = C.sizeof(e); more = k.Thread32First(s, C.byref(e))
        while more:
            if e.pid == pid: out.append(k.OpenThread(0x0040, False, e.tid))
            more = k.Thread32Next(s, C.byref(e))
        k.CloseHandle(s); return max(out, key=cycles)
    seen = {}
    def read(pid):
        if pid not in seen: seen[pid] = busiest(pid)
        return cycles(seen[pid]) / rate * 1e3
    return read

read = windows() if sys.platform == 'win32' else linux()
print('ready', flush=True)
for line in sys.stdin: print(read(int(line)), flush=True)
