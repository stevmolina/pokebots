"""Start the real Rooms service with isolated data and development identities."""
import json
import socket
import sys
import uvicorn
from rooms.config import DevUser, Settings
from rooms.server import build_server

sock = socket.socket()
sock.bind(("127.0.0.1", 0))
port = sock.getsockname()[1]
sock.listen(128)
# A second argument names the people: {"token": [sub, email, name]}.
people = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {"rooms-proof-alice": ["alice", "alice@example.test", "Alice"], "rooms-proof-bob": ["bob", "bob@example.test", "Bob"]}
settings = Settings(auth_mode="dev", base_url=f"http://127.0.0.1:{port}", db_path=sys.argv[1], cookie_secure=False, log_level="WARNING", dev_tokens={token: DevUser(*user) for token, user in people.items()})
mcp = build_server(settings)
class ProofServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets)
        print(settings.base_url, flush=True)
ProofServer(uvicorn.Config(mcp.http_app(), log_level="warning", timeout_graceful_shutdown=1)).run(sockets=[sock])
