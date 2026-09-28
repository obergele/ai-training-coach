#!/usr/bin/env python3
"""One-time Garmin login for the Morning Coach. Run on your own computer.

Garmin blocks its login from cloud IP ranges (Vercel, GitHub Actions), so this
is the one step that must happen on a home network. It logs in to Garmin
(with the MFA code), signs in to the app as you, and hands the DI tokens to
POST /api/garmin/tokens, which encrypts and stores them. The local token file
is deleted afterwards: the app is then the only holder.

Requires Python 3.12+ and:  pip install --upgrade garminconnect curl_cffi
Reads NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY from
.env.local next to this repo, or from the environment. APP_URL is asked for
unless set in the environment.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from getpass import getpass
from pathlib import Path

TOKEN_DIR = Path.home() / ".garminconnect"
TOKEN_FILE = TOKEN_DIR / "garmin_tokens.json"
DI_KEYS = ("di_token", "di_refresh_token", "di_client_id")


def read_env_local() -> dict[str, str]:
    env: dict[str, str] = {}
    path = Path(__file__).resolve().parent.parent / ".env.local"
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip('"').strip("'")
    return env


def post_json(url: str, body: dict, headers: dict[str, str]) -> dict:
    data = json.dumps(body).encode("utf-8")
    request = urllib.request.Request(
        url, data=data, method="POST", headers={"Content-Type": "application/json", **headers}
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")[:200]
        sys.exit(f"{url} answered {err.code}: {detail}")


def main() -> None:
    try:
        from garminconnect import Garmin
    except ImportError:
        sys.exit("Install the client first: pip install --upgrade garminconnect curl_cffi")

    env = read_env_local()
    supabase_url = os.environ.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL")
    publishable = os.environ.get("SUPABASE_PUBLISHABLE_KEY") or env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
    if not supabase_url or not publishable:
        sys.exit("Supabase URL and publishable key not found (.env.local or SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY)")
    app_url = (os.environ.get("APP_URL") or input("App URL (https://...): ")).strip().rstrip("/")

    print("1/3 Garmin login")
    garmin = Garmin(
        input("Garmin email: ").strip(),
        getpass("Garmin password: "),
        prompt_mfa=lambda: input("Garmin MFA code: ").strip(),
    )
    garmin.login(str(TOKEN_DIR))
    tokens = json.loads(TOKEN_FILE.read_text(encoding="utf-8"))
    missing = [key for key in DI_KEYS if not tokens.get(key)]
    if missing:
        sys.exit(f"Token file is missing {missing}; is garminconnect 0.3 or newer installed?")

    print("2/3 App sign-in")
    session = post_json(
        f"{supabase_url}/auth/v1/token?grant_type=password",
        {"email": input("App email: ").strip(), "password": getpass("App password: ")},
        {"apikey": publishable},
    )
    access_token = session.get("access_token")
    if not access_token:
        sys.exit("App sign-in returned no access token")

    print("3/3 Storing the Garmin connection")
    post_json(
        f"{app_url}/api/garmin/tokens",
        {key: tokens[key] for key in DI_KEYS},
        {"Authorization": f"Bearer {access_token}"},
    )
    TOKEN_FILE.unlink(missing_ok=True)
    print("Done. The app holds the Garmin connection; the local token file was removed.")


if __name__ == "__main__":
    main()
