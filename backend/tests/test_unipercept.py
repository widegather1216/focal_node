import pytest
from services.unipercept_adapter import UniPerceptAdapter, get_unipercept_adapter

def test_unipercept_adapter_singleton():
    adapter1 = get_unipercept_adapter()
    adapter2 = get_unipercept_adapter()
    assert adapter1 is adapter2
    assert adapter1.model is None  # Ensures model is NOT loaded at instantiation (Lazy loading)

def test_unipercept_adapter_initial_state():
    adapter = UniPerceptAdapter()
    assert adapter.model_id == "widegather/unipercept-mirror"
    assert adapter.model is None
    assert adapter.timer_active is False

def test_adr05_scoreboard_parser_and_weighted_overall():
    from services.ai_parser import parse_scoreboard_scores
    from services.scoring import calculate_overall_vr_score

    scoreboard_text = (
        "[6-Way 앙상블 비평 스코어보드]\n"
        "- 최종 종합 평점: 86점 / 100점\n"
        "- 미학 및 구도 (IAA): 85점\n"
        "- 화질 및 선명도 (IQA): 90점\n"
        "- 구조 및 질감 (ISTA): 80점\n\n"
        "> **한 줄 총평**: 균형 잡힌 구도와 선예도가 돋보입니다."
    )
    parsed = parse_scoreboard_scores(scoreboard_text)
    assert parsed == {"overall": 86.0, "iaa": 85.0, "iqa": 90.0, "ista": 80.0}

    # Mode D (0.55 * 85 + 0.30 * 90 + 0.15 * 80) = 46.75 + 27.0 + 12.0 = 85.75 -> round = 86
    overall = calculate_overall_vr_score(85, 90, 80)
    assert overall == 86

from services.unipercept_adapter import score2aestoken, AESTHETICS_TOKEN_LIST

def test_official_score2aestoken_mapping():
    assert score2aestoken(0) == "aa"
    assert score2aestoken(25) == "az"
    assert score2aestoken(26) == "ca"
    assert score2aestoken(50) == "cy"
    assert score2aestoken(51) == "da"
    assert score2aestoken(75) == "dy"
    assert score2aestoken(76) == "ea"
    assert score2aestoken(100) == "ey"
    assert len(AESTHETICS_TOKEN_LIST) == 101

def test_full_ensemble_6way_pipeline(monkeypatch):
    import os
    adapter = UniPerceptAdapter()
    test_img = os.path.join(os.path.dirname(__file__), "fixtures", "test_scenic.jpg")
    if not os.path.exists(test_img):
        test_img = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")
    
    vr_calls = []
    def mock_compute_vr(pixel_values, desc):
        vr_calls.append(desc)
        if desc == "aesthetics":
            return 85.5
        elif desc == "quality":
            return 90.0
        elif desc == "structure and texture richness":
            return 80.0
        return 70.0

    vqa_calls = []
    def mock_chat(*args, **kwargs):
        text = ""
        for a in args:
            if isinstance(a, str):
                text = a
                break
        if not text:
            for v in kwargs.values():
                if isinstance(v, str):
                    text = v
                    break
        vqa_calls.append(text)
        return "Striking aesthetic composition with golden hour lighting, pin-sharp optical clarity, and rich surface textures."

    adapter.model = type("DummyModel", (), {"chat": mock_chat})()
    adapter.tokenizer = type("DummyTokenizer", (), {"convert_tokens_to_ids": lambda self, x: 100})()
    adapter.compute_official_vr_score = mock_compute_vr
    
    res = adapter.generate_full_ensemble_critique(test_img)
    
    # Verify 3 VR calls and 1 single-pass integrated VQA call
    assert vr_calls == ["aesthetics", "quality", "structure and texture richness"]
    assert len(vqa_calls) == 1
    assert res["scores"]["iaa"] == 85.5
    assert res["scores"]["iqa"] == 90.0
    assert res["scores"]["ista"] == 80.0
    # Overall (Mode D standard fallback: 0.55*85.5 + 0.3*90.0 + 0.15*80.0) = round(86.025) = 86
    assert res["scores"]["overall"] == 86
    assert res["quality_score"] == 86
    assert "Striking aesthetic composition" in res["critique"]
    assert "pin-sharp optical clarity" in res["critique"]
    assert "rich surface textures" in res["critique"]

def test_adr05_prompts_strict_fidelity_and_no_emoji():
    from services.ai_parser import (
        GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT,
        UNIPERCEPT_VQA_SINGLE_PASS_PROMPT,
        format_perceptual_critique_user_prompt,
    )

    assert "이모티콘" in GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT
    assert "## 1. [시각적 미학 및 EXIF 광학 진단]" in GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT
    assert "## 2. [구도 및 화질 결함과 왜곡 위치 지적]" in GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT
    assert "## 3. [현장 재촬영 및 보정 실전 기술 조언]" in GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT
    assert "Aesthetics & Composition" in UNIPERCEPT_VQA_SINGLE_PASS_PROMPT
    assert "Technical Quality & Distortions" in UNIPERCEPT_VQA_SINGLE_PASS_PROMPT
    assert "Structure & Surface Textures" in UNIPERCEPT_VQA_SINGLE_PASS_PROMPT

    scores = {"overall": 90, "iaa": 92, "iqa": 88, "ista": 91}
    user_prompt = format_perceptual_critique_user_prompt("Balanced lighting.", scores_dict=scores)
    assert "[6-Way 앙상블 비평 스코어보드]" in user_prompt
    assert "Balanced lighting." in user_prompt
    assert "이모티콘" in user_prompt


@pytest.mark.asyncio
async def test_adr05_pipeline_monotonic_progress_and_labels(monkeypatch, db_session):
    """Verify REFACTOR-08: monotonic progress (5 -> 12 -> 22 -> 32 -> 50 -> 75 -> 100) with no [1/6] regressions."""
    import os
    from contextlib import contextmanager
    import models
    import schemas
    from services.chat_service import ChatService
    from services.critique_status import critique_status_manager

    photo_id = "test_monotonic_progress_img"
    img_path = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")
    db_session.add(models.Image(
        id=photo_id, parent_dir="/test", file_path=img_path,
        file_name="test_scenic.jpg", file_size=1000, file_mtime=1.0, mime_type="image/jpeg",
    ))
    db_session.commit()

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    recorded_updates = []
    original_update = critique_status_manager.update

    def capture_update(pid, step, total_steps, message, progress, status="processing", **extra):
        if pid == photo_id:
            recorded_updates.append((step, message, progress, status))
        return original_update(pid, step, total_steps, message, progress, status=status, **extra)

    monkeypatch.setattr(critique_status_manager, "update", capture_update)

    adapter = UniPerceptAdapter()
    adapter.model = type("DummyUniModel", (), {"chat": lambda *a, **kw: "Clean composition."})()
    adapter.tokenizer = type("DummyTok", (), {"convert_tokens_to_ids": lambda self, x: 1})()
    adapter.compute_official_vr_score = lambda pixel_values, desc: 85.0
    adapter._prepare_pixel_values = lambda pil_img, photo_id=None: None
    adapter.unload_model = lambda: None

    class DummyGemma:
        active_requests = 0
        def generate_perceptual_critique(self, image_path, perceptual_anchor, scores_dict=None, metadata=None, photo_id=None):
            critique_status_manager.update(photo_id, 3, 4, "[Gemma] 지각 앵커 기반 심층 비평 작성 중...", 75)
            return "[6-Way 앙상블 비평 스코어보드]\n- 최종 종합 평점: 85점 / 100점\n- 미학 및 구도 (IAA): 85점\n- 화질 및 선명도 (IQA): 85점\n- 구조 및 질감 (ISTA): 85점\n\n좋은 사진입니다."
        def unload_model(self):
            pass

    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: adapter)
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: DummyGemma())

    result = await ChatService.generate_photo_critique(schemas.CritiqueRequest(photo_id=photo_id, engine="unipercept"))
    assert result["status"] == "completed"
    progress_values = [entry[2] for entry in recorded_updates]
    assert progress_values == sorted(progress_values), f"Non-monotonic progress detected: {recorded_updates}"
    assert progress_values[0] == 5 and progress_values[-1] == 100
    assert all("/6]" not in entry[1] for entry in recorded_updates)
    assert any("[1/3]" in entry[1] for entry in recorded_updates)


