"""Prepare private Railway variables without putting secrets in terminal history."""
import os
import secrets
from getpass import getpass

from werkzeug.security import generate_password_hash


def main() -> None:
    password = getpass("Choose a Finance Tracker password: ")
    if not password or password != getpass("Confirm password: "):
        raise SystemExit("Passwords must match and cannot be empty.")
    try:
        fd = os.open(".env.deploy", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise SystemExit("Keep the existing .env.deploy or move it to a safe location first.")
    with os.fdopen(fd, "w", encoding="utf-8") as output:
        output.write(f"APP_PASSWORD_HASH={generate_password_hash(password)}\n")
        output.write(f"SECRET_KEY={secrets.token_hex(32)}\n")
    print("Saved private variables in .env.deploy. Keep this file out of Git and chat.")


if __name__ == "__main__":
    main()
