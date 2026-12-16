"""Unit tests for critique prompt calibration, EXIF formatting, and summary sanitization."""

import math

from services.ai_parser import (
    GEMMA_CRITIQUE_SUMMARY_SYSTEM_PROMPT,
    GEMMA_CRITIQUE_SYSTEM_PROMPT,
    GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT,
    GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT,
    format_critique_document_structuring_user_prompt,
    format_exif_text,
    format_perceptual_critique_user_prompt,
    sanitize_critique_summary_line,
)
from services.mlx_adapters import GemmaAdapter
from services.unipercept_runtime import format_unipercept_exif_desc


def test_format_exif_text_omits_missing_and_formats_focal_and_sensor():
    assert format_exif_text(None) == ""
    assert format_exif_text({}) == ""
    assert (
        format_exif_text(
            {
                "camera_model": None,
                "lens_model": "   ",
                "f_number": None,
                "shutter_speed": "None",
                "iso": math.nan,
                "focal_length": None,
            }
        )
        == ""
    )

    partial = format_exif_text(
        {
            "camera_model": "Sony A7C II",
            "f_number": 2.8,
            "shutter_speed": "1/250s",
            "focal_length": 35.0,
            "focal_length_35mm": 52.0,
            "sensor_format": "APS-C",
        }
    )
    assert "FNone" not in partial
    assert "Nones" not in partial
    assert "1/250ss" not in partial
    assert "- 카메라: Sony A7C II" in partial
    assert "- 센서 포맷: APS-C" in partial
    assert "- 초점거리: 35mm (35mm 환산 52mm)" in partial
    assert "- 조리개: F2.8" in partial
    assert "- 셔터스피드: 1/250s" in partial
    assert "렌즈:" not in partial
    assert "ISO:" not in partial

    same_focal = format_exif_text({"focal_length": 50.0, "focal_length_35mm": 50})
    assert "- 초점거리: 50mm" in same_focal
    assert "환산" not in same_focal


def test_format_unipercept_exif_desc_includes_focal_and_ignores_none():
    assert format_unipercept_exif_desc(None) == ""
    assert format_unipercept_exif_desc({"camera_model": "  ", "f_number": None}) == ""

    formatted = format_unipercept_exif_desc(
        {
            "camera_model": "Fujifilm X-T5",
            "lens_model": "XF 23mm F1.4",
            "focal_length": 23.0,
            "focal_length_35mm": 35.0,
            "f_number": 1.4,
            "shutter_speed": "1/500",
            "iso": 160,
        }
    )
    assert formatted == (
        "[EXIF: Camera: Fujifilm X-T5, Lens: XF 23mm F1.4, "
        "Focal: 23mm (35mm eq. 35mm), F/1.4, Shutter: 1/500, ISO 160]\n"
    )


def test_critique_prompts_forbid_summary_bold_and_rigid_template():
    prompts = (
        GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT,
        GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT,
        GEMMA_CRITIQUE_SUMMARY_SYSTEM_PROMPT,
        format_critique_document_structuring_user_prompt("초안", None),
        format_perceptual_critique_user_prompt("Balanced lighting.", {"overall": 82, "iaa": 84, "iqa": 80, "ista": 81}),
    )
    for prompt in prompts:
        assert "완성도가 격상될 작품입니다" not in prompt
        assert "이모티콘" in prompt

    assert "순수 평문" in GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT
    assert "순수 평문" in GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT
    assert "자연스러운 평문" in GEMMA_CRITIQUE_SUMMARY_SYSTEM_PROMPT
    assert "절제" in GEMMA_CRITIQUE_SYSTEM_PROMPT

    for sys_prompt in (
        GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT,
        GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT,
        GEMMA_CRITIQUE_SYSTEM_PROMPT,
    ):
        assert "## 1. [시각적 미학 및 EXIF 광학 진단]" in sys_prompt
        assert "## 2. [구도 및 화질 결함과 왜곡 위치 지적]" in sys_prompt
        assert "## 3. [현장 재촬영 및 보정 실전 기술 조언]" in sys_prompt


