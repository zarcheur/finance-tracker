import pytest

from .test_firebase import app
from .test_ownership import login

PATH = "/api/preferences"


def test_sync_between_devices(app):
    phone, laptop = (login(app, "alice") for _ in range(2))
    assert phone.get(PATH).json == {}
    first = dict(displayName="Mika", avatar="🍃", skin="sage", mode="system",
                 walletAmountsHidden=True, privateStart=True)
    assert phone.post(PATH, json=first).json == first
    assert laptop.get(PATH).json == first
    assert laptop.get(PATH).cache_control.no_store
    for route in ("/", "/security"):
        assert 'data-shared=' in laptop.get(route).text and "Mika" in laptop.get(route).text
    assert "Mika" not in laptop.get("/offline").text
    assert "Mika" not in laptop.get("/login").text
    assert "Mika" not in laptop.get("/api/backup").text
    laptop.patch(PATH, json=dict(displayName="", walletAmountsHidden=False))
    phone.patch(PATH, json=dict(mode="dark", payableAmountsHidden=True))
    # A third device with stale settings must preserve cleared fields and false flags.
    third = login(app, "alice")
    third.post(PATH, json=dict(displayName="Previous", mode="light", walletAmountsHidden=True,
                              overviewAmountsHidden=True))
    assert phone.get(PATH).json == laptop.get(PATH).json == dict(
        first, mode="dark", displayName="", walletAmountsHidden=False,
        payableAmountsHidden=True, overviewAmountsHidden=True)


def test_sync_owner_access(app):
    assert app.test_client().get(PATH).status_code == 401
    alice = login(app, "alice")
    assert alice.patch(PATH, json={"skin":"sage"}, headers={"X-CSRF-Token":"wrong"}).status_code == 403
    assert alice.patch(PATH, json={"skin":"sage"}, headers={"X-Ledger-Scope":"wrong"}).status_code == 403
    alice.patch(PATH, json={"displayName":"Alice"})
    bob = login(app, "bob")
    assert bob.get(PATH).json == {}
    assert "Alice" not in bob.get("/").text
    bob.patch(PATH, json={"displayName":"Bob"})
    assert login(app, "alice").get(PATH).json == {"displayName":"Alice"}


@pytest.mark.parametrize("bad", [
    {"mode":"night"}, {"skin":None}, {"displayName":"X"*41}, {"avatar":"X"*13},
    {"owner_id":"bob"}, {"privateStart":1}, {"insightsAmountsHidden":"true"},
    {"transactionsAmountsHidden":None}, {"rules":{}}, {"layout":[]},
])
def test_only_valid_preferences(app, bad):
    client = login(app, "alice")
    assert client.patch(PATH, json={"mode":"light", **bad}).status_code == 422
    assert client.get(PATH).json == {}
