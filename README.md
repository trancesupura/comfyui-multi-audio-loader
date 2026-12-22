# ComfyUI Multi Audio Loader (8-Slot)

[English](#english) | [日本語](#%E6%97%A5%E6%9C%AC%E8%AA%9E)

---

<a name="english"></a>

## English

A custom node (`MultiAudioLoader8`) for ComfyUI that lets you batch-manage, trim, preview, and output up to **8 audio files** from a single node.

It features an intuitive HTML/DOM-based UI panel with drag-and-drop uploading, dual-handle range sliders, inline audio preview, and dynamic synchronization with optional `FLOAT` input pins (`start_time_n` / `end_time_n`).

### Features

* **Load up to 8 audio files in one node**
  * Outputs `audio_1` through `audio_8` (`AUDIO`) and `count` (`INT`, number of loaded files).
  * Supported formats: `wav`, `mp3`, `flac`, `ogg`, `m4a`, `aac`, `aiff`, `aif`, `wma`, `opus`, and more.
  * Loading backend automatically falls back in order: `soundfile` → Python standard `wave` → `torchaudio`.
* **Intuitive Custom UI Panel**
  * **Drag & Drop / Button Upload**: Drop multiple audio files directly onto the panel or click `Upload Audios`.
  * **Reorder & Manage**: Drag rows to reorder output slots (`audio_1` – `audio_8`). Delete individually (`×`) or clear all (`Remove All`).
  * **Trimmed Range Preview**: Click `▶` / `■` to audition only the currently selected start–end range.
  * **Adaptive Timeline Ruler**: Tick intervals automatically adjust to the audio length. Clips shorter than 1 second display decimal labels (e.g., `0.2s`, `0.97s`) for precise trimming.
* **Dual-Handle Slider & Direct Time Input**
  * Drag the left/right handles to set start and end times visually.
  * Type directly into the time fields using either `MM:SS.mmm` (e.g., `00:01.500`) or seconds (e.g., `1.5`).
* **External Pin Synchronization (`start_time_n` / `end_time_n`)**
  * Optional `FLOAT` input pins are provided for every slot.
  * When connected, external pin values override the UI values.
  * Applied ranges from external pins are automatically reflected and retained on the node's UI sliders and time fields after execution.
* **Empty Slot Modes**
  * Use `empty_slot_mode` to choose whether unused slots output `none` or `silence` (configured with `sample_rate` and `num_samples`).

### Installation

#### Option 1: ComfyUI Manager

1. Open **ComfyUI Manager → Install via Git URL**.
2. Paste the repository URL:

```text
https://github.com/trancesupura/comfyui-multi-audio-loader
```

3. Restart ComfyUI.

*(You can also install it from the Comfy Registry by searching for **`Multi Audio Loader (8-Slot)`** in ComfyUI Manager.)*

#### Option 2: Manual

Navigate to your `ComfyUI/custom_nodes` directory and run:

```bash
git clone https://github.com/trancesupura/comfyui-multi-audio-loader.git
```

Restart ComfyUI.

#### Dependencies

Works out of the box with ComfyUI's built-in `torch`, `torchaudio`, and `numpy`. Installing `soundfile` is recommended for faster and more reliable decoding across formats:

```bash
pip install soundfile
```

### Usage

1. Add **`audio` → `Multi Audio Loader (8-Slot)`** to your workflow.
2. Drag and drop audio files onto the panel, or click **`Upload Audios`** (up to 8 files).
3. Adjust each slot's start and end times using the slider handles or time input boxes.
4. Connect `audio_1` – `audio_8` to downstream audio processing or preview nodes and run the workflow.

### Parameters

#### Inputs (Required)

| Name | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `empty_slot_mode` | `none` / `silence` | `none` | Output behavior for empty slots. |
| `sample_rate` | `INT` | `44100` | Sample rate (Hz) used when `empty_slot_mode` is `silence`. |
| `num_samples` | `INT` | `1024` | Number of samples generated when `empty_slot_mode` is `silence`. |

#### Inputs (Optional)

| Name | Type | Description |
| :--- | :--- | :--- |
| `start_time_1` – `start_time_8` | `FLOAT` | Start time (seconds) for each slot. Overrides UI value when connected. |
| `end_time_1` – `end_time_8` | `FLOAT` | End time (seconds) for each slot. Overrides UI value when connected. |

#### Outputs

| Name | Type | Description |
| :--- | :--- | :--- |
| `audio_1` – `audio_8` | `AUDIO` | Loaded and trimmed audio data for each slot. |
| `count` | `INT` | Total number of successfully loaded audio files (`0` – `8`). |

### Notes (External Pin Connections)

* When driving `start_time_n` / `end_time_n` externally, use **`Float Constant` or a standard `FLOAT` output node** instead of ComfyUI's legacy **`Primitive`** node.
  * Legacy `Primitive` nodes are frontend-only and may fail to pass values into `forceInput: true` optional pins at execution time.
* If a specified range exceeds the audio duration or is inverted (`start >= end`), it is safely clamped or falls back to the full audio without raising an error.

---

<a name="日本語"></a>

## 日本語

ComfyUI 上で最大 **8 つの音声ファイル** を一括管理・トリミング・試聴し、個別の `AUDIO` 出力として扱えるカスタムノード（`MultiAudioLoader8`）です。

ドラッグ＆ドロップ対応の HTML/DOM ベース UI パネル、デュアルハンドルスライダーによる範囲指定、プレビュー再生、および外部 `FLOAT` ピン（`start_time_n` / `end_time_n`）からの動的コントロールに対応しています。

### 主な機能

* **最大 8 スロットの音声一括読み込み**
  * `audio_1` 〜 `audio_8` (`AUDIO`) の 8 つの出力ピンと、読み込み済みファイル数を返す `count` (`INT`) を出力します。
  * 対応フォーマット：`wav`, `mp3`, `flac`, `ogg`, `m4a`, `aac`, `aiff`, `aif`, `wma`, `opus` など
  * 読み込みエンジンは `soundfile` → Python 標準 `wave` → `torchaudio` の順で自動フォールバックします。
* **直感的なカスタム UI パネル**
  * **ドラッグ＆ドロップ / ボタンアップロード**：パネル内へのファイルドロップ、または `Upload Audios` ボタンから複数ファイルをまとめて登録できます。
  * **並び替え＆削除**：各スロットをドラッグして出力順（`audio_1` 〜 `audio_8`）を自由に入れ替えられます。個別削除（`×`）や一括削除（`Remove All`）にも対応。
  * **トリミング範囲のプレビュー再生**：`▶` / `■` ボタンで、設定した開始〜終了範囲のみをその場で試聴できます。
  * **自動スケール目盛り付きタイムライン**：音声の長さに応じて目盛り間隔を自動調整します。1 秒未満の短い効果音なども小数表記（`0.2s`, `0.97s` など）で見やすく表示されます。
* **デュアルスライダー & 数値入力によるトリミング**
  * 左右の青いハンドルをドラッグして開始・終了位置を直感的に調整できます。
  * テキストボックスへの直接入力（`00:01.500` 形式、または `1.5` のような秒数指定）にも対応しています。
* **外部ピン（`start_time_n` / `end_time_n`）との連動**
  * 各スロットにオプショナルの `FLOAT` 入力ピンを備えています。
  * 外部ピンが接続されている場合はピンの値を優先し、未接続の場合は UI 上の設定値を使用します。
  * 実行時に外部ピンから適用されたトリミング範囲は、ノード UI の数値とスライダーにも自動で反映・保持されます。
* **空スロットの出力モード切替**
  * `empty_slot_mode` により、未登録スロットの出力を `none`（空）または `silence`（指定サンプルレート・サンプル数の無音データ）から選択できます。

### インストール方法

#### Option 1: ComfyUI Manager

1. **ComfyUI Manager → Install via Git URL** を開きます。
2. 以下のリポジトリ URL を貼り付けます。

```text
https://github.com/trancesupura/comfyui-multi-audio-loader
```

3. ComfyUI を再起動します。

*(Comfy Registry 反映後は、ComfyUI Manager の検索で **`Multi Audio Loader (8-Slot)`** から導入することもできます。)*

#### Option 2: 手動導入

`ComfyUI/custom_nodes` ディレクトリに移動して以下を実行します。

```bash
git clone https://github.com/trancesupura/comfyui-multi-audio-loader.git
```

実行後、ComfyUI を再起動します。

#### 依存ライブラリ

ComfyUI 標準の `torch` / `torchaudio` / `numpy` で動作しますが、`soundfile` がインストールされている環境ではより高速・安定して各種フォーマットを読み込めます。

```bash
pip install soundfile
```

### 使い方

1. ノードメニューから **`audio` → `Multi Audio Loader (8-Slot)`** を追加します。
2. パネルに音声ファイルをドラッグ＆ドロップするか、`Upload Audios` ボタンからファイルを選択します（最大 8 件）。
3. 必要に応じて、各スロットのスライダーまたは数値入力欄で開始・終了時間を調整します。
4. 出力ピン（`audio_1` 〜 `audio_8`）を下流の音声処理ノードやプレビューノードに接続して実行します。

### パラメータ一覧

#### Inputs (Required)

| パラメータ名 | 型 | デフォルト | 説明 |
| :--- | :--- | :--- | :--- |
| `empty_slot_mode` | `none` / `silence` | `none` | ファイルが未登録のスロットの出力形式を選択します。 |
| `sample_rate` | `INT` | `44100` | `empty_slot_mode` が `silence` のときに生成する無音データのサンプルレート（Hz）。 |
| `num_samples` | `INT` | `1024` | `empty_slot_mode` が `silence` のときに生成する無音データのサンプル数。 |

 `empty_slot_mode`の  `none` と `silence`と動きの違いについて
 
 `none`指定で後続ノードが入力音声ファイルが必須の時
 （スロット3の音声ファイルの指定が無く、後続ノードでエラーが発生する。）
 <img width="1257" height="752" alt="スクリーンショット 2026-12-23 021648" src="https://github.com/user-attachments/assets/2657c860-84dc-481b-a3de-3768c93c0cb7" />

 `silence`指定で後続ノードが入力音声ファイルが必須の時
 （スロット3の音声ファイルの指定が無いが、無音データが出力され後続ノードは無音データを受け取る。）
 <img width="1250" height="752" alt="スクリーンショット 2026-12-23 021833" src="https://github.com/user-attachments/assets/488cef75-9476-4aab-ba3e-17616cefff07" />
 
#### Inputs (Optional)

| パラメータ名 | 型 | 説明 |
| :--- | :--- | :--- |
| `start_time_1` 〜 `start_time_8` | `FLOAT` | 各スロットの開始時間（秒）。接続時は UI の設定値より優先されます。 |
| `end_time_1` 〜 `end_time_8` | `FLOAT` | 各スロットの終了時間（秒）。接続時は UI の設定値より優先されます。 |

#### Outputs

| 出力名 | 型 | 説明 |
| :--- | :--- | :--- |
| `audio_1` 〜 `audio_8` | `AUDIO` | 各スロットから読み込み・トリミングされた音声データ。 |
| `count` | `INT` | 正常に読み込まれた音声ファイルの総数（`0` 〜 `8`）。 |

### 注意事項（外部ピン接続について）

* `start_time_n` / `end_time_n` に外部ノードから値を渡す際は、ComfyUI の旧 **`Primitive` ノードではなく、`Float Constant` や通常の `FLOAT` 出力ノード** を使用してください。
  * 旧 `Primitive` ノードはフロントエンド専用仕様のため、`forceInput: true` の任意入力ピンへ値が正常に送信されない場合があります。
* 指定した範囲が音声の長さを超える場合や、開始時間が終了時間以上になってしまった場合は、エラーで停止せず安全な範囲（または音声全体）に自動補正されます。

---

## License

MIT License
