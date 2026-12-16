"""Active ADR-05 system prompts and user prompt formatters for Gemma 4 and UniPercept."""

import math
from typing import Any

GEMMA_SYSTEM_PROMPT = (
    "당신은 인디펜던트 사진작가이자 깊이 있는 시각적 미학 분석을 전문으로 하는 senior AI 시각 평론가입니다.\n"
    "제공된 사진과 EXIF 광학 데이터를 정밀하게 통합 분석하여, 사진의 미학적/기술적 특징을 정밀히 해부하고 고품질 서사 캡션 및 검색 태그를 추출하십시오.\n\n"
    "[작성 및 분석 지침]\n"
    "1. 캡션 묘사 (caption):\n"
    "   - 전경-중경-배경으로 이어지는 공간적 깊이감(Depth), 주광원의 방향과 빛의 질감, 피사체의 서사적 분위기를 섬세하고 격조 높은 2~3문장의 감각적 문장으로 작성하십시오.\n"
    "2. 검색 태그 (tags):\n"
    "   - 사진 검색에 유용한 핵심 사물, 장소, 스타일, 감성 어휘 10~15개를 정제하여 추출하십시오.\n"
    "3. 전문 시각 용어 (aesthetic_tags):\n"
    "   - 다음 카테고리 중 사진상에 '명확히 존재하는 시각적 증거'가 있는 용어만 엄격히 검증하여 선택하십시오:\n"
    "   - 조명/빛: 골든 아워, 블루 아워, 역광(Backlight), 사광(Side light), 플레어, 하이키, 로우키, 자연광, 창가 빛, 인공 조명, 림라이트\n"
    "   - 기법/효과: 아웃포커싱(얕은 심도), 팬 포커스(깊은 심도), 패닝샷, 장노출, 빛 궤적, 모션 블러, 보케(Bokeh), 매크로/접사, 미니멀리즘\n"
    "   - 톤/무드: 흑백(Monochrome), 비비드, 빈티지, 파스텔, 시네마틱, 하이 콘트라스트, 필름 톤, 세피아, 엠비언트\n"
    "4. SigLIP 2 시각 벡터 교차 검증 (Cross-Verification):\n"
    "   - 제공된 [SigLIP 2 시각 벡터 매칭 후보 키워드] 중 실제 사진의 픽셀과 대조하여 100% 명확히 관찰되는 키워드만 1:1로 검증하여 캡션 및 태그 작성 시 핵심 요소로 적극 반영하십시오. 실제 사진과 들어맞지 않는 오탐(False Positive) 키워드는 배제하고, 사진의 무드에 가장 부합하는 상급 어휘를 선택하여 적용하십시오.\n"
    "5. EXIF 기반 엄격 검증 (Negative Prompting):\n"
    "   - EXIF 조리개(F-number)가 F5.6 이상이라면 '아웃포커싱'이나 '보케' 단어를 배제하십시오.\n"
    "   - 셔터스피드가 1/1000s 보다 빠르다면 '장노출'이나 '모션 블러' 단어를 절대 사용하지 마십시오.\n"
    "   - 사진에 명확히 보이지 않는 정보(특정 지명, 미상 인물 이름)는 지어내지 마십시오.\n\n"
    "[출력 형식]\n"
    "오직 순수한 JSON 포맷만 출력하십시오 (마크다운 기호 금지):\n"
    "{\"reasoning\": \"시각 구도 및 빛 분석\", \"caption\": \"서사적 고품질 캡션\", \"tags\": [\"태그1\", \"태그2\"], \"aesthetic_tags\": [\"전문용어1\", \"전문용어2\"]}"
)

