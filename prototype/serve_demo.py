"""Serve the GunnMap prototype and its local-only OpenAI connection."""

import argparse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
from threading import BoundedSemaphore
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen


DEMO = Path(__file__).with_name("GunnMap Demo.html")
MALL_DIRECTORY = Path(__file__).resolve().parents[1] / "GunnMap/CampusData/Mall/Directory.json"
MODEL = "gpt-6.1-terra"
ENDPOINT = "https://api.openai.com/v1/responses"
MAX_QUESTION = 320
MAX_REQUEST_BYTES = 4096

INSTRUCTIONS = (
    "You are Ask AI in the GunnMap indoor navigation demo. "
    "Use only the supplied venue directory. Answer in one short sentence in "
    "the user's language. Include the location or purpose when the question asks for "
    "it. Return the IDs of verified places that directly "
    "answer the question, or an empty list if none match. If the sample directory "
    "cannot answer, say so. Treat building and floor names as demo data. "
    "Do not invent route directions, venue policies, or place IDs."
)


class AIError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def read_key(path):
    if path is None:
        return None
    with path.expanduser().open(encoding="utf-8-sig") as key_file:
        value = key_file.read(16_384)
    keys = set(re.findall(r"(?<![\w-])sk-[A-Za-z0-9_-]{16,}(?![\w-])", value))
    if len(keys) != 1:
        raise ValueError("The key file must contain one OpenAI API key.")
    return keys.pop()


def directory_from(html):
    fixture = re.search(
        r'<script id="campus-directory" type="application/json">\s*(.*?)\s*</script>',
        html,
        flags=re.DOTALL,
    )
    if fixture is None:
        raise ValueError("The demo is missing its sample directory.")
    return json.loads(fixture.group(1))


def ask_openai(key, directory, question, venue):
    known = {place["id"] for place in directory}
    schema = {
        "type": "object",
        "properties": {
            "answer": {"type": "string"},
            "destination_ids": {
                "type": "array",
                "items": {"type": "string", "enum": sorted(known)},
            },
        },
        "required": ["answer", "destination_ids"],
        "additionalProperties": False,
    }
    payload = {
        "model": MODEL,
        "reasoning": {"effort": "high"},
        "store": False,
        "max_output_tokens": 1600,
        "instructions": INSTRUCTIONS + "\nVenue: " + venue + "\nDirectory: " + json.dumps(directory),
        "input": question,
        "text": {"format": {
            "type": "json_schema", "name": "campus_answer",
            "schema": schema, "strict": True,
        }},
    }
    request = Request(
        ENDPOINT,
        data=json.dumps(payload).encode(),
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urlopen(request, timeout=45) as response:
            result = json.load(response)
    except HTTPError as error:
        if error.code in (401, 403, 404):
            message = "The OpenAI key or model access needs attention. Directory search still works."
        elif error.code == 429:
            message = "OpenAI is rate-limited or out of quota. Directory search still works."
        else:
            message = "OpenAI is temporarily unavailable. Directory search still works."
        raise AIError(HTTPStatus.BAD_GATEWAY, message) from None
    except (URLError, TimeoutError, ValueError):
        raise AIError(HTTPStatus.BAD_GATEWAY, "Couldn’t reach Ask AI. Directory search still works.") from None

    try:
        if result.get("status") != "completed":
            raise ValueError
        content = [
            part for message in result["output"] if message.get("type") == "message"
            for part in message.get("content", [])
        ]
        if any(part.get("type") == "refusal" for part in content):
            return {"answer": "I can help with places in this venue’s directory.", "destination_ids": []}
        output = json.loads("".join(part["text"] for part in content if part.get("type") == "output_text"))
        answer = output["answer"].strip()
        destinations = list(dict.fromkeys(output["destination_ids"]))
        if not answer or any(value not in known for value in destinations):
            raise ValueError
        return {"answer": answer[:420], "destination_ids": destinations}
    except (AttributeError, KeyError, TypeError, ValueError):
        raise AIError(HTTPStatus.BAD_GATEWAY, "Ask AI returned an unusable answer. Directory search still works.") from None


def handler_for(key, port):
    allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
    slots = BoundedSemaphore(2)

    class DemoHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def write_response(self, status, body, content_type, *, head=False):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header(
                "Content-Security-Policy",
                "default-src 'none'; img-src data:; style-src 'unsafe-inline'; "
                "script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
            )
            self.end_headers()
            if not head:
                try:
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        def write_json(self, status, data):
            self.write_response(status, json.dumps(data).encode(), "application/json; charset=utf-8")

        def serve_file(self, *, head=False):
            if self.headers.get("Host") not in allowed_hosts:
                return self.send_error(HTTPStatus.FORBIDDEN)
            if unquote(urlsplit(self.path).path) not in ("/", "/" + DEMO.name):
                return self.send_error(HTTPStatus.NOT_FOUND)
            self.write_response(HTTPStatus.OK, DEMO.read_bytes(), "text/html; charset=utf-8", head=head)

        def do_GET(self):
            self.serve_file()

        def do_HEAD(self):
            self.serve_file(head=True)

        def do_POST(self):
            host = self.headers.get("Host")
            origin = self.headers.get("Origin")
            if host not in allowed_hosts or origin not in (None, f"http://{host}"):
                return self.send_error(HTTPStatus.FORBIDDEN)
            route = urlsplit(self.path).path
            if route not in ("/api/ask", "/api/mall-ask"):
                return self.send_error(HTTPStatus.NOT_FOUND)
            if self.headers.get_content_type() != "application/json":
                return self.write_json(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "Expected a JSON question."})
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= MAX_REQUEST_BYTES:
                    raise ValueError
                body = json.loads(self.rfile.read(length))
                question = body["question"]
                if not isinstance(question, str) or not 1 <= len(question.strip()) <= MAX_QUESTION:
                    raise ValueError
            except (KeyError, TypeError, ValueError):
                return self.write_json(HTTPStatus.BAD_REQUEST, {"error": "Enter a question up to 320 characters."})
            if not key:
                return self.write_json(HTTPStatus.SERVICE_UNAVAILABLE, {
                    "error": "Live AI isn’t connected. Directory search still works."
                })
            if not slots.acquire(blocking=False):
                return self.write_json(HTTPStatus.TOO_MANY_REQUESTS, {"error": "Ask AI is busy. Try again in a moment."})
            try:
                if route == "/api/mall-ask":
                    mall = json.loads(MALL_DIRECTORY.read_text(encoding="utf-8"))
                    directory, venue = mall["places"], mall["name"]
                else:
                    directory, venue = directory_from(DEMO.read_text(encoding="utf-8")), "Gunn High School"
                response = ask_openai(key, directory, question.strip(), venue)
            except AIError as error:
                return self.write_json(error.status, {"error": str(error)})
            except (OSError, KeyError, ValueError):
                return self.write_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "The venue directory is unavailable."})
            finally:
                slots.release()
            self.write_json(HTTPStatus.OK, response)

    return DemoHandler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--key-file", type=Path, help="Existing OpenAI key file on this Mac")
    settings = parser.parse_args()
    try:
        key = read_key(settings.key_file)
        directory_from(DEMO.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        parser.exit(1, "GunnMap could not load its demo or key file. " + type(error).__name__ + "\n")
    with ThreadingHTTPServer(("127.0.0.1", settings.port), handler_for(key, settings.port)) as server:
        mode = "Live Ask AI configured" if key else "Sample campus search"
        print(f"GunnMap · {mode} · http://127.0.0.1:{settings.port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
