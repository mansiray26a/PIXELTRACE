import base64
import binascii
import hashlib
import hmac
import secrets


_ALGORITHM = "pbkdf2_sha256"
_ITERATIONS = 600_000
_SALT_LENGTH = 16
_DIGEST_LENGTH = 32


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(_SALT_LENGTH)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, _ITERATIONS, dklen=_DIGEST_LENGTH
    )
    salt_text = base64.urlsafe_b64encode(salt).decode("ascii").rstrip("=")
    digest_text = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return f"{_ALGORITHM}${_ITERATIONS}${salt_text}${digest_text}"


def verify_password(password: str, encoded_hash: str) -> bool:
    try:
        algorithm, iteration_text, salt_text, digest_text = encoded_hash.split("$")
        if algorithm != _ALGORITHM or int(iteration_text) != _ITERATIONS:
            return False
        salt = base64.urlsafe_b64decode(salt_text + "=" * (-len(salt_text) % 4))
        expected_digest = base64.urlsafe_b64decode(
            digest_text + "=" * (-len(digest_text) % 4)
        )
        if len(salt) != _SALT_LENGTH or len(expected_digest) != _DIGEST_LENGTH:
            return False
    except (ValueError, TypeError, binascii.Error):
        return False

    actual_digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, _ITERATIONS, dklen=_DIGEST_LENGTH
    )
    return hmac.compare_digest(actual_digest, expected_digest)