@pytest.mark.asyncio
async def test_chat_service_unipercept_pipeline_isolation(monkeypatch, db_session):
    """
    Verifies that when payload.engine == 'unipercept', generate_perceptual_critique
    is called with perceptual anchor and format_and_structure_critique is NOT called.
    """
    from contextlib import contextmanager
    from services.chat_service import ChatService
    import schemas, models

    photo_id = "test_critique_isolation_img"
    test_img = models.Image(
        id=photo_id,
        parent_dir="/test",
        file_path="/test/img.jpg",
        file_name="img.jpg",
        file_size=1000,
        file_mtime=1.0,
        mime_type="image/jpeg"
    )
    db_session.add(test_img)
    db_session.commit()

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    mock_format_called = False
    mock_perceptual_called = False

    class DummyUniPercept:
        def generate_full_ensemble_critique(self, *args, **kwargs):
            return {
                "critique": "Raw english anchor from UniPercept",
                "scores": {"overall": 88, "iaa": 90, "iqa": 85, "ista": 89},
                "quality_score": 88
            }
        def unload_model(self):
            pass

    class DummyGemma:
        def generate_perceptual_critique(self, *args, **kwargs):
            nonlocal mock_perceptual_called
            mock_perceptual_called = True
            return "Perceptual critique based on anchor"

        def format_and_structure_critique(self, *args, **kwargs):
            nonlocal mock_format_called
            mock_format_called = True
            return "Overridden by format_and_structure"

    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: DummyUniPercept())
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: DummyGemma())

    req = schemas.CritiqueRequest(photo_id=photo_id, engine="unipercept")
    result = await ChatService.generate_photo_critique(req)

    assert mock_perceptual_called is True
    assert mock_format_called is False, "format_and_structure_critique should NOT be called for unipercept engine"
    assert "6-Way 앙상블 비평 스코어보드" in result["critique"]
    assert "Perceptual critique based on anchor" in result["critique"]


def test_tc_crt_11_single_pass_perceptual_anchor():
    """
    TC-CRT-11: UniPercept single-pass perceptual anchor extraction and vocabulary breakdown prevention.
    Verifies that generate_perceptual_anchor_vqa calls inference with UNIPERCEPT_VQA_SINGLE_PASS_PROMPT
    and normalized decoding parameters (repetition_penalty=1.0, do_sample=True, temp=0.7, top_p=0.9).
    """
    import os
    from services.ai_parser import UNIPERCEPT_VQA_SINGLE_PASS_PROMPT

    adapter = UniPerceptAdapter()
    test_img = os.path.join(os.path.dirname(__file__), "fixtures", "test_scenic.jpg")
    if not os.path.exists(test_img):
        test_img = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")

    captured_prompt = None
    captured_config = None

    def mock_chat(self, tokenizer, pixel_values, prompt_text, generation_config=None):
        nonlocal captured_prompt, captured_config
        captured_prompt = prompt_text
        captured_config = generation_config
        return (
            "The photo exhibits remarkable compositional harmony with balanced leading lines drawing attention into the mountain ridge. "
            "Optical clarity is sharp across the central zone with minimal sensor grain and well-managed dynamic range. "
            "Tactile rock textures in the foreground create tangible spatial depth against the soft atmospheric background haze."
        )

    adapter.model = type("DummyModel", (), {"chat": mock_chat})()
    adapter.tokenizer = type("DummyTokenizer", (), {"convert_tokens_to_ids": lambda self, x: 100})()

    meta = {"camera_model": "Sony A7R V", "lens_model": "FE 35mm F1.4 GM", "f_number": 1.4, "iso": 100}
    scores = {"overall": 88, "iaa": 92, "iqa": 85, "ista": 86}

    anchor = adapter.generate_perceptual_anchor_vqa(test_img, metadata=meta, scores_context=scores)

    # 1. Prompt verification: contains single-pass prompt and EXIF
    assert UNIPERCEPT_VQA_SINGLE_PASS_PROMPT in captured_prompt
    assert "Sony A7R V" in captured_prompt

    # 2. Decoding parameter normalization: repetition_penalty=1.0, do_sample=True, temp=0.7, top_p=0.9
    assert captured_config is not None
    assert captured_config.get("repetition_penalty") == 1.0
    assert captured_config.get("do_sample") is True
    assert captured_config.get("temperature") == 0.7
    assert captured_config.get("top_p") == 0.9

    # 3. Clean diagnosis: around 150-200 tokens, no broken markdown tables
    assert len(anchor) > 100
    assert "compositional harmony" in anchor
    assert "Optical clarity is sharp" in anchor
    assert "Tactile rock textures" in anchor
    assert "## 1." not in anchor  # no robotic markdown table decay


def test_tc_crt_12_gemma_perceptual_critique_generation(monkeypatch):
    """
    TC-CRT-12: Gemma 4 direct perceptual critique generation grounded in perceptual anchor.
    Verifies that GemmaAdapter.generate_perceptual_critique executes with mocked VLM components,
    properly formats messages with 3 standard headers, calls tokenizer and generator,
    and prepends the scoreboard header when missing.
    """
    import os
    from unittest.mock import MagicMock
    from services.mlx_adapters import GemmaAdapter
    from services.ai_parser import (
        GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT,
        format_score_info_text
    )

    gemma = GemmaAdapter()
    monkeypatch.setattr(gemma, "_load_model_locked", lambda: None)
    gemma.model = MagicMock()

    mock_tokenizer = MagicMock()
    mock_tokenizer.apply_chat_template.return_value = "<formatted_chat_prompt>"
    mock_processor = MagicMock()
    mock_processor.tokenizer = mock_tokenizer
    gemma.processor = mock_processor

    sample_critique_body = (
        "> **한 줄 총평**: 섬세한 시선 유도와 빛 모델링이 돋보이나 주변부 광량 저하가 아쉬우며, 조리개 스톱 다운과 커브 보정 시 완성도가 격상될 작품입니다.\n\n"
        "## 1. [시각적 미학 및 EXIF 광학 진단]\n"
        "- 전경에서 원경으로 이어지는 **황금 분할** 구도가 안정적입니다.\n\n"
        "## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n"
        "- F1.4 개방으로 인한 주변부 **색수차**가 미세하게 관찰됩니다.\n\n"
        "## 3. [현장 재촬영 및 보정 실전 기술 조언]\n"
        "- 조리개를 **F2.8**로 조이고 라이트룸에서 하이라이트 롤오프를 보정하십시오."
    )
    stream_chunk = MagicMock()
    stream_chunk.text = sample_critique_body
    stream_chunk.is_draft = False
    stream_chunk.prompt_tokens = 120
    stream_chunk.prompt_tps = 420.0
    stream_chunk.generation_tokens = 80
    stream_chunk.generation_tps = 45.0

    captured_generate_calls = []

    def mock_stream_generate(model, processor, prompt=None, image=None, max_tokens=3072, verbose=False):
        captured_generate_calls.append({"prompt": prompt, "image": image})
        yield stream_chunk

    monkeypatch.setattr("mlx_vlm.stream_generate", mock_stream_generate)

    scores = {"overall": 88, "iaa": 92, "iqa": 85, "ista": 86}
    meta = {"camera_model": "Sony A7R V", "f_number": 1.4, "iso": 100}
    anchor = "Strong leading lines with sharp central clarity and tactile foreground textures."

    test_img = os.path.join(os.path.dirname(__file__), "fixtures", "test_scenic.jpg")
    if not os.path.exists(test_img):
        test_img = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")

    # Execute actual adapter method
    output = gemma.generate_perceptual_critique(
        image_path=test_img,
        metadata=meta,
        scores_dict=scores,
        perceptual_anchor=anchor
    )

    # 1. Verify tokenizer chat template was called with valid messages structure
    assert mock_tokenizer.apply_chat_template.called
    template_call_args = mock_tokenizer.apply_chat_template.call_args
    passed_messages = template_call_args[0][0]
    assert passed_messages[0]["role"] == "system"
    assert passed_messages[0]["content"] == GEMMA_PERCEPTUAL_CRITIQUE_SYSTEM_PROMPT
    user_text = passed_messages[1]["content"][1]["text"]
    assert "Sony A7R V" in user_text
    assert "Strong leading lines" in user_text
    assert "6-Way 앙상블 비평 스코어보드" in user_text

    # 2. Verify generator execution
    assert len(captured_generate_calls) == 1
    assert captured_generate_calls[0]["prompt"] == "<formatted_chat_prompt>"

    # 3. Verify output includes scoreboard header and standard critique structure
    expected_scoreboard = format_score_info_text(scores)
    assert expected_scoreboard in output
    assert "## 1. [시각적 미학 및 EXIF 광학 진단]" in output
    assert "## 2. [구도 및 화질 결함과 왜곡 위치 지적]" in output
    assert "## 3. [현장 재촬영 및 보정 실전 기술 조언]" in output
    assert "> **한 줄 총평**" in output

    # 4. Verify request counter was safely decremented
    assert gemma.active_requests == 0


