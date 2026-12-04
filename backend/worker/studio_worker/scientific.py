"""Compatibility entry; actual implementation: studio_worker.tools.scientific."""
import sys
from pathlib import Path
if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from studio_worker._legacy_entry import expose
expose("studio_worker.tools.scientific", globals(), command=True)