def test_format_perceptual_critique_user_prompt_calibrates_tone_by_score():
    low_overall = format_perceptual_critique_user_prompt(
        "Soft focus.", {"overall": 64, "iaa": 72, "iqa": 65, "ista": 70}
    )
    assert "과장된 찬사는 금지" in low_overall

    low_subscore = format_perceptual_critique_user_prompt(
        "Noisy shadows.", {"overall": 78, "iaa": 84, "iqa": 68, "ista": 79}
    )
    assert "과장된 찬사는 금지" in low_subscore

    mid_score = format_perceptual_critique_user_prompt(
        "Even exposure.", {"overall": 82, "iaa": 83, "iqa": 81, "ista": 80}
    )
    assert "강점과 아쉬운 지점을 균형 있게" in mid_score

    high_score = format_perceptual_critique_user_prompt(
        "Crisp separation.", {"overall": 93, "iaa": 94, "iqa": 92, "ista": 91}
    )
    assert "과잉 찬양은 피하고" in high_score


def test_sanitize_critique_summary_line_strips_inline_markdown_and_preserves_body():
    raw_critique = (
        "[6-Way 앙상블 비평 스코어보드]\n"
        "- 최종 종합 평점: 84점 / 100점\n\n"
        '> **한 줄 총평**: "**역광의 대비**는 선명하나 *주변부* `ISO 3200` 노이즈가 거슬리는 IMG_1234_RAW.ARW 컷입니다.**"\n\n'
        "## 1. [시각적 미학 및 EXIF 광학 진단]\n"
        "- **황금 분할** 배치가 안정적입니다."
    )
    cleaned = sanitize_critique_summary_line(raw_critique)

    assert (
        "> **한 줄 총평**: 역광의 대비는 선명하나 주변부 ISO 3200 노이즈가 거슬리는 IMG_1234_RAW.ARW 컷입니다."
        in cleaned
    )
    assert "- **황금 분할** 배치가 안정적입니다." in cleaned

    multiline = (
        "> 포트폴리오 종합 총평: “**자연광 활용**이 꾸준한 반면\n"
        "> **셔터스피드** 확보가 다소 불안정합니다.”\n\n"
        "## 1. [작가만의 독창적 장점 및 시각적 개성]\n"
        "- **색채 대비**가 일관됩니다."
    )
    cleaned_multi = sanitize_critique_summary_line(multiline)
    assert "> 포트폴리오 종합 총평: 자연광 활용이 꾸준한 반면" in cleaned_multi
    assert "> 셔터스피드 확보가 다소 불안정합니다." in cleaned_multi
    assert "**자연광 활용**" not in cleaned_multi
    assert "**셔터스피드**" not in cleaned_multi
    assert "- **색채 대비**가 일관됩니다." in cleaned_multi


def test_gemma_adapter_sanitizes_summary_outputs(monkeypatch):
    perceptual_raw = (
        "> **한 줄 총평**: **빛의 밀도**가 안정적이나 *하이라이트* 클리핑이 보입니다.\n\n"
        "## 1. [시각적 미학 및 EXIF 광학 진단]\n"
        "- **조리개 F2.8** 심도가 적절합니다."
    )
    formatted = GemmaAdapter._format_perceptual_output(
        perceptual_raw, {"overall": 81, "iaa": 83, "iqa": 78, "ista": 82}
    )
    assert "> **한 줄 총평**: 빛의 밀도가 안정적이나 하이라이트 클리핑이 보입니다." in formatted
    assert "- **조리개 F2.8** 심도가 적절합니다." in formatted

    adapter = GemmaAdapter()
    monkeypatch.setattr(adapter, "_acquire_model_request", lambda *args, **kwargs: True)
    monkeypatch.setattr(adapter, "_release_model_request", lambda *args, **kwargs: None)
    monkeypatch.setattr(
        adapter,
        "_run_mlx_vlm_generation",
        lambda *args, **kwargs: '> 포트폴리오 종합 총평: "**대비** 위주의 *스냅* 경향이 뚜렷합니다."\n\n## 1. [작가만의 독창적 장점 및 시각적 개성]\n- **암부 계조**가 깊습니다.',
    )

    summary = adapter.generate_critique_summary(
        [{"file_name": "a.jpg", "camera_model": "A7M4", "lens_model": "35GM", "critique": "좋음"}]
    )
    assert "> 포트폴리오 종합 총평: 대비 위주의 스냅 경향이 뚜렷합니다." in summary
    assert "- **암부 계조**가 깊습니다." in summary