@pytest.mark.asyncio
async def test_tc_crt_13_unipercept_failure_fallback_to_gemma(monkeypatch, db_session):
    """
    TC-CRT-13: UniPercept VQA error triggers graceful fallback to Gemma 4 direct critique.
    Verifies that when UniPercept VQA inference fails within generate_full_ensemble_critique,
    the exception is propagated (not silently swallowed) to _execute_unipercept_critique_pipeline,
    and ChatService seamlessly falls back to _execute_gemma_critique_pipeline.
    """
    from contextlib import contextmanager
    from services.chat_service import ChatService
    from services.unipercept_adapter import UniPerceptAdapter
    import schemas, models

    photo_id = "test_unipercept_fallback_img"
    test_img = models.Image(
        id=photo_id,
        parent_dir="/test",
        file_path="/test/fallback.jpg",
        file_name="fallback.jpg",
        file_size=1000,
        file_mtime=1.0,
        mime_type="image/jpeg"
    )
    db_session.add(test_img)
    db_session.commit()

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    # Use actual UniPerceptAdapter instance
    real_adapter = UniPerceptAdapter()
    monkeypatch.setattr(real_adapter, "_safe_load_pil_image", lambda path: None)
    monkeypatch.setattr(
        real_adapter,
        "generate_vr_scores",
        lambda *args, **kwargs: {
            "overall": 85,
            "iaa": 88,
            "iqa": 82,
            "ista": 84,
            "raw_vr_text": "Aesthetic Score: [88]\nQuality Score: [82]\nStructure Score: [84]"
        }
    )

    # VQA anchor generation raises runtime exception (simulating VQA stage failure)
    def mock_failing_vqa(*args, **kwargs):
        raise RuntimeError("UniPercept VQA forward pass memory corruption")

    monkeypatch.setattr(real_adapter, "generate_perceptual_anchor_vqa", mock_failing_vqa)
    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: real_adapter)

    # Gemma direct critique fallback
    class FallbackGemma:
        def generate_deep_critique(self, *args, **kwargs):
            return "Gemma 4 직접 심층 비평 초안"
        def format_and_structure_critique(self, text, *args, **kwargs):
            return (
                "> **한 줄 총평**: 자율 비평 폴백 결과입니다.\n\n"
                "## 1. [시각적 미학 및 EXIF 광학 진단]\n- 안정적인 구도입니다.\n\n"
                "## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n- 결함 없음.\n\n"
                "## 3. [현장 재촬영 및 보정 실전 기술 조언]\n- 현장 조작 유지."
            )

    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: FallbackGemma())

    req = schemas.CritiqueRequest(photo_id=photo_id, engine="unipercept")
    result = await ChatService.generate_photo_critique(req)

    assert result["status"] == "completed"
    assert "자율 비평 폴백 결과" in result["critique"]
    assert "## 1. [시각적 미학 및 EXIF 광학 진단]" in result["critique"]


def test_defect_03_vqa_bypasses_chat_return_dict_collision(monkeypatch):
    """
    DEFECT-03 reproduction (Case 1):
    When self.model is an InternVLChatModel (has language_model and extract_feature),
    _run_single_vqa_domain_inference must bypass self.model.chat() (which passes
    return_dict=None and triggers TypeError in transformers 5.12.1 _prefill) and directly
    invoke self.model.language_model.generate(inputs_embeds=..., attention_mask=..., ...)
    without return_dict, stripping <think>...</think> and stop tokens from the output.
    """
    import os
    import torch

    adapter = UniPerceptAdapter()
    test_img = os.path.join(os.path.dirname(__file__), "fixtures", "test_scenic.jpg")
    if not os.path.exists(test_img):
        test_img = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")

    captured_gen_kwargs = {}

    class DummyLanguageModel:
        def get_input_embeddings(self):
            return lambda ids: torch.zeros((ids.shape[0], ids.shape[1], 16), dtype=torch.float32)

        def generate(self, **kwargs):
            if "return_dict" in kwargs:
                raise TypeError("Qwen2ForCausalLM.forward() got multiple values for keyword argument 'return_dict'")
            captured_gen_kwargs.update(kwargs)
            return torch.tensor([[1, 2, 3]])

    class DummyInternVLModel:
        num_image_token = 4

        def __init__(self):
            self.language_model = DummyLanguageModel()
            self.img_context_token_id = None

        def extract_feature(self, pixel_values):
            return torch.ones((1, 4, 16), dtype=torch.float32)

        def chat(self, *args, **kwargs):
            raise TypeError("Qwen2ForCausalLM.forward() got multiple values for keyword argument 'return_dict'")

    class DummyTokenizer:
        def convert_tokens_to_ids(self, token):
            return 99 if token == "<IMG_CONTEXT>" else 151645

        def __call__(self, query, return_tensors="pt"):
            # 2 prefix tokens + 4 IMG_CONTEXT (99) + 2 suffix tokens
            return {
                "input_ids": torch.tensor([[10, 11, 99, 99, 99, 99, 12, 13]]),
                "attention_mask": torch.ones((1, 8), dtype=torch.long),
            }

        def batch_decode(self, output_ids, skip_special_tokens=True):
            return ["<think>internal reasoning</think>\nBalanced composition with sharp central clarity and rich rock textures.<|im_end|> trailing"]

    adapter.device = "cpu"
    adapter.torch_dtype = torch.float32
    adapter.model = DummyInternVLModel()
    adapter.tokenizer = DummyTokenizer()
    monkeypatch.setattr(adapter, "_prepare_pixel_values", lambda pil_img, **kw: torch.zeros((1, 3, 448, 448)))

    anchor = adapter.generate_perceptual_anchor_vqa(
        test_img,
        metadata={"camera_model": "Sony A7R V", "f_number": 2.8, "iso": 100},
        scores_context={"overall": 88, "iaa": 90, "iqa": 85, "ista": 86},
    )

    assert "return_dict" not in captured_gen_kwargs
    assert "inputs_embeds" in captured_gen_kwargs
    assert "attention_mask" in captured_gen_kwargs
    assert captured_gen_kwargs.get("use_cache") is True
    assert captured_gen_kwargs.get("repetition_penalty") == 1.0
    assert captured_gen_kwargs.get("do_sample") is True
    assert "<think>" not in anchor
    assert "<|im_end|>" not in anchor
    assert anchor == "Balanced composition with sharp central clarity and rich rock textures."