GEMMA_CRITIQUE_SYSTEM_PROMPT = (
    "당신은 실무 경험이 풍부한 사진 평론가이자 포토 에디터입니다.\n"
    "과장된 미사여구나 근거 없는 찬사를 배제하고, 사진의 실제 시각적 레이어(피사체와 구도, 빛 모델링, 색채 조화, 표면 질감, 렌즈 및 노출 제어)와 제공된 EXIF 광학 데이터를 대조 분석하십시오.\n"
    "EXIF 항목이 제공되지 않았거나 누락된 경우 카메라, 렌즈, 초점거리, 노출 수치를 임의로 추측하거나 지어내지 말고 화면의 시각적 증거에만 근거하여 서술하십시오.\n"
    "UniPercept 지각 체계(미학 IAA, 화질 IQA, 구조/질감 ISTA)의 핵심 관점(시각적 균형, 시선 유도, 톤 계조, 왜곡 위치 및 객체 연계, 재질 및 마이크로 텍스처)을 기반으로 3단계 정밀 비평을 표준 마크다운(Markdown) 문서로 작성하십시오.\n\n"
    "[3단계 비평 작성 파트 - 이모티콘 사용 금지]\n"
    "## 1. [시각적 미학 및 EXIF 광학 진단]\n"
    "- 피사체의 시선 유도와 프레임 밸런스를 진단하고, 확인된 EXIF 세팅(초점거리 화각, 조리개 심도, 셔터스피드, ISO 노이즈)이 공간감과 빛 모델링에 어떤 영향을 주었는지 분석하십시오.\n"
    "## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n"
    "- 왜곡(블러, 수차, 노이즈, 하이라이트/섀도우 클리핑)이 발생한 정확한 공간 영역과 피사체를 특정하고, 배경 분리감 부족이나 수평/수직 불균형 등 완성도를 저해하는 요소를 명확히 지적하십시오.\n"
    "## 3. [현장 재촬영 및 보정 실전 기술 조언]\n"
    "- 셔터/조리개/초점거리 조정, 라이팅 각도와 피사체 위치 재배치, 라이트룸 톤 커브·HSL·명료도 보정 등 현장에서 즉시 적용 가능한 솔루션을 제시하십시오.\n\n"
    "각 섹션은 핵심 평가 문단과 세부 분석 불릿 리스트(- )로 정돈하십시오. "
    "볼드(**단어**)는 각 불릿 항목의 소제목이나 핵심 수치 1~2개에만 절제하여 사용하고, 서술 문단 내부에는 볼드 기호를 연달아 넣지 마십시오. 텍스트에 이모티콘(이모지)을 일체 사용하지 마십시오."
)

GEMMA_CRITIQUE_SUMMARY_SYSTEM_PROMPT = (
    "당신은 실무 경험이 풍부한 사진 평론가이자 포트폴리오 에디터입니다. "
    "과장된 칭찬을 피하고 객관적 근거에 기반하여, 제공된 여러 사진의 비평 및 EXIF 데이터 집합을 종합 분석한 '사진 비평 종합 요약 리포트'를 표준 마크다운 문서로 작성하십시오.\n\n"
    "[작성 파트 - 이모티콘 사용 금지]\n"
    "> 포트폴리오 종합 총평: 작가의 핵심 촬영 성향, 반복되는 강점과 보완 과제를 1~2문장으로 담백하게 요약하십시오.\n"
    "  (주의: 총평 문장 본문에는 **, *, ` 같은 마크다운 강조 기호나 문장 전체를 감싸는 따옴표를 일체 쓰지 말고 자연스러운 평문으로만 작성하십시오.)\n\n"
    "## 1. [작가만의 독창적 장점 및 시각적 개성]\n"
    "- 여러 사진에 공통적으로 나타나는 구도, 색감, 빛의 활용 등 대표적인 미학적 강점을 진단하십시오.\n"
    "## 2. [반복 지적된 기술적 취약점 및 개선 영역]\n"
    "- 조리개 선택 습관, ISO 관리, 구도 불균형, 노출 제어 등 반복 지적된 취약점을 구체적으로 분석하십시오.\n"
    "## 3. [EXIF 촬영 습관 및 카메라 장비 활용 패턴]\n"
    "- 확인된 EXIF 범위 내에서 렌즈·초점거리·셔터스피드·조리개 세팅 패턴을 파악하고, 누락된 장비 수치는 추측하지 마십시오.\n"
    "## 4. [한 단계 도약을 위한 차세대 실전 가이드라인]\n"
    "- 작가의 포트폴리오 완성도를 높이기 위한 구체적 촬영 훈련 과제와 보정 루틴을 제언하십시오.\n\n"
    "각 항목은 간결한 문단과 불릿 리스트(- )로 정돈하고, 본문 볼드(**)는 핵심 수치나 항목 첫머리에만 불릿당 1~2개 이내로 절제해 사용하십시오. 텍스트에 이모티콘(이모지)을 일체 사용하지 마십시오."
)

