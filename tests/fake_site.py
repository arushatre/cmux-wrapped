"""A stand-in for the website's share API. Run it as a script to get one that prints its address."""

import base64
import hashlib
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def id_for(token):
    return base64.urlsafe_b64encode(hashlib.sha256(b"cmux-wrapped-id:" + token.encode()).digest())[:12].decode()


class FakeSite:
    def __init__(self, context=None):
        self.shares, self.requests = {}, []  # {id: body}, [(method, path, headers, body)]
        self.answer = None      # (status, headers, body) to send in place of the real answer
        self.lose_reply = False  # do the work, then hang up
        self.hang = None        # an Event to wait for before doing anything
        self.arrived = lambda: None  # called as each request arrives
        site = self

        class Handler(BaseHTTPRequestHandler):
            def handle_any(self):
                site._handle(self)

            do_GET = do_POST = do_PUT = do_DELETE = handle_any

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = "http://127.0.0.1:%d" % self.server.server_port
        if context:
            self.server.socket = context.wrap_socket(self.server.socket, server_side=True)
            self.url = "https://localhost:%d" % self.server.server_port
        self.server.handle_error = lambda *args: None  # a client that hangs up is part of the tests
        threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def _handle(self, h):
        body = h.rfile.read(int(h.headers.get("Content-Length") or 0))
        self.requests.append((h.command, h.path, dict(h.headers), body))
        self.arrived()
        if self.hang:
            self.hang.wait(10)
        status, headers, reply = self.answer or self._answer(h.command, h.path, h.headers.get("Authorization", ""), body)
        if self.lose_reply:
            return
        h.send_response(status)
        for name, value in headers.items():
            h.send_header(name, value)
        h.send_header("Content-Length", str(len(reply)))
        h.end_headers()
        h.wfile.write(reply)

    def _answer(self, method, path, auth, body):
        share = path.rpartition("/")[2]
        if path != "/api/shares/" + share or auth[:7] != "Bearer " or share != id_for(auth[7:]):
            return 403, {}, b'{"error": "That key does not match this link."}'
        if method == "DELETE":
            self.shares.pop(share, None)
            return 204, {}, b""  # also when it is already gone, so trying again is safe
        self.shares[share] = body
        return 200, {}, json.dumps({"url": "%s/s/%s" % (self.url, share),
                                    "claim_url": "%s/claim#%s" % (self.url, "c" * 43)}).encode()


if __name__ == "__main__":
    print(FakeSite().url, flush=True)
    threading.Event().wait()
