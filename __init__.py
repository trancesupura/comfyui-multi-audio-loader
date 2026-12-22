import json
import os
import wave
import numpy as np
import torch
import torchaudio
import folder_paths

MAX_SLOTS = 8


def _make_silence(sample_rate=44100, channels=2, num_samples=1024):
    waveform = torch.zeros((1, channels, num_samples), dtype=torch.float32)
    return {"waveform": waveform, "sample_rate": int(sample_rate)}


def _load_with_wave(full_path):
    with wave.open(full_path, "rb") as wf:
        sample_rate = wf.getframerate()
        n_channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())

    if sampwidth == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif sampwidth == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sampwidth == 3:
        raw_u8 = np.frombuffer(raw, dtype=np.uint8).reshape(-1, 3)
        signed = (
            raw_u8[:, 0].astype(np.int32)
            | (raw_u8[:, 1].astype(np.int32) << 8)
            | (raw_u8[:, 2].astype(np.int32) << 16)
        )
        signed = np.where(signed & 0x800000, signed - 0x1000000, signed)
        data = signed.astype(np.float32) / 8388608.0
    elif sampwidth == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth}")

    data = data.reshape(-1, n_channels).T  # [C, T]
    return torch.from_numpy(data.copy()), int(sample_rate)


def _load_audio_file(filename, start_time=None, end_time=None):
    input_dir = os.path.realpath(folder_paths.get_input_directory())
    full_path = os.path.realpath(os.path.join(input_dir, filename))
    try:
        common = os.path.commonpath([input_dir, full_path])
    except ValueError as e:
        raise ValueError(f"Invalid audio path: {filename}") from e
    if os.path.normcase(common) != os.path.normcase(input_dir):
        raise ValueError(f"Invalid audio path: {filename}")
    if not os.path.isfile(full_path):
        raise FileNotFoundError(f"Audio file not found: {full_path}")

    waveform = None
    sample_rate = None

    # 1. soundfile を優先（torchcodec 不要で wav/flac/ogg 等に対応）
    try:
        import soundfile as sf

        data, sr = sf.read(full_path, dtype="float32", always_2d=True)  # [T, C]
        waveform = torch.from_numpy(data.T.copy())  # [C, T]
        sample_rate = int(sr)
    except Exception:
        waveform = None

    # 2. WAV の場合は Python 標準の wave で読み込み
    if waveform is None and full_path.lower().endswith(".wav"):
        try:
            waveform, sample_rate = _load_with_wave(full_path)
        except Exception:
            waveform = None

    # 3. 最後に torchaudio.load を試行
    if waveform is None:
        waveform, sample_rate = torchaudio.load(full_path)
        sample_rate = int(sample_rate)

    # ComfyUI AUDIO format: {"waveform": [B, C, T], "sample_rate": int}
    if waveform.ndim == 1:
        waveform = waveform.unsqueeze(0).unsqueeze(0)
    elif waveform.ndim == 2:
        waveform = waveform.unsqueeze(0)

    waveform = waveform.float()
    total_samples = waveform.shape[-1]
    sr = int(sample_rate)
    total_duration = total_samples / sr if sr > 0 else 0.0

    # トリミング処理（0.0 も明示的な指定値として扱う）
    start_sample = 0
    end_sample = total_samples

    if start_time is not None:
        try:
            s_val = max(0.0, float(start_time))
            start_sample = max(0, min(total_samples, int(round(s_val * sr))))
        except (TypeError, ValueError):
            pass

    if end_time is not None:
        try:
            e_val = float(end_time)
            if e_val > 0.0:
                end_sample = max(0, min(total_samples, int(round(e_val * sr))))
        except (TypeError, ValueError):
            pass

    # 安全処理：範囲が逆転または0長になってしまった場合は全体を維持
    if start_sample < end_sample:
        waveform = waveform[:, :, start_sample:end_sample]
        applied_start = round(start_sample / sr, 3) if sr > 0 else 0.0
        applied_end = round(end_sample / sr, 3) if sr > 0 else total_duration
    else:
        print(
            f"[MultiAudioLoader8] Invalid trim range for {filename} "
            f"(start={start_time}, end={end_time}, total_dur={total_duration:.3f}). Returning full audio."
        )
        applied_start = 0.0
        applied_end = round(total_duration, 3)

    return {"waveform": waveform, "sample_rate": sr}, applied_start, applied_end


def _normalize_item(raw):
    if isinstance(raw, str):
        return {"filename": raw, "start": 0.0, "end": None}
    if isinstance(raw, dict) and raw.get("filename"):
        start = raw.get("start", 0.0)
        end = raw.get("end", None)
        try:
            start = float(start) if start is not None else 0.0
        except (TypeError, ValueError):
            start = 0.0
        try:
            end = float(end) if end is not None else None
        except (TypeError, ValueError):
            end = None
        return {"filename": str(raw["filename"]), "start": start, "end": end}
    return None