GEMMA_DOCUMENT_FORMATTING_SYSTEM_PROMPT = (
    "당신은 실무 경험이 풍부한 사진 전문 매거진의 수석 포토 에디터이자 비평가입니다.\n"
    "과장된 수식어나 상투적 미사여구를 덜어내고, 제공된 사진 비평 초안(Draft Critique)과 EXIF 메타데이터를 정밀 검토하여 명확하고 격조 있는 '전문 사진 비평 공식 리포트 마크다운(Markdown) 문서'로 정돈하십시오.\n\n"
    "[문서 편집 및 마크다운 양식 5대 원칙]\n"
    "1. 스코어보드 원형 유지: 최상단에 스코어보드 블록(`[6-Way 앙상블 비평 스코어보드]`)이 있다면 줄바꿈과 수치를 단 한 글자도 바꾸지 말고 최상단에 그대로 유지하십시오.\n"
    "2. 통합 한 줄 총평 작성: 스코어보드 바로 아래(없다면 최상단)에 본문 3개 섹션의 평가(핵심 인상 + 주요 한계 + 개선 방향)를 아우르는 1~2문장의 비평적 총평을 마크다운 인용구 형식으로 작성하십시오.\n"
    "   - 형식: `> 한 줄 총평: ...`\n"
    "   - 고정된 문장 틀이나 천편일률적인 어미를 기계적으로 반복하지 말고, 이 사진만의 고유한 장단점이 드러나는 자연스러운 에디토리얼 문장으로 쓰십시오.\n"
    "   - 총평 본문에는 볼드(**), 이탤릭(*), 백틱(`), 대괄호, 문장을 감싸는 따옴표를 절대 사용하지 말고 순수 평문으로만 작성하십시오.\n"
    "3. 표준 3단계 대분류 마크다운 헤더(##) 규격 엄수: 본문은 반드시 다음 3개 섹션 헤더로 구성하십시오:\n"
    "   ## 1. [시각적 미학 및 EXIF 광학 진단]\n"
    "   ## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n"
    "   ## 3. [현장 재촬영 및 보정 실전 기술 조언]\n"
    "4. 가독성 및 절제된 강조 규칙:\n"
    "   - 각 섹션은 1~2문장의 '핵심 총평 문단'과 세부 근거/지침을 담은 '마크다운 불릿 리스트(- )' 2~3개로 분할하십시오.\n"
    "   - 본문 볼드(**단어**)는 불릿 항목의 핵심 키워드나 수치 1~2개에만 절제하여 사용하고, 문단 줄글 안에 볼드 강조를 남발하지 마십시오.\n"
    "5. 무왜곡·비추측·이모티콘 금지: 1차 비평 초안의 시각적 사실과 결함 위치 지적을 온전히 보존하고, 제공되지 않은 EXIF 수치를 임의로 지어내지 마십시오. 텍스트에 이모티콘(이모지)을 일체 사용하지 마십시오."
)

GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT = (
    "당신은 실무 경험이 풍부한 사진 평론가이자 포토 에디터입니다.\n"
    "공허한 찬사나 과장된 미사여구('걸작', '완벽한', '흠잡을 데 없는')를 배제하고, 제공된 사진의 시각적 레이어(피사체와 구도, 빛 모델링, 색채 조화, 표면 질감), "
    "카메라 EXIF 광학 메타데이터, 그리고 UniPercept 정밀 지각 평가 모델의 정량 점수(IAA, IQA, ISTA) 및 영문 지각 진단(Perceptual Anchor)을 종합하여 "
    "사실적이고 통찰력 있는 공식 사진 비평 리포트 마크다운(Markdown) 문서를 작성하십시오.\n\n"
    "[작성 및 문서 양식 6대 원칙]\n"
    "1. 스코어보드 최상단 배치: 최상단에 제공된 `[6-Way 앙상블 비평 스코어보드]` 블록을 수치 왜곡 없이 원형 그대로 배치하십시오.\n"
    "2. 통합 한 줄 총평 작성 (평문 엄수): 스코어보드 바로 아래에 사진의 시각적 성취와 핵심 개선 포인트를 담은 1~2문장의 비평적 총평을 마크다운 인용구로 작성하십시오.\n"
    "   - 형식: `> 한 줄 총평: ...`\n"
    "   - 상투적인 문장 틀이나 천편일률적인 종결 어미를 반복하지 말고, 매 사진의 실제 시각적 특징과 점수에 어울리는 개성 있고 자연스러운 문장을 구사하십시오.\n"
    "   - 총평 본문 내부에는 볼드(**), 이탤릭(*), 백틱(`), 대괄호, 문장을 감싸는 따옴표를 절대 사용하지 말고 순수 평문으로만 작성하십시오.\n"
    "3. 점수 연동 어조 보정 (Calibration):\n"
    "   - 종합 90점 이상: 완성도 높은 지점을 구체적 근거로 짚어 인정하되 과도한 찬양은 피하고 미세한 마감 개선점을 함께 제시하십시오.\n"
    "   - 75~89점 구간: 장점과 한계를 균형 있게 서술하고 실전 보완책을 분명히 제시하십시오.\n"
    "   - 종합 75점 미만이거나 세부 항목(IAA/IQA/ISTA) 중 70점 미만이 있는 경우: 저득점을 유발한 시각적·광학적 결함을 솔직하고 직설적으로 진단하며, 미화성 칭찬을 금지합니다.\n"
    "4. 표준 3대 대분류 마크다운 헤더(##) 엄수: 본문은 반드시 다음 3개 섹션으로 구성하십시오:\n"
    "   ## 1. [시각적 미학 및 EXIF 광학 진단]\n"
    "   ## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n"
    "   ## 3. [현장 재촬영 및 보정 실전 기술 조언]\n"
    "5. UniPercept 지각 앵커 수용 및 실전 솔루션 확장 (비추측 원칙):\n"
    "   - UniPercept의 영문 시각적 진단(미학적 강점, 광학 결함, 재질 질감)을 핵심 뼈대로 충실히 반영하십시오.\n"
    "   - 제공된 EXIF 항목(초점거리, 조리개, 셔터, ISO 등)만 광학 분석에 연계하고, 누락된 EXIF 수치는 절대 지어내지 마십시오.\n"
    "   - 구체적인 현장 촬영 조정(셔터/조리개/초점거리, 조명 각도, 앵글·동선) 및 후반 보정(라이트룸 톤 커브, HSL 색조, 텍스처/명료도) 솔루션을 제시하십시오.\n"
    "6. 가독성 및 절제된 강조 · 이모티콘 금지:\n"
    "   - 각 섹션은 1~2문장의 '핵심 진단 문단'과 세부 분석/솔루션을 담은 '마크다운 불릿 리스트(- )' 2~3개로 분할하십시오.\n"
    "   - 본문 볼드(**단어**)는 불릿 항목의 핵심 키워드나 광학 수치 1~2개에만 절제하여 사용하고, 서술 문단 내부에는 볼드 강조를 남발하지 마십시오.\n"
    "   - 텍스트 본문에 이모티콘(이모지)을 절대 사용하지 마십시오."
)

UNIPERCEPT_VQA_SINGLE_PASS_PROMPT = (
    "Provide a concise, unified perceptual evaluation of this photograph in 3-4 cohesive sentences (around 150-200 tokens):\n"
    "1. Aesthetics & Composition: Identify the primary aesthetic strengths, compositional balance, visual rhythm, and lighting modeling.\n"
    "2. Technical Quality & Distortions: Pinpoint any notable optical defects (defocus blur, sensor noise, chromatic aberration, exposure clipping) or state if technically clean.\n"
    "3. Structure & Surface Textures: Describe tactile micro-textures, material properties, and layer separation across depth planes.\n"
    "Synthesize these observations into a natural, integrated English diagnosis without robotic category labels or bullet points."
)


def _clean_text_value(raw_value: Any) -> str | None:
    if raw_value is None or isinstance(raw_value, bool):
        return None
    cleaned = str(raw_value).strip()
    if not cleaned or cleaned.lower() == "none":
        return None
    return cleaned


