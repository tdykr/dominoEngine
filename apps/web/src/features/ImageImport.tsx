import { useEffect, useMemo, useRef, useState } from "react";
import { projectFromMosaic, readMosaic } from "../../../../packages/core/src/imageMosaic";
import type { Project } from "../../../../packages/shared-types/src/project";
import { Button, Modal, SelectField } from "../components/ui";

const formats = ["image/png", "image/jpeg", "image/webp"];
const details = [["16", "16 tiles"], ["32", "32 tiles"], ["48", "48 tiles"], ["64", "64 tiles"]] as const;

function rasterize(source: ImageBitmap | HTMLCanvasElement, longestSide: number) {
  const scale = Math.min(1, longestSide / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

export function ImageImport({ onClose, onCreate }: { onClose: () => void; onCreate: (project: Project) => void }) {
  const [source, setSource] = useState<{ name: string; canvas: HTMLCanvasElement }>();
  const [detail, setDetail] = useState<(typeof details)[number][0]>("32");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const readId = useRef(0);
  useEffect(() => () => { readId.current++; }, []);

  async function load(file: File) {
    const id = ++readId.current;
    setSource(undefined);
    setError("");
    setBusy(true);
    try {
      if (file.type && !formats.includes(file.type)) throw new Error("Choose a PNG, JPEG, or WebP image.");
      if (file.size > 20 * 1024 * 1024) throw new Error("Choose an image up to 20 MB.");
      const bitmap = await createImageBitmap(file).catch(() => { throw new Error("This image could not be opened."); });
      try {
        if (readId.current === id) setSource({ name: file.name, canvas: rasterize(bitmap, 256).canvas });
      } finally { bitmap.close(); }
    } catch (error) {
      if (readId.current === id) setError(error instanceof Error ? error.message : String(error));
    } finally {
      if (readId.current === id) setBusy(false);
    }
  }

  const preview = useMemo(() => {
    if (!source) return null;
    const { canvas, context } = rasterize(source.canvas, Number(detail));
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let alpha = 3; alpha < pixels.data.length; alpha += 4) {
      pixels.data[alpha] = pixels.data[alpha] >= 128 ? 255 : 0;
    }
    context.putImageData(pixels, 0, 0);
    return { mosaic: readMosaic(pixels), url: canvas.toDataURL() };
  }, [source, detail]);

  return <Modal title="Image to Dominoes" className="image-import" onClose={onClose}>
    <label className="field"><span>Image file</span><input type="file" accept={formats.join(",")} onChange={event => {
      const file = event.currentTarget.files?.[0];
      if (file) void load(file);
    }} /></label>
    <SelectField label="Longest side" value={detail} entries={details} onChange={setDetail} />
    {busy && <p className="muted" role="status">Reading image…</p>}
    {!!error && <p className="warning" role="alert">{error}</p>}
    {preview && <>
      <img className="image-mosaic-preview" src={preview.url} alt="Domino mosaic preview" />
      <p className="muted" role="status">{preview.mosaic.width} × {preview.mosaic.height} grid · {preview.mosaic.count} dominoes</p>
      {preview.mosaic.count === 0 && <p className="warning" role="alert">The image has no visible tiles at this detail.</p>}
    </>}
    <div className="modal-actions">
      <Button variant="primary" disabled={creating || !preview?.mosaic.count} onClick={() => {
        if (!source || !preview || creating) return;
        setCreating(true);
        onCreate(projectFromMosaic(source.name, preview.mosaic));
      }}>Create Domino Project</Button>
    </div>
  </Modal>;
}
