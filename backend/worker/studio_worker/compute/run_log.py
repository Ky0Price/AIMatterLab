"""Shared byte paging for local files and the standalone SSH log reader."""
from codecs import getincrementaldecoder
from pathlib import Path


def read_text_page(stream, limit, *, finished):
    data = stream.read(limit)
    decoder = getincrementaldecoder("utf-8")("replace")
    text = decoder.decode(data, final=finished and len(data) < limit)
    # Only bytes represented in the text are consumed. A following page may
    # complete the decoder's trailing partial character.
    return text, stream.tell() - len(decoder.getstate()[0])


def read_cluster_log(request):
    directory = Path(request["root"]).expanduser().resolve() / request.get("directory", request["id"])
    path = (directory / request["name"]).resolve()
    if directory.resolve() not in path.parents:
        raise ValueError("Invalid log path")
    if not path.is_file():
        return {"text": "", "offset": 0, "present": False}
    with path.open("rb") as stream:
        stream.seek(max(0, int(request["offset"])))
        text, offset = read_text_page(stream, request["limit"], finished=request["finished"])
    return {"text": text, "offset": offset, "present": True}