@pytest.mark.asyncio
async def test_defect_03_vqa_exception_propagates_for_gemma_fallback(monkeypatch, db_session):
    """
    DEFECT-03 reproduction (Case 2):
    When VQA inference fails inside generate_perceptual_anchor_vqa, the exception must
    NOT be swallowed into 'Perceptual analysis error: ...'; it must propagate so that
    ChatService falls back to Gemma 4 direct critique and never saves an error string to critique_en.
    """
    import os
    from contextlib import contextmanager
    from services.chat_service import ChatService
    import schemas, models

    photo_id = "test_defect_03_vqa_fallback_img"
    test_img_path = os.path.join(os.path.dirname(__file__), "fixtures", "test_scenic.jpg")
    if not os.path.exists(test_img_path):
        test_img_path = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")

    test_img = models.Image(
        id=photo_id,
        parent_dir=os.path.dirname(test_img_path),
        file_path=test_img_path,
        file_name="test_scenic.jpg",
        file_size=1000,
        file_mtime=1.0,
        mime_type="image/jpeg",
    )
    db_session.add(test_img)
    db_session.commit()

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    adapter = UniPerceptAdapter()
    adapter.model = type(
        "FailingVqaModel",
        (),
        {"chat": lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("Simulated VQA TypeError"))},
    )()
    adapter.tokenizer = type("DummyTokenizer", (), {"convert_tokens_to_ids": lambda self, x: 100})()
    monkeypatch.setattr(adapter, "compute_official_vr_score", lambda pv, desc, **kw: 85.0)
    monkeypatch.setattr(adapter, "_prepare_pixel_values", lambda pil_img, **kw: None)

    # 1. Direct call to generate_perceptual_anchor_vqa must raise RuntimeError
    with pytest.raises(RuntimeError, match="Simulated VQA TypeError"):
        adapter.generate_perceptual_anchor_vqa(test_img_path)

    # Restore model after unload for full ChatService fallback verification
    adapter.model = type(
        "FailingVqaModel",
        (),
        {"chat": lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("Simulated VQA TypeError"))},
    )()

    class FallbackGemma:
        def generate_deep_critique(self, *args, **kwargs):
            return "Gemma 4 자율 폴백 비평"

        def format_and_structure_critique(self, text, *args, **kwargs):
            return (
                "> **한 줄 총평**: VQA 예외 전파에 따른 자율 비평 폴백입니다.\n\n"
                "## 1. [시각적 미학 및 EXIF 광학 진단]\n- 구도 양호.\n\n"
                "## 2. [구도 및 화질 결함과 왜곡 위치 지적]\n- 결함 없음.\n\n"
                "## 3. [현장 재촬영 및 보정 실전 기술 조언]\n- 현행 유지."
            )

    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: adapter)
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: FallbackGemma())

    req = schemas.CritiqueRequest(photo_id=photo_id, engine="unipercept")
    result = await ChatService.generate_photo_critique(req)

    assert result["status"] == "completed"
    assert "VQA 예외 전파에 따른 자율 비평 폴백입니다" in result["critique"]
    assert result["critique_en"] is None


def test_defect_03_load_model_locked_calls_eval(monkeypatch):
    """
    DEFECT-03 reproduction (Case 3):
    Verifies that _load_model_locked() explicitly calls .eval() on the loaded model.
    """
    import transformers

    adapter = UniPerceptAdapter()
    eval_called = False

    class FakePretrainedModel:
        def to(self, device):
            return self

        def eval(self):
            nonlocal eval_called
            eval_called = True
            return self

    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", lambda *a, **kw: FakePretrainedModel())
    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoProcessor, "from_pretrained", lambda *a, **kw: object())

    adapter.load_model()
    assert eval_called is True, "_load_model_locked() did not call self.model.eval()!"
    adapter.unload_model()


def test_defect_08_load_unipercept_components_raises_when_tokenizer_missing(monkeypatch):
    """
    DEFECT-08 / TC-CRT-20 (Red/Green):
    Missing or failing AutoTokenizer must raise RuntimeError immediately without
    silently returning tokenizer=None or allocating the 28GB AutoModel.
    """
    import transformers
    from services.unipercept_runtime import load_unipercept_components

    model_load_calls = []
    monkeypatch.setattr(
        transformers.AutoTokenizer,
        "from_pretrained",
        lambda *a, **kw: (_ for _ in ()).throw(OSError("Missing tokenizer.json")),
    )
    monkeypatch.setattr(
        transformers.AutoProcessor,
        "from_pretrained",
        lambda *a, **kw: None,
    )
    class DummyModel:
        def to(self, device):
            return self

        def eval(self):
            return self

    monkeypatch.setattr(
        transformers.AutoModel,
        "from_pretrained",
        lambda *a, **kw: model_load_calls.append(1) or DummyModel(),
    )

    with pytest.raises(RuntimeError, match="tokenizer"):
        load_unipercept_components("widegather/unipercept-mirror", "cpu", None, False)

    assert model_load_calls == [], "AutoModel must not be allocated when AutoTokenizer fails"


def test_defect_08_compute_official_vr_score_raises_when_model_or_tokenizer_missing():
    """
    DEFECT-08 / TC-CRT-20 (Red/Green):
    compute_official_vr_score must raise RuntimeError instead of returning fake 70.0
    when model or tokenizer is missing.
    """
    adapter = UniPerceptAdapter()
    adapter.model = None
    adapter.tokenizer = None

    with pytest.raises(RuntimeError):
        adapter.compute_official_vr_score(None, "aesthetics")

    adapter.model = object()
    adapter.tokenizer = None

    with pytest.raises(RuntimeError):
        adapter.compute_official_vr_score(None, "aesthetics")


def test_defect_08_vr_domain_failure_thresholds_and_partial_fallback(monkeypatch):
    """
    DEFECT-08 / TC-CRT-20 (Red/Green):
    - 2/3 or 3/3 VR domain failures must raise RuntimeError (aborting immediately on 2nd failure).
    - 1/3 single-domain exception may still fall back to 70.0 while preserving the 2 real scores.
    """
    import os

    test_img = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")
    adapter = UniPerceptAdapter()
    adapter.model = type("DummyModel", (), {"chat": lambda *a, **kw: "ok"})()
    adapter.tokenizer = object()
    monkeypatch.setattr(adapter, "_prepare_pixel_values", lambda pil_img, **kw: None)

    # Case 1: 3/3 failure (e.g. tokenizer broken / model error) -> fails fast at 2nd domain
    calls_all_fail = []

    def fail_all(pv, desc, **kw):
        calls_all_fail.append(desc)
        raise RuntimeError(f"VR failure in {desc}")

    monkeypatch.setattr(adapter, "compute_official_vr_score", fail_all)
    with pytest.raises(RuntimeError, match="VR scoring failed"):
        adapter.generate_vr_scores(test_img)
    assert len(calls_all_fail) == 2

    # Case 2: 2/3 failure -> raises RuntimeError
    def fail_two(pv, desc, **kw):
        if desc in ("aesthetics", "quality"):
            raise RuntimeError(f"VR failure in {desc}")
        return 84.0

    monkeypatch.setattr(adapter, "compute_official_vr_score", fail_two)
    with pytest.raises(RuntimeError, match="VR scoring failed"):
        adapter.generate_vr_scores(test_img)

    # Case 3: 1/3 partial failure -> preserves 2 real scores with 70.0 for the failed domain
    def fail_one(pv, desc, **kw):
        if desc == "quality":
            raise RuntimeError("Transient IQA failure")
        return 90.0 if desc == "aesthetics" else 80.0

    monkeypatch.setattr(adapter, "compute_official_vr_score", fail_one)
    partial_res = adapter.generate_vr_scores(test_img)
    assert partial_res["iaa"] == 90.0
    assert partial_res["iqa"] == 70.0
    assert partial_res["ista"] == 80.0


