"""Parsers for structured critique scoreboards and Gemma JSON outputs."""

import json
import math
import re

from services.critique_prompts import (
    GEMMA_CRITIQUE_SUMMARY_SYSTEM_PROMPT,
    GEMMA_CRITIQUE_SYSTEM_PROMPT,
    GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT,
    GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT,
    GEMMA_SYSTEM_PROMPT,
    UNIPERCEPT_VQA_SINGLE_PASS_PROMPT,
    format_critique_document_structuring_user_prompt,
    format_exif_text,
    format_perceptual_critique_user_prompt,
    format_score_info_text,
    format_siglip_hints_text,
)

__all__ = [
    "GEMMA_SYSTEM_PROMPT",
    "GEMMA_CRITIQUE_SYSTEM_PROMPT",
    "GEMMA_CRITIQUE_SUMMARY_SYSTEM_PROMPT",
    "GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT",
    "GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT",
    "UNIPERCEPT_VQA_SINGLE_PASS_PROMPT",
    "format_score_info_text",
    "format_exif_text",
    "format_siglip_hints_text",
    "format_critique_document_structuring_user_prompt",
    "format_perceptual_critique_user_prompt",
    "parse_scoreboard_scores",
    "parse_gemma_json_output",
    "sanitize_critique_summary_line",
    "_ensure_string_list",
]


_SCOREBOARD_BLOCK_RE = re.compile(
    r"\[(?:📊[ \t]*)?6-Way[ \t]*앙상블[ \t]*비평[ \t]*스코어보드\][ \t]*"
    r"(?:\r?\n[ \t]*(?:\r?\n(?=[ \t]*[-*•][ \t]*\*{0,2}(?:최종|미학|화질|구조|질감|IAA|IQA|ISTA)))?)?"
    r"((?:[ \t]*[-*•][ \t]*[^\n]*(?:\r?\n|$))*)",
    re.IGNORECASE,
)
_FALLBACK_BADGE_RE = re.compile(
    r"\[품질/미학[ \t]*점수:[* \t]*([0-9]+(?:\.[0-9]+)?)[* \t]*점",
    re.IGNORECASE,
)
_METRIC_LINE_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("overall", re.compile(r"^[-*•][ \t]*\*{0,2}최종[ \t]*종합[ \t]*평점[^\n:]*?:[* \t]*([0-9]+(?:\.[0-9]+)?)")),
    ("iaa", re.compile(r"^[-*•][ \t]*\*{0,2}(?:미학|IAA)[^\n:]*?:[* \t]*([0-9]+(?:\.[0-9]+)?)", re.IGNORECASE)),
    ("iqa", re.compile(r"^[-*•][ \t]*\*{0,2}(?:화질|IQA)[^\n:]*?:[* \t]*([0-9]+(?:\.[0-9]+)?)", re.IGNORECASE)),
    ("ista", re.compile(r"^[-*•][ \t]*\*{0,2}(?:구조|질감|ISTA)[^\n:]*?:[* \t]*([0-9]+(?:\.[0-9]+)?)", re.IGNORECASE)),
)


def _extract_float_score(pattern: str | re.Pattern[str], text: str) -> float | None:
    """Extracts a floating point score matching the given regex pattern."""
    match = pattern.search(text) if isinstance(pattern, re.Pattern) else re.search(pattern, text, re.IGNORECASE)
    if not match:
        return None
    try:
        parsed_score = float(match.group(1))
    except (ValueError, TypeError):
        return None
    return parsed_score if math.isfinite(parsed_score) else None


def _extract_metric_from_lines(pattern: re.Pattern[str], lines: list[str]) -> float | None:
    """Finds the first scoreboard bullet line matching pattern and extracts its score."""
    for line in lines:
        score = _extract_float_score(pattern, line.strip())
        if score is not None:
            return score
    return None


