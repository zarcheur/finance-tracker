from datetime import date

import pytest
from sqlalchemy import Column, MetaData, Table, create_engine, inspect, select
from sqlalchemy.exc import IntegrityError

from app.ownership import firebase_owner
from scripts.migrate_owner import TABLES, migrate


@pytest.fixture
def databases():
    old = create_engine("sqlite://")
    new = create_engine("sqlite://")
    legacy = MetaData()
    for table in TABLES:
        Table(table.name, legacy, *(Column(c.name, c.type) for c in table.c if c.name != "owner_id"))
    legacy.create_all(old)
    with old.begin() as connection:
        connection.execute(legacy.tables["wallets"].insert(), dict(
            id=7, name="Cash", kind="cash", icon="💵", color="green", opening_centavos=23000,
            opening_date=date(2026, 1, 1), maintaining_centavos=0, is_savings=False))
    return old, new, firebase_owner("test-app", "owner")


def test_rehearse_and_apply(databases):
    old, new, owner = databases
    counts = migrate(old, new, owner)
    assert counts["wallets"] == 1
    assert inspect(new).get_table_names() == []
    assert migrate(old, new, owner, apply=True) == counts
    with pytest.raises(ValueError, match="empty"):
        migrate(old, new, owner, apply=True)
    with new.connect() as connection:
        wallet = connection.execute(select(TABLES[0])).one()
        assert (wallet.id, wallet.owner_id, wallet.opening_centavos) == (7, owner, 23000)
    assert "owner_id" not in {c["name"] for c in inspect(old).get_columns("wallets")}


def test_invalid_reference_rolls_back_all_tables(databases):
    old, new, owner = databases
    with old.begin() as connection:
        connection.exec_driver_sql(
            "INSERT INTO wallet_assignments (transaction_id, wallet_id, included_in_opening) VALUES (1,7,0)"
        )
    with pytest.raises(IntegrityError):
        migrate(old, new, owner, apply=True)
    assert inspect(new).get_table_names() == []


def test_production_startup_checks_migrated_owner(databases):
    from app import verify_ledger_owner

    source, target, owner = databases
    verify_ledger_owner(target, set(), owner)
    migrate(source, target, owner, apply=True)
    existing = set(inspect(target).get_table_names())
    for wrong in ("local-password", firebase_owner("other-project", "owner"),
                  firebase_owner("test-app", "wrong-user")):
        with pytest.raises(RuntimeError, match="Configured owner"):
            verify_ledger_owner(target, existing, wrong)
    verify_ledger_owner(target, existing, owner)
    with target.begin() as connection:
        connection.execute(TABLES[0].delete())
    verify_ledger_owner(target, existing, owner)


@pytest.mark.parametrize("project,uid", [("bad project", "owner"), ("test-app", "x"*129), ("test-app", " ")])
def test_invalid_migration_identity_stops_before_copy(monkeypatch, capsys, project, uid):
    from scripts import migrate_owner

    monkeypatch.setenv("FIREBASE_PROJECT_ID", project)
    monkeypatch.setenv("FIREBASE_OWNER_UID", uid)
    monkeypatch.setattr("sys.argv", ["migrate_owner", "--apply"])
    monkeypatch.setattr(migrate_owner, "engine", lambda _: pytest.fail("Opened database"))
    with pytest.raises(SystemExit):
        migrate_owner.main()
    assert "Invalid Firebase project or owner UID" in capsys.readouterr().err
