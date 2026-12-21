"""Klavoz next to your own FastAPI routes.

    pip install klavoz-server fastapi uvicorn
    ANTHROPIC_API_KEY=... uvicorn examples.fastapi_app:app --reload

The browser SDK then talks to http://localhost:8000/klavoz with the public key.
"""

import json
import os
from pathlib import Path

from fastapi import FastAPI

from klavoz_server import Keys, KlavozRequest, ProviderKey, Providers, create_app

knowledge_file = Path(__file__).with_name("klavoz.knowledge.json")
knowledge = json.loads(knowledge_file.read_text(encoding="utf-8")) if knowledge_file.exists() else {
    "app": {"name": "Acme CRM", "description": "A small CRM: contacts, deals and tasks, from the sidebar."},
}


async def user_data(request: KlavozRequest) -> dict[str, list[str]]:
    # Names from the signed-in user's own data, so a step can say "pick your order-api connection".
    return {"connections": ["order-api", "billing-api"]}


anthropic_key = os.environ.get("ANTHROPIC_API_KEY")
klavoz = create_app(
    knowledge=knowledge,
    providers=Providers(anthropic=ProviderKey(anthropic_key)) if anthropic_key else Providers(mock=True),
    keys=Keys(public=[os.environ.get("KLAVOZ_PUBLIC_KEY", "pk_dev")], admin=[os.environ.get("KLAVOZ_ADMIN_KEY", "ak_dev")]),
    allowed_origins=["http://localhost:5173"],
    user_data=user_data,
)

app = FastAPI()
app.mount("/klavoz", klavoz)



@app.get("/api/hello")
async def hello() -> dict[str, str]:
    return {"hello": "your own routes go on as before"}
