"""Create a LOVAIC console account entry for env LOVAIC_ACCOUNTS.

    python tools/hash_password.py you@company.com "Your Name" admin
(prompts for the password; prints the JSON entry to paste into LOVAIC_ACCOUNTS)
"""
import getpass
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app.auth import hash_password  # noqa: E402

if len(sys.argv) < 2:
    sys.exit(__doc__)
email = sys.argv[1]
name = sys.argv[2] if len(sys.argv) > 2 else email
role = sys.argv[3] if len(sys.argv) > 3 else "admin"
pw = getpass.getpass("Password: ")
if pw != getpass.getpass("Repeat: "):
    sys.exit("Passwords do not match.")
print(json.dumps([{"email": email, "name": name, "role": role, "hash": hash_password(pw)}]))
