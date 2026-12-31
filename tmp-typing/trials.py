import collections, os, re, subprocess, sys, time
import xml.etree.ElementTree as ET

target, minutes, out = sys.argv[1], float(sys.argv[2]), sys.argv[3]
os.makedirs(out, exist_ok=True)
KEYBOARD = "com.google.android.inputmethod.latin"


def adb(*args):
    try:
        return subprocess.run(["adb", *args], capture_output=True, text=True, timeout=60).stdout
    except subprocess.TimeoutExpired:
        return ""


def nodes():
    adb("shell", "uiautomator", "dump", "/sdcard/t.xml")
    try:
        return list(ET.fromstring(adb("exec-out", "cat", "/sdcard/t.xml")).iter("node"))
    except ET.ParseError:
        return []


def center(node):
    x1, y1, x2, y2 = map(int, re.findall(r"-?\d+", node.get("bounds")))
    return str((x1 + x2) // 2), str((y1 + y2) // 2)


def find(match):
    for _ in range(10):
        seen = nodes()
        for button in seen:
            if button.get("resource-id") == "android:id/aerr_close":
                adb("shell", "input", "tap", *center(button))
        for node in seen:
            if match(node):
                return node
        time.sleep(1)
    return None


def box(node):
    return node.get("resource-id") == "library_search" if target == "app" else node.get("class") == "android.widget.EditText"


def keyboard_shown():
    return "mInputShown=true" in adb("shell", "dumpsys", "input_method")


def restore(name):
    adb("emu", "avd", "snapshot", "load", name)
    for _ in range(20):
        if "1" in adb("shell", "getprop", "sys.boot_completed"):
            return
        time.sleep(0.5)


def trial(number, name, wait, fresh=False):
    if not fresh:
        restore(name)
        time.sleep(1)
    adb("logcat", "-c")
    field = find(box)
    if field is None:
        return "no box"
    adb("shell", "input", "tap", *center(field))
    if wait:
        end = time.time() + 30
        while not keyboard_shown() and time.time() < end:
            time.sleep(0.5)
    adb("shell", "input", "text", "ramen")
    adb("shell", "input", "keyevent", "KEYCODE_ENTER")
    time.sleep(3)
    log = adb("logcat", "-d", "-v", "time", "-s", "TYPING")
    typed = re.findall(r"text '(.*)'", log)
    result = typed[-1] if typed else "nothing"
    if result != "ramen" or number < 6:
        with open(f"{out}/{number:03d}-{name}-{'wait' if wait else 'now'}-{result or 'empty'}.txt".replace(" ", "_"), "w") as f:
            f.write(log)
            f.write("=====\n")
            f.write(adb("logcat", "-d", "-v", "time"))
    return result


print("keyboard:", adb("shell", "settings", "get", "secure", "default_input_method").strip())
if target == "harness":
    names = ["flow", "state", "view"]
    for name in names:
        adb("shell", "am", "force-stop", "h.app")
        adb("shell", "am", "start", "-W", "-n", "h.app/h.TypingActivity", "--es", "mode", name)
        find(box)
        time.sleep(2)
        print("snapshot", name, adb("emu", "avd", "snapshot", "save", name).strip(), flush=True)
    conditions = [("flow", False), ("state", False), ("view", False), ("flow", True)]
else:
    for _ in range(4):
        adb("shell", "input", "swipe", "540", "900", "540", "1800", "200")
    find(box)
    print("snapshot app", adb("emu", "avd", "snapshot", "save", "app").strip(), flush=True)
    conditions = [("app", False), ("app", True)]
print(adb("emu", "avd", "snapshot", "list"), flush=True)
tally = collections.defaultdict(collections.Counter)
if target == "app":
    print("RESULT fresh boot types at once:", repr(trial(900, "fresh", False, fresh=True)), flush=True)
end, number = time.time() + minutes * 60, 0
while time.time() < end:
    for condition in conditions:
        began = time.time()
        result = trial(number, *condition)
        tally[condition][result] += 1
        print(number, condition, repr(result), f"{time.time() - began:.0f}s", flush=True)
        number += 1
for (name, wait), results in tally.items():
    print(f"RESULT {target} {name} {'waits for the keyboard' if wait else 'types at once'}: {results['ramen']}/{sum(results.values())} correct {dict(results)}", flush=True)
