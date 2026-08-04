"""Developer tool: issue a license for a user's machine code.

Usage:
    python scripts/gen_license.py XXXX-XXXX-XXXX-XXXX

The user reads their machine code off the activation screen (or
GET /license/status) and sends it to you; this signs it with the shared
SECRET and prints the license string to send back.
"""

from __future__ import annotations

import sys

from your_agent.service.license import get_machine_code, make_license, verify_license


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: python scripts/gen_license.py <machine_code>")
        print(f"       (this machine's code: {get_machine_code()})")
        return 1

    machine_code = sys.argv[1]
    license_str = make_license(machine_code)
    print(f"machine code: {machine_code}")
    print(f"license:      {license_str}")

    # Self-check so a typo in the secret never ships a bad license.
    assert verify_license(license_str, machine_code), "self-check failed"
    return 0


if __name__ == "__main__":
    sys.exit(main())
