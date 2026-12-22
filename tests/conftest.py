import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"


@pytest.fixture(scope="session")
def quellen():
    return json.loads((DOCS / "data/quellen.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def gemeinden():
    return json.loads((DOCS / "data/gemeinden.json").read_text(encoding="utf-8"))
