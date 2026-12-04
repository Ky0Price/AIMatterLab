"""RunInputsMixin: implementation extracted from the legacy Service API."""
from pathlib import Path
from studio_worker.infrastructure.util import contained, leaf, stable_file_snapshot


class RunInputsMixin:
    def input_file(self, identifier, name):
        run = self.store.run(identifier)
        asset = next((item for item in run["snapshots"] if item["name"] == name), None)
        if asset is None:
            raise ValueError("Select a recorded immutable input")
        root = Path(run["directory"]) / "simulation"
        from studio_worker.tools.archive_guard import guard_path_before_resolve
        guard_path_before_resolve(self, root / name)
        path = contained(root / name, [root])
        limit = 2 * 1024 * 1024
        if path.stat().st_size <= limit:
            metadata, content = stable_file_snapshot(path, include_bytes=True, max_bytes=limit)
        else:
            metadata, content = stable_file_snapshot(path), None
        if metadata["sha256"] != asset["sha256"]:
            raise ValueError("Immutable snapshot changed")
        result = {"name":name, "size":metadata["size"], "sha256":metadata["sha256"]}
        if content is None:
            return {**result, "editable":False, "reason":"Input exceeds text review limit"}
        try:
            text = content.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
            if "\x00" in text:
                raise UnicodeError()
            return {**result, "editable":True, "text":text}
        except UnicodeError:
            return {**result, "editable":False, "reason":"Binary input; review SHA256 and source"}

    @staticmethod
    def input_name(name):
        if not isinstance(name, str) or not name or "\\" in name or ":" in name or name.startswith("/") or len(name)>240:
            raise ValueError("Relative input filename required")
        for part in name.split("/"):
            leaf(part)
        return name