def test_defect_08_non_finite_vr_scores_rejected_without_nan_crash(monkeypatch):
    """
    DEFECT-08 / TC-CRT-20 (Red/Green):
    NaN, Inf, -Inf, or bool/None VR scores must raise RuntimeError (NonFiniteScoreError,
    never ValueError that ChatService maps to 404) instead of crashing with
    'cannot convert float NaN to integer' or falling back to 70.0.
    """
    import os
    import torch

    test_img = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")
    adapter = UniPerceptAdapter()
    adapter.model = type("DummyModel", (), {"chat": lambda *a, **kw: "ok"})()
    adapter.tokenizer = object()
    monkeypatch.setattr(adapter, "_prepare_pixel_values", lambda pil_img, **kw: None)

    for bad_val in (float("nan"), float("inf"), float("-inf"), True, None):
        monkeypatch.setattr(
            adapter,
            "compute_official_vr_score",
            lambda pv, desc, val=bad_val, **kw: val if desc == "aesthetics" else 85.0,
        )
        with pytest.raises(RuntimeError) as exc_info:
            adapter.generate_vr_scores(test_img)
        assert not isinstance(exc_info.value, ValueError)

    # Also verify real compute_official_vr_score clears MPS cache when _compute_expected_vr_score produces NaN
    real_adapter = UniPerceptAdapter()
    clear_calls = []
    monkeypatch.setattr("services.unipercept_adapter.clear_mps_cache", lambda synchronize=False: clear_calls.append(synchronize))
    monkeypatch.setattr(real_adapter, "_resolve_conversation_template", lambda model: None)
    monkeypatch.setattr(real_adapter, "_build_vr_score_query", lambda desc, tpl, model, np: "q")
    monkeypatch.setattr(real_adapter, "_inject_visual_embeddings", lambda ids, pv: torch.zeros((1, 2, 4)))
    monkeypatch.setattr(real_adapter, "_compute_expected_vr_score", lambda logits: float("nan"))
    real_adapter.device = "cpu"
    real_adapter.tokenizer = type(
        "MockTok",
        (),
        {"__call__": lambda self, q, return_tensors="pt": {"input_ids": torch.ones((1, 2), dtype=torch.long), "attention_mask": torch.ones((1, 2), dtype=torch.long)}},
    )()
    real_adapter.model = type(
        "MockLMWrapper",
        (),
        {"language_model": lambda self=None, **kw: type("Out", (), {"logits": torch.zeros((1, 2, 10))})()},
    )()

    with pytest.raises(RuntimeError) as exc_info:
        real_adapter.compute_official_vr_score(torch.zeros((1, 3, 448, 448)), "aesthetics")
    assert not isinstance(exc_info.value, ValueError)
    assert len(clear_calls) >= 1


@pytest.mark.asyncio
async def test_defect_08_missing_tokenizer_triggers_gemma_fallback_and_blocks_fake_70(monkeypatch, db_session):
    """
    DEFECT-08 / TC-CRT-20 (Red/Green):
    When UniPercept runs with tokenizer=None, VR scoring must raise RuntimeError so
    ChatService autonomously falls back to Gemma 4 instead of storing fake 70/70/70/70.
    """
    import os
    from contextlib import contextmanager
    import models
    import schemas
    from services.chat_service import ChatService

    photo_id = "test_defect_08_fallback_img"
    test_img_path = os.path.abspath("backend/tests/fixtures/test_scenic.jpg")
    db_session.add(
        models.Image(
            id=photo_id,
            parent_dir=os.path.dirname(test_img_path),
            file_path=test_img_path,
            file_name="test_scenic.jpg",
            file_size=1000,
            file_mtime=1.0,
            mime_type="image/jpeg",
        )
    )
    db_session.commit()

    @contextmanager
    def mock_session_scope():
        yield db_session

    monkeypatch.setattr("services.chat_service.SessionLocal", mock_session_scope)

    adapter = UniPerceptAdapter()
    adapter.model = type("BrokenUniModel", (), {"chat": lambda *a, **kw: "Dummy VQA anchor"})()
    adapter.tokenizer = None
    monkeypatch.setattr(adapter, "_prepare_pixel_values", lambda pil_img, **kw: None)

    class FallbackGemma:
        def generate_perceptual_critique(self, *args, **kwargs):
            return "Fake 70 perceptual critique should NOT be called"

        def generate_deep_critique(self, *args, **kwargs):
            return "Gemma 4 자율 폴백 비평"

        def format_and_structure_critique(self, text, *args, **kwargs):
            return (
                "> **한 줄 총평**: VR 실패에 따른 Gemma 4 자율 폴백 비평입니다.\n\n"
                "## 1. [시각적 미학 및 EXIF 광학 진단]\n- 안정적인 구도입니다."
            )

    monkeypatch.setattr("services.unipercept_adapter.get_unipercept_adapter", lambda: adapter)
    monkeypatch.setattr("services.chat_service.get_gemma_adapter", lambda: FallbackGemma())

    result = await ChatService.generate_photo_critique(schemas.CritiqueRequest(photo_id=photo_id, engine="unipercept"))
    assert result["status"] == "completed"
    assert "Gemma 4 자율 폴백" in result["critique"]
    assert result["overall_score"] is None
    assert result["iaa_score"] is None
    assert result["iqa_score"] is None
    assert result["ista_score"] is None

    ai = db_session.query(models.AIAnalysis).filter(models.AIAnalysis.image_id == photo_id).first()
    assert ai is not None
    assert ai.overall_score is None
    assert ai.iaa_score is None


def test_defect_09_uncached_unipercept_does_not_force_local_files_only_when_hf_cache_exists(monkeypatch, tmp_path):
    """
    DEFECT-09 / TC-CRT-21 (Red -> Green):
    When ~/.cache/huggingface/hub exists (e.g., SigLIP/Gemma cached) but UniPercept itself
    has no cached snapshot, load_unipercept_components must NOT force local_files_only=True.
    """
    import huggingface_hub.constants
    import transformers
    from services.unipercept_runtime import load_unipercept_components

    hf_hub = tmp_path / ".cache" / "huggingface" / "hub"
    (hf_hub / "models--google--siglip2-base-patch16-224" / "snapshots" / "rev1").mkdir(parents=True)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setattr(huggingface_hub.constants, "HF_HUB_CACHE", str(hf_hub))

    recorded_calls = []

    class DummyModel:
        def to(self, device):
            return self

        def eval(self):
            return self

    def fake_from_pretrained(component_name):
        def _loader(model_id, *args, **kwargs):
            recorded_calls.append((component_name, model_id, dict(kwargs)))
            if kwargs.get("local_files_only"):
                raise OSError(f"LocalEntryNotFoundError: {model_id} missing from local cache")
            return DummyModel() if component_name == "AutoModel" else object()

        return _loader

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", fake_from_pretrained("AutoTokenizer"))
    monkeypatch.setattr(transformers.AutoProcessor, "from_pretrained", fake_from_pretrained("AutoProcessor"))
    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", fake_from_pretrained("AutoModel"))

    model, tokenizer, processor, _ = load_unipercept_components("widegather/unipercept-mirror", "cpu", None, False)
    assert model is not None
    assert tokenizer is not None
    assert processor is not None
    assert [name for name, _, _ in recorded_calls] == ["AutoTokenizer", "AutoProcessor", "AutoModel"]
    assert all(not kwargs.get("local_files_only") for _, _, kwargs in recorded_calls)


