"""Write-only offline envelopes. Only the authenticated ledger can open one."""
import base64
import hashlib
import hmac
import json
from functools import cached_property

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from flask import current_app, g, request

from .ownership import owner_id


class LedgerKey:
    @cached_property
    def private(self):
        # Reduce a wide HMAC output into [1, order - 1] for P-256.
        order = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551
        seed = hmac.digest(current_app.secret_key.encode(),
                           b"offline-v1:" + owner_id().encode(), "sha512")
        return ec.derive_private_key(1 + int.from_bytes(seed, "big") % (order - 1), ec.SECP256R1())

    @cached_property
    def preferences(self):
        # Separate from the envelope key, available only in the authenticated page.
        raw = hmac.digest(current_app.secret_key.encode(), b"prefs-v1:" + owner_id().encode(), "sha256")
        return base64.b64encode(raw).decode()

    @cached_property
    def public(self):
        raw = self.private.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        return dict(scope=hashlib.sha256(raw).hexdigest(), point=base64.b64encode(raw).decode())


def ledger_key():
    if "offline_key" not in g:
        g.offline_key = LedgerKey()
    return g.offline_key


def unseal(envelope, kind):
    key = request.headers.get("Idempotency-Key")
    if not key or not isinstance(envelope, dict):
        raise ValueError
    ledger = ledger_key()
    info = f"ft-v1/{ledger.public['scope']}/{kind}/{key}".encode()
    try:
        public, iv, ciphertext = (base64.b64decode(envelope[k], validate=True)
                                  for k in ("point", "iv", "ciphertext"))
        if len(iv) != 12:
            raise ValueError
        peer = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), public)
        secret = ledger.private.exchange(ec.ECDH(), peer)
        aes = HKDF(algorithm=hashes.SHA256(), length=32, salt=iv, info=info).derive(secret)
        return json.loads(AESGCM(aes).decrypt(iv, ciphertext, info))
    except (KeyError, TypeError, InvalidTag, RecursionError) as exc:
        raise ValueError from exc
