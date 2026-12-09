"""Path normalization and slash-bounded containment helpers."""

import logging
import os
import unicodedata

logger = logging.getLogger("focal_node.path_utils")


def resolve_path_without_leaf_symlink(path: str) -> str:
    """Normalizes path and resolves parent symlinks without expanding a leaf symlink."""
    normalized_path = os.path.normpath(path)
    if normalized_path.startswith("//"):
        normalized_path = "/" + normalized_path.lstrip("/")
    if normalized_path == os.sep:
        return os.sep
    if os.path.islink(normalized_path):
        resolved_parent = os.path.realpath(os.path.dirname(normalized_path))
        return os.path.join(resolved_parent, os.path.basename(normalized_path))
    return os.path.realpath(normalized_path)


def normalize_path_preserving_leaf_symlink(path: str) -> str:
    """Normalizes path to NFC lowercase without expanding a leaf symlink."""
    if not isinstance(path, str) or not path.strip():
        return ""
    try:
        resolved_path = resolve_path_without_leaf_symlink(path)
    except Exception as path_err:
        logger.debug("Safe path resolution failed for %s; falling back to normpath: %s", path, path_err)
        resolved_path = os.path.normpath(path)
    # macOS APFS stores paths in NFD while UI/Tauri passes NFC strings; unify to NFC before comparing.
    return unicodedata.normalize("NFC", resolved_path).lower()


def to_slash_bounded_prefix(normalized_root: str) -> str:
    """Returns a directory prefix ending with os.sep so sibling names cannot bleed."""
    return normalized_root if normalized_root.endswith(os.sep) else normalized_root + os.sep


def is_path_within_folder(
    candidate_path: str,
    normalized_root: str,
    bounded_prefix: str,
) -> bool:
    """Checks whether candidate_path equals normalized_root or resides beneath bounded_prefix."""
    normalized_candidate = normalize_path_preserving_leaf_symlink(candidate_path)
    if not normalized_candidate:
        return False
    return normalized_candidate == normalized_root or normalized_candidate.startswith(bounded_prefix)


BLOCKED_EXPORT_SYSTEM_PREFIXES = (
    "/system",
    "/library",
    "/usr",
    "/bin",
    "/sbin",
    "/etc",
    "/private/etc",
    "/dev",
    "/cores",
    "/applications",
    "/var/root",
    "/var/db",
    "/var/log",
    "/private/var/root",
    "/private/var/db",
    "/private/var/log",
    "/private/var/vm",
)


def _matches_blocked_prefix(normalized_lower: str) -> bool:
    return any(
        normalized_lower == prefix or normalized_lower.startswith(prefix + os.sep)
        for prefix in BLOCKED_EXPORT_SYSTEM_PREFIXES
    )


def is_blocked_system_directory(canonical_path: str) -> bool:
    """Returns True if canonical_path targets root, a protected OS dir, or an app bundle."""
    normalized_lower = canonical_path.rstrip("/").lower() or os.sep
    if normalized_lower == os.sep or _matches_blocked_prefix(normalized_lower):
        return True
    return any(segment.endswith(".app") for segment in normalized_lower.split(os.sep) if segment)


def _has_traversal_segments(raw_path: str) -> bool:
    return any(segment in (".", "..") for segment in raw_path.replace("\\", "/").split("/"))


def validate_export_destination_dir(destination_folder: str) -> str:
    """Validates and resolves an export destination to an existing non-symlink safe directory."""
    if not isinstance(destination_folder, str) or not destination_folder.strip():
        raise ValueError("Destination folder must be a non-empty path")
    if "\x00" in destination_folder or not os.path.isabs(destination_folder):
        raise ValueError("Destination folder must be a valid absolute path")
    if _has_traversal_segments(destination_folder):
        raise ValueError("Destination folder must not contain relative traversal segments")

    trimmed_path = destination_folder.rstrip("/\\") or os.sep
    if os.path.islink(trimmed_path):
        raise ValueError("Destination folder cannot be a symbolic link")

    canonical_dir = os.path.realpath(trimmed_path)
    if not os.path.exists(canonical_dir) or not os.path.isdir(canonical_dir):
        raise ValueError("Invalid destination folder")
    if is_blocked_system_directory(canonical_dir):
        raise ValueError("Refusing to export into a protected system or application directory")
    return canonical_dir


def sanitize_export_filename(raw_file_name: str) -> str:
    """Validates that an export file name is a single safe basename without control chars."""
    if not isinstance(raw_file_name, str) or not raw_file_name.strip():
        raise ValueError("Export file name cannot be empty")
    if "/" in raw_file_name or "\\" in raw_file_name:
        raise ValueError("Export file name must not contain path separators")
    if any(ord(char_item) < 32 or ord(char_item) == 127 for char_item in raw_file_name):
        raise ValueError("Export file name must not contain control characters")

    base_name = os.path.basename(raw_file_name)
    if base_name in ("", ".", "..") or base_name != raw_file_name:
        raise ValueError("Invalid export file name")
    return base_name


def validate_index_folder_path(folder_path: str) -> str:
    """Validates and normalizes an indexing folder path while preserving leaf symlinks."""
    if not isinstance(folder_path, str) or not folder_path.strip():
        raise ValueError("Folder path must be a non-empty path.")
    if "\x00" in folder_path:
        raise ValueError("Folder path must not contain null bytes.")
    if not os.path.isabs(folder_path):
        raise ValueError(f"Folder path must be an absolute path: {folder_path}")
    if _has_traversal_segments(folder_path):
        raise ValueError(f"Folder path must not contain relative traversal segments: {folder_path}")

    resolved_path = resolve_path_without_leaf_symlink(folder_path)
    if not os.path.isdir(resolved_path) and not os.path.isdir(folder_path):
        raise ValueError(f"Folder path does not exist or is not a directory: {folder_path}")
    return unicodedata.normalize("NFC", resolved_path)