def test_defect_09_cached_snapshot_uses_local_files_only_and_retries_on_incomplete_cache(monkeypatch, tmp_path):
    """
    DEFECT-09 / TC-CRT-21 (Red -> Green):
    - Complete snapshot cache uses local_files_only=True offline.
    - Incomplete snapshot cache (config.json exists, tokenizer or weights missing) falls back
      from local_files_only=True to remote download for remote repo IDs.
    - _CACHED_NO_EXIST sentinel must NOT be treated as a cached snapshot.
    - Local directory paths (is_local_path=True) never retry remote download.
    """
    import huggingface_hub.constants
    import transformers
    from services.unipercept_runtime import load_unipercept_components

    hf_hub = tmp_path / ".cache" / "huggingface" / "hub"
    repo_cache = hf_hub / "models--widegather--unipercept-mirror"
    (repo_cache / "refs").mkdir(parents=True)
    (repo_cache / "refs" / "main").write_text("sha_test_1")
    snapshot_dir = repo_cache / "snapshots" / "sha_test_1"
    snapshot_dir.mkdir(parents=True)
    (snapshot_dir / "config.json").write_text("{}")

    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setattr(huggingface_hub.constants, "HF_HUB_CACHE", str(hf_hub))

    class DummyModel:
        def to(self, device):
            return self

        def eval(self):
            return self

    # 1. Complete local snapshot -> local_files_only=True succeeds without remote calls
    offline_calls = []
    monkeypatch.setattr(
        transformers.AutoTokenizer,
        "from_pretrained",
        lambda m, *a, **kw: offline_calls.append(("tok", kw.get("local_files_only"))) or object(),
    )
    monkeypatch.setattr(
        transformers.AutoProcessor,
        "from_pretrained",
        lambda m, *a, **kw: offline_calls.append(("proc", kw.get("local_files_only"))) or object(),
    )
    monkeypatch.setattr(
        transformers.AutoModel,
        "from_pretrained",
        lambda m, *a, **kw: offline_calls.append(("model", kw.get("local_files_only"))) or DummyModel(),
    )

    load_unipercept_components("widegather/unipercept-mirror", "cpu", None, False)
    assert offline_calls == [("tok", True), ("proc", True), ("model", True)]

    # 2. Incomplete cache: config.json present, weights missing locally -> retries remote download
    incomplete_calls = []

    def incomplete_model_loader(model_id, *args, **kwargs):
        incomplete_calls.append(bool(kwargs.get("local_files_only")))
        if kwargs.get("local_files_only"):
            raise OSError("Missing model.safetensors in local cache")
        return DummyModel()

    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", incomplete_model_loader)
    model, _, _, _ = load_unipercept_components("widegather/unipercept-mirror", "cpu", None, False)
    assert model is not None
    # Primary + fallback tried with local_files_only=True, then retried with local_files_only=False
    assert incomplete_calls == [True, True, False]

    # 3. Incomplete cache: config.json present, tokenizer missing locally -> retries remote download
    tok_retry_calls = []

    def incomplete_tok_loader(model_id, *args, **kwargs):
        tok_retry_calls.append(bool(kwargs.get("local_files_only")))
        if kwargs.get("local_files_only"):
            raise OSError("Missing tokenizer.json in local cache")
        return object()

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", incomplete_tok_loader)
    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", lambda *a, **kw: DummyModel())
    _, tok, _, _ = load_unipercept_components("widegather/unipercept-mirror", "cpu", None, False)
    assert tok is not None
    assert tok_retry_calls == [True, False]

    # 4. Local directory path (is_local_path=True) must NOT retry with remote download
    local_only_calls = []

    def fail_local_tokenizer(model_id, *args, **kwargs):
        local_only_calls.append(bool(kwargs.get("local_files_only")))
        raise OSError("Bad local dir")

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", fail_local_tokenizer)
    with pytest.raises(RuntimeError, match="tokenizer"):
        load_unipercept_components("/tmp/nonexistent_local_dir", "cpu", None, True)
    assert local_only_calls == [True]

    # 5. _CACHED_NO_EXIST sentinel must NOT trigger local_files_only=True
    (snapshot_dir / "config.json").unlink()
    no_exist_dir = repo_cache / ".no_exist" / "sha_test_1"
    no_exist_dir.mkdir(parents=True)
    (no_exist_dir / "config.json").write_text("")

    no_exist_calls = []

    def record_no_exist_tokenizer(model_id, *args, **kwargs):
        no_exist_calls.append(bool(kwargs.get("local_files_only")))
        return object()

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", record_no_exist_tokenizer)
    load_unipercept_components("widegather/unipercept-mirror", "cpu", None, False)
    assert no_exist_calls == [False]


def test_refactor_11_fallback_uses_low_cpu_mem_usage_and_conv_template_respects_hf_hub_cache(monkeypatch, tmp_path):
    """
    REFACTOR-11 (Red -> Green):
    - Fallback float32 AutoModel.from_pretrained must include low_cpu_mem_usage=True.
    - resolve_conversation_template must honor HF_HUB_CACHE / HF_HOME instead of hardcoded ~/.cache/huggingface/hub.
    """
    import builtins
    import sys
    import transformers
    from services.unipercept_runtime import load_unipercept_components, resolve_conversation_template

    recorded_kwargs = []

    class DummyModel:
        def to(self, device):
            return self

        def eval(self):
            return self

    def fake_model_loader(model_id, *args, **kwargs):
        recorded_kwargs.append(dict(kwargs))
        if len(recorded_kwargs) == 1:
            raise OSError("Primary bfloat16 load failed")
        return DummyModel()

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoProcessor, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", fake_model_loader)
    monkeypatch.setattr("services.unipercept_runtime._has_cached_model_snapshot", lambda *a: False)

    load_unipercept_components("widegather/unipercept-mirror", "cpu", "bfloat16", False)
    assert len(recorded_kwargs) == 2
    assert recorded_kwargs[0].get("low_cpu_mem_usage") is True
    assert recorded_kwargs[1].get("low_cpu_mem_usage") is True

    # Redirect HOME to an empty dir so ~/.cache fallback would fail, and point HF_HUB_CACHE to tmp_path
    empty_home = tmp_path / "empty_home"
    empty_home.mkdir()
    monkeypatch.setenv("HOME", str(empty_home))

    custom_hub = tmp_path / "custom_hf_hub"
    snapshot_dir = custom_hub / "models--widegather--unipercept-mirror" / "snapshots" / "rev1"
    snapshot_dir.mkdir(parents=True)
    (snapshot_dir / "conversation.py").write_text(
        "def get_conv_template(name):\n    return {'template_name': name, 'source': 'hf_hub_cache'}\n"
    )
    monkeypatch.setenv("HF_HUB_CACHE", str(custom_hub))

    orig_import = builtins.__import__

    def block_transformers_modules(name, globals=None, locals=None, fromlist=(), level=0):
        if name.startswith("transformers_modules"):
            raise ImportError("Simulated missing transformers_modules")
        return orig_import(name, globals, locals, fromlist, level)

    monkeypatch.setattr(builtins, "__import__", block_transformers_modules)
    sys.modules.pop("transformers_modules.widegather.unipercept_hyphen_mirror.conversation", None)

    dummy_cfg_model = type("CfgModel", (), {"config": type("Cfg", (), {"template": "internvl2_5"})()})()
    resolved_tpl = resolve_conversation_template(dummy_cfg_model)
    assert resolved_tpl == {"template_name": "internvl2_5", "source": "hf_hub_cache"}

    # Also verify HF_HOME fallback when HF_HUB_CACHE is unset
    monkeypatch.delenv("HF_HUB_CACHE", raising=False)
    custom_hf_home = tmp_path / "custom_hf_home"
    home_snapshot = custom_hf_home / "hub" / "models--widegather--unipercept-mirror" / "snapshots" / "rev2"
    home_snapshot.mkdir(parents=True)
    (home_snapshot / "conversation.py").write_text(
        "def get_conv_template(name):\n    return {'template_name': name, 'source': 'hf_home'}\n"
    )
    monkeypatch.setenv("HF_HOME", str(custom_hf_home))

    resolved_home_tpl = resolve_conversation_template(dummy_cfg_model)
    assert resolved_home_tpl == {"template_name": "internvl2_5", "source": "hf_home"}


def test_refactor_14_unipercept_input_validation_enforces_file_check_even_with_chat_model(tmp_path):
    """
    REFACTOR-14: _validate_vr_inputs and _validate_vqa_inputs must raise FileNotFoundError
    for nonexistent paths even when self.model has .chat, and ignore dead _mock_vqa_mode.
    """
    adapter = UniPerceptAdapter()
    adapter._mock_vqa_mode = True
    with pytest.raises(RuntimeError, match="not loaded for VQA"):
        adapter._validate_vqa_inputs(str(tmp_path / "missing.jpg"), pil_img=None)

    adapter.model = type("ChatModel", (), {"chat": lambda *a, **kw: "ok"})()
    missing_path = str(tmp_path / "does_not_exist.jpg")
    with pytest.raises(FileNotFoundError, match="Image not found"):
        adapter._validate_vr_inputs(missing_path, pil_img=None)
    with pytest.raises(FileNotFoundError, match="Image not found"):
        adapter._validate_vqa_inputs(missing_path, pil_img=None)


