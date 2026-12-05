"""Run the unit tests and, on GitHub Actions, report each failure as an annotation.

Annotations are readable on the run page without opening the raw log.

    python tests/ci_report.py
"""

import os
import sys
import unittest
from pathlib import Path


def annotation(test, trace):
    lines = [line for line in trace.strip().splitlines() if line.strip()]
    text = "%0A".join(line.replace("%", "%25") for line in lines[-6:])
    return f"::error title={test.id()}::{text}"


def main():
    root = Path(__file__).resolve().parent
    # Match `python -m unittest` from the repository root, where modules are importable.
    sys.path.insert(0, str(root.parent))
    suite = unittest.defaultTestLoader.discover(str(root), pattern="test_*.py")
    result = unittest.TextTestRunner(verbosity=1).run(suite)
    if os.environ.get("GITHUB_ACTIONS"):
        for test, trace in (result.errors + result.failures)[:10]:
            print(annotation(test, trace), flush=True)
    return 0 if result.wasSuccessful() else 1


if __name__ == "__main__":
    sys.exit(main())
