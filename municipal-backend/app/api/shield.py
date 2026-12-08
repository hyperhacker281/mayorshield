"""Strážce starosty (Team Gama) features on top of MayorDesk: traffic-light triage, velocity alerts,
legal exports from proof files, public fact-check widget, survey insights."""
from uuid import UUID

from fastapi import APIRouter, HTTPException
from fastapi.responses import HTMLResponse, PlainTextResponse

from app.api.social_media import Db, _memory, _require_db
from app.services import shield, social_proof, social_repo

router = APIRouter(tags=["shield"])


def _pairs(db) -> list:
    return shield.pairs_from_memory() if _memory() else shield.pairs_from_db(_require_db(db))


@router.get("/shield/triage")
def triage(db: Db) -> dict:
    return shield.triage(_pairs(db))


@router.get("/shield/velocity")
def velocity(db: Db, bucket_minutes: int = 15) -> dict:
    return shield.velocity(_pairs(db), max(1, min(bucket_minutes, 240)))


@router.get("/shield/proof-files/{proof_id}/legal", response_class=PlainTextResponse)
def legal(proof_id: UUID, db: Db, kind: str = "police") -> str:
    proof = social_proof.get_proof_memory(proof_id) if _memory() else social_repo.get_proof(_require_db(db), proof_id)
    if proof is None:
        raise HTTPException(status_code=404, detail="Proof file not found")
    if kind not in ("police", "misdemeanor"):
        raise HTTPException(status_code=400, detail="kind must be police or misdemeanor")
    return shield.legal_export(proof, kind)


@router.get("/shield/insights")
def insights() -> dict:
    return shield.survey()


@router.get("/public/fact-check", response_class=HTMLResponse)
def fact_widget() -> str:
    return shield.widget_html()
