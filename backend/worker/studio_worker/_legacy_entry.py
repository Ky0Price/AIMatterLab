"""Common import and command forwarding for the original worker module paths."""
import importlib
import runpy
import sys


def expose(module_name, namespace, *, command=False):
    name = namespace["__name__"]
    namespace.pop("expose")
    namespace["importlib"] = importlib
    if command and name == "__main__":
        namespace["runpy"] = runpy
        runpy.run_module(module_name, run_name="__main__")
        return

    implementation = importlib.import_module(module_name)
    namespace["_implementation"] = implementation
    namespace.update((key, value) for key, value in vars(implementation).items()
                     if key not in {"__name__", "__package__", "__spec__", "__loader__"})
    sys.modules[name] = implementation