def test_defect_18_load_unipercept_releases_failed_models_outside_except_before_fallback(monkeypatch):
    """
    DEFECT-18 / TC-CRT-47 (Red -> Green):
    When primary (bfloat16) or local-snapshot fallback (float32) model loads fail,
    failed model instances must NOT remain pinned by except frame tracebacks/__context__
    when subsequent fallback/remote loads execute.
    """
    import gc
    import weakref
    import transformers
    import services.unipercept_runtime as runtime_mod

    created_refs = []
    alive_at_stage_start = []
    mps_sync_calls = []

    class TrackedModel:
        def __init__(self, label: str, fail_on_to: bool = True):
            self.label = label
            self.fail_on_to = fail_on_to
            self.self_cycle = self  # Simulate nn.Module reference cycle

        def to(self, device):
            if self.fail_on_to:
                raise RuntimeError(f"MPS OOM in {self.label}")
            return self

        def eval(self):
            return self

    stage_labels = ["local_bfloat16", "local_float32", "remote_bfloat16", "remote_float32"]

    def fake_from_pretrained(model_id, *args, **kwargs):
        gc.collect()
        stage_idx = len(created_refs)
        alive_at_stage_start.append((stage_labels[stage_idx], [ref() is not None for ref in created_refs]))
        should_fail = stage_idx < 3
        model_obj = TrackedModel(stage_labels[stage_idx], fail_on_to=should_fail)
        created_refs.append(weakref.ref(model_obj))
        return model_obj

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoProcessor, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", fake_from_pretrained)
    monkeypatch.setattr(runtime_mod, "_has_cached_model_snapshot", lambda *a: True)
    monkeypatch.setattr(
        "services.base_model.clear_mps_cache",
        lambda synchronize=False: mps_sync_calls.append(synchronize) or True,
    )
    monkeypatch.setattr(
        runtime_mod,
        "clear_mps_cache",
        lambda synchronize=False: mps_sync_calls.append(synchronize) or True,
        raising=False,
    )

    loaded_model, _, _, _ = runtime_mod.load_unipercept_components(
        "widegather/unipercept-mirror", "cpu", "bfloat16", False
    )
    assert loaded_model.label == "remote_float32"
    assert alive_at_stage_start == [
        ("local_bfloat16", []),
        ("local_float32", [False]),
        ("remote_bfloat16", [False, False]),
        ("remote_float32", [False, False, False]),
    ]
    assert True in mps_sync_calls


@pytest.mark.asyncio
async def test_defect_18_chat_pipeline_releases_failed_unipercept_model_before_gemma_fallback(monkeypatch, tmp_path):
    """
    DEFECT-18 / TC-CRT-47 (Red -> Green):
    When _run_unipercept_stage fails with a failed model/tensor in traceback frames,
    _execute_unipercept_critique_pipeline must exit the except block, clear frames,
    gc.collect() + synchronize MPS under GPU_LOCK, and only then invoke Gemma 4 fallback.
    """
    import gc
    import weakref
    import services.chat_service as chat_mod
    from services.critique_status import CritiqueCancelledException, critique_status_manager

    class PinObject:
        def __init__(self, tag: str):
            self.tag = tag
            self.cycle = self

    pinned_refs = []
    alive_during_gemma = []
    mps_sync_before_gemma = []

    async def failing_unipercept_stage(file_path, meta_data, photo_id, run_id=None):
        failed_model = PinObject("failed_uni_model")
        failed_vit = PinObject("failed_vit_embeds")
        pinned_refs.extend([weakref.ref(failed_model), weakref.ref(failed_vit)])
        raise RuntimeError("UniPercept VQA crashed mid-inference")

    async def spy_gemma_pipeline(file_path, meta_data, photo_id, run_id=None):
        gc.collect()
        alive_during_gemma.extend(ref() is not None for ref in pinned_refs)
        return "Gemma 4 fallback critique", None, None

    monkeypatch.setattr(chat_mod, "_run_unipercept_stage", failing_unipercept_stage)
    monkeypatch.setattr(chat_mod, "_execute_gemma_critique_pipeline", spy_gemma_pipeline)
    monkeypatch.setattr(
        chat_mod,
        "clear_mps_cache",
        lambda synchronize=False: mps_sync_before_gemma.append(synchronize) or True,
    )

    outcome = {"engine_used": "unipercept"}
    critique_text, _, _ = await chat_mod._execute_unipercept_critique_pipeline(
        str(tmp_path / "img.jpg"), {}, "defect_18_chat_photo", run_id=None, engine_outcome=outcome
    )
    assert critique_text == "Gemma 4 fallback critique"
    assert outcome["engine_used"] == "gemma4"
    assert alive_during_gemma == [False, False]
    assert mps_sync_before_gemma == [True]

    # Cancellation must still propagate immediately without Gemma fallback
    async def cancelled_unipercept_stage(file_path, meta_data, photo_id, run_id=None):
        raise CritiqueCancelledException("cancelled")

    monkeypatch.setattr(chat_mod, "_run_unipercept_stage", cancelled_unipercept_stage)
    with pytest.raises(CritiqueCancelledException):
        await chat_mod._execute_unipercept_critique_pipeline(
            str(tmp_path / "img.jpg"), {}, "defect_18_chat_cancel", run_id=critique_status_manager.reset("defect_18_chat_cancel")
        )


def test_defect_18_adapter_finally_releases_vit_embeds_and_pixel_values_before_unload(monkeypatch, tmp_path):
    """
    DEFECT-18 / TC-CRT-47 (Red -> Green):
    generate_full_ensemble_critique, generate_vr_scores, and generate_perceptual_anchor_vqa
    must drop caller-frame references to pixel_values/vit_embeds BEFORE clear_mps_cache and
    unload_model() execute in finally (both on success and on exception).
    """
    import gc
    import weakref
    from PIL import Image
    import services.unipercept_adapter as uni_mod

    img_file = tmp_path / "sample.jpg"
    Image.new("RGB", (16, 16)).save(str(img_file), format="JPEG")

    class TrackedTensor:
        def __init__(self, label: str):
            self.label = label
            self.cycle = self

    def make_adapter():
        adapter = UniPerceptAdapter()
        adapter.device = "cpu"
        adapter.model = type("StubModel", (), {"extract_feature": lambda self, pv: TrackedTensor("vit_embeds")})()
        adapter.tokenizer = object()
        monkeypatch.setattr(
            adapter,
            "_load_model_locked",
            lambda **kw: setattr(adapter, "model", type("StubModel", (), {})())
            or setattr(adapter, "tokenizer", object()),
        )
        return adapter

    # 1. generate_full_ensemble_critique on error mid-pipeline
    adapter1 = make_adapter()
    refs_ensemble = {}
    alive_at_unload = []
    alive_at_mps_clear = []

    def make_pv(pil_img, **kw):
        pv = TrackedTensor("ensemble_pv")
        refs_ensemble["pv"] = weakref.ref(pv)
        return pv

    def make_vit(pv, **kw):
        vit = TrackedTensor("ensemble_vit")
        refs_ensemble["vit"] = weakref.ref(vit)
        return vit

    monkeypatch.setattr(adapter1, "_safe_prepare_pixel_values", make_pv)
    monkeypatch.setattr(adapter1, "_extract_shared_visual_embeddings", make_vit)

    def fail_during_vqa(*args, **kwargs):
        raise RuntimeError("VQA inference failed")

    monkeypatch.setattr(adapter1, "generate_vr_scores", lambda *a, **kw: {"overall": 80, "iaa": 80, "iqa": 80, "ista": 80})
    monkeypatch.setattr(adapter1, "generate_perceptual_anchor_vqa", fail_during_vqa)

    orig_unload = adapter1.unload_model

    def spy_unload():
        gc.collect()
        alive_at_unload.append((refs_ensemble["pv"]() is not None, refs_ensemble["vit"]() is not None))
        return orig_unload()

    def spy_clear_ensemble_mps(synchronize=False):
        gc.collect()
        alive_at_mps_clear.append((refs_ensemble["pv"]() is not None, refs_ensemble["vit"]() is not None))
        return True

    monkeypatch.setattr(adapter1, "unload_model", spy_unload)
    monkeypatch.setattr(uni_mod, "clear_mps_cache", spy_clear_ensemble_mps)

    with pytest.raises(RuntimeError, match="VQA inference failed"):
        adapter1.generate_full_ensemble_critique(str(img_file))

    assert alive_at_unload == [(False, False)], f"Refs alive at unload_model(): {alive_at_unload}"
    assert alive_at_mps_clear and all(entry == (False, False) for entry in alive_at_mps_clear), (
        f"Refs alive at clear_mps_cache(): {alive_at_mps_clear}"
    )

    # 1b. generate_full_ensemble_critique on SUCCESS also releases pv/vit before unload while preserving pil_img in result
    alive_at_unload.clear()
    alive_at_mps_clear.clear()
    monkeypatch.setattr(
        adapter1,
        "generate_perceptual_anchor_vqa",
        lambda *a, **kw: "Sharp framing and natural light.",
    )
    success_res = adapter1.generate_full_ensemble_critique(str(img_file))
    assert success_res["pil_img"] is not None
    assert alive_at_unload == [(False, False)]
    assert alive_at_mps_clear and all(entry == (False, False) for entry in alive_at_mps_clear)

    # 2. generate_vr_scores standalone (creates its own pixel_values) on error
    adapter2 = make_adapter()
    vr_pv_ref = []
    vr_alive_at_clear = []

    def make_vr_pv(pil_img, **kw):
        pv = TrackedTensor("vr_pv")
        vr_pv_ref.append(weakref.ref(pv))
        return pv

    def spy_clear_vr_mps(synchronize=False):
        gc.collect()
        vr_alive_at_clear.append(vr_pv_ref[0]() is not None)
        return True

    monkeypatch.setattr(adapter2, "_safe_prepare_pixel_values", make_vr_pv)
    monkeypatch.setattr(adapter2, "_run_vr_domains", lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("VR fail")))
    monkeypatch.setattr(uni_mod, "clear_mps_cache", spy_clear_vr_mps)

    with pytest.raises(RuntimeError, match="VR fail"):
        adapter2.generate_vr_scores(str(img_file))
    assert vr_alive_at_clear and all(alive is False for alive in vr_alive_at_clear)

    # 3. generate_perceptual_anchor_vqa standalone (creates its own pixel_values) on error
    adapter3 = make_adapter()
    vqa_pv_ref = []
    vqa_alive_at_clear = []

    def make_vqa_pv(pil_img, **kw):
        pv = TrackedTensor("vqa_pv")
        vqa_pv_ref.append(weakref.ref(pv))
        return pv

    def spy_clear_vqa_mps(synchronize=False):
        gc.collect()
        vqa_alive_at_clear.append(vqa_pv_ref[0]() is not None)
        return True

    monkeypatch.setattr(adapter3, "_safe_prepare_pixel_values", make_vqa_pv)
    monkeypatch.setattr(
        adapter3,
        "_run_single_vqa_domain_inference",
        lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("VQA standalone fail")),
    )
    monkeypatch.setattr(uni_mod, "clear_mps_cache", spy_clear_vqa_mps)

    with pytest.raises(RuntimeError, match="VQA standalone fail"):
        adapter3.generate_perceptual_anchor_vqa(str(img_file))
    assert vqa_alive_at_clear and all(alive is False for alive in vqa_alive_at_clear)


