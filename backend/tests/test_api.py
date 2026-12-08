from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_and_triage_api():
    response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json()["mode"] == "synthetic-demo"
    response = client.get("/api/v1/shield/triage")
    assert response.status_code == 200
    assert response.json()["counts"] == {"red": 3, "green": 6, "yellow": 9}
    assert response.json()["items"]["red"][0]["comment_id"].startswith("DEMO-")


def test_evidence_is_not_stored_and_draft_is_hashed():
    response = client.post("/api/v1/social-media/proof-files", json={"title": "Example evidence"})
    assert response.json() == {"id": "DEMO-EVIDENCE-001", "stored": False}
    response = client.get("/api/v1/shield/proof-files/DEMO-EVIDENCE-001/legal", params={"kind": "police"})
    assert response.status_code == 200
    assert "Police notice (§ 158) — synthetic template" in response.text
    assert "A person must review" in response.text
    assert "Generated SHA-256 fingerprint:" in response.text
    assert client.get("/api/v1/shield/proof-files/missing/legal", params={"kind": "police"}).status_code == 404


def test_velocity_survey_and_fact_widget_are_local_examples():
    assert client.get("/api/v1/shield/velocity").json()["alert"] is True
    survey = client.get("/api/v1/shield/insights").json()
    assert survey["n"] == 4
    assert "no respondents" in survey["source"]
    response = client.get("/api/v1/public/fact-check")
    assert response.status_code == 200
    assert "Synthetic fact-check illustration" in response.text
    assert "Example pedestrian-trail consultation" in response.text
