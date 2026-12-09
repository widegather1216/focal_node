import logging
import os
from fastapi import APIRouter, BackgroundTasks, HTTPException, Depends
from sqlalchemy.orm import Session

import schemas
from database import get_db
from repositories.photo_repository import PhotoRepository
from services.indexing_state import indexing_state_manager
from services.indexing_service import (
    run_indexing_background, pause_indexing, resume_indexing, cancel_indexing
)
from utils.path import resolve_path_without_leaf_symlink, validate_index_folder_path

logger = logging.getLogger("focal_node.indexing_api")
router = APIRouter(prefix="/api/index", tags=["indexing"])


def _validate_and_normalize_folder_paths(folder_paths: list[str]) -> list[str]:
    """Validates and deduplicates indexing folder paths before allocating an indexing run."""
    if not folder_paths:
        raise HTTPException(status_code=400, detail="No folder paths provided.")

    normalized_paths: list[str] = []
    seen_paths: set[str] = set()
    for folder_path in folder_paths:
        try:
            normalized_path = validate_index_folder_path(folder_path)
        except ValueError as validation_err:
            raise HTTPException(status_code=400, detail=str(validation_err)) from validation_err
        if normalized_path not in seen_paths:
            seen_paths.add(normalized_path)
            normalized_paths.append(normalized_path)
    return normalized_paths


def _register_indexed_folders(db: Session, normalized_paths: list[str]) -> None:
    """Persists newly submitted folder paths to the indexed_folders table."""
    photo_repo = PhotoRepository(db)
    for folder_path in normalized_paths:
        if not photo_repo.get_folder_by_path(folder_path):
            photo_repo.add_folder(folder_path)
    db.commit()


@router.post("/start", status_code=202)
def start_indexing(payload: schemas.IndexStartRequest, background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    normalized_paths = _validate_and_normalize_folder_paths(payload.folder_paths)

    run_id = indexing_state_manager.try_start_indexing_run()
    if run_id is None:
        raise HTTPException(status_code=400, detail="Indexing is already in progress or paused.")

    try:
        _register_indexed_folders(db, normalized_paths)
        background_tasks.add_task(run_indexing_background, normalized_paths, run_id=run_id)
        return {"message": "Indexing started"}
    except Exception:
        indexing_state_manager.rollback_preempted_start(run_id)
        raise

@router.post("/sync", status_code=202)
def sync_database(background_tasks: BackgroundTasks, db: Session = Depends(get_db)):
    run_id = indexing_state_manager.try_start_indexing_run()
    if run_id is None:
        raise HTTPException(status_code=400, detail="Indexing is already in progress or paused.")

    try:
        # Get all currently indexed folders
        photo_repo = PhotoRepository(db)
        folders = photo_repo.list_folders()
        folder_paths = []
        seen = set()
        for folder in folders:
            try:
                resolved_path = resolve_path_without_leaf_symlink(folder.path)
            except Exception as norm_err:
                logger.warning("Failed to normalize indexed folder path %s: %s", folder.path, norm_err)
                resolved_path = os.path.normpath(folder.path)
            if resolved_path not in seen:
                seen.add(resolved_path)
                folder_paths.append(resolved_path)

        background_tasks.add_task(run_indexing_background, folder_paths, run_id=run_id)
        return {"message": "Sync started"}
    except Exception:
        indexing_state_manager.rollback_preempted_start(run_id)
        raise

@router.post("/pause")
async def pause_indexing_endpoint():
    if not pause_indexing():
        raise HTTPException(status_code=400, detail=f"Cannot pause when status is '{indexing_state_manager.status}'.")
    return {"message": "Indexing paused"}

@router.post("/resume")
async def resume_indexing_endpoint():
    if not resume_indexing():
        raise HTTPException(status_code=400, detail=f"Cannot resume when status is '{indexing_state_manager.status}'.")
    return {"message": "Indexing resumed"}

@router.post("/cancel")
async def cancel_indexing_endpoint():
    if not cancel_indexing():
        raise HTTPException(status_code=400, detail=f"Cannot cancel when status is '{indexing_state_manager.status}'.")
    return {"message": "Indexing cancelled"}

@router.get("/status")
async def get_indexing_status():
    return indexing_state_manager.get_status_dict()
