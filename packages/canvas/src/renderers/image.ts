import { imageSourceRect, readImageProps, type ElementRecord } from '@drawback/core';
import type { RenderContext, RenderImage } from '../renderer.js';
import { paintShape } from '../style/paint.js';

const PLACEHOLDER_FILL = '#f1f3f5';
const ERROR_FILL = '#fff5f5';
const ERROR_STROKE = '#e03131';
const BADGE_COLOR = '#1971c2';

function drawLabel(
  context: CanvasRenderingContext2D,
  text: string,
  element: ElementRecord,
  zoom: number,
  color: string,
): void {
  const size = Math.min(12 / zoom, element.h / 3);

  if (size * zoom < 6) {
    return;
  }

  context.font = `${size}px system-ui, sans-serif`;
  context.fillStyle = color;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, element.w / 2, element.h / 2, element.w * 0.9);
}

function drawPlaceholder(
  context: CanvasRenderingContext2D,
  element: ElementRecord,
  image: RenderImage,
  renderContext: RenderContext,
): void {
  const path = renderContext.geometry.path;
  const failed = image.state === 'error' || image.state === 'missing';
  context.fillStyle = failed ? ERROR_FILL : PLACEHOLDER_FILL;
  context.fill(path);

  if (failed) {
    context.save();
    context.strokeStyle = ERROR_STROKE;
    context.lineWidth = 1.5 / renderContext.zoom;
    context.setLineDash([6 / renderContext.zoom, 4 / renderContext.zoom]);
    context.stroke(path);
    context.restore();
  }

  const label =
    image.state === 'missing'
      ? 'Missing image'
      : image.state === 'error'
        ? 'Image failed to load'
        : image.state === 'pending'
          ? 'Uploading…'
          : 'Loading…';
  drawLabel(context, label, element, renderContext.zoom, failed ? ERROR_STROKE : '#868e96');
}

function drawUploadBadge(
  context: CanvasRenderingContext2D,
  element: ElementRecord,
  zoom: number,
): void {
  const radius = 6 / zoom;
  const x = element.w - radius * 1.8;
  const y = radius * 1.8;
  context.save();
  context.fillStyle = BADGE_COLOR;
  context.strokeStyle = '#ffffff';
  context.lineWidth = 2 / zoom;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
  context.stroke();
  context.beginPath();
  context.moveTo(x, y - radius * 0.55);
  context.lineTo(x, y + radius * 0.5);
  context.moveTo(x - radius * 0.45, y - radius * 0.1);
  context.lineTo(x, y - radius * 0.55);
  context.lineTo(x + radius * 0.45, y - radius * 0.1);
  context.stroke();
  context.restore();
}

/** Draws `core.image`: cropped source, dimmed full image while cropping, placeholders, badge. */
export function drawImageElement(
  context: CanvasRenderingContext2D,
  element: ElementRecord,
  renderContext: RenderContext,
): void {
  const props = readImageProps(element);
  const scaleOnScreen = renderContext.zoom * renderContext.pixelRatio;
  const image =
    props.assetId === ''
      ? ({ state: 'missing', scale: 1, width: 0, height: 0 } satisfies RenderImage)
      : renderContext.assets.image(props.assetId, {
          width: element.w * scaleOnScreen,
          height: element.h * scaleOnScreen,
        });
  const naturalWidth = props.naturalWidth || image.width;
  const naturalHeight = props.naturalHeight || image.height;
  const sourceRect = imageSourceRect({ ...props, naturalWidth, naturalHeight });

  if (image.source === undefined || sourceRect.width <= 0 || sourceRect.height <= 0) {
    drawPlaceholder(context, element, image, renderContext);
  } else {
    const scaleX = element.w / sourceRect.width;
    const scaleY = element.h / sourceRect.height;
    const s = image.scale;

    if (renderContext.editor.images.cropping()?.id === element.id && props.crop !== undefined) {
      context.save();
      context.globalAlpha *= 0.35;
      context.filter = renderContext.imageFilter;
      context.drawImage(
        image.source,
        0,
        0,
        naturalWidth * s,
        naturalHeight * s,
        -sourceRect.x * scaleX,
        -sourceRect.y * scaleY,
        naturalWidth * scaleX,
        naturalHeight * scaleY,
      );
      context.restore();
    }

    context.save();
    context.clip(renderContext.geometry.path);
    context.imageSmoothingQuality = 'high';
    context.filter = renderContext.imageFilter;
    context.drawImage(
      image.source,
      sourceRect.x * s,
      sourceRect.y * s,
      sourceRect.width * s,
      sourceRect.height * s,
      0,
      0,
      element.w,
      element.h,
    );
    context.restore();

    if (image.state === 'pending') {
      drawUploadBadge(context, element, renderContext.zoom);
    }
  }

  if (renderContext.style.strokeWidth > 0) {
    paintShape(context, { ...renderContext, style: { ...renderContext.style, roughness: 0 } });
  }
}
