"""Verify the offline wire format across logins, retries and account changes."""
import base64
import json
import os
import re
from uuid import uuid4

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from .test_api import ITEM
from .test_firebase import app
from .test_ownership import login
from .test_wallet_api import create, overview


def public(client):
    page = client.get("/")
    assert page.cache_control.no_store
    return json.loads(re.search(r"data-offline='([^']+)'", page.text)[1])


def seal(recipient, payload, kind="transactions"):
    key = str(uuid4())
    peer = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), base64.b64decode(recipient["point"]))
    private = ec.generate_private_key(ec.SECP256R1())
    point = private.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    iv = os.urandom(12)
    info = f"ft-v1/{recipient['scope']}/{kind}/{key}".encode()
    secret = private.exchange(ec.ECDH(), peer)
    aes = HKDF(algorithm=hashes.SHA256(), length=32, salt=iv, info=info).derive(secret)
    ciphertext = AESGCM(aes).encrypt(iv, json.dumps(payload).encode(), info)
    envelope = {k: base64.b64encode(v).decode() for k, v in
                dict(iv=iv, point=point, ciphertext=ciphertext).items()}
    return dict(json=envelope, headers={"X-Ledger-Scope": recipient["scope"], "Idempotency-Key": key})


def test_sync_bound_to_ledger_and_request(app):
    alice = login(app, "alice")
    recipient = public(alice)
    assert recipient["point"] not in alice.get("/offline").text
    batch = seal(recipient, {"items": [ITEM]})
    url = "/api/sync/transactions"
    assert app.test_client().post(url, **batch).status_code == 401
    bob = login(app, "bob")
    assert bob.get("/api/sync-session", headers=batch["headers"]).status_code == 403
    assert bob.post(url, **batch).status_code == 403
    forged = {**batch["headers"], "X-Ledger-Scope": public(bob)["scope"]}
    assert bob.post(url, headers=forged, json=batch["json"]).status_code == 422
    alice = login(app, "alice")
    assert public(alice) == recipient
    assert alice.post("/api/sync/movements", **batch).status_code == 422
    altered = {**batch["headers"], "Idempotency-Key": str(uuid4())}
    assert alice.post(url, headers=altered, json=batch["json"]).status_code == 422
    assert alice.post(url, headers=batch["headers"], json={"point": None}).status_code == 422
    assert alice.post(url, **seal(recipient, {"items": []})).status_code == 422
    created = alice.post(url, **batch)
    assert created.status_code == 201
    replay = alice.post(url, **batch)
    assert replay.status_code == 200 and replay.json == created.json


def test_transfer_replay(app):
    alice = login(app, "alice")
    source = create(alice, "Cash", opening_centavos=5000)
    target = create(alice, "Bank")
    day = overview(alice)["items"][0]["opening_date"]
    data = dict(source_id=source, target_id=target, amount_centavos=2000, occurred_on=day)
    batch = seal(public(alice), data, "movements")
    assert alice.post("/api/sync/movements", **batch).status_code == 201
    assert alice.post("/api/sync/movements", **batch).status_code == 200
    assert {w["id"]: w["current"] for w in overview(alice)["items"]} == {source:3000, target:2000}