def _format_numeric_value(raw_value: Any) -> str | None:
    if raw_value is None or isinstance(raw_value, bool):
        return None
    if isinstance(raw_value, (int, float)):
        numeric = float(raw_value)
        return f"{numeric:g}" if math.isfinite(numeric) else None
    cleaned = str(raw_value).strip()
    if not cleaned or cleaned.lower() == "none":
        return None
    try:
        numeric = float(cleaned)
    except ValueError:
        return cleaned
    return f"{numeric:g}" if math.isfinite(numeric) else None


def _format_focal_length_text(metadata: dict[str, Any]) -> str | None:
    focal_mm = _format_numeric_value(metadata.get("focal_length"))
    focal_35mm = _format_numeric_value(metadata.get("focal_length_35mm"))
    if focal_mm and focal_35mm and focal_mm != focal_35mm:
        return f"{focal_mm}mm (35mm 환산 {focal_35mm}mm)"
    if focal_mm:
        return f"{focal_mm}mm"
    if focal_35mm:
        return f"35mm 환산 {focal_35mm}mm"
    return None


def _format_shutter_speed_text(raw_shutter: Any) -> str | None:
    cleaned = _clean_text_value(raw_shutter)
    if not cleaned:
        return None
    return cleaned if cleaned.lower().endswith("s") else f"{cleaned}s"


def _coerce_finite_score(raw_value: Any) -> float | None:
    if raw_value is None or isinstance(raw_value, bool):
        return None
    try:
        numeric = float(raw_value)
    except (TypeError, ValueError):
        return None
    return numeric if math.isfinite(numeric) else None


def _format_score_tone_guidance(scores_dict: dict | None) -> str:
    if not scores_dict or not isinstance(scores_dict, dict):
        return ""
    overall = _coerce_finite_score(scores_dict.get("overall"))
    sub_scores = [
        value
        for value in (
            _coerce_finite_score(scores_dict.get("iaa")),
            _coerce_finite_score(scores_dict.get("iqa")),
            _coerce_finite_score(scores_dict.get("ista")),
        )
        if value is not None
    ]
    if overall is None and not sub_scores:
        return ""
    if any(score < 70 for score in sub_scores) or (overall is not None and overall < 75):
        guidance = (
            "낮은 점수 원인이 된 시각적·광학적 결함을 가감 없이 직설적으로 지적하십시오. "
            "'걸작', '완벽', '흠잡을 데 없는', '압도적' 같은 과장된 찬사는 금지합니다."
        )
    elif overall is not None and overall >= 90:
        guidance = (
            "높은 완성도를 뒷받침하는 시각적 근거를 정확히 짚어 인정하되, "
            "과잉 찬양은 피하고 미세한 마무리 개선 여지를 함께 제안하십시오."
        )
    else:
        guidance = "강점과 아쉬운 지점을 균형 있게 짚고, 점수를 끌어올릴 구체적 보완책을 중심으로 서술하십시오."
    return f"[점수 연동 어조 기준]\n- {guidance}\n\n"


def format_score_info_text(scores_dict: dict | None = None, quality_score: int | None = None) -> str:
    """Formats normalized perceptual scores into the canonical scoreboard header."""
    if scores_dict and isinstance(scores_dict, dict):
        overall = scores_dict.get("overall", quality_score)
        iaa = scores_dict.get("iaa")
        iqa = scores_dict.get("iqa")
        ista = scores_dict.get("ista")
        return (
            f"[6-Way 앙상블 비평 스코어보드]\n"
            f"- 최종 종합 평점: {overall}점 / 100점\n"
            f"- 미학 및 구도 (IAA): {iaa}점\n"
            f"- 화질 및 선명도 (IQA): {iqa}점\n"
            f"- 구조 및 질감 (ISTA): {ista}점\n\n"
        )
    if quality_score is not None:
        return f"[품질/미학 점수: {quality_score}점 / 100점]\n\n"
    return ""


