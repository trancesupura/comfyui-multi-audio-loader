import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const MAX_SLOTS = 8;
const ALLOWED_EXT_RE = /\.(wav|mp3|flac|ogg|m4a|aac|aiff|aif|wma|opus)$/i;
const MIN_CLIP_SEC = 0.01;
const MIN_PANEL_H = 220; // 最小パネル高さ（px）
const MAX_PANEL_H = 620; // 最大パネル高さ（8ファイル分相当・暴走防止）

const durationCache = new Map();

function isSupportedAudioFile(file) {
    if (!file) return false;
    if (file.type && file.type.startsWith("audio/")) return true;
    return ALLOWED_EXT_RE.test(file.name || "");
}

function formatDuration(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "--:--.---";
    const totalMs = Math.round(sec * 1000);
    const m = Math.floor(totalMs / 60000);
    const s = Math.floor((totalMs % 60000) / 1000);
    const ms = totalMs % 1000;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

function formatRulerLabel(sec, majorStep = 1) {
    if (majorStep < 1) {
        const decimals =
            majorStep < 0.1 || Math.abs(Math.round(majorStep * 10) - majorStep * 10) > 1e-6
                ? 2
                : 1;
        return `${sec.toFixed(decimals)}s`;
    }
    const totalSec = Math.round(sec);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
}

function formatRulerEndLabel(dur, majorStep = 1) {
    if (dur < 1) {
        return `${dur.toFixed(2)}s`;
    }
    return formatRulerLabel(dur, majorStep);
}

function parseTimeInput(str) {
    if (str == null) return NaN;
    const t = String(str).trim();
    if (!t) return NaN;
    if (t.includes(":")) {
        const parts = t.split(":").map((p) => Number(p));
        if (parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
        if (parts.length === 2) {
            return parts[0] * 60 + parts[1];
        }
        if (parts.length === 3) {
            return parts[0] * 3600 + parts[1] * 60 + parts[2];
        }
        return NaN;
    }
    const num = Number(t);
    return Number.isFinite(num) && num >= 0 ? num : NaN;
}

function normalizeItem(raw) {
    if (typeof raw === "string") {
        return { filename: raw, start: 0, end: null };
    }
    if (raw && typeof raw === "object" && raw.filename) {
        const start = Number.isFinite(Number(raw.start)) ? Math.max(0, Number(raw.start)) : 0;
        const end =
            raw.end !== null && raw.end !== undefined && Number.isFinite(Number(raw.end))
                ? Math.max(0, Number(raw.end))
                : null;
        return { filename: String(raw.filename), start, end };
    }
    return null;
}

async function uploadAudioFile(file) {
    const formData = new FormData();
    formData.append("image", file, file.name);
    formData.append("overwrite", "true");
    formData.append("type", "input");

    const resp = await api.fetchApi("/upload/image", {
        method: "POST",
        body: formData,
    });
    if (!resp.ok) {
        throw new Error(`Upload failed (${resp.status}): ${file.name}`);
    }
    const data = await resp.json();
    return data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
}

function getAudioPreviewUrl(filename) {
    const params = new URLSearchParams({
        filename: filename,
        type: "input",
    });
    return api.apiURL(`/view?${params.toString()}`);
}

function fetchAudioDuration(filename) {
    if (durationCache.has(filename)) {
        return Promise.resolve(durationCache.get(filename));
    }
    return new Promise((resolve) => {
        const audio = new Audio();
        audio.preload = "metadata";
        audio.src = getAudioPreviewUrl(filename);
        audio.addEventListener("loadedmetadata", () => {
            const dur = audio.duration;
            if (Number.isFinite(dur) && dur > 0) {
                durationCache.set(filename, dur);
            }
            audio.src = "";
            resolve(dur);
        });
        audio.addEventListener("error", () => {
            resolve(NaN);
        });
    });
}

function chooseMajorTickStep(duration) {
    if (!Number.isFinite(duration) || duration <= 0) return 1;
    const candidates =
        duration < 1
            ? [0.05, 0.1, 0.2, 0.25, 0.5]
            : [1, 2, 5, 10, 15, 30, 60, 120, 300];
    for (const c of candidates) {
        if (duration / c <= 6) return c;
    }
    return duration < 1 ? 0.5 : 600;
}

app.registerExtension({
    name: "Comfy.MultiAudioLoader8",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== "MultiAudioLoader8") return;

        const onNodeCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const r = onNodeCreated ? onNodeCreated.apply(this, arguments) : undefined;
            const node = this;

            // audio_list_json は type を変えず（FLOAT/STRINGズレ防止）、描画と高さだけ消す
            const jsonWidget = node.widgets.find((w) => w.name === "audio_list_json");
            if (jsonWidget) {
                jsonWidget.computeSize = () => [0, -4];
                jsonWidget.draw = () => {};
            }

            let items = [];
            try {
                const parsed = JSON.parse(jsonWidget?.value || "[]");
                if (Array.isArray(parsed)) {
                    items = parsed.map(normalizeItem).filter(Boolean).slice(0, MAX_SLOTS);
                }
            } catch {
                items = [];
            }

            let currentAudio = null;
            let playingIndex = -1;
            let dragFromIndex = -1;
            let isUploading = false;

            const fileInput = document.createElement("input");
            fileInput.type = "file";
            fileInput.accept = "audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac,.aiff,.aif,.opus";
            fileInput.multiple = true;
            fileInput.style.display = "none";
            document.body.appendChild(fileInput);

            // 下部の標準ウィジェット3つ(empty_slot_mode / sample_rate / num_samples)より上に被せないための絶対配置ラッパー
            const container = document.createElement("div");
            container.style.cssText = `
                position: relative;
                width: 100%;
                height: 0;
                overflow: visible;
                pointer-events: none;
                font-family: sans-serif;
                font-size: 12px;
                color: #eee;
            `;

            const panel = document.createElement("div");
            panel.style.cssText = `
                position: absolute;
                left: 96px;
                right: 82px;
                bottom: 92px;
                display: flex;
                flex-direction: column;
                gap: 6px;
                padding: 6px;
                background: rgba(15, 18, 24, 0.78);
                border: 1px solid rgba(255, 255, 255, 0.14);
                border-radius: 6px;
                box-sizing: border-box;
                height: 306px;
                pointer-events: auto;
                transition: border-color 0.15s, background 0.15s;
            `;

            const btnRow = document.createElement("div");
            btnRow.style.cssText = `
                display: flex;
                gap: 6px;
                align-items: center;
                flex-shrink: 0;
                height: 22px;
            `;

            const uploadBtn = document.createElement("button");
            uploadBtn.textContent = "Upload Audios";
            uploadBtn.style.cssText = `
                background: #4e4170; color: #fff; border: none; border-radius: 4px;
                padding: 3px 10px; cursor: pointer; font-size: 11px; font-weight: 600;
                height: 22px; line-height: 16px; box-sizing: border-box;
            `;

            const removeAllBtn = document.createElement("button");
            removeAllBtn.textContent = "Remove All";
            removeAllBtn.style.cssText = `
                background: #b03a3a; color: #fff; border: none; border-radius: 4px;
                padding: 3px 10px; cursor: pointer; font-size: 11px; font-weight: 600;
                height: 22px; line-height: 16px; box-sizing: border-box;
            `;

            const countLabel = document.createElement("span");
            countLabel.style.cssText = `margin-left: auto; font-size: 11px; color: #aaa;`;

            btnRow.appendChild(uploadBtn);
            btnRow.appendChild(removeAllBtn);
            btnRow.appendChild(countLabel);

            const listEl = document.createElement("div");
            listEl.style.cssText = `
                display: flex;
                flex-direction: column;
                gap: 4px;
                flex: 1;
                min-height: 0;
                overflow-y: auto;
                padding: 2px 2px 2px 1px;
                box-sizing: border-box;
            `;

            panel.appendChild(btnRow);
            panel.appendChild(listEl);
            container.appendChild(panel);

            const stopPlayback = () => {
                if (currentAudio) {
                    currentAudio.pause();
                    currentAudio = null;
                }
                playingIndex = -1;
            };

            const syncValue = () => {
                if (jsonWidget) {
                    jsonWidget.value = JSON.stringify(items);
                }
                countLabel.textContent = `${items.length} / ${MAX_SLOTS}`;
                node.setDirtyCanvas(true, true);
            };

            const setDropHighlight = (active) => {
                if (active) {
                    panel.style.border = "1px dashed #58a6ff";
                    panel.style.background = "rgba(88, 166, 255, 0.14)";
                } else {
                    panel.style.border = "1px solid rgba(255, 255, 255, 0.14)";
                    panel.style.background = "rgba(15, 18, 24, 0.78)";
                }
            };

            const clearRowBorders = () => {
                Array.from(listEl.children).forEach((el) => {
                    el.style.borderTop = "1px solid rgba(255,255,255,0.12)";
                    el.style.borderBottom = "1px solid rgba(255,255,255,0.12)";
                });
            };

            const handleUploadFiles = async (rawFiles) => {
                if (isUploading) return;
                const audioFiles = Array.from(rawFiles || []).filter(isSupportedAudioFile);
                if (!audioFiles.length) return;

                if (items.length >= MAX_SLOTS) {
                    alert(`最大 ${MAX_SLOTS} ファイルまで登録できます。`);
                    return;
                }

                const remaining = MAX_SLOTS - items.length;
                const targets = audioFiles.slice(0, remaining);

                isUploading = true;
                uploadBtn.disabled = true;
                uploadBtn.textContent = "Uploading...";
                try {
                    for (const file of targets) {
                        const uploadedName = await uploadAudioFile(file);
                        items.push({ filename: uploadedName, start: 0, end: null });
                    }
                    renderList();
                } catch (err) {
                    console.error(err);
                    alert(err.message);
                } finally {
                    isUploading = false;
                    uploadBtn.disabled = false;
                    uploadBtn.textContent = "Upload Audios";
                }
            };

            const isExternalFileDrag = (e) => {
                if (dragFromIndex !== -1) return false;
                const types = e.dataTransfer?.types;
                return types && Array.from(types).includes("Files");
            };

            panel.addEventListener("dragover", (e) => {
                if (!isExternalFileDrag(e)) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "copy";
                setDropHighlight(true);
            });

            panel.addEventListener("dragleave", (e) => {
                if (!panel.contains(e.relatedTarget)) {
                    setDropHighlight(false);
                }
            });

            panel.addEventListener("drop", async (e) => {
                if (!isExternalFileDrag(e)) return;
                e.preventDefault();
                e.stopPropagation();
                setDropHighlight(false);
                const files = e.dataTransfer?.files;
                if (files && files.length > 0) {
                    await handleUploadFiles(files);
                }
            });

            listEl.addEventListener("dragover", (e) => {
                if (dragFromIndex === -1) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
            });

            listEl.addEventListener("drop", (e) => {
                if (dragFromIndex === -1) return;
                e.preventDefault();
                clearRowBorders();
                stopPlayback();
                const [moved] = items.splice(dragFromIndex, 1);
                items.push(moved);
                dragFromIndex = -1;
                renderList();
            });

            const createTimeInput = (initialText, title, onCommit) => {
                const input = document.createElement("input");
                input.type = "text";
                input.value = initialText;
                input.title = title;
                input.style.cssText = `
                    width: 64px;
                    height: 16px;
                    background: #171a21;
                    color: #dbe7f5;
                    border: 1px solid rgba(255,255,255,0.16);
                    border-radius: 3px;
                    padding: 0 4px;
                    font-size: 10px;
                    font-variant-numeric: tabular-nums;
                    text-align: center;
                    outline: none;
                    flex-shrink: 0;
                    box-sizing: border-box;
                `;
                input.addEventListener("pointerdown", (e) => e.stopPropagation());
                input.addEventListener("click", (e) => e.stopPropagation());
                input.addEventListener("focus", () => {
                    input.style.borderColor = "#42b8f5";
                    input.select();
                });
                input.addEventListener("blur", () => {
                    input.style.borderColor = "rgba(255,255,255,0.16)";
                    onCommit(input.value);
                });
                input.addEventListener("keydown", (e) => {
                    if (e.key === "Enter") {
                        input.blur();
                    }
                    e.stopPropagation();
                });
                return input;
            };

            const renderList = () => {
                listEl.innerHTML = "";
                if (items.length === 0) {
                    const empty = document.createElement("div");
                    empty.textContent = "音声ファイルをここにドロップ、またはボタンから選択（最大8件）";
                    empty.style.cssText = `
                        text-align: center; color: #888; font-size: 11px;
                        padding: 60px 8px; border: 1px dashed rgba(255,255,255,0.18);
                        border-radius: 4px; margin-top: 6px;
                    `;
                    listEl.appendChild(empty);
                    syncValue();
                    return;
                }

                items.forEach((item, idx) => {
                    const filename = item.filename;
                    const cachedDur = durationCache.get(filename);
                    let totalDur = Number.isFinite(cachedDur) && cachedDur > 0 ? cachedDur : 0;

                    const getClampedRange = () => {
                        const dur = totalDur > 0 ? totalDur : 0;
                        let s = Number.isFinite(item.start) ? Math.max(0, item.start) : 0;
                        let e =
                            item.end !== null && Number.isFinite(item.end)
                                ? item.end
                                : dur > 0
                                  ? dur
                                  : null;
                        if (dur > 0) {
                            e = Math.min(dur, Math.max(MIN_CLIP_SEC, e ?? dur));
                            s = Math.min(Math.max(0, s), Math.max(0, e - MIN_CLIP_SEC));
                        }
                        return { s, e, dur };
                    };

                    const row = document.createElement("div");
                    row.draggable = true;
                    row.dataset.index = String(idx);
                    row.style.cssText = `
                        display: flex;
                        flex-direction: column;
                        gap: 3px;
                        height: 62px;
                        padding: 4px 6px;
                        background: #23262e;
                        border: 1px solid rgba(255,255,255,0.12);
                        border-radius: 4px;
                        cursor: grab;
                        user-select: none;
                        flex-shrink: 0;
                        box-sizing: border-box;
                    `;

                    row.addEventListener("dragstart", (e) => {
                        dragFromIndex = idx;
                        row.style.opacity = "0.45";
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", String(idx));
                    });
                    row.addEventListener("dragend", () => {
                        row.style.opacity = "1";
                        dragFromIndex = -1;
                        clearRowBorders();
                    });
                    row.addEventListener("dragover", (e) => {
                        if (dragFromIndex === -1) return;
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = "move";
                        clearRowBorders();
                        const rect = row.getBoundingClientRect();
                        const isBottomHalf = e.clientY > rect.top + rect.height / 2;
                        row.style.borderBottom = isBottomHalf
                            ? "2px solid #58a6ff"
                            : "1px solid rgba(255,255,255,0.12)";
                        row.style.borderTop = isBottomHalf
                            ? "1px solid rgba(255,255,255,0.12)"
                            : "2px solid #58a6ff";
                    });
                    row.addEventListener("dragleave", () => {
                        if (dragFromIndex === -1) return;
                        row.style.borderTop = "1px solid rgba(255,255,255,0.12)";
                        row.style.borderBottom = "1px solid rgba(255,255,255,0.12)";
                    });
                    row.addEventListener("drop", (e) => {
                        if (dragFromIndex === -1) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = row.getBoundingClientRect();
                        const isBottomHalf = e.clientY > rect.top + rect.height / 2;
                        clearRowBorders();

                        if (dragFromIndex === idx) {
                            dragFromIndex = -1;
                            return;
                        }

                        stopPlayback();
                        const [moved] = items.splice(dragFromIndex, 1);
                        let targetIdx = isBottomHalf ? idx + 1 : idx;
                        if (dragFromIndex < targetIdx) targetIdx -= 1;
                        items.splice(targetIdx, 0, moved);
                        dragFromIndex = -1;
                        renderList();
                    });

                    // 上段：番号・再生・ファイル名・開始/終了数値・削除
                    const topRow = document.createElement("div");
                    topRow.style.cssText = `
                        display: flex;
                        align-items: center;
                        gap: 5px;
                        height: 18px;
                        flex-shrink: 0;
                    `;

                    const badge = document.createElement("span");
                    badge.textContent = `${idx + 1}`;
                    badge.title = `Output: audio_${idx + 1}`;
                    badge.style.cssText = `
                        min-width: 18px; height: 18px; line-height: 18px; text-align: center;
                        background: #3a4256; color: #fff; border-radius: 3px;
                        font-size: 10px; font-weight: bold; flex-shrink: 0;
                    `;

                    const playBtn = document.createElement("button");
                    playBtn.textContent = playingIndex === idx ? "■" : "▶";
                    playBtn.style.cssText = `
                        background: #2f3848; color: #9ecbff; border: none; border-radius: 3px;
                        width: 18px; height: 18px; line-height: 18px; padding: 0;
                        cursor: pointer; font-size: 9px; flex-shrink: 0;
                    `;
                    playBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
                    playBtn.addEventListener("click", (e) => {
                        e.stopPropagation();
                        if (playingIndex === idx) {
                            stopPlayback();
                            renderList();
                            return;
                        }
                        stopPlayback();
                        const { s, e: endSec } = getClampedRange();
                        const audio = new Audio(getAudioPreviewUrl(filename));
                        currentAudio = audio;
                        playingIndex = idx;

                        const startPlay = () => {
                            if (playingIndex !== idx || currentAudio !== audio) return;
                            try {
                                audio.currentTime = s;
                            } catch {
                                // ignore seek error before ready
                            }
                            audio.play().catch(() => {
                                stopPlayback();
                                renderList();
                            });
                        };

                        audio.addEventListener("loadedmetadata", startPlay, { once: true });
                        audio.addEventListener("timeupdate", () => {
                            if (
                                endSec !== null &&
                                Number.isFinite(endSec) &&
                                audio.currentTime >= endSec
                            ) {
                                stopPlayback();
                                renderList();
                            }
                        });
                        audio.addEventListener("ended", () => {
                            stopPlayback();
                            renderList();
                        });
                        audio.load();
                        renderList();
                    });

                    const nameEl = document.createElement("span");
                    nameEl.textContent = filename;
                    nameEl.title = `${filename} → audio_${idx + 1}`;
                    nameEl.style.cssText = `
                        flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
                        font-size: 11px; color: #e6e6e6; min-width: 60px;
                    `;

                    const rangeSep = document.createElement("span");
                    rangeSep.textContent = "〜";
                    rangeSep.style.cssText = `font-size: 10px; color: #7f8a99; flex-shrink: 0;`;

                    let startInput, endInput, selBar, leftHandle, rightHandle, rulerEl;

                    const updateVisuals = () => {
                        const { s, e: endSec, dur } = getClampedRange();
                        startInput.value = formatDuration(s);
                        endInput.value =
                            endSec !== null ? formatDuration(endSec) : "--:--.---";

                        if (dur > 0) {
                            const leftPct = Math.max(0, Math.min(100, (s / dur) * 100));
                            const rightPct = Math.max(
                                leftPct,
                                Math.min(100, ((endSec ?? dur) / dur) * 100)
                            );
                            selBar.style.left = `${leftPct}%`;
                            selBar.style.width = `${Math.max(0.5, rightPct - leftPct)}%`;
                            leftHandle.style.left = `calc(${leftPct}% - 4px)`;
                            rightHandle.style.left = `calc(${rightPct}% - 4px)`;
                        } else {
                            selBar.style.left = "0%";
                            selBar.style.width = "100%";
                            leftHandle.style.left = "-2px";
                            rightHandle.style.left = "calc(100% - 6px)";
                        }
                    };

                    const renderRuler = () => {
                        rulerEl.innerHTML = "";
                        const dur = totalDur;
                        if (!Number.isFinite(dur) || dur <= 0) return;

                        const majorStep = chooseMajorTickStep(dur);
                        const minorStep = majorStep / 4;

                        const totalMinors = Math.floor(dur / minorStep + 1e-9);
                        for (let k = 0; k <= totalMinors; k++) {
                            const t = k * minorStep;
                            const pct = (t / dur) * 100;
                            if (pct > 99.5) break;
                            const isMajor = k % 4 === 0;

                            const tick = document.createElement("div");
                            tick.style.cssText = `
                                position: absolute;
                                top: 0;
                                left: ${Math.min(100, pct)}%;
                                width: 1px;
                                height: ${isMajor ? 4 : 2}px;
                                background: ${isMajor ? "#9aa4b2" : "#555e6b"};
                            `;
                            rulerEl.appendChild(tick);

                            // 右端の末尾ラベルと重ならない位置（86%以下）のみ大目盛りラベルを表示
                            if (isMajor && pct <= 86) {
                                const lbl = document.createElement("span");
                                lbl.textContent = formatRulerLabel(t, majorStep);
                                const translateX = pct < 5 ? "0%" : "-50%";
                                lbl.style.cssText = `
                                    position: absolute;
                                    top: 4px;
                                    left: ${Math.min(100, pct)}%;
                                    transform: translateX(${translateX});
                                    font-size: 9px;
                                    color: #8f9aa8;
                                    font-variant-numeric: tabular-nums;
                                    white-space: nowrap;
                                    line-height: 1;
                                `;
                                rulerEl.appendChild(lbl);
                            }
                        }

                        // 右端（END_TIME）の目盛り線とラベルを常に表示
                        const endTick = document.createElement("div");
                        endTick.style.cssText = `
                            position: absolute; top: 0; right: 0; width: 1px; height: 4px;
                            background: #9aa4b2;
                        `;
                        const endLbl = document.createElement("span");
                        endLbl.textContent = formatRulerEndLabel(dur, majorStep);
                        endLbl.style.cssText = `
                            position: absolute; top: 4px; right: 0; font-size: 9px;
                            color: #8f9aa8; font-variant-numeric: tabular-nums;
                            white-space: nowrap; line-height: 1;
                        `;
                        rulerEl.appendChild(endTick);
                        rulerEl.appendChild(endLbl);
                    };

                    startInput = createTimeInput(
                        formatDuration(item.start),
                        "開始時間 (例: 00:01.500 または 1.5)",
                        (val) => {
                            const parsed = parseTimeInput(val);
                            if (Number.isFinite(parsed)) {
                                const { e: curEnd, dur } = getClampedRange();
                                const maxStart =
                                    curEnd !== null
                                        ? Math.max(0, curEnd - MIN_CLIP_SEC)
                                        : dur > 0
                                          ? dur
                                          : parsed;
                                item.start = Math.max(0, Math.min(maxStart, parsed));
                                syncValue();
                            }
                            updateVisuals();
                        }
                    );

                    const initialEnd =
                        item.end !== null ? item.end : totalDur > 0 ? totalDur : null;
                    endInput = createTimeInput(
                        initialEnd !== null ? formatDuration(initialEnd) : "--:--.---",
                        "終了時間 (例: 00:05.000 または 5.0)",
                        (val) => {
                            const parsed = parseTimeInput(val);
                            if (Number.isFinite(parsed)) {
                                const { s: curStart, dur } = getClampedRange();
                                let nextEnd = Math.max(curStart + MIN_CLIP_SEC, parsed);
                                if (dur > 0) nextEnd = Math.min(dur, nextEnd);
                                item.end = nextEnd;
                                syncValue();
                            }
                            updateVisuals();
                        }
                    );

                    const delBtn = document.createElement("button");
                    delBtn.textContent = "×";
                    delBtn.title = "リストから削除";
                    delBtn.style.cssText = `
                        background: #c93c37; color: #fff; border: none; border-radius: 3px;
                        width: 18px; height: 18px; line-height: 16px; text-align: center;
                        padding: 0; cursor: pointer; font-size: 12px; font-weight: bold; flex-shrink: 0;
                    `;
                    delBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
                    delBtn.addEventListener("click", (e) => {
                        e.stopPropagation();
                        stopPlayback();
                        items.splice(idx, 1);
                        renderList();
                    });

                    topRow.appendChild(badge);
                    topRow.appendChild(playBtn);
                    topRow.appendChild(nameEl);
                    topRow.appendChild(startInput);
                    topRow.appendChild(rangeSep);
                    topRow.appendChild(endInput);
                    topRow.appendChild(delBtn);

                    // 下段：目盛り＋デュアルハンドルスライダー
                    const timelineWrap = document.createElement("div");
                    timelineWrap.style.cssText = `
                        display: flex;
                        flex-direction: column;
                        gap: 1px;
                        padding: 2px 4px;
                        background: #14171d;
                        border-radius: 3px;
                        box-sizing: border-box;
                    `;
                    timelineWrap.addEventListener("pointerdown", (e) => e.stopPropagation());
                    timelineWrap.addEventListener("dragstart", (e) => e.preventDefault());

                    rulerEl = document.createElement("div");
                    rulerEl.style.cssText = `
                        position: relative;
                        width: 100%;
                        height: 13px;
                    `;

                    const track = document.createElement("div");
                    track.style.cssText = `
                        position: relative;
                        width: 100%;
                        height: 13px;
                        background: #0d1015;
                        border-radius: 3px;
                        overflow: visible;
                        touch-action: none;
                    `;

                    selBar = document.createElement("div");
                    selBar.style.cssText = `
                        position: absolute;
                        top: 1px;
                        bottom: 1px;
                        background: rgba(34, 148, 214, 0.42);
                        border-radius: 2px;
                        pointer-events: none;
                    `;

                    const makeHandle = (side) => {
                        const h = document.createElement("div");
                        h.title =
                            side === "left"
                                ? "ドラッグして開始時間を調整"
                                : "ドラッグして終了時間を調整";
                        h.style.cssText = `
                            position: absolute;
                            top: -1px;
                            bottom: -1px;
                            width: 8px;
                            background: #42b8f5;
                            border-radius: 2px;
                            cursor: ew-resize;
                            z-index: 2;
                            box-shadow: 0 0 2px rgba(0,0,0,0.6);
                        `;

                        h.addEventListener("pointerdown", (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!Number.isFinite(totalDur) || totalDur <= 0) return;

                            row.draggable = false;
                            h.setPointerCapture(e.pointerId);

                            const onMove = (ev) => {
                                const rect = track.getBoundingClientRect();
                                const ratio = Math.max(
                                    0,
                                    Math.min(1, (ev.clientX - rect.left) / rect.width)
                                );
                                const t = ratio * totalDur;
                                const { s: curStart, e: curEnd } = getClampedRange();
                                if (side === "left") {
                                    const maxS = Math.max(0, (curEnd ?? totalDur) - MIN_CLIP_SEC);
                                    item.start = Math.round(Math.min(maxS, t) * 1000) / 1000;
                                } else {
                                    const minE = Math.min(totalDur, curStart + MIN_CLIP_SEC);
                                    item.end = Math.round(Math.max(minE, t) * 1000) / 1000;
                                }
                                updateVisuals();
                                syncValue();
                            };

                            const onUp = (ev) => {
                                h.releasePointerCapture(ev.pointerId);
                                h.removeEventListener("pointermove", onMove);
                                h.removeEventListener("pointerup", onUp);
                                row.draggable = true;
                            };

                            h.addEventListener("pointermove", onMove);
                            h.addEventListener("pointerup", onUp);
                        });

                        return h;
                    };

                    leftHandle = makeHandle("left");
                    rightHandle = makeHandle("right");

                    track.appendChild(selBar);
                    track.appendChild(leftHandle);
                    track.appendChild(rightHandle);

                    timelineWrap.appendChild(rulerEl);
                    timelineWrap.appendChild(track);

                    row.appendChild(topRow);
                    row.appendChild(timelineWrap);
                    listEl.appendChild(row);

                    renderRuler();
                    updateVisuals();

                    if (!durationCache.has(filename)) {
                        fetchAudioDuration(filename).then((dur) => {
                            if (!row.isConnected) return;
                            if (Number.isFinite(dur) && dur > 0) {
                                totalDur = dur;
                                if (item.end === null) {
                                    item.end = Math.round(dur * 1000) / 1000;
                                    syncValue();
                                }
                                renderRuler();
                                updateVisuals();
                            }
                        });
                    }
                });

                syncValue();
            };

            const applyRangesFromOutput = (output) => {
                const applied = output?.applied_ranges || output?.ui?.applied_ranges;
                if (Array.isArray(applied) && applied.length > 0) {
                    let changed = false;
                    applied.forEach((entry) => {
                        const i = entry?.index;
                        if (typeof i === "number" && items[i]) {
                            const s = Number(entry.start);
                            const e = Number(entry.end);
                            if (Number.isFinite(s)) {
                                items[i].start = s;
                                changed = true;
                            }
                            if (Number.isFinite(e)) {
                                items[i].end = e;
                                changed = true;
                            }
                        }
                    });
                    if (changed) {
                        renderList();
                    }
                }
            };

            uploadBtn.addEventListener("click", () => {
                if (items.length >= MAX_SLOTS) {
                    alert(`最大 ${MAX_SLOTS} ファイルまで登録できます。`);
                    return;
                }
                fileInput.value = "";
                fileInput.click();
            });

            fileInput.addEventListener("change", async () => {
                await handleUploadFiles(fileInput.files);
            });

            removeAllBtn.addEventListener("click", () => {
                stopPlayback();
                items = [];
                renderList();
            });

            // unshift も type="hidden" も使わず、絶対配置のパネルだけを上部(start_time_1横)に収める
            const uiWidget = node.addDOMWidget("audio_list_ui", "custom_audio_list", container, {
                serialize: false,
            });
            uiWidget.computeSize = () => {
                const rawPanelH = (node.size?.[1] || 480) - 174;
                const targetPanelH = Math.min(MAX_PANEL_H, Math.max(MIN_PANEL_H, rawPanelH));
                panel.style.height = `${targetPanelH}px`;
                return [Math.max(400, (node.size?.[0] || 620) - 20), 0];
            };

            // empty_slot_mode に応じて sample_rate と num_samples の有効/無効を切り替え
            const emptyModeWidget = node.widgets.find((w) => w.name === "empty_slot_mode");
            const sampleRateWidget = node.widgets.find((w) => w.name === "sample_rate");
            const numSamplesWidget = node.widgets.find((w) => w.name === "num_samples");

            const updateSilenceWidgetsState = () => {
                const isSilence = emptyModeWidget?.value === "silence";
                [sampleRateWidget, numSamplesWidget].forEach((w) => {
                    if (!w) return;
                    w.disabled = !isSilence;
                    if (w.inputEl) {
                        w.inputEl.disabled = !isSilence;
                        w.inputEl.style.opacity = isSilence ? "1" : "0.4";
                        w.inputEl.style.pointerEvents = isSilence ? "auto" : "none";
                    }
                });
                node.setDirtyCanvas(true, true);
            };

            if (emptyModeWidget) {
                const origCallback = emptyModeWidget.callback;
                emptyModeWidget.callback = function () {
                    if (origCallback) origCallback.apply(this, arguments);
                    updateSilenceWidgetsState();
                };
            }

            // 実行完了時にピンから適用された start / end をUIに反映してそのままキープ
            const origExecuted = node.onExecuted;
            node.onExecuted = function (output) {
                if (origExecuted) origExecuted.apply(this, arguments);
                applyRangesFromOutput(output);
            };

            // フロントエンド構成によっては api の executed イベント経由でのみ届く場合にも対応
            const onApiExecuted = (ev) => {
                const detail = ev?.detail;
                if (!detail) return;
                if (String(detail.node) === String(node.id)) {
                    applyRangesFromOutput(detail.output);
                }
            };
            api.addEventListener("executed", onApiExecuted);

            const origOnRemoved = node.onRemoved;
            node.onRemoved = function () {
                api.removeEventListener("executed", onApiExecuted);
                if (origOnRemoved) origOnRemoved.apply(this, arguments);
            };

            const origConfigure = node.onConfigure;
            node.onConfigure = function (info) {
                if (origConfigure) origConfigure.apply(this, arguments);
                try {
                    const parsed = JSON.parse(jsonWidget?.value || "[]");
                    if (Array.isArray(parsed)) {
                        items = parsed.map(normalizeItem).filter(Boolean).slice(0, MAX_SLOTS);
                    } else {
                        items = [];
                    }
                } catch {
                    items = [];
                }
                if (node.size && node.size[1] > MAX_PANEL_H + 174) {
                    node.setSize([node.size[0], MAX_PANEL_H + 174]);
                }
                updateSilenceWidgetsState();
                renderList();
            };

            // 最初は4ファイルぴったり収まる高さで表示（5〜8ファイル目はスクロール）
            node.setSize([620, 480]);
            updateSilenceWidgetsState();
            renderList();
            return r;
        };
    },
});
