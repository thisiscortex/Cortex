import ast
from pathlib import Path
from types import SimpleNamespace

source = ast.parse(Path("scripts/stt_daemon.py").read_text())
function = next(node for node in source.body if isinstance(node, ast.FunctionDef) and node.name == "install_openai_whisper_package")
code = compile(ast.Module(body=[function], type_ignores=[]), "stt-install-policy", "exec")
for os_name, arch in [("darwin", "x86_64"), ("darwin", "arm64"), ("linux", "x86_64")]:
    calls = []
    scope = {
        "sys": SimpleNamespace(platform=os_name, executable="/test/python"),
        "platform": SimpleNamespace(machine=lambda: arch),
        "subprocess": SimpleNamespace(run=lambda args, check: calls.append((args, check))),
    }
    exec(code, scope)
    scope["install_openai_whisper_package"](True)
    args, checked = calls[0]
    assert checked and "--force-reinstall" in args and "openai-whisper" in args
    pins = ["torch==2.2.2", "numpy<2", "numba==0.60.0", "llvmlite==0.43.0"]
    assert all(pin in args for pin in pins) if (os_name, arch) == ("darwin", "x86_64") else all(pin not in args for pin in pins)
print("Intel Whisper install constraints and ARM/Linux isolation: PASS")
