"""A stand-in for cmux's control socket."""

import json
import os
import shutil
import socket
import tempfile
import threading


class FakeCmux:
    """Serves events.stream from self.events, and window/workspace lists."""

    def __init__(self, boot="B1", refuse=False, retained=4096):
        self.boot, self.refuse, self.retained = boot, refuse, retained
        self.events, self.conns, self.asked = [], [], []
        self.windows = []  # [(window id, is key, selected workspace id, [workspace dicts])]
        self.lock = threading.Lock()
        self.folder = tempfile.mkdtemp(prefix="cw", dir="/tmp")  # socket paths are limited to 104 bytes
        self.path = os.path.join(self.folder, "s")
        self.server = socket.socket(socket.AF_UNIX)
        self.server.bind(self.path)
        self.server.listen(8)
        threading.Thread(target=self._accept, daemon=True).start()

    def _accept(self):
        while True:
            try:
                conn, _ = self.server.accept()
            except OSError:
                return
            threading.Thread(target=self._serve, args=(conn,), daemon=True).start()

    def _send(self, conn, value):
        conn.sendall(json.dumps(value).encode() + b"\n")

    def _serve(self, conn):
        try:
            if self.refuse:
                conn.sendall(b"ERROR: Access denied - only processes started inside cmux can connect\n")
                return conn.close()
            request = json.loads(conn.makefile().readline())
            method, params = request["method"], request.get("params", {})
            if method == "events.stream":
                after = params.get("after_seq", 0)
                with self.lock:
                    self.asked.append(after)
                    kept = self.events[-self.retained:]
                    latest = self.events[-1]["seq"] if self.events else 0
                    oldest = kept[0]["seq"] if kept else 1
                    replay = [e for e in kept if e["seq"] > after]
                    self._send(conn, {"type": "ack", "boot_id": self.boot, "replay_count": len(replay), "resume": {
                        "gap": after > latest or after + 1 < oldest, "latest_seq": latest, "oldest_seq": oldest}})
                    for e in replay:
                        self._send(conn, e)
                    self.conns.append(conn)
                return
            if method == "window.list":
                result = {"windows": [{"id": w, "key": k, "selected_workspace_id": s} for w, k, s, _ in self.windows]}
            else:
                result = {"workspaces": next(ws for w, _, _, ws in self.windows if w == params["window_id"])}
            self._send(conn, {"id": request["id"], "ok": True, "result": result})
            conn.close()
        except (OSError, ValueError):
            conn.close()

    def emit(self, event):
        with self.lock:
            self.events.append(event)
            for conn in self.conns:
                try:
                    self._send(conn, event)
                except OSError:
                    pass

    def drop(self):
        """Cut every live stream, as a cmux crash would."""
        with self.lock:
            for conn in self.conns:
                try:
                    conn.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                conn.close()
            self.conns = []

    def close(self):
        self.drop()
        self.server.close()
        shutil.rmtree(self.folder, True)