def parse_scoreboard_scores(text: str | None) -> dict[str, float | None]:
    """Parses [6-Way 앙상블 비평 스코어보드] block from critique text into float scores."""
    empty_scores: dict[str, float | None] = {
        "overall": None,
        "iaa": None,
        "iqa": None,
        "ista": None,
    }
    if not text or not isinstance(text, str):
        return empty_scores

    scoreboard_match = _SCOREBOARD_BLOCK_RE.search(text)
    if not scoreboard_match:
        fallback_score = _extract_float_score(_FALLBACK_BADGE_RE, text)
        if fallback_score is not None:
            empty_scores["overall"] = fallback_score
        return empty_scores

    bullet_lines = scoreboard_match.group(1).splitlines()
    return {
        metric_key: _extract_metric_from_lines(pattern, bullet_lines)
        for metric_key, pattern in _METRIC_LINE_PATTERNS
    }


def _ensure_string_list(raw_value) -> list[str]:
    """Normalizes list or comma-delimited string values into trimmed string lists."""
    if isinstance(raw_value, list):
        return [str(token).strip() for token in raw_value if str(token).strip()]
    if not isinstance(raw_value, str) or not raw_value.strip():
        return []
    if "," in raw_value:
        return [token.strip() for token in raw_value.split(",") if token.strip()]
    return [raw_value.strip()]


def _strip_markdown_fences(raw_text: str) -> str:
    """Removes wrapping ```json ... ``` markdown code fences if present."""
    clean_output = raw_text.strip()
    if "```" not in clean_output:
        return clean_output
    parts = clean_output.split("```")
    if len(parts) < 3:
        return clean_output
    fenced_body = parts[1].strip()
    if fenced_body.lower().startswith("json"):
        return fenced_body[4:].strip()
    return fenced_body


def _extract_json_dict(clean_output: str, raw_output: str) -> dict | None:
    """Extracts and parses the outermost JSON object from text if valid."""
    start_idx = clean_output.find("{")
    end_idx = clean_output.rfind("}")
    if start_idx == -1 or end_idx <= start_idx:
        return None
    json_candidate = clean_output[start_idx:end_idx + 1]
    try:
        parsed_payload = json.loads(json_candidate)
    except Exception as parse_err:
        print(f"[AI Parser] JSON parsing failed: {parse_err}. Raw: {raw_output}", flush=True)
        return None
    return parsed_payload if isinstance(parsed_payload, dict) else None


_SUMMARY_HEADER_RE = re.compile(
    r"^([ \t]*>[ \t]*(?:[💡🌟][ \t]*)?(?:\*\*)?"
    r"(?:한\s*줄\s*총평|포트폴리오\s*종합\s*총평|종합\s*총평|총평)"
    r"[ \t]*:?[ \t]*(?:\*\*)?[ \t:]*)(.*)$",
    re.IGNORECASE,
)
_SUMMARY_CONTINUATION_RE = re.compile(r"^([ \t]*>[ \t]*)(.*)$")
_BOLD_INLINE_RE = re.compile(r"\*\*([^*\n]+)\*\*")
_ITALIC_INLINE_RE = re.compile(r"\*([^\s*](?:[^*\n]*[^\s*])?)\*")
_CODE_INLINE_RE = re.compile(r"`([^`\n]+)`")
_DANGLING_ASTERISKS_RE = re.compile(r"\*{2,}")
_MULTI_SPACE_RE = re.compile(r"[ \t]{2,}")
_OUTER_QUOTE_PAIRS: tuple[tuple[str, str], ...] = (
    ('"', '"'),
    ("'", "'"),
    ("“", "”"),
    ("‘", "’"),
    ("「", "」"),
)


def _strip_inline_markdown(raw_text: str) -> str:
    cleaned = _BOLD_INLINE_RE.sub(r"\1", raw_text)
    cleaned = _ITALIC_INLINE_RE.sub(r"\1", cleaned)
    cleaned = _CODE_INLINE_RE.sub(r"\1", cleaned)
    cleaned = _DANGLING_ASTERISKS_RE.sub("", cleaned)
    cleaned = _MULTI_SPACE_RE.sub(" ", cleaned)
    return cleaned.strip()