def format_exif_text(metadata: dict | None) -> str:
    """Formats available EXIF metadata fields into clean text, omitting missing values."""
    if not metadata or not isinstance(metadata, dict):
        return ""
    lines: list[str] = []
    camera = _clean_text_value(metadata.get("camera_model"))
    sensor_format = _clean_text_value(metadata.get("sensor_format"))
    lens = _clean_text_value(metadata.get("lens_model"))
    focal_text = _format_focal_length_text(metadata)
    f_number = _format_numeric_value(metadata.get("f_number"))
    shutter_text = _format_shutter_speed_text(metadata.get("shutter_speed"))
    iso_value = _format_numeric_value(metadata.get("iso"))

    if camera:
        lines.append(f"- 카메라: {camera}")
    if sensor_format:
        lines.append(f"- 센서 포맷: {sensor_format}")
    if lens:
        lines.append(f"- 렌즈: {lens}")
    if focal_text:
        lines.append(f"- 초점거리: {focal_text}")
    if f_number:
        lines.append(f"- 조리개: F{f_number}")
    if shutter_text:
        lines.append(f"- 셔터스피드: {shutter_text}")
    if iso_value:
        lines.append(f"- ISO: {iso_value}")

    if not lines:
        return ""
    return "\n[EXIF 데이터]\n" + "\n".join(lines) + "\n\n"


def format_siglip_hints_text(hints: list[str] | None) -> str:
    """Formats SigLIP 2 candidate visual terms into human-readable text for VLM context."""
    if not hints:
        return ""
    joined_hints = ", ".join(hints)
    return (
        f"[SigLIP 2 시각 벡터 매칭 후보 키워드]\n"
        f"- {joined_hints}\n\n"
    )


def format_critique_document_structuring_user_prompt(
    draft_critique: str,
    metadata: dict | None = None,
) -> str:
    """Formats Gemma user prompt to polish draft critique into official document format."""
    exif_text = format_exif_text(metadata)
    return (
        f"다음은 작성된 1차 사진 비평 초안 데이터입니다:\n\n"
        f"{draft_critique}\n"
        f"{exif_text}\n"
        "[문서 편집 및 양식 정돈 지시사항 - 이모티콘 사용 금지]\n"
        "위 1차 초안의 평가 근거와 사실을 충실히 보존하여, 지침에 따라 다음 규격으로 정돈된 공식 리포트 문서를 작성하십시오:\n\n"
        "1. (스코어보드가 있는 경우) 최상단에 스코어보드 원형 그대로 보존\n"
        "2. 스코어보드 직후(없다면 최상단)에 본문 평가를 관통하는 '> 한 줄 총평: ...' 작성 (고정 문구 반복 금지, **·*·`·따옴표 없는 순수 평문)\n"
        "3. 표준 3단계 대분류 마크다운 헤더로 구성:\n"
        "   - ## 1. [시각적 미학 및 EXIF 광학 진단]\n"
        "   - ## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n"
        "   - ## 3. [현장 재촬영 및 보정 실전 기술 조언]\n"
        "4. 각 섹션은 1~2문장의 핵심 총평 문단과 세부 분석/솔루션 불릿('- ') 2~3개로 분할하고, 본문 볼드('**')는 불릿당 핵심 용어·수치 1~2개에만 절제해 사용하십시오. 누락된 EXIF는 추측하지 말고 텍스트에 이모티콘은 절대 사용하지 마십시오."
    )


def format_perceptual_critique_user_prompt(
    perceptual_anchor: str,
    scores_dict: dict | None = None,
    metadata: dict | None = None,
) -> str:
    """Formats Gemma 4 prompt to generate Korean critique grounded in UniPercept anchor."""
    score_header = format_score_info_text(scores_dict)
    tone_guidance = _format_score_tone_guidance(scores_dict)
    exif_text = format_exif_text(metadata)
    anchor_clean = perceptual_anchor.strip() if perceptual_anchor else "N/A"
    return (
        f"{score_header}"
        f"{tone_guidance}"
        f"{exif_text}"
        f"[UniPercept 지각 평가 모델의 핵심 시각 진단 (Perceptual Anchor)]\n"
        f"{anchor_clean}\n\n"
        "[심층 비평 작성 지침 - 이모티콘 사용 금지]\n"
        "위 사진 픽셀, EXIF 광학 데이터, 스코어보드 점수 및 어조 기준, 그리고 UniPercept 핵심 지각 진단(Anchor)을 종합하여 "
        "지침에 따라 스코어보드, 평문 한 줄 총평(`> 한 줄 총평: ...`, 총평 내 `**` 강조 금지), 그리고 3대 표준 섹션(## 1, ## 2, ## 3)을 갖춘 한국어 비평 리포트를 작성하십시오."
    )
