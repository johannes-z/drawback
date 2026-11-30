import { deflateSync } from 'node:zlib';

function sniffImageType(bytes: Uint8Array): string | undefined {
  const starts = (signature: readonly number[], offset = 0): boolean =>
    signature.every((value, index) => bytes[offset + index] === value);

  if (starts([0x89, 0x50, 0x4e, 0x47])) {
    return 'image/png';
  }

  if (starts([0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }

  if (starts([0x47, 0x49, 0x46, 0x38])) {
    return 'image/gif';
  }

  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp';
  }

  if (starts([0x42, 0x4d])) {
    return 'image/bmp';
  }

  if (starts([0x66, 0x74, 0x79, 0x70], 4)) {
    return 'image/avif';
  }

  return /<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 1024)))
    ? 'image/svg+xml'
    : undefined;
}

const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const CORS = { 'Access-Control-Allow-Origin': '*' };

interface Upload {
  readonly type: string;
  readonly bytes: Uint8Array;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;

  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }

  return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;

  for (const byte of bytes) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Encodes RGBA pixels as a PNG (dev samples only). */
export function encodePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => readonly [number, number, number, number],
): Uint8Array {
  const raw = new Uint8Array((width * 4 + 1) * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;

    for (let x = 0; x < width; x += 1) {
      raw.set(pixel(x, y), row + 1 + x * 4);
    }
  }

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;

  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }

  return out;
}

const SAMPLES: Record<string, () => Uint8Array> = {
  'gradient.png': () =>
    encodePng(400, 200, (x, y) => [
      Math.round((x / 399) * 255),
      Math.round((y / 199) * 255),
      160,
      255,
    ]),
  'checker.png': () =>
    encodePng(256, 256, (x, y) =>
      ((x >> 5) + (y >> 5)) % 2 === 0 ? [25, 113, 194, 255] : [255, 236, 153, 255],
    ),
  'quadrants.png': () =>
    encodePng(200, 200, (x, y) =>
      x < 100
        ? y < 100
          ? [224, 49, 49, 255]
          : [47, 158, 68, 255]
        : y < 100
          ? [25, 113, 194, 255]
          : [240, 140, 0, 255],
    ),
  'large.png': () => encodePng(2048, 2048, (x, y) => [x % 256, y % 256, (x + y) % 256, 255]),
};

const sampleCache = new Map<string, Uint8Array>();

async function delay(request: Request): Promise<void> {
  const milliseconds = Number(new URL(request.url).searchParams.get('delay') ?? 0);

  if (milliseconds > 0) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(milliseconds, 10_000)));
  }
}

function imageResponse(upload: Upload): Response {
  return new Response(new Blob([upload.bytes as Uint8Array<ArrayBuffer>]), {
    headers: {
      ...CORS,
      'Content-Type': upload.type,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}

/** In-memory upload store and sample images for the demo dev servers. */
export function createDevUploadRoutes(): Record<
  string,
  Record<
    string,
    (request: Request & { params: Record<string, string> }) => Response | Promise<Response>
  >
> {
  const uploads = new Map<string, Upload>();
  let counter = 0;

  return {
    '/uploads': {
      OPTIONS: () =>
        new Response(null, {
          headers: {
            ...CORS,
            'Access-Control-Allow-Methods': 'POST',
            'Access-Control-Allow-Headers': 'Content-Type',
          },
        }),
      POST: async (request) => {
        const length = Number(request.headers.get('content-length') ?? 0);

        if (length > MAX_UPLOAD_BYTES) {
          return Response.json({ error: 'File too large' }, { status: 413, headers: CORS });
        }

        let bytes: Uint8Array;
        const contentType = request.headers.get('content-type') ?? '';

        if (contentType.startsWith('multipart/form-data')) {
          const file = (await request.formData()).get('file');

          if (!(file instanceof Blob)) {
            return Response.json({ error: 'Missing file' }, { status: 400, headers: CORS });
          }

          bytes = new Uint8Array(await file.arrayBuffer());
        } else {
          bytes = new Uint8Array(await request.arrayBuffer());
        }

        const type = sniffImageType(bytes.subarray(0, 1024));

        if (bytes.length > MAX_UPLOAD_BYTES || type === undefined) {
          return Response.json({ error: 'Unsupported upload' }, { status: 415, headers: CORS });
        }

        counter += 1;
        const id = `${Date.now().toString(36)}-${counter}`;
        uploads.set(id, { type, bytes });
        await delay(request);
        return Response.json(
          { src: `${new URL(request.url).origin}/uploads/${id}` },
          { status: 201, headers: CORS },
        );
      },
    },
    '/uploads/:id': {
      GET: async (request) => {
        const upload = uploads.get(request.params.id ?? '');
        await delay(request);
        return upload === undefined
          ? new Response('Not found', { status: 404, headers: CORS })
          : imageResponse(upload);
      },
    },
    '/samples/:name': {
      GET: async (request) => {
        const name = request.params.name ?? '';
        const create = SAMPLES[name];

        if (create === undefined) {
          return new Response('Not found', { status: 404, headers: CORS });
        }

        let bytes = sampleCache.get(name);

        if (bytes === undefined) {
          bytes = create();
          sampleCache.set(name, bytes);
        }

        await delay(request);
        return imageResponse({ type: 'image/png', bytes });
      },
    },
  };
}
