"""Copy a v2.3 ledger to a new, empty database. Run as python -m scripts.migrate_owner."""
import argparse
import os
import re

from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.exc import SQLAlchemyError

from app.config import validate_firebase_owner
from app.extensions import db
from app.ownership import firebase_owner
from app.routes.backup import TABLES


def migrate(source, target, owner, *, apply=False):
    if source.dialect.name != target.dialect.name or source.dialect.name not in ("postgresql", "sqlite"):
        raise ValueError("Use separate databases of the same supported type.")
    postgres = source.dialect.name == "postgresql"
    counts = {}
    with source.connect() as old, target.connect() as new:
        if postgres:
            old.exec_driver_sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        else:
            # Explicit BEGIN includes SQLite DDL in the rollback.
            old.exec_driver_sql("BEGIN")
            new.exec_driver_sql("BEGIN IMMEDIATE")
        schema = inspect(old)
        for table in TABLES:
            expected = set(table.c.keys()) - {"owner_id"}
            if not schema.has_table(table.name) or {
                col["name"] for col in schema.get_columns(table.name)
            } != expected:
                raise ValueError(f"Expected the v2.3 schema for {table.name}.")
        if inspect(new).get_table_names():
            raise ValueError("Destination must be empty. No tables may exist.")
        db.metadata.create_all(new, checkfirst=False)
        for table in TABLES:
            columns = [col for col in table.c if col.name != "owner_id"]
            order = [col for col in table.primary_key if col.name != "owner_id"]
            query = select(*columns).order_by(*order)
            rows = old.execute(query).mappings().all()
            counts[table.name] = len(rows)
            if rows:
                new.execute(table.insert(), [dict(row, owner_id=owner) for row in rows])
                if postgres and "id" in table.c:
                    new.execute(text("SELECT setval(pg_get_serial_sequence(:name, 'id'), :last_id)"),
                                {"name": table.name, "last_id": rows[-1]["id"]})
            copied = new.execute(query.where(table.c.owner_id == owner)).mappings().all()
            if rows != copied:
                raise ValueError(f"Verification failed for {table.name}.")
        if apply:
            new.commit()
        else:
            new.rollback()
    return counts


def engine(name):
    url = os.environ[name]
    if not url.strip():
        raise ValueError(f"Missing {name}")
    return create_engine(re.sub(r"^postgres(?:ql)?://", "postgresql+psycopg://", url),
                         hide_parameters=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Commit the verified copy instead of rolling back.")
    args = parser.parse_args()
    try:
        project = os.environ["FIREBASE_PROJECT_ID"]
        uid = os.environ["FIREBASE_OWNER_UID"].strip()
        validate_firebase_owner(project, uid)
        owner = firebase_owner(project, uid)
        counts = migrate(engine("LEGACY_DATABASE_URL"), engine("TARGET_DATABASE_URL"), owner, apply=args.apply)
    except KeyError as error:
        parser.error(f"Missing setting {error.args[0]}")
    except SQLAlchemyError as error:
        parser.error(f"Database error ({type(error).__name__}). Check connections and schema.")
    except ValueError as error:
        parser.error(str(error))
    print("Verified and committed" if args.apply else "Verified and rolled back (dry run)")
    print(counts)


if __name__ == "__main__":
    main()
