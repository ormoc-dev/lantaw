const MAX_EDGE = 2048;
const COLORS = ["#ffffff", "#ff0a43", "#ffd84d", "#45bd62", "#4da3ff", "#111111"];

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not open that photo"));
    };
    img.src = url;
  });
}

function fitSize(width, height) {
  const edge = Math.max(width, height);
  if (edge <= MAX_EDGE) return { width, height };
  const scale = MAX_EDGE / edge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function canvasToFile(canvas, name = "photo.jpg") {
  return new Promise((resolve, reject) => {
    const tryBlob = (quality) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            reject(new Error("Could not save the edited photo"));
            return;
          }
          if (blob.size > 4 * 1024 * 1024 && quality > 0.55) {
            tryBlob(quality - 0.12);
            return;
          }
          resolve(
            new File([blob], name.replace(/\.\w+$/, ".jpg"), {
              type: "image/jpeg",
            })
          );
        },
        "image/jpeg",
        quality
      );
    };
    tryBlob(0.9);
  });
}

function snapshot(canvas) {
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.getContext("2d").drawImage(canvas, 0, 0);
  return copy;
}

/**
 * Open a crop + draw editor for a photo.
 * @returns {Promise<File|null>} edited file, or null if cancelled
 */
export async function openPhotoEditor(file) {
  const img = await loadImage(file);
  const size = fitSize(img.naturalWidth || img.width, img.naturalHeight || img.height);

  const work = document.createElement("canvas");
  work.width = size.width;
  work.height = size.height;
  let workCtx = work.getContext("2d");
  workCtx.drawImage(img, 0, 0, size.width, size.height);

  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "photo-editor";
    overlay.innerHTML = `
      <div class="photo-editor__top">
        <button type="button" class="photo-editor__text" data-editor-cancel>Cancel</button>
        <strong>Edit photo</strong>
        <button type="button" class="photo-editor__done" data-editor-done>Done</button>
      </div>
      <div class="photo-editor__stage" data-editor-stage>
        <canvas data-editor-canvas></canvas>
      </div>
      <div class="photo-editor__tools">
        <div class="photo-editor__modes">
          <button type="button" class="photo-editor__mode is-active" data-mode="crop">Cut</button>
          <button type="button" class="photo-editor__mode" data-mode="draw">Draw</button>
          <button type="button" class="photo-editor__mode" data-editor-undo>Undo</button>
        </div>
        <div class="photo-editor__crop-actions" data-crop-actions>
          <button type="button" class="photo-editor__apply" data-editor-crop>Apply cut</button>
        </div>
        <div class="photo-editor__draw-actions" data-draw-actions hidden>
          <div class="photo-editor__colors">
            ${COLORS.map(
              (color, i) =>
                `<button type="button" class="photo-editor__swatch${
                  i === 1 ? " is-active" : ""
                }" data-color="${color}" style="background:${color}" aria-label="Color ${color}"></button>`
            ).join("")}
          </div>
          <label class="photo-editor__size">
            Size
            <input type="range" min="2" max="28" value="8" data-brush-size />
          </label>
        </div>
      </div>
    `;

    const stage = overlay.querySelector("[data-editor-stage]");
    const canvas = overlay.querySelector("[data-editor-canvas]");
    const ctx = canvas.getContext("2d");
    const cropActions = overlay.querySelector("[data-crop-actions]");
    const drawActions = overlay.querySelector("[data-draw-actions]");

    let mode = "crop";
    let color = COLORS[1];
    let brush = 8;
    let history = [];
    let crop = { x: 0, y: 0, w: work.width, h: work.height };
    let drag = null;
    let drawing = false;
    let lastPoint = null;
    let view = { scale: 1, ox: 0, oy: 0, dw: 0, dh: 0 };

    const pushHistory = () => {
      history.push(snapshot(work));
      if (history.length > 20) history.shift();
    };

    const resetCrop = () => {
      crop = { x: 0, y: 0, w: work.width, h: work.height };
    };

    const layout = () => {
      const rect = stage.getBoundingClientRect();
      const pad = 12;
      const availW = Math.max(40, rect.width - pad * 2);
      const availH = Math.max(40, rect.height - pad * 2);
      const scale = Math.min(availW / work.width, availH / work.height);
      const dw = Math.max(1, Math.round(work.width * scale));
      const dh = Math.max(1, Math.round(work.height * scale));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.style.width = `${dw}px`;
      canvas.style.height = `${dh}px`;
      canvas.width = Math.round(dw * dpr);
      canvas.height = Math.round(dh * dpr);
      view = {
        scale: dw / work.width,
        ox: 0,
        oy: 0,
        dw,
        dh,
        dpr,
      };
      paint();
    };

    const toImage = (event) => {
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) / view.scale;
      const y = (event.clientY - rect.top) / view.scale;
      return {
        x: Math.max(0, Math.min(work.width, x)),
        y: Math.max(0, Math.min(work.height, y)),
      };
    };

    const hitHandle = (pt) => {
      const hs = 18 / view.scale;
      const corners = {
        nw: { x: crop.x, y: crop.y },
        ne: { x: crop.x + crop.w, y: crop.y },
        sw: { x: crop.x, y: crop.y + crop.h },
        se: { x: crop.x + crop.w, y: crop.y + crop.h },
      };
      for (const [name, c] of Object.entries(corners)) {
        if (Math.abs(pt.x - c.x) <= hs && Math.abs(pt.y - c.y) <= hs) return name;
      }
      if (
        pt.x >= crop.x &&
        pt.x <= crop.x + crop.w &&
        pt.y >= crop.y &&
        pt.y <= crop.y + crop.h
      ) {
        return "move";
      }
      return "new";
    };

    const paint = () => {
      const dpr = view.dpr || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, view.dw, view.dh);
      ctx.drawImage(work, 0, 0, view.dw, view.dh);

      if (mode !== "crop") return;

      ctx.fillStyle = "rgba(0, 0, 0, 0.48)";
      ctx.beginPath();
      ctx.rect(0, 0, view.dw, view.dh);
      ctx.rect(
        crop.x * view.scale,
        crop.y * view.scale,
        crop.w * view.scale,
        crop.h * view.scale
      );
      ctx.fill("evenodd");

      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.strokeRect(
        crop.x * view.scale,
        crop.y * view.scale,
        crop.w * view.scale,
        crop.h * view.scale
      );

      const handles = [
        [crop.x, crop.y],
        [crop.x + crop.w, crop.y],
        [crop.x, crop.y + crop.h],
        [crop.x + crop.w, crop.y + crop.h],
      ];
      ctx.fillStyle = "#fff";
      for (const [hx, hy] of handles) {
        ctx.beginPath();
        ctx.arc(hx * view.scale, hy * view.scale, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const setMode = (next) => {
      mode = next;
      overlay.querySelectorAll("[data-mode]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.mode === mode);
      });
      cropActions.hidden = mode !== "crop";
      drawActions.hidden = mode !== "draw";
      canvas.style.cursor = mode === "draw" ? "crosshair" : "move";
      paint();
    };

    const finish = (result) => {
      window.removeEventListener("resize", layout);
      overlay.remove();
      document.body.classList.remove("photo-editor-open");
      resolve(result);
    };
    overlay._cancel = () => finish(null);

    const applyCrop = () => {
      const x = Math.round(crop.x);
      const y = Math.round(crop.y);
      const w = Math.max(1, Math.round(crop.w));
      const h = Math.max(1, Math.round(crop.h));
      if (x === 0 && y === 0 && w === work.width && h === work.height) return;
      pushHistory();
      const next = document.createElement("canvas");
      next.width = w;
      next.height = h;
      next.getContext("2d").drawImage(work, x, y, w, h, 0, 0, w, h);
      work.width = w;
      work.height = h;
      workCtx = work.getContext("2d");
      workCtx.drawImage(next, 0, 0);
      resetCrop();
      layout();
    };

    canvas.addEventListener("pointerdown", (event) => {
      canvas.setPointerCapture(event.pointerId);
      const pt = toImage(event);
      if (mode === "draw") {
        pushHistory();
        drawing = true;
        lastPoint = pt;
        workCtx.strokeStyle = color;
        workCtx.fillStyle = color;
        workCtx.lineCap = "round";
        workCtx.lineJoin = "round";
        workCtx.lineWidth = brush;
        workCtx.beginPath();
        workCtx.arc(pt.x, pt.y, brush / 2, 0, Math.PI * 2);
        workCtx.fill();
        paint();
        return;
      }
      const handle = hitHandle(pt);
      drag = {
        handle,
        start: pt,
        crop: { ...crop },
      };
      if (handle === "new") {
        crop = { x: pt.x, y: pt.y, w: 1, h: 1 };
        drag.crop = { ...crop };
        drag.handle = "se";
      }
    });

    canvas.addEventListener("pointermove", (event) => {
      const pt = toImage(event);
      if (mode === "draw" && drawing && lastPoint) {
        workCtx.beginPath();
        workCtx.moveTo(lastPoint.x, lastPoint.y);
        workCtx.lineTo(pt.x, pt.y);
        workCtx.stroke();
        lastPoint = pt;
        paint();
        return;
      }
      if (!drag) return;
      const dx = pt.x - drag.start.x;
      const dy = pt.y - drag.start.y;
      const next = { ...drag.crop };
      if (drag.handle === "move") {
        next.x = Math.max(0, Math.min(work.width - next.w, drag.crop.x + dx));
        next.y = Math.max(0, Math.min(work.height - next.h, drag.crop.y + dy));
      } else {
        let x1 = drag.crop.x;
        let y1 = drag.crop.y;
        let x2 = drag.crop.x + drag.crop.w;
        let y2 = drag.crop.y + drag.crop.h;
        if (drag.handle.includes("w")) x1 = pt.x;
        if (drag.handle.includes("e")) x2 = pt.x;
        if (drag.handle.includes("n")) y1 = pt.y;
        if (drag.handle.includes("s")) y2 = pt.y;
        next.x = Math.max(0, Math.min(x1, x2));
        next.y = Math.max(0, Math.min(y1, y2));
        next.w = Math.max(8, Math.min(work.width - next.x, Math.abs(x2 - x1)));
        next.h = Math.max(8, Math.min(work.height - next.y, Math.abs(y2 - y1)));
      }
      crop = next;
      paint();
    });

    const endPointer = () => {
      drawing = false;
      lastPoint = null;
      drag = null;
    };
    canvas.addEventListener("pointerup", endPointer);
    canvas.addEventListener("pointercancel", endPointer);

    overlay.querySelector("[data-editor-cancel]").addEventListener("click", () => {
      finish(null);
    });
    overlay.querySelector("[data-editor-done]").addEventListener("click", async () => {
      try {
        if (mode === "crop") applyCrop();
        const edited = await canvasToFile(work, file.name || "photo.jpg");
        finish(edited);
      } catch (err) {
        finish(null);
        throw err;
      }
    });
    overlay.querySelector("[data-editor-crop]").addEventListener("click", applyCrop);
    overlay.querySelector("[data-editor-undo]").addEventListener("click", () => {
      const prev = history.pop();
      if (!prev) return;
      work.width = prev.width;
      work.height = prev.height;
      workCtx = work.getContext("2d");
      workCtx.drawImage(prev, 0, 0);
      resetCrop();
      layout();
    });
    overlay.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setMode(btn.dataset.mode));
    });
    overlay.querySelectorAll("[data-color]").forEach((btn) => {
      btn.addEventListener("click", () => {
        color = btn.dataset.color;
        overlay.querySelectorAll("[data-color]").forEach((el) => {
          el.classList.toggle("is-active", el === btn);
        });
      });
    });
    overlay.querySelector("[data-brush-size]").addEventListener("input", (event) => {
      brush = Number(event.target.value) || 8;
    });

    document.body.appendChild(overlay);
    document.body.classList.add("photo-editor-open");
    window.addEventListener("resize", layout);
    requestAnimationFrame(layout);
  });
}

export function closePhotoEditor() {
  document.querySelectorAll(".photo-editor").forEach((el) => {
    if (typeof el._cancel === "function") el._cancel();
    else el.remove();
  });
  document.body.classList.remove("photo-editor-open");
}