def test_defect_18_load_model_locked_fallback_preserves_gpu_lock_hierarchy(monkeypatch):
    """
    DEFECT-18 / GOTCHA-04:
    When UniPerceptAdapter.load_model() triggers primary->fallback inside _load_model_locked
    (while GPU_LOCK -> self.lock are held), _release_failed_load_memory must NOT invert
    self.lock -> GPU_LOCK.
    """
    import threading
    import transformers
    import services.base_model as base_mod
    import services.unipercept_adapter as uni_mod
    import services.unipercept_runtime as runtime_mod

    held_state = threading.local()

    def held_names():
        names = getattr(held_state, "names", None)
        if names is None:
            names = []
            held_state.names = names
        return names

    class OrderCheckedRLock:
        def __init__(self, name: str):
            self.name = name
            self._lock = threading.RLock()

        def acquire(self, blocking: bool = True, timeout: float = -1):
            if self.name == "GPU_LOCK" and any(n.endswith(".lock") for n in held_names()):
                raise AssertionError(f"Lock inversion: {held_names()} -> GPU_LOCK")
            ok = self._lock.acquire(blocking) if timeout < 0 else self._lock.acquire(blocking, timeout)
            if ok:
                held_names().append(self.name)
            return ok

        def release(self):
            names = held_names()
            if names and names[-1] == self.name:
                names.pop()
            self._lock.release()

        def __enter__(self):
            self.acquire()
            return self

        def __exit__(self, exc_type, exc, tb):
            self.release()
            return False

        def _is_owned(self) -> bool:
            return self.name in held_names()

    tracked_gpu = OrderCheckedRLock("GPU_LOCK")
    monkeypatch.setattr(base_mod, "GPU_LOCK", tracked_gpu)
    monkeypatch.setattr(uni_mod, "GPU_LOCK", tracked_gpu)
    monkeypatch.setattr(runtime_mod, "GPU_LOCK", tracked_gpu)

    class DummyModel:
        def to(self, device):
            return self

        def eval(self):
            return self

    attempts = []

    def fail_first_succeed_second(*args, **kwargs):
        attempts.append(1)
        if len(attempts) == 1:
            raise OSError("Primary load failed")
        return DummyModel()

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoProcessor, "from_pretrained", lambda *a, **kw: object())
    monkeypatch.setattr(transformers.AutoModel, "from_pretrained", fail_first_succeed_second)
    monkeypatch.setattr(runtime_mod, "_has_cached_model_snapshot", lambda *a: False)

    adapter = UniPerceptAdapter()
    adapter.device = "cpu"
    adapter.torch_dtype = "bfloat16"
    adapter.lock = OrderCheckedRLock("uni.lock")
    adapter._state_cond = threading.Condition(adapter.lock)

    adapter.load_model()
    assert len(attempts) == 2
    assert adapter.model is not None
    adapter.unload_model()


def test_refactor_20_cleanup_ensemble_resources_consolidates_mps_clear_and_bool_contract(monkeypatch):
    """
    REFACTOR-20 (Red -> Green):
    - _cleanup_ensemble_resources(True, True, ...) must invoke gc.collect() once and
      clear_mps_cache(synchronize=False) only ONCE before unload_model().
    - _release_pixel_values must ignore None/bool sentinels and only clear MPS for real objects.
    - _load_fallback_unipercept must fail fast when AutoTokenizer raises without allocating AutoModel.
    """
    import transformers
    import services.unipercept_adapter as uni_mod
    import services.unipercept_runtime as runtime_mod

    adapter = UniPerceptAdapter()
    events: list[str] = []
    monkeypatch.setattr(uni_mod.gc, "collect", lambda: events.append("gc.collect") or 0)
    monkeypatch.setattr(
        uni_mod,
        "clear_mps_cache",
        lambda synchronize=False: events.append(f"clear_mps_cache(sync={synchronize})") or True,
    )
    monkeypatch.setattr(adapter, "unload_model", lambda: events.append("unload_model"))

    adapter._cleanup_ensemble_resources(True, True, False, None, None)
    assert events == ["gc.collect", "clear_mps_cache(sync=False)", "unload_model"]

    events.clear()
    adapter._cleanup_ensemble_resources(False, False, False, None, None)
    assert events == ["unload_model"]

    events.clear()
    adapter._release_pixel_values(None)
    adapter._release_pixel_values(True)
    adapter._release_pixel_values(False)
    assert events == []

    adapter._release_pixel_values(object())
    assert events == ["gc.collect", "clear_mps_cache(sync=False)"]

    model_calls: list[int] = []
    monkeypatch.setattr(
        transformers.AutoTokenizer,
        "from_pretrained",
        lambda *a, **kw: (_ for _ in ()).throw(OSError("fallback tok missing")),
    )
    monkeypatch.setattr(
        transformers.AutoModel,
        "from_pretrained",
        lambda *a, **kw: model_calls.append(1),
    )
    with pytest.raises(RuntimeError, match="fallback tokenizer"):
        runtime_mod._load_fallback_unipercept("widegather/unipercept-mirror", "cpu", {})
    assert model_calls == []




