import base64
import hashlib
import hmac
import os
import secrets
import time


PASSWORD_ITERATIONS = 600_000
TOKEN_LIFETIME_SECONDS = 60 * 60 * 24
_secret = os.getenv("APP_SECRET_KEY")
if os.getenv("APP_ENV", "development").lower() == "production" and not _secret:
    raise RuntimeError("APP_SECRET_KEY must be configured in production.")
SECRET_KEY = _secret.encode("utf-8") if _secret else secrets.token_bytes(32)


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PASSWORD_ITERATIONS)
    return "pbkdf2_sha256${}${}${}".format(
        PASSWORD_ITERATIONS,
        base64.urlsafe_b64encode(salt).decode("ascii"),
        base64.urlsafe_b64encode(digest).decode("ascii"),
    )


def verify_password(password, stored_hash):
    try:
        algorithm, iterations, encoded_salt, encoded_digest = stored_hash.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        salt = base64.urlsafe_b64decode(encoded_salt.encode("ascii"))
        expected = base64.urlsafe_b64decode(encoded_digest.encode("ascii"))
        actual = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt, int(iterations)
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def create_access_token(user_id):
    expires_at = int(time.time()) + TOKEN_LIFETIME_SECONDS
    payload = "{}:{}".format(user_id, expires_at).encode("ascii")
    signature = hmac.new(SECRET_KEY, payload, hashlib.sha256).digest()
    token = base64.urlsafe_b64encode(payload + b"." + signature).decode("ascii")
    return token.rstrip("="), expires_at


def get_token_user_id(token):
    try:
        encoded = token.encode("ascii")
        encoded += b"=" * (-len(encoded) % 4)
        decoded = base64.urlsafe_b64decode(encoded)
        if len(decoded) < 33 or decoded[-33:-32] != b".":
            return None
        payload, signature = decoded[:-33], decoded[-32:]
        expected = hmac.new(SECRET_KEY, payload, hashlib.sha256).digest()
        if not hmac.compare_digest(signature, expected):
            return None
        user_id, expires_at = payload.decode("ascii").split(":")
        if int(expires_at) <= int(time.time()):
            return None
        return int(user_id)
    except (ValueError, UnicodeDecodeError, TypeError):
        return None
