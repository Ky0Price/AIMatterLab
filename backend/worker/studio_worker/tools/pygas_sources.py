"""Source paths for the packaged pyGAS tree and the previous flat tree."""

import re


CATALOG_SOURCE = "tools/cv_bias_gui_server.py"
GRAPH_SOURCE = "tools/graph_workflow.py"
CATEGORY_SOURCES = {
    "cv": "base/colvar.py",
    "bias": "base/bias.py",
    "switch": "base/switch.py",
    "neighbor": "base/neighbor.py",
}
AUTHORING_SOURCES = (*CATEGORY_SOURCES.values(), GRAPH_SOURCE, CATALOG_SOURCE)
SETTINGS_SOURCES = (
    "tools/cv_bias_gui/graph.html",
    GRAPH_SOURCE,
    "base/opes.py",
    "tools/cv_bias_gui/index.html",
)


def packaged_source(root):
    return (root / "pygas/__init__.py").is_file()


def source_path(root, relative):
    if not packaged_source(root) or not relative.startswith(("base/", "tools/")):
        return relative
    if relative == CATALOG_SOURCE:
        return "pygas/tools/catalog.py"
    return "pygas/" + relative


def execution_sources(root):
    base = source_path(root, "base/")
    paths = [path.relative_to(root).as_posix() for path in sorted((root / base).glob("*.py"))]
    paths.extend(source_path(root, relative) for relative in (GRAPH_SOURCE, CATALOG_SOURCE))
    if packaged_source(root):
        paths.extend(("pygas/__init__.py", "pygas/resources.py", "pygas/tools/__init__.py"))
    return paths


def execution_manifest_path(relative):
    return bool(re.fullmatch(
        r"(?:base/[A-Za-z0-9_]+|tools/(?:graph_workflow|cv_bias_gui_server)"
        r"|pygas/(?:base/[A-Za-z0-9_]+|tools/(?:__init__|graph_workflow|catalog)|__init__|resources))\.py",
        relative,
    ))
