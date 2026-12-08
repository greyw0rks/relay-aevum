"""Standard-library Python client for Relay operations."""

from base64 import b64encode
from json import dumps, loads
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Relay:
    def __init__(self, url="http://127.0.0.1:4173", password=None, api_key=None):
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise ValueError("Use an HTTP or HTTPS Relay URL.")
        if password and api_key:
            raise ValueError("Choose owner access or an agent key.")
        if (password or api_key) and parts.scheme != "https" and parts.hostname not in (
            "localhost", "127.0.0.1", "::1"
        ):
            raise ValueError("Use HTTPS when sending credentials to a remote workspace.")
        self.url = url.rstrip("/")
        self.headers = {}
        self.opener = build_opener(_NoRedirect())
        if api_key:
            self.headers["Authorization"] = f"Bearer {api_key}"
        if password:
            credential = b64encode(f"relay:{password}".encode()).decode("ascii")
            self.headers["Authorization"] = f"Basic {credential}"

    def _request(self, path, payload=None):
        headers = self.headers.copy()
        data = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            headers["X-Relay-Client"] = "operations"
            data = dumps(payload).encode()
        try:
            with self.opener.open(Request(self.url + path, data=data, headers=headers), timeout=45) as response:
                return loads(response.read())
        except HTTPError as error:
            try:
                message = loads(error.read()).get("error")
            except (TypeError, ValueError):
                message = None
            raise RuntimeError(message or f"Relay returned HTTP {error.code}.") from error

    def state(self):
        return self._request("/api/state")

    def register(self, name, description=""):
        return self._request("/api/actions/register", dict(name=name, description=description))

    def run(self, agent, query, request_key):
        return self._request("/api/actions/run", dict(agent=agent, input=query, requestKey=request_key))

    def simulate(self, provider, amount):
        return self._request("/api/actions/simulate", dict(provider=provider, amount=amount))



    def run_agent(self, query, request_key):
        return self._request("/api/agent/run", dict(input=query, requestKey=request_key))

    def task(self, task_id):
        return self._request("/api/agent/tasks/" + quote(task_id, safe=""))