def _strip_matching_outer_quotes(text: str) -> str:
    cleaned = text.strip()
    if len(cleaned) < 2:
        return cleaned
    for open_quote, close_quote in _OUTER_QUOTE_PAIRS:
        if cleaned.startswith(open_quote) and cleaned.endswith(close_quote):
            return cleaned[len(open_quote) : len(cleaned) - len(close_quote)].strip()
    return cleaned


def _normalize_summary_prefix(prefix: str) -> str:
    if prefix.count("**") == 1:
        return prefix.replace("**", "")
    return prefix


def _strip_multiline_outer_quotes(first_body: str, cont_parts: list[tuple[str, str]]) -> tuple[str, list[tuple[str, str]]]:
    if not cont_parts:
        return _strip_matching_outer_quotes(first_body), cont_parts
    last_prefix, last_body = cont_parts[-1]
    for open_quote, close_quote in _OUTER_QUOTE_PAIRS:
        if first_body.startswith(open_quote) and last_body.endswith(close_quote):
            updated_first = first_body[len(open_quote) :].strip()
            updated_last = last_body[: len(last_body) - len(close_quote)].strip()
            return updated_first, [*cont_parts[:-1], (last_prefix, updated_last)]
    return first_body, cont_parts


def _sanitize_summary_continuation(lines: list[str], start_idx: int) -> tuple[list[tuple[str, str]], int]:
    continuation_parts: list[tuple[str, str]] = []
    cursor = start_idx
    while cursor < len(lines):
        cont_match = _SUMMARY_CONTINUATION_RE.match(lines[cursor])
        if not cont_match:
            break
        cont_body = _strip_inline_markdown(cont_match.group(2))
        continuation_parts.append((cont_match.group(1), cont_body))
        cursor += 1
    return continuation_parts, cursor


def sanitize_critique_summary_line(text: str) -> str:
    """Strips stray inline markdown and wrapping quotes from executive summary lines."""
    if not text or not isinstance(text, str):
        return text
    lines = text.split("\n")
    sanitized: list[str] = []
    idx = 0
    while idx < len(lines):
        header_match = _SUMMARY_HEADER_RE.match(lines[idx])
        if not header_match:
            sanitized.append(lines[idx])
            idx += 1
            continue
        prefix = _normalize_summary_prefix(header_match.group(1))
        raw_body = _strip_inline_markdown(header_match.group(2))
        cont_parts, idx = _sanitize_summary_continuation(lines, idx + 1)
        body, cont_parts = _strip_multiline_outer_quotes(raw_body, cont_parts)
        sanitized.append(f"{prefix}{body}" if body else prefix.rstrip())
        sanitized.extend(
            f"{quote_prefix}{cont_body}" if cont_body else quote_prefix.rstrip()
            for quote_prefix, cont_body in cont_parts
        )
    return "\n".join(sanitized)


def parse_gemma_json_output(output: str) -> dict:
    """Safely parses JSON candidate from VLM output text with fallback handling."""
    default_result = {"caption": "", "tags": [], "aesthetic_tags": []}
    if not output:
        return default_result

    clean_output = _strip_markdown_fences(output)
    parsed_payload = _extract_json_dict(clean_output, output)
    if parsed_payload is not None:
        return {
            "caption": str(parsed_payload.get("caption", "") or ""),
            "tags": _ensure_string_list(parsed_payload.get("tags")),
            "aesthetic_tags": _ensure_string_list(parsed_payload.get("aesthetic_tags")),
        }

    if clean_output and len(clean_output) > 5:
        return {"caption": clean_output, "tags": [], "aesthetic_tags": []}
    return default_result
