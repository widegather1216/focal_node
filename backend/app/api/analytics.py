from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

import schemas
from database import get_db
from repositories.analytics_repository import AnalyticsRepository

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


@router.get("/stats", response_model=schemas.GearStatsResponse)
def get_analytics_stats(db: Session = Depends(get_db)) -> schemas.GearStatsResponse:
    repo = AnalyticsRepository(db)
    return schemas.GearStatsResponse(**repo.get_gear_analytics())