class MultiAudioLoader8:
    @classmethod
    def INPUT_TYPES(cls):
        optional = {}
        for i in range(1, MAX_SLOTS + 1):
            optional[f"start_time_{i}"] = (
                "FLOAT",
                {
                    "default": 0.0,
                    "min": 0.0,
                    "max": 86400.0,
                    "step": 0.001,
                    "forceInput": True,
                },
            )
            optional[f"end_time_{i}"] = (
                "FLOAT",
                {
                    "default": 0.0,
                    "min": 0.0,
                    "max": 86400.0,
                    "step": 0.001,
                    "forceInput": True,
                },
            )

        return {
            "required": {
                "empty_slot_mode": (["none", "silence"], {"default": "none"}),
                "sample_rate": (
                    "INT",
                    {"default": 44100, "min": 8000, "max": 192000, "step": 100},
                ),
                "num_samples": (
                    "INT",
                    {"default": 1024, "min": 1, "max": 4800000, "step": 1},
                ),
                "audio_list_json": ("STRING", {"default": "[]", "multiline": False}),
            },
            "optional": optional,
        }

    RETURN_TYPES = (
        "AUDIO",
        "AUDIO",
        "AUDIO",
        "AUDIO",
        "AUDIO",
        "AUDIO",
        "AUDIO",
        "AUDIO",
        "INT",
    )
    RETURN_NAMES = (
        "audio_1",
        "audio_2",
        "audio_3",
        "audio_4",
        "audio_5",
        "audio_6",
        "audio_7",
        "audio_8",
        "count",
    )
    FUNCTION = "load_audios"
    CATEGORY = "audio"
    OUTPUT_NODE = True

    def load_audios(
        self,
        empty_slot_mode="none",
        sample_rate=44100,
        num_samples=1024,
        audio_list_json="[]",
        start_time_1=None,
        end_time_1=None,
        start_time_2=None,
        end_time_2=None,
        start_time_3=None,
        end_time_3=None,
        start_time_4=None,
        end_time_4=None,
        start_time_5=None,
        end_time_5=None,
        start_time_6=None,
        end_time_6=None,
        start_time_7=None,
        end_time_7=None,
        start_time_8=None,
        end_time_8=None,
    ):
        pin_starts = [
            start_time_1,
            start_time_2,
            start_time_3,
            start_time_4,
            start_time_5,
            start_time_6,
            start_time_7,
            start_time_8,
        ]
        pin_ends = [
            end_time_1,
            end_time_2,
            end_time_3,
            end_time_4,
            end_time_5,
            end_time_6,
            end_time_7,
            end_time_8,
        ]

        try:
            raw_items = json.loads(audio_list_json)
            if not isinstance(raw_items, list):
                raw_items = []
        except Exception:
            raw_items = []

        items = []
        for raw in raw_items[:MAX_SLOTS]:
            norm = _normalize_item(raw)
            if norm:
                items.append(norm)

        outputs = []
        applied_ranges = []
        loaded_count = 0

        for i in range(MAX_SLOTS):
            slot_num = i + 1
            if i < len(items) and items[i]:
                item = items[i]
                # 外部ピンが接続されていればピンを優先、未接続ならUIの手入力値を使用
                pin_start = pin_starts[i]
                pin_end = pin_ends[i]

                eff_start = pin_start if pin_start is not None else item["start"]
                eff_end = pin_end if pin_end is not None else item["end"]

                print(
                    f"[MultiAudioLoader8] slot={slot_num} file={item['filename']} "
                    f"pin_start={pin_start} pin_end={pin_end} "
                    f"ui_start={item['start']} ui_end={item['end']} "
                    f"eff_start={eff_start} eff_end={eff_end}"
                )

                try:
                    audio, app_start, app_end = _load_audio_file(
                        item["filename"], start_time=eff_start, end_time=eff_end
                    )
                    print(
                        f"[MultiAudioLoader8] slot={slot_num} applied -> start={app_start} end={app_end}"
                    )
                    outputs.append(audio)
                    applied_ranges.append(
                        {"index": i, "start": app_start, "end": app_end}
                    )
                    loaded_count += 1
                    continue
                except Exception as e:
                    print(
                        f"[MultiAudioLoader8] Failed to load slot {slot_num} ({item['filename']}): {e}"
                    )

            if empty_slot_mode == "silence":
                outputs.append(
                    _make_silence(sample_rate=sample_rate, num_samples=num_samples)
                )
            else:
                outputs.append(None)

        outputs.append(loaded_count)
        return {"ui": {"applied_ranges": applied_ranges}, "result": tuple(outputs)}


NODE_CLASS_MAPPINGS = {
    "MultiAudioLoader8": MultiAudioLoader8,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "MultiAudioLoader8": "Multi Audio Loader (8-Slot)",
}

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
