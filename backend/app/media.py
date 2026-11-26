"""Reading uploaded audio/images ENTIRELY IN MEMORY.

Why not FastAPI's `UploadFile`? Starlette stores each uploaded file in a SpooledTemporaryFile,
which moves to a temporary file ON DISK once it is bigger than 1 MB. A 15-second WAV can be
bigger than that, and Vera's rule is that raw audio and images never touch the disk. So we
stream the request body through python-multipart's parser into in-memory buffers, with hard
size limits, and wipe the buffers when the request is done.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from fastapi import HTTPException, Request, status
from python_multipart.exceptions import MultipartParseError
from python_multipart.multipart import MultipartParser, parse_options_header

MAX_FIELD_BYTES = 2_000  # plain text form fields (e.g. mock_scenario)
MAX_PARTS = 6


@dataclass
class UploadedPart:
    name: str
    filename: str | None
    content_type: str | None
    data: bytearray = field(default_factory=bytearray)

    @property
    def is_file(self) -> bool:
        return self.filename is not None

    def wipe(self) -> None:
        # Best effort: overwrite then drop the buffer. (Python can't guarantee that no other copy
        # of the bytes exists in memory, but nothing is ever written to disk.)
        for i in range(len(self.data)):
            self.data[i] = 0
        self.data.clear()


@dataclass
class MultipartData:
    files: dict[str, UploadedPart]
    fields: dict[str, str]

    def wipe(self) -> None:
        for part in self.files.values():
            part.wipe()


def _bad(msg: str, code: int = status.HTTP_400_BAD_REQUEST) -> HTTPException:
    return HTTPException(code, msg)


async def read_multipart_in_memory(request: Request, file_limits: dict[str, int]) -> MultipartData:
    """Parse multipart/form-data. `file_limits` maps allowed file field names to max bytes."""
    content_type, params = parse_options_header(request.headers.get("content-type"))
    if content_type != b"multipart/form-data":
        raise _bad("Send this as multipart/form-data.", status.HTTP_415_UNSUPPORTED_MEDIA_TYPE)
    boundary = params.get(b"boundary")
    if not boundary:
        raise _bad("The multipart boundary is missing.")

    max_total = sum(file_limits.values()) + MAX_PARTS * (MAX_FIELD_BYTES + 1024)
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > max_total:
        raise _bad("The upload is too large.", status.HTTP_413_CONTENT_TOO_LARGE)

    parts: list[UploadedPart] = []
    state: dict = {"current": None, "hname": bytearray(), "hval": bytearray(), "headers": {}}
    errors: list[HTTPException] = []

    def on_part_begin():
        state["current"] = None
        state["headers"] = {}

    def on_header_field(data, start, end):
        state["hname"] += data[start:end]

    def on_header_value(data, start, end):
        state["hval"] += data[start:end]

    def on_header_end():
        state["headers"][bytes(state["hname"]).lower()] = bytes(state["hval"])
        state["hname"] = bytearray()
        state["hval"] = bytearray()

    def on_headers_finished():
        disp, opts = parse_options_header(state["headers"].get(b"content-disposition", b""))
        name = opts.get(b"name")
        if disp != b"form-data" or not name:
            errors.append(_bad("Each part needs a Content-Disposition with a field name."))
            return
        filename = opts.get(b"filename")
        ctype = state["headers"].get(b"content-type")
        part = UploadedPart(
            name=name.decode("latin-1"),
            filename=filename.decode("utf-8", "replace") if filename is not None else None,
            content_type=ctype.decode("latin-1").split(";")[0].strip().lower() if ctype else None,
        )
        if len(parts) >= MAX_PARTS:
            errors.append(_bad("Too many parts in the upload."))
            return
        if part.is_file and part.name not in file_limits:
            errors.append(_bad(f"Unexpected file field '{part.name}'."))
            return
        state["current"] = part
        parts.append(part)

    def on_part_data(data, start, end):
        part: UploadedPart | None = state["current"]
        if part is None:
            return
        limit = file_limits.get(part.name, 0) if part.is_file else MAX_FIELD_BYTES
        if len(part.data) + (end - start) > limit:
            errors.append(_bad(f"'{part.name}' is too large.", status.HTTP_413_CONTENT_TOO_LARGE))
            state["current"] = None
            part.wipe()
            return
        part.data += data[start:end]

    def on_part_end():
        state["current"] = None

    parser = MultipartParser(
        boundary,
        {
            "on_part_begin": on_part_begin,
            "on_header_field": on_header_field,
            "on_header_value": on_header_value,
            "on_header_end": on_header_end,
            "on_headers_finished": on_headers_finished,
            "on_part_data": on_part_data,
            "on_part_end": on_part_end,
        },
        max_size=max_total,
    )

    def cleanup():
        for p in parts:
            p.wipe()

    received = 0
    try:
        async for chunk in request.stream():
            received += len(chunk)
            if received > max_total:
                raise _bad("The upload is too large.", status.HTTP_413_CONTENT_TOO_LARGE)
            if chunk:
                parser.write(chunk)
            if errors:
                raise errors[0]
        parser.finalize()
    except HTTPException:
        cleanup()
        raise
    except (MultipartParseError, ValueError):
        cleanup()
        raise _bad("The upload could not be read.")
    if errors:
        cleanup()
        raise errors[0]

    files: dict[str, UploadedPart] = {}
    fields: dict[str, str] = {}
    for p in parts:
        if p.is_file:
            if p.name in files:
                cleanup()
                raise _bad(f"'{p.name}' was sent more than once.")
            files[p.name] = p
        else:
            fields[p.name] = bytes(p.data).decode("utf-8", "replace")
    return MultipartData(files=files, fields=fields)


# ---- content sniffing ----------------------------------------------------------------------

AUDIO_TYPES = {
    "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/vnd.wave": "wav",
    "audio/m4a": "m4a", "audio/x-m4a": "m4a", "audio/mp4": "m4a", "audio/aac": "m4a",
    "audio/mp4a-latm": "m4a", "video/mp4": "m4a",
    "audio/webm": "webm", "video/webm": "webm",
}
IMAGE_TYPES = {"image/jpeg": "jpeg", "image/jpg": "jpeg", "image/pjpeg": "jpeg", "image/png": "png"}


def sniff_audio(data: bytes | bytearray) -> str | None:
    head = bytes(data[:16])
    if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return "wav"
    if head[4:8] == b"ftyp":
        return "m4a"
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return "webm"
    return None


def sniff_image(data: bytes | bytearray) -> str | None:
    head = bytes(data[:8])
    if head[:3] == b"\xff\xd8\xff":
        return "jpeg"
    if head == b"\x89PNG\r\n\x1a\n":
        return "png"
    return None


def audio_format(part: UploadedPart) -> str:
    """Return 'wav' | 'm4a' | 'webm', or raise 415. Trusts a declared audio type; otherwise sniffs."""
    fmt = AUDIO_TYPES.get(part.content_type or "")
    if fmt is None:
        fmt = sniff_audio(part.data)
    if fmt is None and part.filename:
        ext = part.filename.rsplit(".", 1)[-1].lower() if "." in part.filename else ""
        fmt = {"wav": "wav", "m4a": "m4a", "mp4": "m4a", "aac": "m4a", "webm": "webm"}.get(ext)
    if fmt is None:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Audio must be WAV, M4A or WebM.")
    return fmt


def image_format(part: UploadedPart) -> str:
    fmt = IMAGE_TYPES.get(part.content_type or "")
    if fmt is None:
        fmt = sniff_image(part.data)
    if fmt is None and part.filename:
        ext = part.filename.rsplit(".", 1)[-1].lower() if "." in part.filename else ""
        fmt = {"jpg": "jpeg", "jpeg": "jpeg", "png": "png"}.get(ext)
    if fmt is None:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "The image must be JPEG or PNG.")
    return fmt


AUDIO_MIME = {"wav": "audio/wav", "m4a": "audio/mp4", "webm": "audio/webm"}
IMAGE_MIME = {"jpeg": "image/jpeg", "png": "image/png"}


def multipart_openapi(file_fields: dict[str, str], required: list[str]) -> dict:
    """OpenAPI description for the docs page (we parse the body ourselves)."""
    props: dict = {name: {"type": "string", "format": "binary", "description": desc} for name, desc in file_fields.items()}
    props["mock_scenario"] = {
        "type": "string",
        "description": "Demo only (USE_MOCK_ML=true): force a mock result. See docs/ML_CONTRACT.md.",
    }
    return {
        "requestBody": {
            "required": True,
            "content": {"multipart/form-data": {"schema": {"type": "object", "required": required, "properties": props}}},
        }
    }
